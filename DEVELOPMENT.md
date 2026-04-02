# Development Guide

This document is a reference for developers implementing and extending the financial assistant system. Read this after reviewing README.md and AGENTS.md.

> **For LLM Agents:** Before implementing a task, consult the "Common Patterns" section below. It documents the codebase's architectural decisions and patterns — you should NOT scan the codebase looking for these answers. If you discover a pattern not documented here, or if a task requires introducing a new pattern, **stop and confirm with the user before proceeding**. Then update this file with the new pattern before implementation. This keeps the codebase consistent and prevents pattern drift.

## Directory Structure

```
src/
├── core/                    # Core infrastructure
│   ├── database.ts          # SQLite connection, schema initialization
│   └── monarch-client.ts    # Monarch Money MCP client wrapper
│
├── repositories/            # Data access layer
│   ├── transaction.ts       # Transaction queries and upserts
│   ├── account.ts           # Account data access
│   └── analysis-result.ts   # Analysis results persistence
│
├── programs/                # Analysis programs (pure computation)
│   ├── __tests__/           # Unit tests for programs
│   ├── helpers.ts           # Common utility functions for analysis
│   ├── budget-variance.ts
│   ├── daily-spend-summary.ts
│   ├── weekly-category-totals.ts
│   └── recurring-transactions.ts
│
├── bot/                     # Telegram integration
│   └── telegram.ts          # Message listener and command routing
│
├── routing/                 # LLM agent and tool routing
│   ├── __tests__/
│   ├── agent-executor.ts    # Langchain agent with AGENTS.md + tools
│   └── tool-wrapper.ts      # Tool binding to programs
│
├── interpretation/          # Result interpretation
│   └── agent.ts             # Program result → LLM narrative
│
├── llm/                     # LLM integration
│   ├── __tests__/
│   ├── client.ts            # Langchain wrapper, provider abstraction
│   └── token-counter.ts     # Token usage tracking
│
└── scheduler/               # Job orchestration
    ├── __tests__/
    └── job-runner.ts        # Application-owned scheduler

scripts/
├── verify-monarch.ts        # Test Monarch connectivity
├── verify-db.ts             # Verify database schema
└── healthcheck.ts           # System health check

mcp/
└── tools/                   # MCP tool definitions (JSON)
    ├── budget-variance.json
    ├── daily-spend.json
    ├── weekly-category-totals.json
    └── recurring-transactions.json

tests/
├── fixtures/                # Test data and fixtures
└── integration/             # End-to-end integration tests
```

## Writing Analysis Programs

### Program Contract

Every analysis program is a module that exports an async function matching this signature:

```typescript
interface AnalysisProgram {
  run(db: Database, monarchClient: MonarchClient): Promise<AnalysisResult>;
}

interface AnalysisResult {
  success: boolean;
  timestamp: string; // ISO8601
  program: string; // e.g., "budget-variance"
  data: Record<string, any>; // Analysis output (JSON structure defined per program)
  error?: string; // Error message if success === false
}
```

### Key Constraints

- **Pure computation:** No side effects, no LLM calls, no external API calls (except reading from database and Monarch)
- **Deterministic:** Same input → same output. No randomness, no timestamps in calculations.
- **Error handling:** Return `{ success: false, error: "message" }` instead of throwing. Let the caller decide what to do.
- **Use Helpers:** Use `src/programs/helpers.ts` for common tasks like rounding, date formatting, and fetching previous results to ensure consistency across programs.
- **Performance:** Programs run on a schedule; keep execution time under 30 seconds.

### Common Program Utilities (src/programs/helpers.ts)

To ensure consistency across analysis programs, always use the following helper functions:

- `round(value: number)`: Rounds a number to 2 decimal places (cents). Use for all currency values.
- `formatDate(date: Date)`: Returns a `YYYY-MM-DD` string.
- `getDaysAgo(days: number)`: Returns a `YYYY-MM-DD` string for N days ago.
- `getMonthStart()`: Returns a `YYYY-MM-DD` string for the 1st of the current month.
- `calculateVariance(actual, target)`: Calculates percentage change/variance.
- `getPreviousAnalysisResult(db, programName, daysAgo?)`: Safely fetches and parses the most recent JSON data from a previous program run.

#### Example: Using Helpers in a Program

```typescript
import { round, getDaysAgo, getPreviousAnalysisResult } from "./helpers";

// Calculate change since yesterday
const prevData = getPreviousAnalysisResult(db, "budget-variance", 1);
if (prevData) {
  const change = round(currentTotal - prevData.summary.totalAssets);
}
```

### Example Program

