import { Database } from "better-sqlite3";
import { DatabaseManager } from "../core/database";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import { readFileSync } from "fs";
import { resolve } from "path";
import pino from "pino";
import { createChatAnthropic, withTimeout } from "../llm/llm-config";
import { extractTokenCount } from "../llm/token-counter";

const logger = pino();

/**
 * InterpretationAgent: Converts structured program results into brief narratives.
 * Token-aware; respects daily ceiling; logs all activity.
 */
export class InterpretationAgent {
  private db: Database;
  private model: ReturnType<typeof createChatAnthropic>;
  private agentsMdContent: string;

  constructor(db?: Database) {
    this.db = db || DatabaseManager.getInstance();
    // Initialize LLM model using centralized config
    this.model = createChatAnthropic("interpreter");

    // Read SYSTEM.md once at construction
    try {
      this.agentsMdContent = readFileSync(resolve("SYSTEM.md"), "utf-8");
    } catch {
      logger.error("SYSTEM.md not found at repository root");
      throw new Error("SYSTEM.md is required at repository root");
    }
  }

  /**
   * Interprets a program result as a brief narrative.
   * Respects token ceiling; logs usage; does not throw on failure.
   * Returns narrative and token count if successful.
   */
  async interpret(
    programName: string,
    data: Record<string, any>,
  ): Promise<{ narrative: string; tokenCount: number } | null> {
    try {
      // Check token ceiling
      const today = new Date().toISOString().split("T")[0];
      const ceiling = parseInt(process.env.LLM_TOKEN_CEILING || "30000");

      const dailyUsage = this.db
        .prepare("SELECT tokens_used FROM daily_token_usage WHERE date = ?")
        .get(today) as { tokens_used: number } | undefined;

      const tokensUsed = dailyUsage?.tokens_used || 0;

      if (tokensUsed >= ceiling) {
        logger.warn(
          { program: programName, tokensUsed, ceiling },
          "Token ceiling reached, skipping interpretation",
        );
        return null;
      }

      // Invoke LLM
      const humanMessage = `Interpret this ${programName} analysis as a 3–6 line narrative:\n${JSON.stringify(
        data,
        null,
        2,
      )}`;

      // Add timeout protection
      const response = await withTimeout(
        this.model.invoke([
          new SystemMessage(this.agentsMdContent),
          new HumanMessage(humanMessage),
        ]),
      );

      const narrative = response.content.toString();
      const tokenCount = extractTokenCount(response);

      logger.info(
        {
          program: programName,
          tokens: tokenCount,
          narrative: narrative.substring(0, 50),
        },
        "Interpretation complete",
      );

      return { narrative, tokenCount };
    } catch (error) {
      logger.error(
        {
          program: programName,
          error: error instanceof Error ? error.message : String(error),
        },
        "Interpretation failed",
      );
      return null;
    }
  }
}
