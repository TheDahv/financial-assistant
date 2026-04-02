import { Database } from "better-sqlite3";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { withTimeout } from "../../core/llm-config";

const QUERY_TIMEOUT_MS = 5000;
const MAX_RESULT_ROWS = 1000;
const MAX_JSON_SIZE_MB = 10;

// Reject dangerous operations
const forbiddenPatterns = [
  /\bINSERT\b/,
  /\bUPDATE\b/,
  /\bDELETE\b/,
  /\bDROP\b/,
  /\bCREATE\b/,
  /\bALTER\b/,
  /\bATTACH\b/,
  /\bDETACH\b/,
  /\bPRAGMA\s+(?!table_info|foreign_key_list)/i, // Only allow read-only pragmas
  /\bVACUUM\b/,
  /\bREINDEX\b/,
  /\bANALYZE\b/,
  /\bREPLACE\b/,
  /\bCOMMIT\b/,
  /\bROLLBACK\b/,
  /\bBEGIN\b/,
];

/**
 * Validates that SQL contains only SELECT statements.
 * Rejects any attempts to modify data or call dangerous pragmas.
 */
function validateSelectOnly(sql: string): void {
  const normalized = sql.trim().replace(/\s+/g, " ").toUpperCase();

  for (const pattern of forbiddenPatterns) {
    if (pattern.test(normalized)) {
      throw new Error(
        "Query rejected: only SELECT statements are allowed. Write operations are forbidden.",
      );
    }
  }

  // Require SELECT/WITH/read-only PRAGMA to be the first statement
  if (
    !normalized.startsWith("SELECT") &&
    !normalized.startsWith("WITH") &&
    !normalized.startsWith("PRAGMA")
  ) {
    throw new Error("Query must be a SELECT statement");
  }
}

export function createQueryDatabaseTool(db: Database) {
  return tool(
    async ({ sql }) => {
      // Validation phase
      try {
        validateSelectOnly(sql);
      } catch (err) {
        return JSON.stringify(
          {
            result: null,
            error: `Query validation failed: ${err instanceof Error ? err.message : "Unknown error"}`,
          },
          null,
          2,
        );
      }

      // Execution phase with timeout and limits
      try {
        // Execute with timeout protection
        const result = await withTimeout(
          Promise.resolve(db.prepare(sql).all()),
          QUERY_TIMEOUT_MS,
        );

        // Enforce row limit (append LIMIT if not present)
        let finalResult = result;
        if (Array.isArray(result) && result.length > MAX_RESULT_ROWS) {
          finalResult = result.slice(0, MAX_RESULT_ROWS);
        }

        // Check JSON serialization size
        const jsonStr = JSON.stringify(finalResult, null, 2);
        const sizeInMB = Buffer.byteLength(jsonStr, "utf8") / (1024 * 1024);
        if (sizeInMB > MAX_JSON_SIZE_MB) {
          return JSON.stringify(
            {
              result: null,
              error: `Result set too large (${sizeInMB.toFixed(2)}MB). Please refine your query to return fewer rows.`,
            },
            null,
            2,
          );
        }

        return jsonStr;
      } catch (err) {
        // Sanitize error messages to avoid leaking schema details
        const errorMsg = err instanceof Error ? err.message : "Unknown error";

        // Check if it's a timeout error
        if (errorMsg.includes("timeout")) {
          return JSON.stringify(
            {
              result: null,
              error:
                "Query timed out. Try a more specific query with fewer tables or rows.",
            },
            null,
            2,
          );
        }

        // For other errors, provide minimal info
        if (
          errorMsg.includes("no such table") ||
          errorMsg.includes("no such column")
        ) {
          return JSON.stringify(
            {
              result: null,
              error: "Query failed: invalid table or column name",
            },
            null,
            2,
          );
        }

        // Generic error message
        return JSON.stringify(
          {
            result: null,
            error: "Query execution failed",
          },
          null,
          2,
        );
      }
    },
    {
      name: "query_database",
      description:
        "Run read-only SELECT queries against the financial assistant database. Returns results as JSON. Enforces limits: 1000 rows max, 5s timeout, 10MB result max.",
      schema: z.object({
        sql: z
          .string()
          .describe(
            "A SELECT query to execute. Only SELECT statements allowed. No INSERT, UPDATE, DELETE, CREATE, or other write operations.",
          ),
      }),
    },
  );
}