```typescript
// src/programs/daily-spend-summary.ts
import { Database } from "../core/database";
import { MonarchClient } from "../core/monarch-client";
import { TransactionRepository } from "../repositories/transaction";

interface DailySpendResult {
  date: string; // YYYY-MM-DD (yesterday)
  totalSpent: number;
  byCategory: Record<string, number>;
  transactionCount: number;
  averageLast3Days: number;
}

async function run(
  db: Database,
  monarchClient: MonarchClient,
): Promise<AnalysisResult> {
  try {
    const repo = new TransactionRepository(db);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const dateStr = yesterday.toISOString().split("T")[0];

    // Query yesterday's transactions
    const transactions = await repo.query({
      startDate: dateStr,
      endDate: dateStr,
    });

    // Calculate totals by category
    const byCategory: Record<string, number> = {};
    let totalSpent = 0;
    for (const tx of transactions) {
      byCategory[tx.category] = (byCategory[tx.category] || 0) + tx.amount;
      totalSpent += tx.amount;
    }

    // Calculate 3-day average
    const last3Days = await repo.query({
      startDate: new Date(yesterday.getTime() - 3 * 86400000)
        .toISOString()
        .split("T")[0],
      endDate: dateStr,
    });
    const average3Day =
      last3Days.length > 0
        ? last3Days.reduce((sum, tx) => sum + tx.amount, 0) / 3
        : 0;

    const result: DailySpendResult = {
      date: dateStr,
      totalSpent,
      byCategory,
      transactionCount: transactions.length,
      averageLast3Days: average3Day,
    };

    return {
      success: true,
      timestamp: new Date().toISOString(),
      program: "daily-spend-summary",
      data: result,
    };
  } catch (err) {
    return {
      success: false,
      timestamp: new Date().toISOString(),
      program: "daily-spend-summary",
      data: {},
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

export { run, DailySpendResult };
```

### Testing Analysis Programs

Use fixture data (known transactions) to test programs in isolation:

```typescript
// src/programs/__tests__/daily-spend-summary.test.ts
import { createTestDatabase } from "../../core/test-utils";
import { run } from "../daily-spend-summary";

describe("daily-spend-summary", () => {
  let db: Database;

  beforeEach(async () => {
    db = createTestDatabase();
    // Load fixture data
    await db.exec(`
      INSERT INTO transactions (id, date, merchant, amount, category, account_id, account_name, synced_at)
      VALUES
        ('1', '2026-03-13', 'Whole Foods', 45.00, 'groceries', 'acc-1', 'Checking', '2026-03-15T10:00:00Z'),
        ('2', '2026-03-13', 'Spotify', 14.99, 'entertainment', 'acc-1', 'Checking', '2026-03-15T10:00:00Z'),
        ('3', '2026-03-12', 'Gas Station', 50.00, 'transport', 'acc-1', 'Checking', '2026-03-15T10:00:00Z');
    `);
  });

  it("calculates daily spending correctly", async () => {
    const result = await run(db, mockMonarchClient);

    expect(result.success).toBe(true);
    expect(result.data.totalSpent).toBe(59.99);
    expect(result.data.byCategory.groceries).toBe(45.0);
    expect(result.data.byCategory.entertainment).toBe(14.99);
  });
});
```

## Tools: Pattern and Implementation

### Tools Overview

The agent has access to tools in two categories:

1. **Analysis Program Tools:** Defined via JSON in `mcp/tools/[name].json`, bound to analysis programs in `src/programs/`
2. **Programmatic Tools:** Created directly as Langchain `StructuredTool` instances in `src/mcp/tools/[name].ts`

### Analysis Program Tools (JSON-Based)

Each analysis program needs a corresponding MCP tool definition at `mcp/tools/[name].json`:

```json
{
  "name": "daily_spend",
  "description": "Get yesterday's spending snapshot and category breakdown. Use when asked: 'What did I spend yesterday?', 'Daily breakdown?', 'Yesterday's spending?'",
  "inputSchema": {
    "type": "object",
    "properties": {},
    "required": []
  }
}
```

The `name` field must match the tool name. The `description` tells the LLM when to invoke this tool.

At runtime, the bot loads tool definitions and binds them to analysis program execution via `src/routing/tool-wrapper.ts`:

```typescript
import { Tool } from "langchain/agents";
import { run as runDailySpend } from "../programs/daily-spend-summary";

function createToolWrapper(
  toolDef: MCPToolDefinition,
  db: Database,
  monarchClient: MonarchClient,
): Tool {
  return {
    name: toolDef.name,
    description: toolDef.description,
    inputSchema: toolDef.inputSchema,
    async func(input: Record<string, any>): Promise<string> {
      const result = await runDailySpend(db, monarchClient);

      // Return narrative if available, otherwise raw JSON
      if (result.success && result.narrative) {
        return result.narrative;
      }
      return JSON.stringify(result.data, null, 2);
    },
  };
}
```

