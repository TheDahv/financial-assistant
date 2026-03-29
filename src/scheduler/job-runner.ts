import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { DatabaseManager } from "../core/database";
import { InterpretationAgent } from "../interpretation/interpreter";
import { TelegramBotService } from "../bot/telegram";
import { SyncService } from "../core/sync";
import { RegistryEntry } from "../types/programs";
import { resolve } from "path";
import { randomUUID } from "crypto";
import * as cron from "node-cron";
import pino from "pino";
import { resolveProgramPath } from "../core/path-utils";

const logger = pino();
const CRON_TZ = "America/Los_Angeles";
const MONARCH_SYNC_TASK = "monarch-sync";

/**
 * JobRunner: Manages cron scheduling and execution of analysis programs.
 * Handles pause state, missed runs, result storage, and interpretation.
 */
export class JobRunner {
  private db: Database;
  private monarch: MonarchClient;
  private interpreter: InterpretationAgent;
  private tasks: Map<string, cron.ScheduledTask> = new Map();
  private telegramBot: TelegramBotService | null = null;

  constructor(
    monarch: MonarchClient,
    interpreter: InterpretationAgent,
    db?: Database,
  ) {
    this.monarch = monarch;
    this.interpreter = interpreter;
    this.db = db || DatabaseManager.getInstance();
  }

  /**
   * Setter for Telegram bot (for push notifications).
   */
  setTelegramBot(bot: TelegramBotService): void {
    this.telegramBot = bot;
  }

  /**
   * Validates that analysis output is meaningful (not empty).
   * @param data - The analysis result data
   * @returns true if data has meaningful content
   */
  private hasData(data: any): boolean {
    if (!data || typeof data !== "object") return false;
    const keys = Object.keys(data);
    if (keys.length === 0) return false;
    // Ensure serialized data is substantive (not just '{}')
    return JSON.stringify(data).length > 10;
  }

  /**
   * Helper: fetch latest analysis result and push to Telegram group.
   */
  private async pushAnalysis(
    programName: string,
    displayName: string,
  ): Promise<void> {
    const paused = this.db
      .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
      .get() as { value: string } | undefined;

    if (paused?.value === "true") {
      logger.info({ programName }, "Push notification skipped (bot paused)");
      return;
    }

    if (!this.telegramBot) {
      logger.warn(
        { programName },
        "Push notification skipped (no telegramBot injected)",
      );
      return;
    }

    type AnalysisRow =
      | { narrative: string | null; data: string; ran_at: string }
      | undefined;
    const row = this.db
      .prepare(
        "SELECT narrative, data, ran_at FROM analysis_results WHERE program_name = ? ORDER BY ran_at DESC LIMIT 1",
      )
      .get(programName) as AnalysisRow;

    if (!row) {
      // 12.4: Do NOT fail silently
      await this.telegramBot.sendGroupMessage(
        `📊 *${displayName}*\n\n⚠️ No results found.`,
      );
      return;
    }

    const timestamp = new Date(row.ran_at).toISOString().substring(0, 16);

    if (row.narrative) {
      await this.telegramBot.sendGroupMessage(
        `📊 *${displayName}* _(${timestamp})_\n\n${row.narrative}`,
      );
    } else {
      // 12.4 fallback: NULL narrative means token ceiling was hit during interpretation
      const dataStr = JSON.stringify(JSON.parse(row.data), null, 2);
      await this.telegramBot.sendGroupMessage(
        `📊 *${displayName}* _(${timestamp})_\n\n_Narrative unavailable. Raw data:_\n\`\`\`\n${dataStr}\n\`\`\``,
      );
    }

    logger.info({ programName }, "Push notification sent");
  }

