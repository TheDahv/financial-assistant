# Architecture Design

## Job Runner and Scheduler Design

The application owns a long-running scheduler service. This is not cron; it's an application-managed job queue with state, retries, and failure handling.

### Architecture

```
┌─────────────────────────────────────────────────────────┐
│         Job Runner (long-running service)              │
│  • Reads program registry at startup                   │
│  • Maintains in-memory schedule                        │
│  • Wakes on cron tick                                  │
│  • Executes program → stores result → triggers agent  │
│  • Handles retries and failures                        │
└─────────────────────────────────────────────────────────┘
        ↓                           ↓
┌──────────────────┐    ┌──────────────────────────┐
│ Program Registry │    │  Analysis Program        │
│ (database)       │    │  Pure computation        │
│ - name           │    │  Returns JSON result     │
│ - cron_schedule  │    │  No side effects         │
│ - enabled        │    │  Stores to: success,     │
│ - last_run_at    │    │  timestamp, data, error  │
│ - last_status    │    │                          │
└──────────────────┘    └──────────────────────────┘
        ↓
┌──────────────────────────────────────────────────┐
│  Interpretation Agent                            │
│  Triggered on program success                   │
│  • Load AGENTS.md (system prompt)               │
│  • Call LLM to produce narrative                │
│  • Store narrative to analysis_results          │
│  • Count tokens against daily ceiling           │
└──────────────────────────────────────────────────┘
        ↓
┌──────────────────────────────────────────────────┐
│  Push Notification (optional)                    │
│  If program result is scheduled for push        │
│  • Check pause state                            │
│  • Fetch narrative from analysis_results        │
│  • Send to Telegram group                       │
└──────────────────────────────────────────────────┘
```

### Startup Phase

1. **Connect to database** — verify schema is initialized
2. **Load program registry** — read all enabled programs and their cron expressions
3. **Build in-memory schedule** — create scheduler with all registered programs
4. **Recover missed runs** — if service was down, check `last_run_at` for each program:
   - If `last_run_at < now - (2 * cron interval)`, it was missed
   - Decide: run immediately (for catch-up) or skip (for time-sensitive analyses like daily spend)
   - Log the decision
5. **Start scheduler** — begin event loop, tick on cron boundaries

### Execution Cycle

On each cron tick for a program:

```
1. Check if program is enabled and not already running
2. Check if pause state is active (bot_state.paused = true)
   → If paused: skip this run, don't reschedule until resumed
3. Execute the program:
   • Create program_run_id (UUID for idempotency)
   • Call program.run(db, monarchClient)
   • Measure duration, capture output
4. Store result to analysis_results:
   • program_name, program_run_id, ran_at, data, success, error
   • Set narrative = NULL initially
5. Update program_registry:
   • last_run_at = now
   • last_status = success | error
   • last_error = error message (if failed)
6. If success: trigger interpretation agent
   → Pass: program_name, program_run_id, analysis_result row
   → Agent loads AGENTS.md, invokes LLM, updates narrative
7. If result should trigger push notification:
   → Check pause state and token ceiling
   → Fetch narrative from analysis_results
   → Send to Telegram group
8. Log execution: duration, status, tokens (if interpretation ran)
```

### Failure Handling

**Program fails:**

- Store error to analysis_results
- Update last_status and last_error in registry
- Do NOT retry automatically (program failures are usually data issues, not transient)
- Log the error with full traceback
- Do NOT trigger interpretation agent

**Interpretation agent fails:**

- Log the error
- Store to analysis_results: `{ success: true, narrative: null, error: "Interpretation failed: ..." }`
- This allows push notifications to be attempted without the narrative (fallback to raw data)
- Do NOT fail the entire program run

**Monarch call fails:**

- If during analysis program execution: program catches and returns `{ success: false, error: "..." }`
- If during interpretation (loading live data): interpretation agent catches, stores error, continues
- The system is resilient to Monarch API downtime

### Scheduling Strategy

Programs run on their configured cron schedule. Key programs and suggested schedules:

| Program                | Default Schedule                  | Rationale                       |
| ---------------------- | --------------------------------- | ------------------------------- |
| budget-variance        | `0 9 * * *` (9am)                 | Morning check-in time           |
| daily-spend-summary    | `30 8 * * *` (8:30am)             | Before push notification (9am)  |
| weekly-category-totals | `30 18 * * 0` (Sun 6:30pm)        | Before weekly review push (7pm) |
| recurring-transactions | `0 11 1 * *` (1st of month, 11am) | After monthly trends            |
| question-log-analyzer  | `0 17 * * 0` (Sun 5pm)            | Before weekly summary           |