### Programmatic Tools (TypeScript-Based)

For tools that don't wrap an analysis program, create a tool directly as a Langchain `StructuredTool` in `src/mcp/tools/[name].ts`:

```typescript
import { Database } from "better-sqlite3";
import { tool } from "@langchain/core/tools";
import { z } from "zod";

export function createMyCustomTool(db: Database) {
  return tool(
    async ({ param1, param2 }) => {
      // Your tool logic here
      const result = db.prepare("SELECT ...").all();
      return JSON.stringify({ result }, null, 2);
    },
    {
      name: "my_custom_tool",
      description: "What this tool does and when to use it",
      schema: z.object({
        param1: z.string().describe("Description of param1"),
        param2: z.string().describe("Description of param2"),
      }),
    }
  );
}
```

**Key points:**
- Use `@langchain/core/tools` `tool()` function, not class-based `StructuredTool`
- Accept `Database` instance in factory function for dependency injection
- Return a Langchain `StructuredTool` (created by `tool()`)
- Use Zod schema for input validation and LLM descriptions
- Make tools async where possible
- Return JSON strings (no plain objects)

### Registering Tools at Runtime

Tools are registered in `src/routing/agent-executor.ts`:

```typescript
private loadTools(): void {
  const loadedTools: StructuredTool[] = [];

  // 1. Load JSON-based MCP tools from mcp/tools/*.json
  const toolsDir = join(process.cwd(), "mcp", "tools");
  const files = readdirSync(toolsDir).filter((f) => f.endsWith(".json"));

  for (const file of files) {
    const toolDef = JSON.parse(readFileSync(join(toolsDir, file), "utf-8"));
    const tool = createToolWrapper(toolDef, this.db, this.monarch);
    loadedTools.push(tool);
  }

  // 2. Add programmatic tools
  const queryTool = createQueryDatabaseTool(this.db);
  loadedTools.push(queryTool);

  this.tools = loadedTools;
}
```

All tools are then bound to the LLM:

```typescript
const modelWithTools = this.model.bindTools(this.tools);
const response = await modelWithTools.invoke(messages);
```

### Example: Query Database Tool

The `query_database` tool allows the LLM to run ad hoc read-only queries:

```typescript
// src/mcp/tools/run-query.ts
export function createQueryDatabaseTool(db: Database) {
  return tool(
    async ({ sql }) => {
      // Validate SQL (SELECT only, no write operations)
      validateSelectOnly(sql);

      // Execute with timeout and result limits
      const result = await withTimeout(
        Promise.resolve(db.prepare(sql).all()),
        5000 // 5 second timeout
      );

      // Enforce limits: max 1000 rows, 10MB response
      if (result.length > 1000) {
        result = result.slice(0, 1000);
      }

      return JSON.stringify(
        { result, rows: result.length },
        null,
        2
      );
    },
    {
      name: "query_database",
      description: "Run read-only SELECT queries. See SYSTEM.md for schema.",
      schema: z.object({
        sql: z.string().describe("SELECT query"),
      }),
    }
  );
}
```

**Security:** Query validation prevents:
- Write operations (INSERT, UPDATE, DELETE, DROP, CREATE, ALTER)
- PRAGMA injection (e.g., `PRAGMA query_only = OFF`)
- Resource exhaustion (5s timeout, 1000-row limit, 10MB size limit)
- Schema leakage (sanitized error messages)

## Security Guidelines

### Credentials and Secrets

- **Never** commit `.env` or credentials to git
- Store all secrets in `.env` (which is in `.gitignore`)
- Load secrets at startup; pass them to modules that need them
- Use `.env.example` to document required variables with placeholder values

### User Whitelist

- Whitelisted user IDs are stored in `.env` as a comma-separated list
- The bot checks every message against the whitelist and silently ignores unwhitelisted users
- No error message is sent to unwhitelisted users

### Session Files

- Monarch MCP sessions are persisted locally (configured in `.env`)
- Session files contain credentials and should not be committed to git
- Add session file patterns to `.gitignore`

## Testing Conventions

### Unit Tests

- Co-located with source code: `src/module/__tests__/module.test.ts`
- Use Jest as the test framework
- Fixture data in `tests/fixtures/`
- Mock external dependencies (Monarch client, Telegram API)

### Integration Tests

- Full end-to-end tests in `tests/integration/`
- Use real database and schema (created fresh per test)
- Example: transaction sync, scheduler execution, agent routing

### Running Tests

```bash
npm test                          # Run all tests
npm test -- budget-variance       # Run specific test file
npm run test:watch                # Watch mode
npm run test:coverage             # Coverage report
```

