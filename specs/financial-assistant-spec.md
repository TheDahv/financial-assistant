# Family Financial Assistant — Build Spec

## Project Intent

This project builds a household financial assistant that connects to Monarch Money and communicates with two users via a shared Telegram group. The assistant is designed to be frugal with LLM API calls: routine analysis is handled by deterministic programs (TypeScript) that run on a schedule and write structured results to a local SQLite database. The LLM is invoked only for interpretation of results, answering questions (both matched to tools and ad hoc), authoring new analysis specs collaboratively with the user, and surfacing patterns in the question log to suggest new recurring analyses over time.

The system runs persistently on an always-on home server (Mac Mini). There is no cloud infrastructure. All financial data stays local.

The assistant uses a **tool-driven, agent-based model:**

- **Push mode:** The application scheduler executes analysis programs on cron schedules. Programs query the database and return structured JSON results. An interpretation agent then invokes the LLM with AGENTS.md as context to produce a brief narrative. The scheduler pushes that narrative to Telegram.
- **Pull mode:** A user messages the bot. The bot logs the question and passes it to an LLM agent with AGENTS.md as system prompt and available MCP tools. The LLM decides whether to invoke a tool or answer ad hoc. If a tool is invoked, the result is passed back to the LLM for final answer. Conversation history is maintained in the database.

Each analysis program has a corresponding MCP tool definition. The tool's description enables the LLM to identify when to invoke the tool. A slash command bypasses tool selection and directly invokes the matching tool. A program is not considered complete until its matching tool definition exists.

**Important:** All LLM calls use langchain for provider abstraction. Each interaction is atomic (no persistent session) and token-counted against the daily ceiling. See `specs/architecture-design.md` for details on the LLM interaction model.

Relevant files:
- specs/analysis-programs-design.md: defines approach to Step 3 and 8
- specs/architecture-design.md: code guidelines and design decisions
- specs/data-design.md: data model and storage layer decisions

---

## Build Checklist

### 0. System Prompts

This is the critical foundational step. Create two separate system prompt files at the repo root, each serving a distinct purpose:

#### 0.1 SYSTEM.md (Runtime System Prompt)

This file contains the system prompt loaded at runtime, optimized for the execution context. It defines behavior during scheduled program runs and user interactions.

- [ ] 0.1.1 Role statement optimized for runtime execution context
- [ ] 0.1.2 Define behavior during scheduled program runs (push mode)
- [ ] 0.1.3 Define behavior during user interactions (pull mode)
- [ ] 0.1.4 Include pause state checking and LLM token ceiling awareness

#### 0.2 AGENTS.md (Implementation System Prompt)

This file is the system prompt for all LLM invocations in the running system. It is loaded at startup and included in every langchain agent executor call. See Section 2 below for complete specification.

- [ ] 0.2.1 Role statement — "You are a household financial assistant..."
- [ ] 0.2.2 Available tools — brief description of each MCP tool
- [ ] 0.2.3 Tool invocation rules — when to use each tool vs. when to answer ad hoc
- [ ] 0.2.4 Response guidelines — always reference actual numbers, be direct and practical
- [ ] 0.2.5 Constraints — daily token ceiling, pause behavior, data locality, no financial advice

---

### 1. Repository and Project Setup

- [ ] 1.1 Initialize a Git repository for the project
- [ ] 1.2 Create a `README.md` describing the project, its components, and how to run it
- [ ] 1.3 Create a `SYSTEM.md` file at the repo root (see section 0.1) — runtime system prompt for execution context
- [ ] 1.4 Create an `AGENTS.md` file at the repo root (see section 2) — system prompt for all LLM invocations
- [ ] 1.5 Create a `DEVELOPMENT.md` file at the repo root (see section 2.5) — developer reference and conventions
- [ ] 1.6 Create an `mcp/tools/` directory at the repo root for JSON tool definitions (see section 3)
- [ ] 1.7 Create a `.env.example` file documenting all required environment variables with placeholder values and descriptions:
  - Monarch credentials (email, password, MFA secret)
  - LLM API key and model identifier
  - Telegram bot token
  - Telegram group chat ID
  - Whitelisted Telegram user IDs (comma-separated)
  - Database path
  - Daily LLM token ceiling (integer)