All times are in the user's configured timezone.

### State Recovery

The job runner is designed to restart cleanly:

- Pause state is stored in `bot_state`, not in memory
- Last run times are in `program_registry`, not in memory
- If the service crashes and restarts:
  - It reads the registry and resumes at the next cron tick
  - Missed runs are detected via `last_run_at`
  - No requests are lost (Telegram messages queue on the server)

### Interaction with Pause State

The bot can pause the scheduler via `/pause` command:

1. User sends `/pause` to Telegram
2. Bot writes `bot_state: { key: 'paused', value: 'true' }`
3. Scheduler checks pause state before each program run
4. While paused: all scheduled programs skip, push notifications are not sent
5. User sends `/resume`
6. Bot clears pause state, scheduler resumes at next cron tick

Pause state persists across restarts (it's in the database).

---

## Design Principles

All code in this project uses TypeScript and the npm ecosystem and follows these principles, enforced before implementation:

### 1. Interface-First Design

**Before writing any code, define the contract.**

Every module, function, and class has a clearly defined interface:

```typescript
// Define behavior first
interface TransactionQuery {
  startDate: string; // YYYY-MM-DD
  endDate: string;
  category?: string;
  minAmount?: number;
}

interface TransactionResult {
  id: string;
  date: string;
  merchant: string;
  amount: number;
  category: string;
}

interface TransactionRepository {
  query(q: TransactionQuery): Promise<TransactionResult[]>;
  insert(t: TransactionResult): Promise<void>;
  prune(olderThanDays: number): Promise<number>;
}

// Only then, implement the interface
class SQLiteTransactionRepository implements TransactionRepository {
  // Implementation here
}
```

**Benefits:**

- LLM can understand component boundaries by reading interfaces, not implementations
- Easy to test: mock implementations against interface
- Easy to refactor: change implementation without changing contracts
- Self-documenting code

### 2. Data Contracts

Every piece of data crossing component boundaries has a TypeScript interface.

These interfaces map directly to the data-design.md schema:

```typescript
// From data-design.md → TypeScript type
interface Transaction {
  id: string;
  date: string; // YYYY-MM-DD
  merchant: string;
  amount: number;
  category: string;
  account_id: string;
  account_name: string;
  notes?: string;
}

// Programs return this
interface AnalysisResult {
  success: boolean;
  timestamp: string; // ISO8601
  program: string;
  data: Record<string, any>;
  error?: string;
}

// MCP Tool definition
interface MCPToolDefinition {
  name: string; // e.g., "budget_variance"
  description: string; // Why/when to invoke this tool
  inputSchema: Record<string, any>; // JSON schema for inputs (usually empty for simple tools)
}

// Tool execution context
interface ToolInvocation {
  tool_name: string;
  input: Record<string, any>;
  analysis_program_result: AnalysisResult;
}
```

No implicit contracts. No "pass around any". Every data shape is explicit.

### 3. Component Boundaries

Clear separation of concerns:

```
┌─────────────────────────────────────────────────────────┐
│                    Telegram Bot                          │
│  Routes messages via node-telegram-bot-api            │
│  - Slash commands → Direct tool invocation             │
│  - Natural language → Langchain agent executor         │
└─────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────┐
│         Langchain Agent Executor                        │
│  Loads: AGENTS.md (system prompt)                      │
│  Loads: MCP tool definitions                           │
│  LLM decides: tool invocation vs ad hoc answer         │
└─────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────┐
│      Analysis Programs & Job Runner                    │
│  Execute on schedule → Return JSON → Store to DB      │
│  Interpretation agent adds narrative (atomic LLM call) │
└─────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────┐
│    Database & Repository Layer                         │
│  SQLite schema operations, queries, caching            │
│  Stores: programs, results, question log, conversation │
└─────────────────────────────────────────────────────────┘
                           ↓
┌─────────────────────────────────────────────────────────┐
│     Monarch Money MCP Client                           │
│  Call Monarch tools → Return typed data               │
└─────────────────────────────────────────────────────────┘
```

Each layer communicates through defined interfaces (TypeScript types).

### 4. LLM Interaction Model

**The system uses a tool-driven agent model.** The LLM receives AGENTS.md as system prompt and a list of available MCP tools. The LLM decides whether to invoke a tool or answer ad hoc. Conversation history is loaded per-request; there is no persistent session.

#### Flow: User Sends Message to Telegram

```
User message
    ↓
Telegram Bot (always-on)
    ↓
Log to question_log table
    ↓
Load context:
  - AGENTS.md (system prompt)
  - MCP tool definitions
  - Rolling conversation_history (20 most recent messages for this user from database)
    ↓
Create langchain agent executor:
  - system_prompt: AGENTS.md
  - tools: [budget_variance, daily_spend, net_worth, recurring_charges, ...]
  - model: Claude (via langchain/anthropic)
    ↓
Agent processes query:
  → LLM reads AGENTS.md, sees tools
  → LLM decides: invoke tool or answer ad hoc?
    ↓
If tool invoked:
  → Execute tool (runs analysis program)
  → Return result to LLM in tool_result slot
  → LLM reads result, provides final answer
  → Store conversation to conversation_history
  → Send response to Telegram
    ↓
If ad hoc (no tool):
  → LLM generates answer directly
  → May call Monarch MCP for live data
  → Store conversation to conversation_history
  → Send response to Telegram
    ↓
Count tokens against daily ceiling. If ceiling hit:
  → Write llm_paused_until to bot_state
  → Send notification to Telegram
  → Decline future LLM calls for the day
```

**Key design points:**

1. **AGENTS.md is the system prompt** — loaded at startup, included in every LLM call
   - Establishes assistant role, constraints, and guidelines
   - Describes when to use each tool vs. when to answer ad hoc
   - Defines response style (reference numbers, be practical)

2. **Tool definitions are MCP contracts**
   - Each tool has: name, description, inputSchema
   - Description tells LLM when to invoke (e.g., "use when asked about budget")
   - LLM decides tool invocation based on query and description

3. **Langchain handles agent orchestration**
   - Single atomic LLM call with tools
   - Langchain invokes tools, passes results back to LLM
   - LLM generates final answer
   - Token counting done after complete orchestration

4. **No persistent session**
   - Each message triggers fresh agent executor invocation
   - Conversation history loaded from database per request: query `conversation_history` table for this user's 20 most recent messages (ordered by timestamp DESC)
   - Conversation messages are stored back to the table after LLM responds
   - Restarts don't break ongoing conversations (history persists in database)

#### Flow: Scheduled Push Notification

```
Scheduler tick (e.g., daily_spend_summary runs at 8:30am)
    ↓
Program executes → returns JSON result
    ↓
Store to analysis_results (narrative = NULL)
    ↓
Interpretation Agent triggered:
  1. Load AGENTS.md (system prompt)
  2. Fetch analysis_results row (with program output JSON)
  3. Check daily token ceiling
  4. Create minimal langchain agent (no tools)
  5. Call LLM: system_prompt=AGENTS.md + "Interpret this result as 3-6 line narrative: [JSON]"
  6. LLM returns narrative
  7. Store narrative back to analysis_results row
  8. Record tokens consumed
    ↓
If this program is scheduled for push:
  1. Check bot pause state
  2. Fetch narrative from analysis_results
  3. Send to Telegram group
  4. Log push event
```

**Key design points:**

1. **Interpretation is lightweight** — uses AGENTS.md context without tool invocation
   - Program produces raw JSON (fast, no LLM)
   - Interpretation adds narrative (atomic LLM call, no tools)
   - If ceiling hit: result stored but narrative = null
   - Push still sent (with data or placeholder)

2. **Reuses AGENTS.md** — same system prompt as user-facing agent
   - Ensures consistent interpretation style
   - Single source of truth for LLM behavior

3. **Push notifications are cached**
   - Narrative computed once and stored
   - Multiple push attempts reuse same narrative

#### Flow: Weekly Question Log Analysis

```
Scheduler tick (Sunday 5pm, before weekly review)
    ↓
Question Log Analyzer triggered:
  1. Query question_log: last 7 days
  2. Load all questions (text + metadata)
  3. Call LLM: "Group these questions by semantic similarity, identify patterns (3+ occurrences)"
  4. LLM returns: clusters + pattern summaries
  5. For each pattern: generate spec suggestion
  6. Save suggestions to pending_specs table
  7. Send notification to Telegram: "/specs to review new suggestions"
  8. Record tokens consumed
```

**Key design points:**

1. **Questions drive spec creation**
   - Patterns in questions trigger suggestions for new analyses
   - Suggestions are vetted before becoming programs

2. **This is an optional extension**
   - Can be disabled if token budget is tight
   - Runs on a schedule, not on demand

#### LLM Call Categories and Token Budgets

All calls go through the same token ceiling. Suggested allocation (example):

| Category          | Frequency              | Est. Tokens | Notes                      |
| ----------------- | ---------------------- | ----------- | -------------------------- |
| Tool invocation   | Per user message       | 200–500     | LLM decides tool or ad hoc |
| Query answering   | Per matched tool       | 500–2000    | Varies by tool complexity  |
| Interpretation    | Per scheduled program  | 300–800     | 6 programs/day typical     |
| Ad hoc answers    | Per unmatched question | 1000–5000   | Variable, may be async     |
| Question analysis | Once per week          | 2000–5000   | Bulk processing            |
| Spec authorship   | Per new spec           | 1000–3000   | Infrequent                 |

A reasonable daily ceiling: **30,000 tokens**. Covers ~10 user interactions + 6 scheduled programs + buffer.

---

### 6. Component Reuse

Shared utilities extracted into modules:

```
src/
  core/
    database.ts          # SQLite connection, schema migrations
    monarch-client.ts    # MCP server calls, type definitions

  repositories/
    transaction.ts       # TransactionRepository interface + impl
    account.ts
    analysis-result.ts

  programs/
    budget-variance.ts
    daily-spend-summary.ts
    weekly-category-totals.ts
    recurring-transactions.ts
    // Each is: async function run(db: Database, monarchClient) → AnalysisResult

  bot/
    telegram.ts          # Message listener, command routing

  routing/
    agent-executor.ts    # Langchain agent executor with AGENTS.md + MCP tools
    tool-wrapper.ts      # Tool binding to analysis programs

  llm/
    client.ts            # Wrapper around langchain for provider abstraction
    token-counter.ts

  interpretation/
    agent.ts             # Take program result → invoke LLM → store narrative
```

Every module exports interfaces (contracts) and implementations.

### 7. Error Handling & Resilience

**At component boundaries:** Always handle, log, and propagate meaningful errors.
**Within components:** Trust internal operations (don't add defensive checks for things that can't happen).
**In programs:** Return `{ success: false, error: "message" }` — let caller decide what to do.

```typescript
// Good: handle at boundary
async function runAnalysisProgram(
  program: AnalysisProgram,
): Promise<AnalysisResult> {
  try {
    const result = await program.run(db, monarchClient);
    await analysisRepository.save(result);
    return result;
  } catch (err) {
    logger.error(`Program ${program.name} failed:`, err);
    return {
      success: false,
      timestamp: new Date().toISOString(),
      program: program.name,
      data: {},
      error: err.message,
    };
  }
}

// Bad: defensive checks inside program
function calculateBudgetVariance(
  transactions: Transaction[],
): BudgetVarianceResult {
  if (!transactions || transactions.length === 0) {
    // This can't happen if caller is correct. Trust the contract.
  }
}
```

### 8. Determinism & Testability

**Analysis programs must be pure functions:**

- Input: database and Monarch data
- Output: structured JSON
- No side effects, no network calls (except to Monarch for data)
- No LLM calls

**Enable testing with fixture data:**

```typescript
// Test fixture: known transaction data
const fixtureDB = createTestDatabase();
fixtureDB.loadFixtures('transactions', [
  { id: '1', date: '2026-03-14', merchant: 'Whole Foods', amount: 45, category: 'Groceries', ... },
  { id: '2', date: '2026-03-14', merchant: 'Spotify', amount: 14.99, category: 'Entertainment', ... },
]);

// Run program against fixture
const result = await budgetVariance.run(fixtureDB, mockMonarchClient);

// Assert result structure and values
expect(result.success).toBe(true);
expect(result.data.categories).toHaveLength(2);
expect(result.data.summary.totalSpent).toBe(59.99);
```

---

## Coding Conventions

### File and Naming

- Filenames: kebab-case (`transaction-repository.ts`)
- Classes: PascalCase (`TransactionRepository`)
- Functions: camelCase (`calculateVariance`)
- Constants: UPPER_SNAKE_CASE (`DATABASE_PATH`)
- Interfaces: PascalCase, prefixed with `I` optional but not required (`TransactionQuery` not `ITransactionQuery`)

### Types and Interfaces

```typescript
// Define all data types. No `any` without explanation.
interface Account {
  id: string;
  name: string;
  type: AccountType;
  balance: Money;
  currency: Currency;
  lastSynced: DateTime;
}

type AccountType = "checking" | "savings" | "credit_card" | "investment";
type Currency = "USD" | "EUR" | "GBP";

// Represent time consistently
type DateTime = string; // ISO8601
type Date = string; // YYYY-MM-DD

// Represent money explicitly
interface Money {
  amount: number;
  currency: Currency;
}
```

### Async/Await

All async operations use `async/await`, not Promises/`.then()`.

```typescript
// Good
async function fetchAndProcess() {
  const data = await fetchData();
  const result = await processData(data);
  return result;
}

// Avoid
function fetchAndProcess() {
  return fetchData()
    .then((data) => processData(data))
    .then((result) => result);
}
```

### Error Handling

```typescript
// At boundaries: catch and log
try {
  const result = await externalService.call();
  return result;
} catch (err) {
  logger.error("Service call failed:", { error: err.message, context: "..." });
  throw new ApplicationError("Failed to fetch data", { cause: err });
}

// In pure functions: let errors propagate
function calculateMetric(data: Data): number {
  // No try/catch here. If data is invalid, we want to know via test failure.
  return data.values.reduce((a, b) => a + b, 0);
}
```

### Testing

- Unit tests: `.test.ts` files co-located with source
- Integration tests: `tests/integration/` directory
- Fixtures: `tests/fixtures/` for test data

```typescript
// __tests__/budget-variance.test.ts
describe("budget-variance program", () => {
  let db: Database;

  beforeEach(async () => {
    db = createTestDatabase();
    await db.loadFixtures("transactions", [
      /* ... */
    ]);
  });

  it("calculates variance correctly", async () => {
    const result = await budgetVariance.run(db, mockMonarchClient);
    expect(result.success).toBe(true);
    expect(result.data.summary.totalSpent).toBe(59.99);
  });
});
```

### Logging

Structured logging with context:

```typescript
logger.info("Program started", {
  program: "budget-variance",
  timestamp: Date.now(),
});
logger.debug("Query executed", { rows: 145, duration: 23 });
logger.error("Program failed", {
  program: "budget-variance",
  error: err.message,
});
```

### Comments

- No redundant comments explaining what code does
- Comments explain _why_, not _what_
- Especially for complex logic or non-obvious decisions

```typescript
// Good: explains reasoning
// Calculate pace-to-limit based on days elapsed vs total days in month.
// If today is day 14 of 31, a $500 budget with $200 spent paces to $714 for the month.
// This flags overspending early.
const paceToLimit = dailyBudget / (monthLength / daysElapsed);

// Avoid: restates code
// Add amount to the total
total += amount;
```

---

## Module Organization Example

For the transaction sync job:

```typescript
// 1. Define the interface (contract)
interface TransactionSyncJob {
  run(): Promise<SyncResult>;
}

interface SyncResult {
  rowsAdded: number;
  rowsPruned: number;
  errors: string[];
  completedAt: string;
}

// 2. Define the implementation
class TransactionSyncJobImpl implements TransactionSyncJob {
  constructor(
    private monarchClient: MonarchClient,
    private repository: TransactionRepository,
    private config: SyncConfig,
  ) {}

  async run(): Promise<SyncResult> {
    logger.info("Transaction sync started");

    try {
      // Fetch from Monarch
      const transactions = await this.monarchClient.getRecentTransactions();

      // Upsert into database
      const rowsAdded = await this.repository.upsertMany(transactions);

      // Prune old data
      const rowsPruned = await this.repository.prune(this.config.retentionDays);

      logger.info("Transaction sync completed", { rowsAdded, rowsPruned });

      return {
        rowsAdded,
        rowsPruned,
        errors: [],
        completedAt: new Date().toISOString(),
      };
    } catch (err) {
      logger.error("Transaction sync failed:", { error: err.message });
      return {
        rowsAdded: 0,
        rowsPruned: 0,
        errors: [err.message],
        completedAt: new Date().toISOString(),
      };
    }
  }
}

// 3. Export for use
export { TransactionSyncJob, TransactionSyncJobImpl, SyncResult };
```

---

## LLM Development Workflow

When Claude/Gemini is asked to build a feature:

1. **Read the relevant interfaces first**
   - Understand input/output contracts
   - Check data types and error cases

2. **Implement against the interface**
   - Only write code that satisfies the contract
   - Don't add unnecessary features

3. **Test with fixture data**
   - Create test cases that exercise the contract
   - Verify error handling

4. **Check for reuse**
   - Have similar utilities been built elsewhere?
   - Can this new code be factored into a reusable component?

This workflow is enabled by interface-first design.