### Coverage Targets

- **Core infrastructure:** >90% (database, repositories)
- **Programs:** >85% (deterministic functions, testable)
- **Bot and routing:** >70% (more integration-heavy, harder to mock)

## How to Run the System

### Startup Order

1. **Load configuration:** Read `.env` file
2. **Initialize database:** Create schema if needed
3. **Load tool definitions:** Read `mcp/tools/*.json`
4. **Connect to Monarch:** Test MCP client
5. **Start scheduler:** Load program registry, build cron schedule
6. **Start Telegram bot:** Begin listening for messages
7. **Send startup message:** Notify group that bot is running

### Configuration

All configuration comes from `.env`:

```bash
# Monarch credentials
MONARCH_EMAIL=user@example.com
MONARCH_PASSWORD=...
MONARCH_MFA_SECRET=...

# LLM
LLM_API_KEY=sk-...
LLM_MODEL=claude-3-5-sonnet-20241022
LLM_TOKEN_CEILING=30000

# Telegram
TELEGRAM_BOT_TOKEN=...
TELEGRAM_GROUP_CHAT_ID=...
TELEGRAM_WHITELIST_USER_IDS=123456,789012

# Database
DATABASE_PATH=/path/to/financial-assistant.db

# Environment
NODE_ENV=production
LOG_LEVEL=info
```

### Running Locally

```bash
# Install dependencies
npm install

# Verify configuration
npm run verify-monarch
npm run verify-db

# Run the application
npm start
```

### Running on macOS (LaunchAgent Setup)

The application runs persistently on a Mac Mini via a LaunchAgent. This allows the bot to listen for Telegram messages and run scheduled analysis programs 24/7.

#### Initial Setup (One-Time)

1. **Create the plist file:**

   ```bash
   mkdir -p ~/Library/LaunchAgents
   cat > ~/Library/LaunchAgents/com.home.financial-assistant.plist << 'EOF'
   <?xml version="1.0" encoding="UTF-8"?>
   <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
   <plist version="1.0">
   <dict>
     <key>Label</key>
     <string>com.home.financial-assistant</string>
     <key>ProgramArguments</key>
     <array>
       <string>/usr/local/bin/node</string>
       <string>/path/to/financial-assistant/dist/index.js</string>
     </array>
     <key>WorkingDirectory</key>
     <string>/path/to/financial-assistant</string>
     <key>EnvironmentVariables</key>
     <dict>
       <key>PATH</key>
       <string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
     </dict>
     <key>RunAtLoad</key>
     <true/>
     <key>KeepAlive</key>
     <dict>
       <key>SuccessfulExit</key>
       <false/>
     </dict>
     <key>StandardOutPath</key>
     <string>/tmp/financial-assistant.log</string>
     <key>StandardErrorPath</key>
     <string>/tmp/financial-assistant-error.log</string>
     <key>Nice</key>
     <integer>10</integer>
   </dict>
   </plist>
   EOF
   ```

   **Edit the paths:**
   - Replace `/path/to/financial-assistant` with the actual repo path (e.g., `/Users/YOUR_USERNAME/Development/financial-assistant`)
   - Verify `node` path: `which node` (should be `/usr/local/bin/node` or similar)

2. **Load the agent:**

   ```bash
   launchctl load ~/Library/LaunchAgents/com.home.financial-assistant.plist
   ```

3. **Verify it's running:**
   ```bash
   launchctl list | grep financial-assistant
   # Should show: com.home.financial-assistant
   ```

#### Deploying Updates

After making code changes:

```bash
# 1. Commit and push changes
git add .
git commit -m "..."
git push

# 2. On the Mac, pull latest
cd /path/to/financial-assistant
git pull

# 3. Rebuild TypeScript
npm run build

# 4. Restart the service
launchctl unload ~/Library/LaunchAgents/com.home.financial-assistant.plist
launchctl load ~/Library/LaunchAgents/com.home.financial-assistant.plist

# Or (shorter):
launchctl stop com.home.financial-assistant
launchctl start com.home.financial-assistant
```

The service will restart and pick up the new code.

#### Troubleshooting

**Check if service is running:**

```bash
launchctl list | grep financial-assistant
```

**View logs:**

```bash
tail -f /tmp/financial-assistant.log
tail -f /tmp/financial-assistant-error.log
```

**Manually start the app (for testing):**

```bash
cd /path/to/financial-assistant
npm start
```

**Disable the service (without unloading):**

```bash
launchctl unload ~/Library/LaunchAgents/com.home.financial-assistant.plist
```

**Re-enable the service:**

```bash
launchctl load ~/Library/LaunchAgents/com.home.financial-assistant.plist
```

## Coding Conventions

### File and Naming