- [ ] 1.8 Add `.env` and any session/token files to `.gitignore`
- [ ] 1.9 Create a `package.json` (Node.js) with all dependencies pinned, including: better-sqlite3, node-cron, node-telegram-bot-api, langchain, @langchain/anthropic, TypeScript, and testing/linting tools

---

### 2. AGENTS.md (Detailed Specification)

This section provides the detailed specification for `AGENTS.md` created in Step 0.2. **This file is the system prompt for all LLM invocations at runtime.** It is loaded at startup and included in every langchain agent executor call. The file contains only LLM-facing instructions (no developer notes). It must include:

- [ ] 2.1 Role statement — "You are a household financial assistant..."
- [ ] 2.2 Available tools — brief description of each MCP tool (budget_variance, daily_spend_summary, net_worth_snapshot, recurring_transactions, weekly_category_totals, monthly_category_trends)
- [ ] 2.3 Tool invocation rules — when to use each tool vs. when to answer ad hoc
- [ ] 2.4 Response guidelines — always reference actual numbers, be direct and practical, check pause state before pushing
- [ ] 2.5 Constraints — daily token ceiling (~30,000), pause behavior, data locality, no financial advice

---

### 2.5 Development Guidelines (DEVELOPMENT.md)

Create `DEVELOPMENT.md` at the repo root. This is a reference for developers implementing and extending the system. It must include:

- [ ] 2.5.1 Directory structure — where code lives (src/, scripts/, specs/, mcp/)
- [ ] 2.5.2 How to write analysis programs — contract, testing patterns, determinism requirement
- [ ] 2.5.3 How to write MCP tools — binding analysis programs to tool definitions
- [ ] 2.5.4 Security guidelines — no credentials in code, session file handling, whitelisted user IDs
- [ ] 2.5.5 Testing conventions — Jest patterns, fixture data, integration test setup
- [ ] 2.5.6 How to run the system — startup order, configuration, logging

---

### 3. MCP Tools Directory

The `mcp/tools/` directory contains JSON tool definitions for each analysis program. Each tool is a JSON file whose `name` field matches the tool name. The tool definition includes `name`, `description`, and `inputSchema`. The `description` field is how the LLM identifies when to invoke the tool.

Tools to create — one per analysis program:

- [ ] 3.1 `mcp/tools/budget-variance.json` — Check MTD budget performance, spending by category, whether on track
- [ ] 3.2 `mcp/tools/daily-spend.json` — Get yesterday's spending snapshot and category breakdown
- [ ] 3.3 `mcp/tools/weekly-category-totals.json` — Spending per category for the trailing 7 days, trend analysis
- [ ] 3.4 `mcp/tools/monthly-category-trends.json` — 3-month rolling totals per category, insights on changes
- [ ] 3.5 `mcp/tools/net-worth.json` — Current account balances and changes since yesterday/month
- [ ] 3.6 `mcp/tools/recurring-transactions.json` — Identify subscriptions and recurring bills, flag new/missing
- [ ] 3.7 Load tool definitions at startup and pass to langchain agent executor
- [ ] 3.8 Each tool definition includes a `func` property (or langchain tool binding) that wraps the corresponding analysis program. **Example:**
  ```json
  {
    "name": "budget_variance",
    "description": "Check monthly budget performance and see which spending categories are on track or over budget",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "required": []
    }
  }
  ```
  The tool's function calls `src/programs/budget-variance.ts` synchronously and returns the most recent narrative from `analysis_results`, or the raw JSON if narrative is NULL.

---

### 4. Monarch Money MCP Server

- [ ] 4.1 Install `keithah/monarch-money-mcp-enhanced` on the host machine
- [ ] 4.2 Configure authentication using Monarch email, password, and MFA secret from `.env`
- [ ] 4.3 Verify session persistence — confirm sessions are saved and reused across restarts to avoid repeated MFA challenges
- [ ] 4.4 Write `scripts/verify-monarch.ts` — calls a simple Monarch MCP tool (e.g., getAccounts) and prints results; used to confirm MCP server health before running anything else
- [ ] 4.5 Document all available MCP tools and the Monarch data model (how transactions reference categories, how budgets are keyed, how accounts are identified) before proceeding to schema design in section 5

