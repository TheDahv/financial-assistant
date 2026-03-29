import dotenv from "dotenv";

// Load .env from absolute path (works when run as service)
dotenv.config({ path: "/Users/thedahv/Development/financial-assistant/.env" });
import { DatabaseManager } from "./core/database";
import { MonarchClient } from "./core/monarch-client";
import { JobRunner } from "./scheduler/job-runner";
import { InterpretationAgent } from "./interpretation/interpreter";
import { AgentExecutor } from "./routing/agent-executor";
import { TelegramBotService } from "./bot/telegram";
import pino from "pino";

const logger = pino();

/**
 * Main application entry point.
 * Initializes database, Monarch client, job runner, interpretation agent, and Telegram bot.
 */
async function main(): Promise<void> {
  logger.info("Starting Financial Assistant v0.1...");

  // Validate required environment variables
  const requiredEnv = [
    "MONARCH_EMAIL",
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_GROUP_CHAT_ID",
    "TELEGRAM_WHITELIST_USER_IDS",
    "LLM_API_KEY",
  ];

  const optionalEnvWithDefaults = {
    LLM_MODEL: "claude-sonnet-4-6",
    LLM_TOKEN_CEILING: "30000",
  };

  for (const envVar of requiredEnv) {
    if (!process.env[envVar]) {
      logger.error(`Missing required environment variable: ${envVar}`);
      process.exit(1);
    }
  }

  // Log optional env vars with defaults
  for (const [envVar, defaultValue] of Object.entries(
    optionalEnvWithDefaults,
  )) {
    if (!process.env[envVar]) {
      logger.info(
        { envVar, default: defaultValue },
        "Using default value for optional env var",
      );
      process.env[envVar] = defaultValue;
    }
  }

  try {
    // 1. Initialize database
    logger.info("Initializing database...");
    const db = DatabaseManager.getInstance();

    // 2. Initialize Monarch client
    logger.info("Initializing Monarch client...");
    const monarch = new MonarchClient({
      email: process.env.MONARCH_EMAIL || "",
      password: process.env.MONARCH_PASSWORD,
      mfaSecretKey: process.env.MONARCH_MFA_SECRET,
    });
    await monarch.initialize();

    // 3. Initialize interpretation agent
    logger.info("Initializing interpretation agent...");
    const interpreter = new InterpretationAgent(db);

    // 4. Initialize job runner
    logger.info("Initializing job runner...");
    const jobRunner = new JobRunner(monarch, interpreter, db);

    // 5. Initialize agent executor (for natural language queries)
    logger.info("Initializing agent executor...");
    const agentExecutor = new AgentExecutor(monarch, jobRunner, db);

    // 6. Initialize Telegram bot
    logger.info("Initializing Telegram bot...");
    const whitelistUserIds = (
      process.env.TELEGRAM_WHITELIST_USER_IDS || ""
    ).split(",");
    const telegramBot = new TelegramBotService(
      process.env.TELEGRAM_BOT_TOKEN || "",
      process.env.TELEGRAM_GROUP_CHAT_ID || "",
      whitelistUserIds,
      db,
      agentExecutor,
    );

    // Wire telegram bot into job runner for push notifications
    jobRunner.setTelegramBot(telegramBot);

    // 7. Start job runner
    logger.info("Starting job runner...");
    await jobRunner.start();

    // 8. Send startup notification
    await telegramBot.sendStartupMessage();

    logger.info("✅ Financial Assistant started successfully");

    // 9. Handle graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info({ signal }, "Shutdown signal received");
      await telegramBot.sendShutdownMessage();
      jobRunner.stop();
      telegramBot.stop();
      DatabaseManager.close();
      logger.info("Application shut down gracefully");
      process.exit(0);
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));

    // Keep the process alive
    process.on("uncaughtException", (error) => {
      logger.error(
        { error: error.message, stack: error.stack },
        "Uncaught exception",
      );
      process.exit(1);
    });

    process.on("unhandledRejection", (reason) => {
      logger.error({ reason }, "Unhandled rejection");
      process.exit(1);
    });
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : String(error) },
      "Fatal error during startup",
    );
    process.exit(1);
  }
}

main();