- Filenames: kebab-case (`transaction-repository.ts`)
- Classes: PascalCase (`TransactionRepository`)
- Functions: camelCase (`calculateVariance`)
- Constants: UPPER_SNAKE_CASE (`DATABASE_PATH`)
- Interfaces: PascalCase (no `I` prefix required)

### Types and Interfaces

**Never use `any`.** It defeats TypeScript's type safety. Instead:

```typescript
// ❌ BAD: Defeats type safety
const result: any = await someCall();
const name = result.user.name; // No type checking!

// ✅ GOOD: Define the structure
interface UserResponse {
  user: {
    id: string;
    name: string;
  };
}
const result: UserResponse = await someCall();
const name = result.user.name; // Type-safe

// ✅ GOOD: When calling external APIs, assert specific types
const data = db.prepare("SELECT * FROM transactions").all() as DBTransaction[];
// or
const budgets = Array.isArray(response) ? response : [];
const typedBudgets = budgets as MonarchBudget[];
```

**Types for common patterns:**

```typescript
// Define all data types explicitly
interface Account {
  id: string;
  name: string;
  balance: Money;
}

type Money = {
  amount: number;
  currency: "USD" | "EUR" | "GBP";
};

// Time representation (always strings for consistency with DB)
type DateTime = string; // ISO8601: "2026-03-15T14:30:00Z"
type Date = string; // YYYY-MM-DD: "2026-03-15"

// Database query results
interface DBTransaction {
  id: string;
  date: string;
  merchant: string;
  amount: number;
  category: string;
}

// Aggregated results
interface DBTransactionAggregate {
  category: string;
  total: number;
  count: number;
}

// External API responses (in src/types/monarch.ts)
interface MonarchBudget {
  id: string;
  category?: { id: string; name: string };
  limitAmount: number;
}
```

**If you need to handle unknown structures temporarily:**

```typescript
// Temporary union type while documenting actual structure
const response: { total?: number; count?: number } | undefined = db
  .prepare("...")
  .get() as { total?: number; count?: number } | undefined;

if (response?.count && response.count > 0) {
  const average = response.total / response.count;
}
```

**Rule of thumb:** If you're typing something as `any`, you either:

1. Haven't defined the proper interface yet — stop and create it
2. Are handling unknown runtime data — use a union type or discriminated union instead
3. Are interfacing with an untyped library — wrap it in a typed module or define types in `src/types/`

### Error Handling

- At boundaries (external APIs, Monarch): catch and log, throw ApplicationError
- Within components: let errors propagate; test will catch them
- In programs: return `{ success: false, error: "..." }`

```typescript
// Good: handle at boundary
try {
  const result = await externalService.call();
  return result;
} catch (err) {
  logger.error("Service call failed", { error: err.message });
  throw new ApplicationError("Failed to fetch data", { cause: err });
}

// Within function: trust contract
function calculateMetric(data: Data): number {
  return data.values.reduce((a, b) => a + b, 0); // No defensive check needed
}
```

### Comments

- No redundant comments
- Comments explain _why_, not _what_
- Especially for non-obvious logic

```typescript
// Good: explains reasoning
// Pace-to-limit: if today is day 14 of 31 and we've spent $200 of a $500 budget,
// we're on pace to spend $714 for the month. Flag this early.
const paceToLimit = dailyBudget / (monthLength / daysElapsed);

// Avoid: restates code
// Add amount to total
total += amount;
```

### Async/Await

Always use `async/await`, never `.then()` chains:

```typescript
// Good
async function fetchAndProcess() {
  const data = await fetchData();
  const result = await processData(data);
  return result;
}

// Avoid
function fetchAndProcess() {
  return fetchData().then((data) => processData(data));
}
```

## Logging

Use structured logging (JSON format) with context:

```typescript
logger.info("Program started", {
  program: "budget-variance",
  timestamp: new Date().toISOString(),
});
logger.debug("Query executed", { rows: 145, duration: 23 });
logger.error("Program failed", {
  program: "budget-variance",
  error: err.message,
});
```

## Common Patterns

### Database Access: Always Use DatabaseManager Singleton

Never instantiate a new Database. Always use the singleton:

```typescript
import { DatabaseManager } from "../core/database";

// Always do this:
const db = DatabaseManager.getInstance();

// Never do this:
// const db = new Database('...');
```

The singleton ensures a single connection is reused across the app and the schema is initialized once.

### Service Constructor Pattern: Dependencies Then Optional DB

Services accept dependencies first, then optional database as the last parameter:

```typescript
// Good: dependency first, optional db
export class MyService {
  constructor(dependency: SomeDependency, db?: Database) {
    this.db = db || DatabaseManager.getInstance();
  }
}

// Usage:
const service = new MyService(monarch); // Uses singleton DB
const service = new MyService(monarch, testDB); // Injects test DB
```

