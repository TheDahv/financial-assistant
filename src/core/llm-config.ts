import { ChatAnthropic } from "@langchain/anthropic";
import pino from "pino";

const logger = pino();

/**
 * createChatAnthropic: Centralized LLM configuration factory.
 * Ensures consistent model, temperature, and retry behavior.
 */
export function createChatAnthropic(
  mode: "agent" | "interpreter",
): ChatAnthropic {
  const modelName = process.env.LLM_MODEL || "claude-3-5-sonnet-20241022";
  const apiKey = process.env.LLM_API_KEY;

  if (!apiKey) {
    logger.warn("LLM_API_KEY is missing; model calls will fail");
  }

  const baseConfig = {
    model: modelName,
    apiKey,
    maxTokens: 1024,
    maxRetries: 2,
  };

  return new ChatAnthropic({
    ...baseConfig,
    temperature: mode === "agent" ? 0 : 1,
  });
}

/**
 * withTimeout: Wraps an async operation with a timeout promise.
 * Rejects if the timeout is reached before completion.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs?: number,
  label: string = "LLM request",
): Promise<T> {
  const finalTimeout =
    timeoutMs || parseInt(process.env.LLM_TIMEOUT_MS || "30000");

  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`${label} timeout after ${finalTimeout}ms`)),
        finalTimeout,
      ),
    ),
  ]);
}