  /**
   * Starts the job runner: loads programs from registry, handles missed runs, schedules crons, and push notifications.
   */
  async start(): Promise<void> {
    logger.info("JobRunner starting...");

    // Set up hourly Monarch syncs
    logger.info("Setting up Monarch data sync...");
    const syncService = new SyncService(this.monarch, this.db);
    const monarchSyncTask = cron.schedule(
      "0 * * * *",
      () =>
        syncService.performSync().catch((_err) => {
          /* SyncService logs its own errors  */
        }),
      { timezone: CRON_TZ },
    );
    this.tasks.set(MONARCH_SYNC_TASK, monarchSyncTask);
    logger.info("Monarch sync scheduled");

    const entries = this.db
      .prepare("SELECT * FROM program_registry WHERE enabled = 1")
      .all() as RegistryEntry[];

    // Check for and run missed programs
    if (entries.length > 0) {
      const now = new Date();
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      for (const entry of entries) {
        const lastRunAt = entry.last_run_at
          ? new Date(entry.last_run_at)
          : null;

        if (!lastRunAt || lastRunAt < oneDayAgo) {
          logger.info(
            { program: entry.name },
            "Missed run detected, executing now",
          );
          await this.runProgram(entry.name);
        }
      }

      // Schedule recurring runs
      for (const entry of entries) {
        const task = cron.schedule(
          entry.cron_schedule,
          () => this.runProgram(entry.name),
          {
            timezone: CRON_TZ,
          },
        );
        this.tasks.set(entry.name, task);
        logger.info(
          { program: entry.name, cron: entry.cron_schedule },
          "Program scheduled",
        );
      }
    } else {
      logger.info("No enabled programs in registry");
    }

    // Schedule daily digest push (9:00am, runs after 6:30am analysis)
    const dailyPushTask = cron.schedule(
      "0 9 * * *",
      () =>
        this.pushAnalysis("daily-spend-summary", "Daily Spend Summary").catch(
          (err) =>
            logger.error(
              { error: err instanceof Error ? err.message : String(err) },
              "Daily push failed",
            ),
        ),
      { timezone: CRON_TZ },
    );
    this.tasks.set("push:daily-spend-summary", dailyPushTask);
    logger.info({ cron: "0 9 * * *" }, "Daily push notification scheduled");

    // Schedule net worth push (10:00am, runs after 6:30am analysis)
    const netWorthPushTask = cron.schedule(
      "0 10 * * *",
      () =>
        this.pushAnalysis("net-worth-snapshot", "Net Worth Snapshot").catch(
          (err) =>
            logger.error(
              { error: err instanceof Error ? err.message : String(err) },
              "Net worth push failed",
            ),
        ),
      { timezone: CRON_TZ },
    );
    this.tasks.set("push:net-worth-snapshot", netWorthPushTask);
    logger.info(
      { cron: "0 10 * * *" },
      "Net worth push notification scheduled",
    );

    // Schedule weekly review push (7:00pm Sunday, runs after 6:00pm analysis)
    const weeklyPushTask = cron.schedule(
      "0 19 * * 0",
      () =>
        this.pushAnalysis(
          "weekly-category-totals",
          "Weekly Category Totals",
        ).catch((err) =>
          logger.error(
            { error: err instanceof Error ? err.message : String(err) },
            "Weekly push failed",
          ),
        ),
      { timezone: CRON_TZ },
    );
    this.tasks.set("push:weekly-category-totals", weeklyPushTask);
    logger.info({ cron: "0 19 * * 0" }, "Weekly push notification scheduled");

    // Schedule monthly trends push (12:00pm 1st of month, runs after 6:00am analysis)
    const monthlyTrendsPushTask = cron.schedule(
      "0 12 1 * *",
      () =>
        this.pushAnalysis(
          "monthly-category-trends",
          "Monthly Category Trends",
        ).catch((err) =>
          logger.error(
            { error: err instanceof Error ? err.message : String(err) },
            "Monthly trends push failed",
          ),
        ),
      { timezone: CRON_TZ },
    );
    this.tasks.set("push:monthly-category-trends", monthlyTrendsPushTask);
    logger.info(
      { cron: "0 12 1 * *" },
      "Monthly trends push notification scheduled",
    );

    // Schedule recurring transactions push (1:00pm 1st of month, runs after 11:00am analysis)
    const recurringPushTask = cron.schedule(
      "0 13 1 * *",
      () =>
        this.pushAnalysis(
          "recurring-transactions",
          "Recurring Transactions",
        ).catch((err) =>
          logger.error(
            { error: err instanceof Error ? err.message : String(err) },
            "Recurring transactions push failed",
          ),
        ),
      { timezone: CRON_TZ },
    );
    this.tasks.set("push:recurring-transactions", recurringPushTask);
    logger.info(
      { cron: "0 13 1 * *" },
      "Recurring transactions push notification scheduled",
    );
  }