This pattern (also used by `SyncService`) enables testing with a test database while defaulting to the singleton in production.

### Database Transactions for Grouped Writes

Use `db.transaction(fn)` to batch multiple writes atomically. This is especially important when updating related tables:

```typescript
// Good: both operations succeed or both fail together
this.db.transaction(() => {
  this.db.prepare(`INSERT INTO analysis_results (...) VALUES (...)`).run(...);
  this.db.prepare(`UPDATE program_registry SET last_run_at = ... WHERE name = ?`).run(...);
})();

// Also good: wrap in db.transaction() for reusability
const updateResults = this.db.transaction((data) => {
  for (const item of data) {
    this.db.prepare(`INSERT INTO ...`).run(...);
  }
});
updateResults(arrayOfItems);
```

### Import Paths: Depend on File Location

- **Modules in `src/`:** Import relatively, e.g., `import { Db } from '../core/database'`
- **Scripts in `scripts/` (root level):** Import with `../src/`, e.g., `import { Db } from '../src/core/database'`

This matters because `scripts/` are at the root level, not under `src/`. When compiled to `dist/scripts/`, the relative paths must account for this.

### CLI Script Template

CLI scripts follow a consistent pattern:

```typescript
import "dotenv/config"; // Load .env
import { DatabaseManager } from "../src/core/database";
import pino from "pino";

const logger = pino();

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length < 1) {
    console.error("Usage: script-name <arg>");
    process.exit(1);
  }

  try {
    const db = DatabaseManager.getInstance();
    // ... do work
    db.close();
  } catch (error) {
    logger.error(error, "Operation failed");
    console.error(
      `✗ Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

main();
```

Key points:

- Import `dotenv/config` first to load environment variables
- Use `process.argv.slice(2)` to get command-line args
- Close database before exiting
- Always call `process.exit()` with code 0 (success) or 1 (error)

### Checking Token Ceiling Before LLM Calls

Services that invoke the LLM must respect the daily token ceiling:

```typescript
const ceiling = parseInt(process.env.LLM_TOKEN_CEILING || "30000");
const dailyUsage = this.db
  .prepare("SELECT tokens_used FROM daily_token_usage WHERE date = ?")
  .get(today) as { tokens_used: number } | undefined;

const tokensUsed = dailyUsage?.tokens_used || 0;

if (tokensUsed >= ceiling) {
  logger.warn(
    { tokens: tokensUsed, ceiling },
    "Ceiling reached, skipping LLM call",
  );
  return; // Skip gracefully, don't throw
}
```

Then after invoking the LLM, record tokens:

```typescript
const response = await model.invoke([...]);
const tokenCount = response.response_metadata?.token_usage?.output_tokens || 0;

this.db.prepare(`INSERT INTO daily_token_usage (date, tokens_used) VALUES (?, ?)
  ON CONFLICT(date) DO UPDATE SET tokens_used = tokens_used + excluded.tokens_used`
).run(today, tokenCount);
```

### Checking Pause State Before Executing Programs

Before running a scheduled program, always check if the bot is paused:

```typescript
const paused = this.db
  .prepare("SELECT value FROM bot_state WHERE key = 'paused'")
  .get() as { value: string } | undefined;

if (paused?.value === "true") {
  logger.info({ program: name }, "Program skipped (bot paused)");
  return;
}
```

### Storing Complex Data as JSON in SQLite

SQLite's JSON type is stored as a string. Always stringify when inserting, parse when reading:

```typescript
// Insert: stringify
this.db
  .prepare(`INSERT INTO analysis_results (data) VALUES (?)`)
  .run(JSON.stringify(complexObject));

// Read: parse
const row = this.db
  .prepare(`SELECT data FROM analysis_results WHERE id = ?`)
  .get(id) as any;
const data = JSON.parse(row.data);
```

### Dynamic Module Loading for Programs

Programs are loaded at runtime using dynamic `import()`. This allows registering programs without recompiling:

```typescript
const mod = (await import(resolve(scriptPath))) as {
  run(db: Database, monarch: MonarchClient): Promise<ProgramResult>;
};

const result = await mod.run(this.db, this.monarch);
```

Use `resolve()` from the `path` module to convert relative paths to absolute paths.

### Graceful Error Handling in Services

Services should catch errors, log them, and NOT throw. This allows the application to continue if one operation fails:

```typescript
// Good: catch, log, continue
async interpret(...) {
  try {
    const response = await this.model.invoke([...]);
    // ... update database
  } catch (error) {
    logger.error({ program }, 'Interpretation failed (continuing)');
    // Do not throw; narrative remains null
  }
}