---

### 5. Database Layer

The database is SQLite. The schema has been designed in `specs/data-design.md` and includes: transactions, accounts, budgets, categories, analysis_results, question_log, conversation_history, program_registry, bot_state, daily_token_usage, and pending_specs tables.

- [ ] 5.1 Implement the schema from `specs/data-design.md`: all tables, indexes, and data contracts
- [ ] 5.2 Write a schema migration script (`src/core/schema.ts`) that creates all tables on first run and is idempotent
- [ ] 5.3 Write `scripts/verify-db.ts` — confirms schema is correct, prints row counts for each table, and validates data integrity

---

### 6. Transaction Sync Job

- [ ] 6.1 Write a sync job that calls the Monarch MCP server to fetch recent transactions
- [ ] 6.2 Upsert transactions into the database, handling duplicates gracefully
- [ ] 6.3 Prune transactions older than the configured rolling window (default 90 days)
- [ ] 6.4 Log sync results: rows added, rows pruned, any errors
- [ ] 6.5 Schedule to run every 2 hours via the application scheduler (not system cron)

---

### 7. Program Registry, Job Runner, and Interpretation Agent

Analysis programs are pure computation: they query the database, compute a metric deterministically, and return a structured JSON result. They produce no narrative and make no LLM calls. The program interface contract is fully specified in `specs/analysis-programs-design.md`.

The application owns a long-running scheduler (using node-cron or equivalent). Scheduling is not delegated to any LLM platform — LLM products do not universally support job management, and owning the scheduler keeps the system portable and behavior predictable across model or provider changes. See `specs/architecture-design.md` for detailed job runner design.

- [ ] 7.1 Implement the program interface (TypeScript):
  - Each program is a module with an `async function run(db: Database, monarchClient: MonarchClient): Promise<AnalysisResult>`
  - Programs read from the database and Monarch, return structured JSON result
  - The runner stores results to `analysis_results` table as JSON
  - Programs must not call the LLM, make network requests, or produce narrative text
  - Programs must handle errors gracefully; runner logs execution and status
- [ ] 7.2 Build the job runner (`src/scheduler/job-runner.ts`):
  - [ ] 7.2.1 On startup: connect to database, load program registry, build in-memory cron schedule
  - [ ] 7.2.2 Detect and recover from missed runs (if service was down)
  - [ ] 7.2.3 Execute programs on cron ticks; check pause state before each run
  - [ ] 7.2.4 Store result JSON to `analysis_results` with success/error flags
  - [ ] 7.2.5 Update `last_run_at`, `last_status`, `last_error` in registry
  - [ ] 7.2.6 Trigger interpretation agent on success; skip on program failure
  - [ ] 7.2.7 Log all executions with timestamps and durations
- [ ] 7.3 Build the interpretation agent (`src/interpretation/interpreter.ts`):
  - [ ] 7.3.1 Receives program result from job runner
  - [ ] 7.3.2 Loads AGENTS.md (the system prompt for LLM)
  - [ ] 7.3.3 Checks daily token ceiling before invoking LLM
  - [ ] 7.3.4 Invokes LLM atomically with system_prompt=AGENTS.md to produce brief narrative (3–6 lines)
  - [ ] 7.3.5 Stores narrative back to `analysis_results.narrative`
  - [ ] 7.3.6 Records tokens consumed and timestamp
  - [ ] 7.3.7 Continues gracefully if LLM call fails; stores error instead of crashing
- [ ] 7.4 Write CLI command to register a program: `bin/register-program.ts` — takes script path, cron expression, program name, description
- [ ] 7.5 Write CLI command to list programs: `bin/list-programs.ts` — shows all registered programs with last run status
- [ ] 7.6 Write CLI command to manually trigger a program: `bin/run-program.ts <name>` — for development and testing

---

### 8. Initial Analysis Program Library

These are the first programs to build. Detailed specifications including input/output schemas are in `specs/analysis-programs-design.md`. Each program must have a matching, approved MCP tool definition (section 3) before it is considered complete. Each follows the pure-computation contract from section 7.

