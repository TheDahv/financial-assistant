import { Database } from 'better-sqlite3';
import { DatabaseManager } from '../core/database';
import { MonarchClient } from '../core/monarch-client';
import { JobRunner } from '../scheduler/job-runner';
import { readFileSync, readdirSync } from 'fs';
import { resolve, join } from 'path';
import { ChatAnthropic } from '@langchain/anthropic';
import { SystemMessage, HumanMessage, AIMessage, BaseMessage } from '@langchain/core/messages';
import pino from 'pino';

const logger = pino();

interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
  func?: string;
}

/**
 * AgentExecutor: Routes natural language queries through an LLM agent with MCP tools.
 * Maintains conversation history per user (capped at 20 messages).
 */
export class AgentExecutor {
  private db: Database;
  private monarch: MonarchClient;
  private jobRunner: JobRunner;
  private model: ChatAnthropic;
  private systemPrompt: string;
  private tools: Map<string, MCPToolDefinition> = new Map();
  private conversationHistories: Map<string, Array<HumanMessage | AIMessage>> = new Map();
  private readonly MAX_HISTORY = 20;

  constructor(monarch: MonarchClient, jobRunner: JobRunner, db?: Database) {
    this.db = db || DatabaseManager.getInstance();
    this.monarch = monarch;
    this.jobRunner = jobRunner;

    // Initialize LLM model with proper configuration for Claude Sonnet 4.6
    this.model = new ChatAnthropic({
      modelName: process.env.LLM_MODEL || 'claude-sonnet-4-6',
      apiKey: process.env.LLM_API_KEY,
      temperature: 1, // Claude's default; required parameter
      maxTokens: 1024,
      // Don't set topP - let the API use its defaults
    });

    // Load system prompt from AGENTS.md
    this.systemPrompt = readFileSync(resolve('AGENTS.md'), 'utf-8');

    // Load tool definitions
    this.loadTools();

    logger.info({ toolCount: this.tools.size }, 'AgentExecutor initialized');
  }

  /**
   * Load MCP tool definitions from mcp/tools/*.json
   */
  private loadTools(): void {
    const toolsDir = join(process.cwd(), 'mcp', 'tools');
    const files = readdirSync(toolsDir).filter((f) => f.endsWith('.json'));

    for (const file of files) {
      try {
        const toolDef: MCPToolDefinition = JSON.parse(readFileSync(join(toolsDir, file), 'utf-8'));
        this.tools.set(toolDef.name, toolDef);
        logger.debug({ tool: toolDef.name }, 'Tool loaded');
      } catch (error) {
        logger.warn({ file, error: error instanceof Error ? error.message : String(error) }, 'Failed to load tool');
      }
    }
  }

  /**
   * Process a natural language query from a user.
   */
  async query(userId: string, message: string): Promise<string> {
    try {
      // Check pause state
      const paused = this.db
        .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
        .get() as { value: string } | undefined;

      if (paused?.value === 'true') {
        logger.info({ userId }, 'Query rejected (bot paused)');
        return '⏸️ Bot is paused. Use /resume to resume.';
      }

      // Log the question
      this.db
        .prepare(
          `INSERT INTO question_log (telegram_user_id, message, logged_at)
           VALUES (?, ?, CURRENT_TIMESTAMP)`
        )
        .run(userId, message);

      // Get or create conversation history for this user
      let history = this.conversationHistories.get(userId);
      if (!history) {
        // Load from database if available
        const dbHistory = this.db
          .prepare(
            'SELECT role, message FROM conversation_history WHERE telegram_user_id = ? ORDER BY created_at DESC LIMIT ?'
          )
          .all(userId, this.MAX_HISTORY) as Array<{ role: string; message: string }>;

        history = dbHistory
          .reverse()
          .map((row) => (row.role === 'user' ? new HumanMessage(row.message) : new AIMessage(row.message)));
      }

      // Add user message to history
      history.push(new HumanMessage(message));

      // Trim history to max size (keep newest)
      if (history.length > this.MAX_HISTORY) {
        history = history.slice(-this.MAX_HISTORY);
      }

      // Invoke LLM with tools context
      const toolDescriptions = Array.from(this.tools.values())
        .map((t) => `- \`${t.name}\`: ${t.description}`)
        .join('\n');

      const toolContext = `Available tools:\n${toolDescriptions}\n\nInvoke tools if needed. User messages are direct queries.`;

      const messages = [new SystemMessage(this.systemPrompt + '\n\n' + toolContext), ...history];

      logger.info({ userId, messageCount: history.length }, 'Querying agent');
      const response = await this.model.invoke(messages);
      const responseText = response.content.toString();

      // Add assistant response to history
      const assistantMsg = new AIMessage(responseText);
      history.push(assistantMsg);

      // Persist conversation to database
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO conversation_history (telegram_user_id, role, message, created_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)`
          )
          .run(userId, 'user', message);

        this.db
          .prepare(
            `INSERT INTO conversation_history (telegram_user_id, role, message, created_at)
             VALUES (?, ?, ?, CURRENT_TIMESTAMP)`
          )
          .run(userId, 'assistant', responseText);
      })();

      // Update in-memory history
      this.conversationHistories.set(userId, history);

      return responseText;
    } catch (error) {
      logger.error({ userId, error: error instanceof Error ? error.message : String(error) }, 'Query failed');
      return '❌ An error occurred processing your query. Please try again.';
    }
  }

  /**
   * Clear conversation history for a user.
   */
  clearHistory(userId: string): void {
    this.conversationHistories.delete(userId);
    logger.info({ userId }, 'Conversation history cleared');
  }

  /**
   * Get loaded tools (for debugging/inspection).
   */
  getTools(): string[] {
    return Array.from(this.tools.keys());
  }
}