// Not ideal: throwing breaks the application
try {
  await interpret(...);
} catch (error) {
  throw error; // Application crashes
}
```

### Langchain Message Types

When invoking a Langchain LLM model, use message objects from `@langchain/core/messages`:

```typescript
import { ChatAnthropic } from "@langchain/anthropic";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";

const model = new ChatAnthropic({ modelName: "claude-3-5-sonnet-20241022" });
const response = await model.invoke([
  new SystemMessage("You are a financial assistant..."),
  new HumanMessage("What was my spending yesterday?"),
]);

// Response includes usage metadata:
const tokens = response.response_metadata?.token_usage?.output_tokens;
const content = response.content; // String
```

### Service Initialization Order (Main Entry Point)

The main `src/index.ts` follows a strict initialization order. This ensures all dependencies are ready before services start:

```typescript
async function main(): Promise<void> {
  // 1. Validate environment variables (fail fast)
  const requiredEnv = ['MONARCH_EMAIL', 'TELEGRAM_BOT_TOKEN', ...];
  for (const envVar of requiredEnv) {
    if (!process.env[envVar]) {
      logger.error(`Missing required environment variable: ${envVar}`);
      process.exit(1);
    }
  }

  try {
    // 2. Initialize database (singleton)
    const db = DatabaseManager.getInstance();

    // 3. Initialize external services (Monarch, LLM, etc.)
    const monarch = new MonarchClient({...});
    await monarch.initialize();

    // 4. Initialize agent/service layer (interpretation)
    const interpreter = new InterpretationAgent(db);

    // 5. Initialize job runner (scheduler)
    const jobRunner = new JobRunner(monarch, interpreter, db);

    // 6. Initialize bot/listener (Telegram)
    const bot = new TelegramBotService(token, chatId, whitelist, db);

    // 7. Start services
    await jobRunner.start();
    await bot.sendStartupMessage();

    // 8. Handle graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info({ signal }, 'Shutdown signal received');
      await bot.sendShutdownMessage();
      jobRunner.stop();
      bot.stop();
      DatabaseManager.close();
      process.exit(0);
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    // 9. Global error handlers
    process.on('uncaughtException', (error) => {
      logger.error(error, 'Uncaught exception');
      process.exit(1);
    });
  } catch (error) {
    logger.error(error, 'Fatal error during startup');
    process.exit(1);
  }
}