- [ ] 8.1 `src/programs/budget-variance.ts` — MTD spend per category vs. budget, variance %, on-track flag
- [ ] 8.2 `src/programs/daily-spend-summary.ts` — previous day's total spend and category breakdown
- [ ] 8.3 `src/programs/weekly-category-totals.ts` — spend per category for trailing 7 days, trend analysis
- [ ] 8.4 `src/programs/monthly-category-trends.ts` — 3-month rolling totals per category, insights
- [ ] 8.5 `src/programs/net-worth-snapshot.ts` — current account balances, changes since yesterday/month
- [ ] 8.6 `src/programs/recurring-transactions.ts` — identify recurring charges (daily/weekly/monthly), flag new/missing

---

### 9. Telegram Bot and Message Handler

**Architecture:** The bot uses `node-telegram-bot-api` library to listen for messages. Both scheduled pushes and user messages route through the same TypeScript application. All message handling is synchronous from Telegram's perspective (via polling or webhook).

#### 9.1 Bot Registration and Setup

- [ ] 9.1.1 Register a bot with Telegram BotFather and obtain a bot token
- [ ] 9.1.2 Note both users' Telegram user IDs
- [ ] 9.1.3 Create a shared Telegram group and add the bot to the group
- [ ] 9.1.4 Store bot token and group chat ID in `.env`

#### 9.2 Message Listener and Whitelist

- [ ] 9.2.1 Implement message listener using `node-telegram-bot-api` (polling, not webhook)
- [ ] 9.2.2 Check sender's Telegram user ID against whitelist before processing
- [ ] 9.2.3 Silently ignore messages from non-whitelisted users (no error response)

#### 9.3 Slash Commands (System and Tool Routes)

Slash commands bypass the langchain agent executor and invoke handlers directly:

- [ ] 9.3.1 `/daily` → Directly invoke `daily-spend-summary` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 9.3.2 `/weekly` → Directly invoke `weekly-category-totals` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 9.3.3 `/budget` → Directly invoke `budget-variance` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 9.3.4 `/net-worth` → Directly invoke `net-worth-snapshot` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 9.3.5 `/recurring` → Directly invoke `recurring-transactions` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 9.3.6 `/programs` → System command: list all registered programs with last run time and status (no tool invoked)
- [ ] 9.3.7 `/specs` → System command: list specs in `specs/` awaiting approval (no tool invoked)
- [ ] 9.3.8 `/pause` → System command: write pause state to `bot_state` table, disable all scheduled pushes and LLM calls
- [ ] 9.3.9 `/resume` → System command: clear pause state from `bot_state` table, resume scheduler and LLM operations

#### 9.4 Natural Language Message Handler

All non-slash-command messages route through the langchain agent executor (section 10):

- [ ] 9.4.1 Log the message to `question_log` table with timestamp and user ID
- [ ] 9.4.2 Pass message to agent executor (which decides whether to invoke a tool or answer ad hoc)
- [ ] 9.4.3 Send response back to Telegram group (when agent completes)

#### 9.5 Pause State Management

- [ ] 9.5.1 Pause state is stored in the `bot_state` SQLite table as `key='paused', value='true'`
- [ ] 9.5.2 The job runner checks pause state before every program execution
- [ ] 9.5.3 The agent executor checks pause state before every LLM call (rejects if paused)
- [ ] 9.5.4 There is no in-memory pause state; restarts do not change pause behavior
- [ ] 9.5.5 `/pause` sets the state immediately; `/resume` clears it immediately

#### 9.6 Scheduled Push Notifications

The job runner (not the bot) pushes narratives on schedule. Push times must occur **after** the analysis program has run:

- [ ] 9.6.1 Daily digest (default 9:00am): fetch most recent `daily-spend-summary` result from `analysis_results`, extract narrative, send to group. Must run after `daily-spend-summary` program (scheduled 8:30am).
- [ ] 9.6.2 Weekly review (default Sunday 7:00pm): fetch most recent `weekly-category-totals` result from `analysis_results`, extract narrative, send to group. Must run after `weekly-category-totals` program (scheduled 6:30pm).
- [ ] 9.6.3 Before every push: check pause state (skip if paused) and daily token ceiling (skip if exceeded)
- [ ] 9.6.4 **IMPORTANT:** If a push is scheduled but the program result is missing or narrative is NULL (due to token ceiling), send the raw JSON data or a placeholder message; do not fail silently