  /**
   * Executes a program by name.
   */
  async runProgram(name: string): Promise<void> {
    const start = Date.now();
    const entry = this.db
      .prepare("SELECT * FROM program_registry WHERE name = ?")
      .get(name) as RegistryEntry | undefined;

    if (!entry) {
      logger.warn({ program: name }, "Program not found in registry");
      return;
    }

    try {
      // Check pause state
      const paused = this.db
        .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
        .get() as { value: string } | undefined;

      if (paused?.value === "true") {
        logger.info({ program: name }, "Program skipped (bot paused)");
        return;
      }

      // Load program module using path utility for consistent transformation
      const transformedPath = resolveProgramPath(entry.script_path);
      const mod = (await import(resolve(transformedPath))) as {
        run(db: Database, monarch: MonarchClient): Promise<any>;
      };

      // Generate run ID and execute
      const programRunId = randomUUID();
      const result = await mod.run(this.db, this.monarch);

      // Validate that successful results actually contain data
      if (result.success && !this.hasData(result.data)) {
        logger.warn(
          { program: name, data: JSON.stringify(result.data).substring(0, 50) },
          "Program returned empty data",
        );
      }

      // Write result to database and invoke interpreter
      let narrative: string | null = null;
      let tokensUsed = 0;

      if (result.success && this.hasData(result.data)) {
        const interpretation = await this.interpreter.interpret(
          name,
          result.data,
        );
        if (interpretation) {
          narrative = interpretation.narrative;
          tokensUsed = interpretation.tokenCount;
        }
      }

      // Persist result and interpretation to database
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO analysis_results (
              program_name, program_run_id, ran_at, data, success, error, narrative, tokens_used
            ) VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)`,
          )
          .run(
            entry.name,
            programRunId,
            JSON.stringify(result.data),
            result.success ? 1 : 0,
            result.error,
            narrative,
            tokensUsed > 0 ? tokensUsed : null,
          );

        // Update registry
        this.db
          .prepare(
            `UPDATE program_registry
             SET last_run_at = CURRENT_TIMESTAMP,
                 last_status = ?,
                 last_error = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE name = ?`,
          )
          .run(
            result.success ? "success" : "error",
            result.error || null,
            name,
          );
      })();

      const duration = Date.now() - start;
      logger.info(
        {
          program: name,
          status: result.success ? "success" : "error",
          duration: `${duration}ms`,
        },
        "Program executed",
      );
    } catch (error) {
      const duration = Date.now() - start;
      const errorMsg = error instanceof Error ? error.message : String(error);

      // Write error to database
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO analysis_results (
              program_name, program_run_id, ran_at, data, success, error
            ) VALUES (?, ?, CURRENT_TIMESTAMP, '{}', 0, ?)`,
          )
          .run(name, randomUUID(), errorMsg);

        // Update registry
        this.db
          .prepare(
            `UPDATE program_registry
             SET last_run_at = CURRENT_TIMESTAMP,
                 last_status = 'error',
                 last_error = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE name = ?`,
          )
          .run(errorMsg, name);
      })();

      logger.error(
        {
          program: name,
          error: errorMsg,
          duration: `${duration}ms`,
        },
        "Program execution failed",
      );
    }
  }

  /**
   * Stops all scheduled tasks.
   */
  stop(): void {
    for (const task of this.tasks.values()) {
      task.stop();
    }
    this.tasks.clear();
    logger.info("JobRunner stopped");
  }
}
