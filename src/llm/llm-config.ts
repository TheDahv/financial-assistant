import { ChatAnthropic } from "@langchain/anthropic";

/**
 * Centralized LLM configuration and model factory.
 * Ensures consistent model selection, temperature, retry behavior, and timeout handling.
 */

/**
 * Create a ChatAnthropic model instance with standard configuration.
 * @param context - 'agent' for tool-calling (temperature=0), 'interpreter' for narrative generation (temperature=1)
 * @returns Configured ChatAnthropic model
 */
export function createChatAnthropic(
  context: "agent" | "interpreter",
): ChatAnthropic {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    throw new Error("LLM_API_KEY environment variable is required");
  }

  const model = process.env.LLM_MODEL || "claude-sonnet-4-6";

  return new ChatAnthropic({
    model,
    apiKey,
    temperature: context === "agent" ? 0 : 1,
    maxTokens: 1024,
    maxRetries: 2,
  });
}

/**
 * Extract token count from LLM response metadata.
 * Handles both old and new langchain token metadata structures.
 * @param response - The response object from model.invoke()
 * @returns Total tokens used (input + output)
 */
export function extractTokenCount(response: any): number {
  return (
    response.response_metadata?.token_usage?.total_tokens ||
    response.response_metadata?.usage?.total_tokens ||
    0
  );
}

/**
 * Get the LLM timeout in milliseconds.
 * Configurable via LLM_TIMEOUT_MS environment variable.
 * @returns Timeout in milliseconds (default 30000 = 30 seconds)
 */
export function getLLMTimeout(): number {
  return parseInt(process.env.LLM_TIMEOUT_MS || "30000");
}

/**
 * Wrap an LLM call with timeout protection.
 * @param promise - The promise returned by model.invoke() or similar
 * @param timeoutMs - Timeout in milliseconds (uses getLLMTimeout() if not provided)
 * @returns Promise that rejects if timeout is exceeded
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs?: number,
): Promise<T> {
  const timeout = timeoutMs || getLLMTimeout();

  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(
        () => reject(new Error(`LLM request timeout after ${timeout}ms`)),
        timeout,
      ),
    ),
  ]);
}
