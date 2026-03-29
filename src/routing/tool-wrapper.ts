import { StructuredTool } from "@langchain/core/tools";
import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { resolve } from "path";
import { z } from "zod";
import pino from "pino";
import { resolveProgramPath } from "../core/path-utils";

const logger = pino();

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: string;
    properties: Record<string, any>;
    required: string[];
  };
  func: string; // Path to program script
}

/**
 * Creates a LangChain StructuredTool from an MCP tool definition.
 * The tool wraps the execution of an analysis program.
 */
export function createToolWrapper(
  toolDef: MCPToolDefinition,
  db: Database,
  monarch: MonarchClient,
): StructuredTool {
  // Construct a dynamic Zod schema from the inputSchema
  // For now, most of our tools have empty input schemas {}
  // If we need parameters later, we can expand this.
  const schema = z.object({});

  return new (class extends StructuredTool {
    name = toolDef.name;
    description = toolDef.description;
    schema = schema;

    async _call(_input: z.infer<typeof schema>): Promise<string> {
      try {
        // Transform src/programs/name.ts to dist/programs/name.js using path utility
        const transformedPath = resolveProgramPath(toolDef.func);
        const scriptPath = resolve(transformedPath);
        logger.info({ tool: this.name, scriptPath }, "Executing tool");

        // Dynamically import the program script
        const mod = await import(scriptPath);
        if (typeof mod.run !== "function") {
          throw new Error(
            `Program script at ${scriptPath} does not export a 'run' function`,
          );
        }

        // Execute the program
        const result = await mod.run(db, monarch);

        if (!result.success) {
          return `❌ Program execution failed: ${result.error || "Unknown error"}`;
        }

        // Return the raw JSON data as a string
        // The LLM will use this to generate its final answer
        return JSON.stringify(result.data, null, 2);
      } catch (error) {
        logger.error(
          {
            tool: this.name,
            error: error instanceof Error ? error.message : String(error),
          },
          "Tool execution failed",
        );
        return `❌ Tool execution failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  })();
}
