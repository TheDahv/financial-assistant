import { Database } from "better-sqlite3";

/**
 * Initializes the database schema.
 * @param db The better-sqlite3 Database instance.
 */
export function initializeSchema(db: Database): void {
  console.log("Initializing database schema...");

  // Use a transaction for schema initialization
  db.transaction(() => {
    // 1. Transactions table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        amount REAL NOT NULL,
        category TEXT NOT NULL,
        account_id TEXT NOT NULL,
        account_name TEXT NOT NULL,
        notes TEXT,
        synced_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(account_id) REFERENCES accounts(id)
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date)`,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category)`,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account_id)`,
    ).run();

    // 2. Accounts table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        balance REAL NOT NULL,
        currency TEXT DEFAULT 'USD',
        last_synced TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();

    // 3. Budgets table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS budgets (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        total REAL NOT NULL,
        actual REAL NOT NULL,
        remaining REAL NOT NULL,
        period TEXT DEFAULT 'monthly',
        last_synced TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_budgets_category ON budgets(category)`,
    ).run();

    // 4. Categories table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        parent_id TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();

    // 5. Analysis Results table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS analysis_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        program_name TEXT NOT NULL,
        program_run_id TEXT NOT NULL UNIQUE,
        ran_at TEXT NOT NULL,
        data JSON NOT NULL,
        success BOOLEAN NOT NULL DEFAULT 1,
        error TEXT,
        narrative TEXT,
        tokens_used INTEGER,
        interpreted_at TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_analysis_results_program ON analysis_results(program_name)`,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_analysis_results_ran_at ON analysis_results(ran_at DESC)`,
    ).run();

    // 6. Question Log table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS question_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telegram_user_id TEXT NOT NULL,
        message TEXT NOT NULL,
        matched_tool TEXT,
        is_question BOOLEAN,
        logged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_question_log_user ON question_log(telegram_user_id)`,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_question_log_tool ON question_log(matched_tool)`,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_question_log_logged_at ON question_log(logged_at DESC)`,
    ).run();

    // 7. Conversation History table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS conversation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        telegram_user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_conversation_user ON conversation_history(telegram_user_id)`,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_conversation_created ON conversation_history(created_at DESC)`,
    ).run();

    // 8. Program Registry table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS program_registry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        cron_schedule TEXT NOT NULL,
        script_path TEXT NOT NULL,
        description TEXT,
        enabled BOOLEAN DEFAULT 1,
        last_run_at TEXT,
        last_status TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_program_registry_enabled ON program_registry(enabled)`,
    ).run();

    // 9. Bot State table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS bot_state (
        key TEXT PRIMARY KEY,
        value TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();

    // 10. Daily Token Usage table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS daily_token_usage (
        date TEXT PRIMARY KEY,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();

    // 11. Pending Specs table
    db.prepare(
      `
      CREATE TABLE IF NOT EXISTS pending_specs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        spec_name TEXT NOT NULL UNIQUE,
        spec_file_path TEXT NOT NULL,
        created_by TEXT,
        suggested_by_question_log BOOLEAN,
        status TEXT DEFAULT 'pending',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `,
    ).run();
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_pending_specs_status ON pending_specs(status)`,
    ).run();

    console.log("Database schema initialization complete.");
  })();
}
