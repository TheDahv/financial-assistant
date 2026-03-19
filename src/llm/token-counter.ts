/**
 * extractTokenCount: Extracts total token count from a LangChain LLM response.
 * Handles both older and newer metadata structures.
 */
export function extractTokenCount(response: any): number {
  return (
    response.response_metadata?.token_usage?.total_tokens ||
    response.response_metadata?.usage?.total_tokens ||
    0
  );
}

/**
 * extractOutputTokens: Extracts ONLY output tokens from a response.
 * Useful for specific billing or reporting if total_tokens is not available.
 */
export function extractOutputTokens(response: any): number {
  return (
    response.response_metadata?.token_usage?.output_tokens ||
    response.response_metadata?.usage?.output_tokens ||
    0
  );
}