#### 9.7 Async Response Pattern

For queries requiring live Monarch data or async aggregation:

- [ ] 9.7.1 Send acknowledgment immediately: "Give me a moment..."
- [ ] 9.7.2 Queue the query for background processing (async/await)
- [ ] 9.7.3 Invoke LLM on complete result, send answer to group

---

### 10. Query Routing and LLM Agent Integration

Incoming queries are routed through a langchain agent executor. The LLM receives AGENTS.md as system prompt and a list of MCP tools. The LLM decides whether to invoke a tool or answer ad hoc. Slash commands directly invoke the named tool. See `specs/architecture-design.md` for the detailed LLM interaction model.

- [ ] 10.1 At startup, load MCP tool definitions (`mcp/tools/*.json`) and AGENTS.md
- [ ] 10.2 Build the agent executor (`src/routing/agent-executor.ts`):
  - [ ] 10.2.1 Log user message to `question_log` table
  - [ ] 10.2.2 Create langchain agent with: system_prompt=AGENTS.md, tools=[all MCP tools], model=Claude
  - [ ] 10.2.3 Invoke executor with user query; LLM decides whether to use tools or answer ad hoc
  - [ ] 10.2.4 If tool invoked: execute tool, pass result back to LLM for final answer
  - [ ] 10.2.5 If ad hoc: LLM generates answer directly (may call Monarch MCP for live data)
- [ ] 10.3 For tool invocation:
  - [ ] 10.3.1 Tool wraps analysis program execution with error handling
  - [ ] 10.3.2 Return JSON result to LLM
- [ ] 10.4 For async queries: acknowledge immediately ("Give me a moment..."), queue for background, invoke LLM on result, push answer
- [ ] 10.5 Maintain rolling conversation history per user in SQLite (cap at 20 most recent messages); load per-request for langchain context window
- [ ] 10.6 Implement LLM integration wrapper (`src/llm/client.ts`): abstract langchain provider, make model configurable via `LLM_MODEL` env var
- [ ] 10.7 Token counting and ceiling enforcement: count after every LLM call, check before each invocation

---

### 11. Spec Workflow and Program Authorship

- [ ] 11.1 Build the question log analyzer:
  - Runs weekly (Sunday afternoon, before the weekly push)
  - Groups questions by semantic similarity using the LLM
  - Identifies patterns appearing 3 or more times
  - Generates spec suggestions and sends them to the Telegram group
- [ ] 11.2 Build the spec authorship flow:
  - When a user asks to track something new (ad hoc question to the LLM) or accepts a suggestion, the LLM writes a structured spec
  - Spec covers: what is measured, how often, what data is needed from Monarch, what the result JSON structure should look like, what edge cases to handle, and what the matching tool's `description` should say
  - Spec is saved to `specs/` as a markdown file
  - Bot notifies via Telegram that a spec is ready; it appears in `/specs`
- [ ] 11.3 Build the collaborative build flow:
  - User initiates a build session via Telegram (ad hoc message to the bot)
  - LLM reads the spec and writes a candidate program to `src/programs/pending/`
  - LLM also writes a candidate MCP tool definition to `mcp/tools/pending/`
  - Bot notifies that both are ready for manual review
  - User reviews code and tool definition, requests changes if needed, then approves
  - On approval: program is moved to `src/programs/`, tool definition is moved to `mcp/tools/`, program is registered in the database
  - Neither the program nor the tool definition goes live independently — both must be approved and moved together

---

### 12. Daily LLM Token Ceiling

- [ ] 12.1 Store daily token usage in the `bot_state` SQLite table, keyed by calendar date
- [ ] 12.2 After every LLM API call, record tokens consumed (prompt + completion) and add to the day's running total
- [ ] 12.3 Before every LLM API call — from the bot, the interpretation agent, or the question log analyzer — check the running total against the configured ceiling
- [ ] 12.4 If the ceiling has been reached:
  - Send a Telegram message to the group notifying that the daily LLM budget has been reached and the assistant will resume the following day
  - Write `llm_paused_until` to `bot_state` set to the start of the next calendar day
  - Decline all further LLM calls for the remainder of the day; the bot acknowledges messages with a plain-text response that does not invoke the LLM
