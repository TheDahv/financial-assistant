import "dotenv/config";
import repl from "repl";
import { DatabaseManager } from "../src/core/database";
import { InterpretationAgent } from "../src/interpretation/interpreter";
import { JobRunner } from "../src/scheduler/job-runner";
import {
  MonarchClient,
  type MonarchAuthConfig,
} from "../src/core/monarch-client";
import { SyncService } from "../src/core/sync";
import { TelegramBotService } from "../src/bot/telegram";
import { createChatAnthropic, withTimeout } from "../src/core/llm-config";
import pino from "pino";
import { AgentExecutor } from "../src/routing/agent-executor";

const logger = pino();

interface options {
  withBot: boolean;
}

async function startRepl(opts: options): Promise<void> {
  try {
    console.log("\n🚀 Financial Assistant REPL");
    console.log("============================\n");

    // === Initialize Core Services ===

    // 1. Database (singleton)
    const db = DatabaseManager.getInstance();
    logger.info("Database initialized");

    // 2. Monarch Client
    const monarchConfig: MonarchAuthConfig = {
      email: process.env.MONARCH_EMAIL || "",
      password: process.env.MONARCH_PASSWORD,
      mfaSecretKey: process.env.MONARCH_MFA_SECRET_KEY,
    };

    if (!monarchConfig.email) {
      logger.warn(
        "MONARCH_EMAIL not set; MonarchClient instance will not be initialized",
      );
    }

    let monarch: MonarchClient | null = null;
    if (monarchConfig.email) {
      try {
        monarch = new MonarchClient(monarchConfig);
        await monarch.initialize();
        logger.info("Monarch client initialized");
      } catch (err) {
        logger.warn(
          { error: err instanceof Error ? err.message : String(err) },
          "Monarch initialization failed (REPL will continue without it)",
        );
      }
    }

    // 3. Interpretation Agent
    const interpreter = new InterpretationAgent(db);
    logger.info("Interpretation agent initialized");

    // 4. Sync Service (requires Monarch)
    let syncService: SyncService | null = null;
    if (monarch) {
      syncService = new SyncService(monarch, db);
      logger.info("Sync service initialized");
    }

    // 5. Job Runner (requires Monarch and Interpreter)
    let jobRunner: JobRunner | null = null;
    if (monarch) {
      jobRunner = new JobRunner(monarch, interpreter, db);
      logger.info("Job runner initialized");
    }

    // 6. Telegram bot
    let bot: TelegramBotService | null = null;
    if (opts.withBot && db && monarch && jobRunner) {
      logger.info("Telegram bot requested");
      const whitelistUserIds = (
        process.env.TELEGRAM_WHITELIST_USER_IDS || ""
      ).split(",");
      const agentExecutor = new AgentExecutor(monarch, db);
      bot = new TelegramBotService(
        process.env.TELEGRAM_BOT_TOKEN || "",
        process.env.TELEGRAM_GROUP_CHAT_ID || "",
        whitelistUserIds,
        db,
        agentExecutor,
      );

      jobRunner.setTelegramBot(bot);
    }

    // Create helpful utilities and expose instances following DEVELOPMENT.md patterns
    const utils = {
      // === Injected Service Instances ===
      db,
      monarch,
      interpreter,
      syncService,
      jobRunner,
      bot,

      // === Database Queries ===
      getAccounts: () => {
        const stmt = db.prepare("SELECT * FROM accounts");
        return stmt.all();
      },
      getTransactions: (limit = 10) => {
        const stmt = db.prepare(
          "SELECT * FROM transactions ORDER BY date DESC LIMIT ?",
        );
        return stmt.all(limit);
      },
      getBudgets: () => {
        const stmt = db.prepare("SELECT * FROM budgets");
        return stmt.all();
      },
      getAnalysisResults: (limit = 10) => {
        const stmt = db.prepare(`
        SELECT id, program_name, program_run_id, ran_at, success,
               error, tokens_used, interpreted_at
        FROM analysis_results
        ORDER BY ran_at DESC
        LIMIT ?
      `);
        return stmt.all(limit);
      },
      getProgramRegistry: () => {
        const stmt = db.prepare("SELECT * FROM program_registry");
        return stmt.all();
      },
      getConversationHistory: (telegramUserId: string, limit = 20) => {
        const stmt = db.prepare(`
        SELECT * FROM conversation_history
        WHERE telegram_user_id = ?
        ORDER BY created_at DESC
        LIMIT ?
      `);
        return stmt.all(telegramUserId, limit);
      },
      getQuestionLog: (limit = 20) => {
        const stmt = db.prepare(`
        SELECT * FROM question_log
        ORDER BY logged_at DESC
        LIMIT ?
      `);
        return stmt.all(limit);
      },
      getPendingSpecs: () => {
        const stmt = db.prepare(
          'SELECT * FROM pending_specs WHERE status = "pending"',
        );
        return stmt.all();
      },
      getBotState: () => {
        const stmt = db.prepare("SELECT * FROM bot_state");
        return stmt.all();
      },
      getDailyTokenUsage: () => {
        const stmt = db.prepare(
          "SELECT * FROM daily_token_usage ORDER BY date DESC LIMIT 30",
        );
        return stmt.all();
      },

      // === System State Checks (from SYSTEM.md) ===
      isPaused: () => {
        const result = db
          .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
          .get() as { value: string } | undefined;
        return result?.value === "true";
      },
      getTokensUsedToday: () => {
        const today = new Date().toISOString().split("T")[0];
        const result = db
          .prepare("SELECT tokens_used FROM daily_token_usage WHERE date = ?")
          .get(today) as { tokens_used: number } | undefined;
        return result?.tokens_used || 0;
      },
      getTokenCeiling: () => {
        return parseInt(process.env.LLM_TOKEN_CEILING || "30000");
      },
      checkTokenBudget: () => {
        const used = utils.getTokensUsedToday();
        const ceiling = utils.getTokenCeiling();
        const remaining = Math.max(0, ceiling - used);
        return { used, ceiling, remaining, canInvokeLLM: remaining > 0 };
      },

      // === Service Creation ===
      createMonarchClient: (
        email: string,
        password?: string,
        mfaSecretKey?: string,
      ) => {
        const config: MonarchAuthConfig = {
          email,
          password: password || process.env.MONARCH_PASSWORD,
          mfaSecretKey: mfaSecretKey || process.env.MONARCH_MFA_SECRET_KEY,
        };
        return new MonarchClient(config);
      },
      createLLM: (mode: "agent" | "interpreter" = "agent") => {
        return createChatAnthropic(mode);
      },
      withTimeout,
    };

    // Launch REPL
    const replServer = repl.start({
      prompt: "fa> ",
      useColors: true,
    });

    // Add utilities to context
    Object.assign(replServer.context, utils);

    // Add help command
    replServer.defineCommand("help", {
      help: "Show available commands",
      action(this: repl.REPLServer) {
        console.log(`
📚 Financial Assistant REPL

Injected Service Instances:
  db                               # Database instance (better-sqlite3)
  monarch                          # MonarchClient (initialized & ready)
  interpreter                      # InterpretationAgent (for narratives)
  syncService                      # SyncService (sync Monarch data)
  jobRunner                        # JobRunner (scheduled task executor)
  bot                              # TelegramBot

Database Queries:
  getAccounts()                    # All accounts
  getTransactions(limit?)          # Recent transactions (default 10)
  getBudgets()                     # All budgets
  getAnalysisResults(limit?)       # Recent analysis program runs
  getProgramRegistry()             # Registered scheduled programs
  getConversationHistory(userId)   # Chat history for a user
  getQuestionLog(limit?)           # Question log
  getPendingSpecs()                # Pending specifications
  getBotState()                    # All state key-value pairs
  getDailyTokenUsage()             # Token usage (last 30 days)

System State (SYSTEM.md):
  isPaused()                       # Check if bot is paused
  getTokensUsedToday()             # Tokens used today
  getTokenCeiling()                # Daily token ceiling
  checkTokenBudget()               # { used, ceiling, remaining, canInvokeLLM }

LLM Services:
  createLLM('agent'|'interpreter')       # Create LLM instance
  withTimeout(promise, ms?, label?)      # Run with timeout

Examples:
  > monarch.getAccounts()
  > await syncService.performSync()
  > await interpreter.interpret('daily-spend-summary', { /* data */ })
  > jobRunner.runProgram('daily-spend-summary')
  > checkTokenBudget()
  > getAnalysisResults(5)
      `);
        this.displayPrompt();
      },
    });

    // Handle cleanup on exit
    replServer.on("exit", () => {
      logger.info("Closing database connection");
      DatabaseManager.close();
      process.exit(0);
    });

    console.log("Type .help for available commands\n");
  } catch (error) {
    logger.error(error, "Failed to start REPL");
    console.error(
      `✗ Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

const opts: options = { withBot: false };
const args = process.argv.slice(2);
for (const arg of args) {
  if (arg == "--with-bot") {
    opts.withBot = true;
  }
}
startRepl(opts);
