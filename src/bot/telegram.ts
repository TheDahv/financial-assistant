import TelegramBot from "node-telegram-bot-api";
import { Database } from "better-sqlite3";
import { DatabaseManager } from "../core/database";
import { AgentExecutor } from "../routing/agent-executor";
import pino from "pino";
import { readdirSync } from "fs";
import { join } from "path";

const logger = pino();

const ANALYSIS_COMMANDS = {
  DAILY_SPEND_SUMMARY: {
    id: "daily-spend-summary",
    name: "Daily Spend Summary",
    slash: "/daily",
  },
  WEEKLY_CATEGORY_TOTALS: {
    id: "weekly-category-totals",
    name: "weekly-category-totals",
    slash: "/weekly",
  },
  BUDGET_VARIANCE: {
    id: "budget-variance",
    name: "Budget Variance",
    slash: "/budget",
  },
  NET_WORTH_SNAPSHOT: {
    id: "net-worth-snapshot",
    name: "Net Worth snapshot",
    slash: "/net-worth",
  },
  RECURRING_TRANSACTIONS: {
    id: "recurring-transactions",
    name: "Recurring Transactions",
    slash: "/recurring",
  },
};

/**
 * TelegramBot wrapper: listens for messages, routes commands, manages pause state.
 */
export class TelegramBotService {
  private bot: TelegramBot;
  private db: Database;
  private groupChatId: string;
  private whitelistUserIds: Set<string>;
  private agentExecutor?: AgentExecutor;

  constructor(
    token: string,
    groupChatId: string,
    whitelistUserIds: string[],
    db?: Database,
    agentExecutor?: AgentExecutor,
  ) {
    this.bot = new TelegramBot(token, { polling: true });
    this.db = db || DatabaseManager.getInstance();
    this.groupChatId = groupChatId;
    this.whitelistUserIds = new Set(whitelistUserIds);
    this.agentExecutor = agentExecutor;

    logger.info("🤖 Telegram bot polling started");

    // Handle all incoming messages
    this.bot.on("message", (msg) => this.handleMessage(msg));

    // Handle polling errors gracefully
    this.bot.on("polling_error", (error) => {
      logger.error({ error: error.message }, "Telegram polling error");
    });

    // Debug: log when polling starts
    this.bot.on("polling_start", () => {
      logger.info("📡 Telegram polling loop started");
    });
  }

  /**
   * Main message handler: routes based on command or logs non-whitelisted users.
   */
  private async handleMessage(msg: TelegramBot.Message): Promise<void> {
    const userId = msg.from?.id.toString();
    const chatId = msg.chat.id;
    const text = msg.text || "";

    // Log ALL messages received (debug)
    logger.info(
      { userId, chatId, text: text.substring(0, 50) },
      "📨 Message received (any user)",
    );

    // Silently ignore non-whitelisted users
    if (!userId || !this.whitelistUserIds.has(userId)) {
      logger.info(
        { userId, chatId, whitelist: Array.from(this.whitelistUserIds) },
        "⚠️ Message ignored (non-whitelisted user)",
      );
      await this.bot.sendMessage(
        chatId,
        "❌ I don't recognize you. Check with the admin.",
      );
      return;
    }

    logger.info(
      { userId, chatId, text: text.substring(0, 50) },
      "✅ Message from whitelisted user",
    );

    const ackMsgs = [
      "Got it! Let me look that up.",
      "Working on it...",
      "Hang on while I look into it.",
      "Message received! Let me check.",
    ];
    await this.bot.sendMessage(
      chatId,
      ackMsgs[Math.floor(Math.random() * ackMsgs.length)],
    );
    try {
      // Route slash commands
      if (text.startsWith("/")) {
        const command = text.split(" ")[0].toLowerCase();
        await this.routeCommand(command, chatId);
      } else {
        // Route to LLM agent executor if available
        if (this.agentExecutor) {
          const response = await this.agentExecutor.query(userId, text);
          await this.bot.sendMessage(chatId, response);
        } else {
          await this.bot.sendMessage(
            chatId,
            "🤖 Natural language queries coming soon! For now, try commands like /pause, /resume, /programs, /specs",
          );
        }
      }
    } catch (error) {
      logger.error(
        {
          userId,
          error: error instanceof Error ? error.message : String(error),
        },
        "Message handling failed",
      );
      await this.bot.sendMessage(
        chatId,
        "❌ An error occurred processing your message",
      );
    }
  }