main();
```

**Key points:**

- Validate environment variables before any initialization
- Initialize dependencies in dependency order (DB → external services → agents → listeners)
- Start services only after all initialization is complete
- Set up signal handlers for graceful shutdown
- Always call `process.exit()` with appropriate code (0 = success, 1 = error)

### Telegram Message Handling Pattern

Telegram message handlers follow this pattern:

```typescript
private async handleMessage(msg: TelegramBot.Message): Promise<void> {
  const userId = msg.from?.id.toString();
  const chatId = msg.chat.id;
  const text = msg.text || '';

  // 1. Check authorization (whitelist, admin, etc.)
  if (!userId || !this.whitelistUserIds.has(userId)) {
    logger.debug({ userId }, 'Message ignored (unauthorized)');
    return;  // Silently ignore
  }

  logger.info({ userId, text: text.substring(0, 50) }, 'Message received');

  try {
    // 2. Route based on message type
    if (text.startsWith('/')) {
      await this.routeCommand(text, chatId, userId);
    } else {
      await this.handleNaturalLanguage(text, chatId, userId);
    }
  } catch (error) {
    // 3. Always send error response to user
    logger.error({ userId, error: error.message }, 'Message handling failed');
    await this.bot.sendMessage(chatId, '❌ An error occurred processing your message');
  }
}
```

**Key points:**

- Check authorization first; silently ignore unauthorized users (no error message)
- Log message receipt with user ID and truncated text
- Wrap all logic in try/catch
- Always send a response to the user (either result or error message)

### Telegram Command Routing Pattern

Command handlers are dispatched via switch statement:

```typescript
private async routeCommand(command: string, chatId: number, userId: string): Promise<void> {
  try {
    switch (command.toLowerCase()) {
      case '/pause':
        await this.handlePause(chatId);
        break;
      case '/resume':
        await this.handleResume(chatId);
        break;
      case '/programs':
        await this.handlePrograms(chatId);
        break;
      default:
        await this.bot.sendMessage(chatId, `❓ Unknown command: ${command}`);
    }
  } catch (error) {
    logger.error({ command, error: error.message }, 'Command handler failed');
    await this.bot.sendMessage(chatId, `❌ Failed to execute ${command}`);
  }
}
```

Each handler updates database state, queries data, and sends a response:

```typescript
private async handlePause(chatId: number): Promise<void> {
  // 1. Update database state
  this.db.prepare(`INSERT INTO bot_state (key, value) VALUES ('paused', 'true')
    ON CONFLICT(key) DO UPDATE SET value = 'true'`).run();

  // 2. Log the action
  logger.info('Bot paused');

  // 3. Send confirmation to user
  await this.bot.sendMessage(chatId, '⏸️ Bot paused. Use /resume to restart.');
}
```

### Graceful Shutdown Pattern

Always register signal handlers and perform cleanup:

```typescript
const shutdown = async (signal: string) => {
  logger.info({ signal }, "Shutdown signal received");

  // 1. Notify users
  await bot.sendShutdownMessage();

  // 2. Stop services
  jobRunner.stop();
  bot.stop();

  // 3. Close database connection
  DatabaseManager.close();

  // 4. Exit with success code
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
```

This ensures:

- Users are notified before the bot goes down
- All services are cleanly stopped
- Database connections are properly closed
- Process exits cleanly (exit code 0)

## Interface-First Design

Before implementing a module:

1. Define the interface (contract)
2. Define the data types
3. Implement the interface
4. Test against the interface

```typescript
// 1. Define the contract
interface TransactionRepository {
  query(q: TransactionQuery): Promise<Transaction[]>;
  insert(t: Transaction): Promise<void>;
}

// 2. Define types
interface TransactionQuery {
  startDate: string;
  endDate: string;
  category?: string;
}

// 3. Implement
class SQLiteTransactionRepository implements TransactionRepository {
  // ...
}

// 4. Test
expect(repo).toHaveProperty("query");
expect(repo).toHaveProperty("insert");
```

## Extending the System

### Adding a New Analysis Program (with MCP Tool)

1. Write the program in `src/programs/[name].ts` (must match the contract)
2. Write unit tests in `src/programs/__tests__/[name].test.ts`
3. Create MCP tool definition at `mcp/tools/[name].json`
4. Register the program: `npm run register-program -- ...`
5. Update AGENTS.md if needed (add to tool list)

### Adding a Programmatic Tool (Direct Implementation)

For tools that don't wrap an analysis program (like `query_database`):

1. Create the tool file at `src/mcp/tools/[name].ts`
2. Export a factory function: `export function create[Name]Tool(db: Database)`
3. Return a Langchain `StructuredTool` created via `tool()`
4. Register it in `src/routing/agent-executor.ts::loadTools()`
5. Add Zod schema for input validation
6. Add comprehensive error handling and limits (timeout, result size, etc.)
7. Document usage in AGENTS.md and SYSTEM.md
8. Write unit tests in `src/mcp/tools/__tests__/[name].test.ts`

**Example:**

```typescript
// src/mcp/tools/my-tool.ts
export function createMyTool(db: Database) {
  return tool(
    async ({ param }) => { /* logic */ },
    {
      name: "my_tool",
      description: "...",
      schema: z.object({ param: z.string() }),
    }
  );
}

// src/routing/agent-executor.ts
private loadTools(): void {
  const loadedTools: StructuredTool[] = [];
  // ... load JSON tools ...
  const myTool = createMyTool(this.db);
  loadedTools.push(myTool);
  this.tools = loadedTools;
}
```

### Adding a New MCP Tool (Legacy JSON-Based)

For simple analysis programs only:

1. Write the tool definition at `mcp/tools/[name].json`
2. Bind it at startup in `src/routing/tool-wrapper.ts`
3. Update AGENTS.md with description and usage guidelines
4. Write unit tests for the tool binding

### Modifying the Database Schema

1. Edit `src/core/schema.ts`
2. Add a migration function
3. Ensure migrations are idempotent (safe to run multiple times)
4. Test with `npm run verify-db`

## Useful Commands

```bash
# Development
npm start                        # Run application
npm run dev                      # Run with nodemon (auto-restart)
npm test                         # Run tests
npm run test:watch               # Watch mode
npm run test:coverage            # Coverage report

# Verification
npm run verify-monarch           # Test Monarch connectivity
npm run verify-db                # Test database
npm run healthcheck              # Full system check

# Program management
npm run register-program -- ...  # Register a new program
npm run list-programs            # Show all programs
npm run run-program <name>       # Manually trigger a program

# Cleanup
npm run clean                    # Remove build artifacts
npm run reset-db                 # Reset database (development only)
```

## References

- **AGENTS.md** — LLM system prompt (role, tools, constraints)
- **SYSTEM.md** — Runtime context (push/pull modes, pause state)
- **specs/architecture-design.md** — Detailed design, LLM interaction model
- **specs/analysis-programs-design.md** — Program specifications
- **specs/data-design.md** — Database schema
