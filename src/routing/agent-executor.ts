import { Database } from "better-sqlite3";
import { DatabaseManager } from "../core/database";
import { MonarchClient } from "../core/monarch-client";
import { readFileSync, readdirSync } from "fs";
import { resolve, join } from "path";
import { ChatAnthropic } from "@langchain/anthropic";
import {
  SystemMessage,
  HumanMessage,
  AIMessage,
  BaseMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { StructuredTool } from "@langchain/core/tools";
import { createToolWrapper, MCPToolDefinition } from "./tool-wrapper";
import { createChatAnthropic, withTimeout } from "../core/llm-config";
import { extractTokenCount } from "../llm/token-counter";
import { createQueryDatabaseTool } from "../mcp/tools/run-query";
import pino from "pino";

const logger = pino();

/**
 * AgentExecutor: Routes natural language queries through an LLM agent with MCP tools.
 * Maintains conversation history per user (capped at 20 messages).
 */
export class AgentExecutor {
  private db: Database;
  private monarch: MonarchClient;
  private model: ChatAnthropic;
  private systemPrompt: string;
  private toolDefinitions: Map<string, MCPToolDefinition> = new Map();
  private tools: StructuredTool[] = [];
  private conversationHistories: Map<string, Array<BaseMessage>> = new Map();
  private readonly MAX_HISTORY = 20;

  constructor(monarch: MonarchClient, db?: Database) {
    this.db = db || DatabaseManager.getInstance();
    this.monarch = monarch;

    // Initialize LLM model using centralized config
    this.model = createChatAnthropic("agent");

    // Load system prompt from AGENTS.md
    try {
      this.systemPrompt = readFileSync(resolve("AGENTS.md"), "utf-8");
    } catch {
      logger.error("AGENTS.md not found at repository root");
      throw new Error("AGENTS.md is required at repository root");
    }

    // Load tool definitions and create wrappers
    this.loadTools();

    logger.info({ toolCount: this.tools.length }, "AgentExecutor initialized");
  }

  /**
   * Load MCP tool definitions from mcp/tools/*.json and bind them to the model
   */
  private loadTools(): void {
    const toolsDir = join(process.cwd(), "mcp", "tools");
    let files: string[];
    try {
      files = readdirSync(toolsDir).filter((f) => f.endsWith(".json"));
    } catch {
      logger.warn({ toolsDir }, "Tools directory not found or inaccessible");
      return;
    }

    const loadedTools: StructuredTool[] = [];

    for (const file of files) {
      try {
        const toolDef: MCPToolDefinition = JSON.parse(
          readFileSync(join(toolsDir, file), "utf-8"),
        );
        this.toolDefinitions.set(toolDef.name, toolDef);

        // Wrap the tool definition into a LangChain StructuredTool
        const tool = createToolWrapper(toolDef, this.db, this.monarch);
        loadedTools.push(tool);

        logger.debug({ tool: toolDef.name }, "Tool loaded and wrapped");
      } catch (error) {
        logger.warn(
          {
            file,
            error: error instanceof Error ? error.message : String(error),
          },
          "Failed to load tool",
        );
      }
    }

    // Add non-program tools
    const queryTool = createQueryDatabaseTool(this.db);
    loadedTools.push(queryTool);

    this.tools = loadedTools;
  }

  /**
   * Process a natural language query from a user.
   * Implements a simple tool-calling loop and respects token ceiling.
   */
  async query(userId: string, message: string): Promise<string> {
    try {
      // Check pause state
      const paused = this.db
        .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
        .get() as { value: string } | undefined;

      if (paused?.value === "true") {
        logger.info({ userId }, "Query rejected (bot paused)");
        return "⏸️ Bot is paused. Use /resume to resume.";
      }

      // Check token ceiling
      const today = new Date().toISOString().split("T")[0];
      const ceiling = parseInt(process.env.LLM_TOKEN_CEILING || "30000");

      const dailyUsage = this.db
        .prepare("SELECT tokens_used FROM daily_token_usage WHERE date = ?")
        .get(today) as { tokens_used: number } | undefined;

      const tokensUsed = dailyUsage?.tokens_used || 0;

      if (tokensUsed >= ceiling) {
        logger.warn({ userId, tokensUsed, ceiling }, "Token ceiling reached");
        return "⚠️ Daily LLM budget reached. I will be able to answer more questions tomorrow.";
      }

      // Log the question
      this.db
        .prepare(
          `INSERT INTO question_log (telegram_user_id, message, logged_at)
           VALUES (?, ?, CURRENT_TIMESTAMP)`,
        )
        .run(userId, message);

      // Get or create conversation history for this user
      let history = this.conversationHistories.get(userId);
      if (!history) {
        // Load from database if available
        const dbHistory = this.db
          .prepare(
            "SELECT role, message FROM conversation_history WHERE telegram_user_id = ? ORDER BY created_at DESC LIMIT ?",
          )
          .all(userId, this.MAX_HISTORY) as Array<{
          role: string;
          message: string;
        }>;

        history = dbHistory.reverse().map((row) => {
          if (row.role === "user") return new HumanMessage(row.message);
          if (row.role === "assistant") return new AIMessage(row.message);
          return new SystemMessage(row.message);
        });
      }

      // Add user message to history
      history.push(new HumanMessage(message));

      // Invoke LLM with tools
      const messages = [new SystemMessage(this.systemPrompt), ...history];

      logger.info({ userId, messageCount: history.length }, "Querying agent");

      // Handle the tool-calling loop (max 3 iterations for safety)
      const currentMessages = [...messages];
      let finalResponse = "";
      let iterations = 0;
      let totalTokensInQuery = 0;
      const MAX_ITERATIONS = parseInt(process.env.LLM_MAX_ITERATIONS || "3");

      while (iterations < MAX_ITERATIONS) {
        iterations++;

        const modelWithTools = this.model.bindTools(this.tools);
        // Add timeout protection
        const response = await withTimeout(
          modelWithTools.invoke(currentMessages),
        );

        const aiMessage = response as AIMessage;
        currentMessages.push(aiMessage);

        // Track tokens using centralized counter
        const tokenCount = extractTokenCount(response);
        totalTokensInQuery += tokenCount;

        // Check for tool calls
        if (aiMessage.tool_calls && aiMessage.tool_calls.length > 0) {
          logger.info(
            { toolCalls: aiMessage.tool_calls.map((tc) => tc.name) },
            "Executing tool calls",
          );

          for (const toolCall of aiMessage.tool_calls) {
            const tool = this.tools.find((t) => t.name === toolCall.name);
            let toolOutput: string;

            if (tool) {
              toolOutput = await tool.call(toolCall.args);
            } else {
              toolOutput = `Error: Tool ${toolCall.name} not found.`;
            }

            currentMessages.push(
              new ToolMessage({
                tool_call_id: toolCall.id || "",
                content: toolOutput,
              }),
            );
          }
          // Continue loop to let LLM see tool results
          continue;
        }

        // No tool calls, we have the final answer
        finalResponse = aiMessage.content.toString();
        break;
      }

      logger.info(
        {
          userId,
          iterations,
          maxIterations: MAX_ITERATIONS,
          reachedMax: iterations >= MAX_ITERATIONS,
        },
        "Tool-calling loop completed",
      );

      if (iterations >= MAX_ITERATIONS && !finalResponse) {
        logger.warn(
          { userId },
          "Tool-calling loop hit max iterations without final response",
        );
        finalResponse =
          "I'm sorry, I'm having trouble completing that request within the allowed steps.";
      }

      if (!finalResponse) {
        finalResponse = "I'm sorry, I couldn't process that query correctly.";
      }

      // Record total tokens used for this query
      if (totalTokensInQuery > 0) {
        this.db
          .prepare(
            `INSERT INTO daily_token_usage (date, tokens_used)
             VALUES (?, ?)
             ON CONFLICT(date) DO UPDATE SET
               tokens_used = tokens_used + excluded.tokens_used,
               updated_at = CURRENT_TIMESTAMP`,
          )
          .run(today, totalTokensInQuery);
      }

      // Add assistant response to history
      history.push(new AIMessage(finalResponse));

      // Trim history to max size (keep newest)
      if (history.length > this.MAX_HISTORY) {
        history = history.slice(-this.MAX_HISTORY);
      }

      // Persist conversation to database
      try {
        this.db.transaction(() => {
          this.db
            .prepare(
              `INSERT INTO conversation_history (telegram_user_id, role, message, created_at)
               VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
            )
            .run(userId, "user", message);

          this.db
            .prepare(
              `INSERT INTO conversation_history (telegram_user_id, role, message, created_at)
               VALUES (?, ?, ?, CURRENT_TIMESTAMP)`,
            )
            .run(userId, "assistant", finalResponse);
        })();

        // Only update in-memory history if DB write succeeds
        this.conversationHistories.set(userId, history);
      } catch (err) {
        logger.error(
          { userId, error: err instanceof Error ? err.message : String(err) },
          "Failed to persist conversation",
        );
        // Don't update memory cache; will reload from DB on next query
      }

      return finalResponse;
    } catch (error) {
      logger.error(
        {
          userId,
          error: error instanceof Error ? error.message : String(error),
        },
        "Query failed",
      );
      return `❌ ${error instanceof Error ? error.message : "An error occurred processing your query. Please try again."}`;
    }
  }

  /**
   * Clear conversation history for a user.
   */
  clearHistory(userId: string): void {
    this.conversationHistories.delete(userId);
    logger.info({ userId }, "Conversation history cleared");
  }

  /**
   * Get loaded tools (for debugging/inspection).
   */
  getTools(): string[] {
    return Array.from(this.toolDefinitions.keys());
  }
}