  /**
   * Route slash commands to their handlers.
   */
  private async routeCommand(command: string, chatId: number): Promise<void> {
    try {
      switch (command) {
        case "/pause":
          await this.handlePause(chatId);
          break;
        case "/resume":
          await this.handleResume(chatId);
          break;
        case "/programs":
          await this.handlePrograms(chatId);
          break;
        case "/specs":
          await this.handleSpecs(chatId);
          break;
        case ANALYSIS_COMMANDS.DAILY_SPEND_SUMMARY.slash:
          await this.handleAnalysis(
            chatId,
            ANALYSIS_COMMANDS.DAILY_SPEND_SUMMARY.id,
            ANALYSIS_COMMANDS.DAILY_SPEND_SUMMARY.name,
          );
          break;
        case ANALYSIS_COMMANDS.WEEKLY_CATEGORY_TOTALS.slash:
          await this.handleAnalysis(
            chatId,
            ANALYSIS_COMMANDS.WEEKLY_CATEGORY_TOTALS.id,
            ANALYSIS_COMMANDS.WEEKLY_CATEGORY_TOTALS.name,
          );
          break;
        case ANALYSIS_COMMANDS.BUDGET_VARIANCE.slash:
          await this.handleAnalysis(
            chatId,
            ANALYSIS_COMMANDS.BUDGET_VARIANCE.id,
            ANALYSIS_COMMANDS.BUDGET_VARIANCE.name,
          );
          break;
        case ANALYSIS_COMMANDS.NET_WORTH_SNAPSHOT.slash:
          await this.handleAnalysis(
            chatId,
            ANALYSIS_COMMANDS.NET_WORTH_SNAPSHOT.id,
            ANALYSIS_COMMANDS.NET_WORTH_SNAPSHOT.name,
          );
          break;
        case ANALYSIS_COMMANDS.RECURRING_TRANSACTIONS.slash:
          await this.handleAnalysis(
            chatId,
            ANALYSIS_COMMANDS.RECURRING_TRANSACTIONS.id,
            ANALYSIS_COMMANDS.RECURRING_TRANSACTIONS.name,
          );
          break;
        default:
          await this.bot.sendMessage(chatId, `❓ Unknown command: ${command}`);
      }
    } catch (error) {
      logger.error(
        {
          command,
          error: error instanceof Error ? error.message : String(error),
        },
        "Command handler failed",
      );
      await this.bot.sendMessage(chatId, `❌ Failed to execute ${command}`);
    }
  }

  /**
   * /pause command: disable scheduler and LLM calls
   */
  private async handlePause(chatId: number): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO bot_state (key, value, updated_at) VALUES ('paused', 'true', CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = 'true', updated_at = CURRENT_TIMESTAMP`,
      )
      .run();

    logger.info("Bot paused");
    await this.bot.sendMessage(
      chatId,
      "⏸️ Bot paused. Scheduler and LLM calls disabled. Use /resume to restart.",
    );
  }

  /**
   * /resume command: enable scheduler and LLM calls
   */
  private async handleResume(chatId: number): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO bot_state (key, value, updated_at) VALUES ('paused', 'false', CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = 'false', updated_at = CURRENT_TIMESTAMP`,
      )
      .run();

