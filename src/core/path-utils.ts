/**
 * Path utilities for runtime module loading.
 * Transforms source TypeScript paths to compiled JavaScript paths for runtime execution.
 */

/**
 * Resolve a program script path from source to compiled location.
 * Transforms: src/programs/name.ts → dist/programs/name.js
 *
 * This is necessary because:
 * - Program registry stores paths as src/programs/*.ts (source paths)
 * - At runtime, only dist/programs/*.js files exist (compiled output)
 * - Dynamic import() requires the compiled path to work
 *
 * @param scriptPath - Path stored in program registry (e.g., 'src/programs/budget-variance.ts')
 * @returns Path to compiled module (e.g., 'dist/programs/budget-variance.js')
 * @throws Error if path format is unexpected
 */
export function resolveProgramPath(scriptPath: string): string {
  if (!scriptPath) {
    throw new Error("Script path cannot be empty");
  }

  if (!scriptPath.includes("src/programs/")) {
    throw new Error(
      `Unexpected script path format: ${scriptPath}. Expected src/programs/...`,
    );
  }

  // Transform source path to compiled path
  const transformed = scriptPath
    .replace(/^src\/programs\//, "dist/programs/")
    .replace(/\.ts$/, ".js");

  return transformed;
}

/**
 * Validate that a script path is in the expected format.
 * Used for early validation during program registration.
 *
 * @param scriptPath - Path to validate
 * @returns true if path format is correct, false otherwise
 */
export function isValidProgramPath(scriptPath: string): boolean {
  return /^src\/programs\/[a-z0-9-]+\.ts$/.test(scriptPath);
}
