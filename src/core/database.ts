import Database from "better-sqlite3";
import { resolve } from "path";
import { existsSync, mkdirSync } from "fs";
import { dirname } from "path";
import { initializeSchema } from "./schema";

export class DatabaseManager {
  private static instance: Database.Database | null = null;

  /**
   * Gets or creates the database instance.
   * @param dbPath Path to the SQLite database file.
   * @returns The better-sqlite3 Database instance.
   */
  public static getInstance(dbPath?: string): Database.Database {
    if (this.instance) {
      return this.instance;
    }

    const path =
      dbPath || process.env.DATABASE_PATH || "./financial-assistant.db";
    const absolutePath = resolve(path);
    const dbDir = dirname(absolutePath);

    if (!existsSync(dbDir)) {
      mkdirSync(dbDir, { recursive: true });
    }

    console.log(`Connecting to database at: ${absolutePath}`);
    try {
      this.instance = new Database(absolutePath, {
        verbose:
          process.env.NODE_ENV === "development" ? console.log : undefined,
      });
    } catch (err) {
      throw new Error(
        `Failed to connect to database at ${absolutePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // Enable WAL mode for better performance
    this.instance.pragma("journal_mode = WAL");
    this.instance.pragma("foreign_keys = ON");

    // Initialize the schema on first connect
    initializeSchema(this.instance);

    return this.instance;
  }

  /**
   * Closes the database connection.
   */
  public static close(): void {
    if (this.instance) {
      this.instance.close();
      this.instance = null;
    }
  }
}