    logger.info("Bot resumed");
    await this.bot.sendMessage(
      chatId,
      "▶️ Bot resumed. Scheduler and LLM calls enabled.",
    );
  }

  /**
   * /programs command: list all registered programs with status
   */
  private async handlePrograms(chatId: number): Promise<void> {
    const entries = this.db
      .prepare("SELECT * FROM program_registry ORDER BY name")
      .all() as any[];

    if (entries.length === 0) {
      await this.bot.sendMessage(chatId, "📋 No programs registered yet.");
      return;
    }

    let message = "📋 *Registered Programs*\n\n";
    for (const entry of entries) {
      const lastRun = entry.last_run_at
        ? new Date(entry.last_run_at).toISOString().substring(0, 16)
        : "never";
      const status = entry.last_status || "—";
      const enabled = entry.enabled ? "✅" : "⛔";

      message += `${enabled} *${entry.name}*\n`;
      message += `  Schedule: \`${entry.cron_schedule}\`\n`;
      message += `  Last run: ${lastRun}\n`;
      message += `  Status: ${status}\n`;
      if (entry.description) {
        message += `  ${entry.description}\n`;
      }
      message += "\n";
    }

    await this.bot.sendMessage(chatId, message, { parse_mode: "Markdown" });
  }

  /**
   * /specs command: list pending specs
   */
  private async handleSpecs(chatId: number): Promise<void> {
    const specsDir = join(process.cwd(), "specs");
    let specs: string[] = [];

    try {
      const files = readdirSync(specsDir).filter(
        (f) => f.endsWith(".md") && !f.startsWith("financial-assistant"),
      );
      specs = files.map((f) => f.replace(".md", ""));
    } catch (error) {
      logger.warn({ error }, "Failed to read specs directory");
    }

    if (specs.length === 0) {
      await this.bot.sendMessage(chatId, "📄 No specs awaiting review.");
      return;
    }

    let message = "📄 *Specs Ready for Review*\n\n";
    for (const spec of specs) {
      message += `• ${spec}\n`;
    }
    message += "\nReview in `specs/` directory.";

    await this.bot.sendMessage(chatId, message, { parse_mode: "Markdown" });
  }

  /**
   * Handle analysis command: fetch results from analysis_results table and return narrative or JSON.
   */
  private async handleAnalysis(
    chatId: number,
    programName: string,
    displayName: string,
  ): Promise<void> {
    type AnalysisRow =
      | { narrative: string | null; data: string; ran_at: string }
      | undefined;

    const row = this.db
      .prepare(
        `SELECT narrative, data, ran_at FROM analysis_results
         WHERE program_name = ? ORDER BY ran_at DESC LIMIT 1`,
      )
      .get(programName) as AnalysisRow;

    if (!row) {
      await this.bot.sendMessage(
        chatId,
        `📊 *${displayName}*\n\nNo results yet`,
      );
      return;
    }

    if (row.narrative) {
      const timestamp = new Date(row.ran_at).toISOString().substring(0, 16);
      await this.bot.sendMessage(
        chatId,
        `📊 *${displayName}* _(${timestamp})_\n\n${row.narrative}`,
        {
          parse_mode: "Markdown",
        },
      );
    } else {
      const dataStr = JSON.stringify(JSON.parse(row.data), null, 2);
      await this.bot.sendMessage(
        chatId,
        `📊 *${displayName}*\n\n\`\`\`\n${dataStr}\n\`\`\``,
        {
          parse_mode: "Markdown",
        },
      );
    }
  }

  /**
   * Send a startup notification to the group.
   */
  async sendStartupMessage(): Promise<void> {
    try {
      await this.bot.sendMessage(
        this.groupChatId,
        "🤖 Financial Assistant v0.1 online. Try /pause, /resume, /programs, /specs, /daily, /weekly, /budget, /net-worth, /recurring",
      );
      logger.info("Startup message sent");
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        "Failed to send startup message",
      );
    }
  }

  /**
   * Send a shutdown notification to the group.
   */
  async sendShutdownMessage(): Promise<void> {
    try {
      await this.bot.sendMessage(
        this.groupChatId,
        "👋 Financial Assistant shutting down.",
      );
      logger.info("Shutdown message sent");
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        "Failed to send shutdown message",
      );
    }
  }

  /**
   * Send a message to the group (used for push notifications).
   */
  async sendGroupMessage(text: string): Promise<void> {
    try {
      await this.bot.sendMessage(this.groupChatId, text, {
        parse_mode: "Markdown",
      });
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        "Failed to send group message",
      );
    }
  }

  /**
   * Stop polling and close the bot.
   */
  stop(): void {
    this.bot.stopPolling();
    logger.info("Telegram bot stopped");
  }
}
