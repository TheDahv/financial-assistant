# Data Design

## Design Philosophy

Working backward from analysis program requirements, we design the data layer to:
1. Minimize LLM API calls (cache computed results)
2. Support efficient time-window queries (transactions by date range)
3. Maintain audit trails (question log, conversation history)
4. Enable state persistence across restarts (bot pause state, token ceiling)
5. Support schema evolution without breaking existing data

---

## Data Flow Overview

```
Monarch Money
    ↓ (sync every 2 hours)
SQLite: transactions
    ↓
Analysis Programs (run on schedule)
    ↓
SQLite: analysis_results (raw JSON output)
    ↓
Interpretation Agent (uses AGENTS.md system prompt)
    ↓
SQLite: analysis_results (narrative added)
    ↓
Bot (fetches and sends to Telegram)
```

---

## Monarch Data Model (from MCP Server)

Before designing SQLite schema, we document what Monarch exposes:

### Transactions
- `id` (unique within Monarch)
- `date` (transaction date)
- `merchant` (merchant name)
- `amount` (transaction amount)
- `category` (category ID or name from Monarch's taxonomy)
- `account_id` (which account this posted to)
- `status` (posted, pending, etc.)
- `notes` (user notes if any)

### Accounts
- `id` (Monarch account ID)
- `name` (account display name)
- `type` (checking, savings, credit_card, investment, etc.)
- `subtype` (e.g., "visa", "savings", "brokerage")
- `balance` (current balance)
- `currency` (USD, etc.)
- `last_sync` (when Monarch last updated this account)

### Budgets
- `id` (Monarch budget ID)
- `category` (category name or ID)
- `limit` (amount)
- `period` (monthly, yearly, etc.)
- `start_date` (when budget period starts)

### Categories
- `id` (Monarch category ID)
- `name` (e.g., "Groceries", "Dining")
- `parent` (if subcategory)
- `color` (for display)

---

## SQLite Schema

All SQLite tables use:
- ISO8601 timestamps (`YYYY-MM-DDTHH:MM:SSZ`)
- Lowercase snake_case for column names
- Surrogate keys where needed for joining
- Soft deletes where appropriate (add `deleted_at` column)

### transactions

Cached copy of Monarch transaction data. Pruned to rolling 90-day window.

```sql
CREATE TABLE transactions (
  id TEXT PRIMARY KEY,                 -- Monarch transaction ID
  date TEXT NOT NULL,                  -- ISO8601 date only (YYYY-MM-DD)
  merchant TEXT NOT NULL,
  amount REAL NOT NULL,                -- Negative for debits
  category TEXT NOT NULL,              -- Category name from Monarch
  account_id TEXT NOT NULL,            -- Foreign key to accounts
  account_name TEXT NOT NULL,          -- Denormalized for queries
  status TEXT,                         -- posted, pending
  notes TEXT,
  synced_at TEXT NOT NULL,             -- When we fetched this from Monarch
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_category ON transactions(category);
CREATE INDEX idx_transactions_account ON transactions(account_id);
```

### accounts

Current account balances, synced from Monarch.

```sql
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,                 -- Monarch account ID
  name TEXT NOT NULL,
  type TEXT NOT NULL,                  -- checking, savings, credit_card, investment
  balance REAL NOT NULL,
  currency TEXT DEFAULT 'USD',
  last_synced TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### budgets

Monthly budget limits, synced from Monarch. Reference, not mutable by the bot.

```sql
CREATE TABLE budgets (
  id TEXT PRIMARY KEY,                 -- Monarch budget ID
  category TEXT NOT NULL,
  limit_amount REAL NOT NULL,
  period TEXT DEFAULT 'monthly',       -- monthly, yearly, etc.
  start_date TEXT,                     -- Period start (if meaningful)
  synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_budgets_category ON budgets(category);
```

### categories

Reference data for category names and properties.

```sql
CREATE TABLE categories (
  id TEXT PRIMARY KEY,                 -- Monarch category ID
  name TEXT NOT NULL UNIQUE,
  parent_id TEXT,                      -- Parent category if subcategory
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### analysis_results

Output of analysis programs. Raw JSON output, then narrative added by LLM.

```sql
CREATE TABLE analysis_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  program_name TEXT NOT NULL,          -- Which program produced this
  program_run_id TEXT NOT NULL UNIQUE, -- UUID for this run (for idempotency)
  ran_at TEXT NOT NULL,                -- When the program executed
  data JSON NOT NULL,                  -- Raw program output (see analysis-programs-design.md)
  success BOOLEAN NOT NULL DEFAULT 1,  -- Did the program succeed?
  error TEXT,                          -- If success = 0, what went wrong?
  narrative TEXT,                      -- Added by interpretation agent (nullable)
  tokens_used INTEGER,                 -- Tokens consumed by interpretation LLM call
  interpreted_at TEXT,                 -- When LLM added the narrative
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_analysis_results_program ON analysis_results(program_name);
CREATE INDEX idx_analysis_results_ran_at ON analysis_results(ran_at DESC);
```

### question_log

Record of all questions asked by users. Used to identify patterns for new analyses.

```sql
CREATE TABLE question_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id TEXT NOT NULL,      -- Which user asked
  message TEXT NOT NULL,               -- The actual question
  matched_tool TEXT,                   -- Which tool was invoked by LLM (nullable if no tool used)
  is_question BOOLEAN,                 -- Was it actually a question vs command?
  logged_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_question_log_user ON question_log(telegram_user_id);
CREATE INDEX idx_question_log_tool ON question_log(matched_tool);
CREATE INDEX idx_question_log_logged_at ON question_log(logged_at DESC);
```

### conversation_history

Rolling conversation per user for multi-turn context. Capped at 20 most recent messages.

```sql
CREATE TABLE conversation_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id TEXT NOT NULL,
  role TEXT NOT NULL,                  -- "user" or "assistant"
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_conversation_user ON conversation_history(telegram_user_id);
CREATE INDEX idx_conversation_created ON conversation_history(created_at DESC);
```

### program_registry

Registered analysis programs, their schedules, and last run status.

```sql
CREATE TABLE program_registry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,           -- Program identifier (e.g., "budget-variance")
  cron_schedule TEXT NOT NULL,         -- Cron expression for scheduling
  script_path TEXT NOT NULL,           -- Where the program code lives
  description TEXT,                    -- Human-readable description
  enabled BOOLEAN DEFAULT 1,
  last_run_at TEXT,                    -- When it last executed
  last_status TEXT,                    -- success, error, timeout
  last_error TEXT,                     -- Error message if last run failed
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_program_registry_enabled ON program_registry(enabled);
```

### bot_state

Persistent bot configuration and runtime state.

```sql
CREATE TABLE bot_state (
  key TEXT PRIMARY KEY,
  value TEXT,                          -- JSON or plain value
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Usage examples:
-- ('pause_state', '{"paused": false}')
-- ('llm_paused_until', '2026-03-15T00:00:00Z')  -- Next day at midnight if ceiling hit
-- ('daily_token_usage_2026-03-14', '15000')     -- Running total for a calendar day
-- ('last_push_digest', '2026-03-14T08:00:00Z')  -- Timestamp of last scheduled push
```

### daily_token_usage

Tracks LLM token consumption per calendar day.

```sql
CREATE TABLE daily_token_usage (
  date TEXT PRIMARY KEY,               -- Calendar date (YYYY-MM-DD)
  tokens_used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### pending_specs

Specs awaiting user review for new analysis programs.

```sql
CREATE TABLE pending_specs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  spec_name TEXT NOT NULL UNIQUE,      -- e.g., "unusual-spending-detector"
  spec_file_path TEXT NOT NULL,        -- Where the spec markdown lives
  created_by TEXT,                     -- "llm" or telegram user ID
  suggested_by_question_log BOOLEAN,   -- Was this generated from pattern analysis?
  status TEXT DEFAULT 'pending',       -- pending, approved, rejected, in_progress
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_pending_specs_status ON pending_specs(status);
```

---

## Data Interfaces / Contracts

### Transaction Record

Any code working with transactions uses this shape:

```typescript
interface Transaction {
  id: string;
  date: string;                 // YYYY-MM-DD
  merchant: string;
  amount: number;               // Can be negative
  category: string;
  account_id: string;
  account_name: string;
  status: 'posted' | 'pending';
  notes?: string;
}
```

### Account Record

```typescript
interface Account {
  id: string;
  name: string;
  type: 'checking' | 'savings' | 'credit_card' | 'investment';
  balance: number;
  currency: string;
  last_synced: string;          // ISO8601
}
```

### Analysis Result

```typescript
interface AnalysisResult {
  id: number;
  program_name: string;
  program_run_id: string;       // UUID
  ran_at: string;               // ISO8601
  data: Record<string, any>;    // See analysis-programs-design.md
  success: boolean;
  error?: string;
  narrative?: string;           // Set by interpretation agent
  tokens_used?: number;
  interpreted_at?: string;
}
```

### Question Log Entry

```typescript
interface QuestionLogEntry {
  id: number;
  telegram_user_id: string;
  message: string;
  matched_tool?: string;         // Which tool the LLM invoked, if any
  is_question: boolean;
  logged_at: string;             // ISO8601
}
```

---

## Sync and Pruning Strategy

### Transaction Sync Job (runs every 2 hours)
1. Call Monarch MCP server: fetch transactions from last 90 days
2. For each transaction:
   - If ID not in local database: insert
   - If ID exists: skip (immutable once posted)
3. Prune: delete transactions older than 90 days
4. Log: rows added, rows pruned, any errors
5. Store sync timestamp on successful completion

### Account Balance Sync (runs daily at 7am)
1. Call Monarch MCP server: fetch all accounts
2. For each account:
   - If ID not in local database: insert new row
   - If ID exists: update balance and last_synced
3. Store balance history optionally (for trend calculation)

### Budget Sync (runs monthly at start of month)
1. Call Monarch MCP server: fetch all budgets
2. Upsert into budgets table
3. Log any new or changed budgets

---

## Data Lifecycle and Retention

| Table | Retention | Pruning |
|-------|-----------|---------|
| transactions | 90 days rolling | Delete where date < today - 90 |
| accounts | Current only | Update in-place |
| budgets | Current only | Update in-place |
| categories | Forever (reference) | Never |
| analysis_results | 1 year | Delete where ran_at < 1 year ago |
| question_log | 6 months | Delete where logged_at < 6 months ago |
| conversation_history | 30 days per user | Delete where created_at < 30 days OR beyond 20 most recent per user |
| program_registry | Forever | Never (marks as disabled instead) |
| bot_state | Forever | Update in-place |
| daily_token_usage | 90 days | Delete where date < 90 days ago |
| pending_specs | Forever | Keep all for reference |

---

## Query Performance Considerations

Key queries and required indexes:

```sql
-- Most common: get transactions for a date range, grouped by category
SELECT category, SUM(amount) FROM transactions
WHERE date BETWEEN ? AND ? AND account_id = ?
GROUP BY category;
-- Index: (date, category, account_id)

-- Get most recent analysis result for a program
SELECT * FROM analysis_results
WHERE program_name = ?
ORDER BY ran_at DESC LIMIT 1;
-- Index: (program_name, ran_at DESC)

-- Get questions from last week for pattern analysis
SELECT message, matched_tool FROM question_log
WHERE logged_at > datetime('now', '-7 days')
ORDER BY logged_at DESC;
-- Index: (logged_at DESC)
```

All primary indexes are defined in the schema above.
