import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';
import { DatabaseManager } from '../core/database';
import { InterpretationAgent } from '../interpretation/interpreter';
import { RegistryEntry, AnalysisProgram } from '../types/programs';
import { resolve } from 'path';
import { randomUUID } from 'crypto';
import * as cron from 'node-cron';
import pino from 'pino';

const logger = pino();

/**
 * JobRunner: Manages cron scheduling and execution of analysis programs.
 * Handles pause state, missed runs, result storage, and interpretation.
 */
export class JobRunner {
  private db: Database;
  private monarch: MonarchClient;
  private interpreter: InterpretationAgent;
  private tasks: Map<string, cron.ScheduledTask> = new Map();

  constructor(monarch: MonarchClient, interpreter: InterpretationAgent, db?: Database) {
    this.monarch = monarch;
    this.interpreter = interpreter;
    this.db = db || DatabaseManager.getInstance();
  }

  /**
   * Starts the job runner: loads programs from registry, handles missed runs, schedules crons.
   */
  async start(): Promise<void> {
    logger.info('JobRunner starting...');

    const entries = this.db
      .prepare('SELECT * FROM program_registry WHERE enabled = 1')
      .all() as RegistryEntry[];

    if (entries.length === 0) {
      logger.info('No enabled programs in registry');
      return;
    }

    // Check for and run missed programs
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    for (const entry of entries) {
      const lastRunAt = entry.last_run_at ? new Date(entry.last_run_at) : null;

      if (!lastRunAt || lastRunAt < oneDayAgo) {
        logger.info({ program: entry.name }, 'Missed run detected, executing now');
        await this.runProgram(entry.name);
      }
    }

    // Schedule recurring runs
    for (const entry of entries) {
      const task = cron.schedule(entry.cron_schedule, () => this.runProgram(entry.name), {
        timezone: 'America/Chicago',
      });
      this.tasks.set(entry.name, task);
      logger.info({ program: entry.name, cron: entry.cron_schedule }, 'Program scheduled');
    }
  }

  /**
   * Executes a program by name.
   */
  async runProgram(name: string): Promise<void> {
    const start = Date.now();
    const entry = this.db
      .prepare('SELECT * FROM program_registry WHERE name = ?')
      .get(name) as RegistryEntry | undefined;

    if (!entry) {
      logger.warn({ program: name }, 'Program not found in registry');
      return;
    }

    try {
      // Check pause state
      const paused = this.db
        .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
        .get() as { value: string } | undefined;

      if (paused?.value === 'true') {
        logger.info({ program: name }, 'Program skipped (bot paused)');
        return;
      }

      // Load program module
      const mod = (await import(resolve(entry.script_path))) as {
        run(db: Database, monarch: MonarchClient): Promise<any>;
      };

      // Generate run ID and execute
      const programRunId = randomUUID();
      const result = await mod.run(this.db, this.monarch);

      // Write result to database
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO analysis_results (
              program_name, program_run_id, ran_at, data, success, error
            ) VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?, ?)`
          )
          .run(entry.name, programRunId, JSON.stringify(result.data), result.success ? 1 : 0, result.error);

        // Update registry
        this.db
          .prepare(
            `UPDATE program_registry
             SET last_run_at = CURRENT_TIMESTAMP,
                 last_status = ?,
                 last_error = ?,
                 updated_at = CURRENT_TIMESTAMP
             WHERE name = ?`
          )
          .run(result.success ? 'success' : 'error', result.error || null, name);
      })();

      // Invoke interpreter if successful
      if (result.success) {
        await this.interpreter.interpret(programRunId, name, result.data);
      }

      const duration = Date.now() - start;
      logger.info(
        {
          program: name,
          status: result.success ? 'success' : 'error',
          duration: `${duration}ms`,
        },
        'Program executed'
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
            ) VALUES (?, ?, CURRENT_TIMESTAMP, '{}', 0, ?)`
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
             WHERE name = ?`
          )
          .run(errorMsg, name);
      })();

      logger.error(
        {
          program: name,
          error: errorMsg,
          duration: `${duration}ms`,
        },
        'Program execution failed'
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
    logger.info('JobRunner stopped');
  }
}
