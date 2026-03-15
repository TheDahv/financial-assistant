import { Database } from 'better-sqlite3';
import { DatabaseManager } from '../core/database';
import { ChatAnthropic } from '@langchain/anthropic';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import pino from 'pino';

const logger = pino();

/**
 * InterpretationAgent: Converts structured program results into brief narratives.
 * Token-aware; respects daily ceiling; logs all activity.
 */
export class InterpretationAgent {
  private db: Database;
  private model: ChatAnthropic;
  private agentsMdContent: string;

  constructor(db?: Database) {
    this.db = db || DatabaseManager.getInstance();
    this.model = new ChatAnthropic({
      modelName: process.env.LLM_MODEL || 'claude-sonnet-4-6',
      apiKey: process.env.LLM_API_KEY,
      temperature: 1, // Claude's default; required parameter
      maxTokens: 1024,
      // Don't set topP - let the API use its defaults
    });
    // Read AGENTS.md once at construction
    this.agentsMdContent = readFileSync(resolve('AGENTS.md'), 'utf-8');
  }

  /**
   * Interprets a program result as a brief narrative.
   * Respects token ceiling; logs usage; does not throw on failure.
   */
  async interpret(
    programRunId: string,
    programName: string,
    data: Record<string, any>
  ): Promise<void> {
    try {
      // Check token ceiling
      const today = new Date().toISOString().split('T')[0];
      const ceiling = parseInt(process.env.LLM_TOKEN_CEILING || '30000');

      const dailyUsage = this.db
        .prepare('SELECT tokens_used FROM daily_token_usage WHERE date = ?')
        .get(today) as { tokens_used: number } | undefined;

      const tokensUsed = dailyUsage?.tokens_used || 0;

      if (tokensUsed >= ceiling) {
        logger.warn(
          { program: programName, tokensUsed, ceiling },
          'Token ceiling reached, skipping interpretation'
        );
        return;
      }

      // Invoke LLM
      const humanMessage = `Interpret this ${programName} analysis as a 3–6 line narrative:\n${JSON.stringify(
        data,
        null,
        2
      )}`;

      const response = await this.model.invoke([
        new SystemMessage(this.agentsMdContent),
        new HumanMessage(humanMessage),
      ]);

      const narrative = response.content;
      // Handle both old and new langchain token metadata structures
      const tokenCount =
        (response.response_metadata as any)?.token_usage?.output_tokens ||
        (response.response_metadata as any)?.usage?.output_tokens ||
        0;

      // Update analysis_results with narrative
      this.db
        .prepare(
          `UPDATE analysis_results
           SET narrative = ?, tokens_used = ?, interpreted_at = CURRENT_TIMESTAMP
           WHERE program_run_id = ?`
        )
        .run(narrative, tokenCount, programRunId);

      // Upsert daily_token_usage
      this.db
        .prepare(
          `INSERT INTO daily_token_usage (date, tokens_used)
           VALUES (?, ?)
           ON CONFLICT(date) DO UPDATE SET
             tokens_used = tokens_used + excluded.tokens_used,
             updated_at = CURRENT_TIMESTAMP`
        )
        .run(today, tokenCount);

      logger.info(
        { program: programName, tokens: tokenCount, narrative: narrative.toString().substring(0, 50) },
        'Interpretation complete'
      );
    } catch (error) {
      logger.error(
        { program: programName, error: error instanceof Error ? error.message : String(error) },
        'Interpretation failed (continuing)'
      );
      // Do not throw; narrative remains null
    }
  }
}