- [ ] 12.5 At the start of each calendar day, reset the daily token counter and clear `llm_paused_until`
- [ ] 12.6 The ceiling value is configured in `.env` and documented in `.env.example` with a suggested default

---

### 13. Persistence and Reliability

- [ ] 13.1 Create a macOS LaunchAgent plist to start the main application on login
- [ ] 13.2 Configure the LaunchAgent to restart the process if it exits unexpectedly
- [ ] 13.3 Implement JSON structured logging throughout — all jobs, bot messages, LLM calls (including token counts), and errors produce JSON log lines with timestamps and context. Exact schema deferred to implementation phase.
- [ ] 13.4 Write `scripts/healthcheck.ts` — verifies: database is accessible, Monarch MCP server responds, Telegram bot is reachable, all scheduled programs ran within their expected window
- [ ] 13.5 Send a startup message to the Telegram group when the bot (re)starts

---

### 14. Testing

Tests are written in TypeScript using Jest. All analysis programs are testable in isolation using fixture data.

- [ ] 14.1 Write unit tests for tool invocation via langchain agent executor (`src/routing/__tests__/agent-executor.test.ts`) — verify tool selection, error handling, conversation history
- [ ] 14.2 Write unit tests for each analysis program (`src/programs/__tests__/*.test.ts`) using a fixture database with known transaction data — verify output schema and calculations
- [ ] 14.3 Write unit tests for token ceiling enforcement (`src/llm/__tests__/token-counter.test.ts`) — verify ceiling triggers, resets at day boundary, pauses LLM calls
- [ ] 14.4 Write integration test for transaction sync job (`src/sync/__tests__/transaction-sync.integration.test.ts`) using a mock Monarch MCP client
- [ ] 14.5 Write smoke test for scheduled push notifications in dry-run mode (`scripts/smoke-test.ts`) — exercises full scheduler → interpretation → push path without actually sending to Telegram
- [ ] 14.6 Write integration test for tool binding and LLM context assembly (`src/routing/__tests__/tool-binding.integration.test.ts`)
- [ ] 14.7 Write integration test for conversation history loading and persistence (`src/routing/__tests__/conversation-history.integration.test.ts`) — verify 20-message cap, order, and per-user isolation
- [ ] 14.8 Document test commands in `DEVELOPMENT.md`: `npm test`, `npm run test:watch`, `npm run test:coverage`

---

## Notes for Agents Working in This Codebase

**Before making any changes, read these in order:**
1. `DEVELOPMENT.md` (directory structure, coding conventions, how to run)
2. `AGENTS.md` (system prompt loaded into every LLM invocation)
3. `specs/analysis-programs-design.md` (what each program does, input/output schemas)
4. `specs/data-design.md` (SQLite schema, data contracts, sync strategies)
5. `specs/architecture-design.md` (job runner, LLM interaction model, component design)
6. The relevant MCP tool definition in `mcp/tools/` for the tool you're modifying

**Key principles:**
- **Analysis programs are pure computation:** no LLM calls, no network requests, no narrative output. Return structured JSON.
- **LLM calls are atomic:** each call is discrete, token-counted, checked against daily ceiling. No persistent sessions. See the LLM Interaction Model in `specs/architecture-design.md`.
- **Interpretation is a separate step:** runs after program completes, subject to token ceiling, can fail gracefully without failing the program.
- **Program + Tool completeness:** a program is not complete without its matching MCP tool definition; a tool is not complete without its matching program. Both must be approved and deployed together.
- **AGENTS.md is the system prompt:** loaded at startup and included in every langchain agent executor call. Keep it concise and LLM-focused. All developer notes live in DEVELOPMENT.md.
- **Spec-driven development:** programs do not enter the registry without a reviewed spec in `specs/`. Specs are the contract between user intent and implementation.
- **Persistent state is in SQLite:** pause state, token usage, conversation history, question log, all live in the database. Restarts do not change assistant behavior.
- **Interface-first design:** define contracts before implementation. Every module exports interfaces describing its inputs, outputs, and side effects.
