# Family Financial Assistant — Build Spec

## Project Intent

This project builds a household financial assistant that connects to Monarch Money and communicates with two users via a shared Telegram group. The assistant is designed to be frugal with LLM API calls: routine analysis is handled by deterministic programs (TypeScript) that run on a schedule and write structured results to a local SQLite database. The LLM is invoked only for interpretation of results, answering questions (both matched to tools and ad hoc), authoring new analysis specs collaboratively with the user, and surfacing patterns in the question log to suggest new recurring analyses over time.

The system runs persistently on an always-on home server (Mac Mini). There is no cloud infrastructure. All financial data stays local.

The assistant uses a **tool-driven, agent-based model:**

- **Push mode:** The application scheduler executes analysis programs on cron schedules. Programs query the database and return structured JSON results. An interpretation agent then invokes the LLM with the runtime system prompt (from SYSTEM.md) as context to produce a brief narrative. The scheduler pushes that narrative to Telegram.
- **Pull mode:** A user messages the bot. The bot logs the question and passes it to an LLM agent with the runtime system prompt (from SYSTEM.md), available MCP tools, and conversation history. The LLM decides whether to invoke a tool or answer ad hoc. If a tool is invoked, the result is passed back to the LLM for final answer. Conversation history is maintained in the database.

Each analysis program has a corresponding MCP tool definition. The tool's description enables the LLM to identify when to invoke the tool. A slash command bypasses tool selection and directly invokes the matching tool. A program is not considered complete until its matching tool definition exists.

**Important:** All LLM calls use langchain for provider abstraction. Each interaction is atomic (no persistent session) and token-counted against the daily ceiling. See `specs/architecture-design.md` for details on the LLM interaction model.

Relevant files:
- specs/analysis-programs-design.md: defines approach to Step 3 and 8
- specs/architecture-design.md: code guidelines and design decisions
- specs/data-design.md: data model and storage layer decisions

---

## Build Strategy: MVP-First (Option A)

The original spec follows a linear order (programs → bot → agent → specs). We're reordering to **MVP-first** for faster shipping and parallel development:

1. **Pre-MVP Setup** — LaunchAgent configuration (so service is ready to deploy)
2. **Step 8 (revised)** — Core Telegram bot (listener, whitelist, `/pause`/`/resume`/`/programs`/`/specs` commands)
3. **Step 9 (revised)** — Initial analysis programs (2–3 to start: budget-variance, daily-spend-summary, weekly-category-totals)
4. **Step 10** — LLM agent executor (unlocks natural language queries)
5. **Step 11+** — Additional programs, spec workflow, ongoing features

**Rationale:** This ships a working bot users can interact with sooner. Programs are added as releases without redeploying the bot. LLM integration is a separate release that adds intelligence.

**Deployment:** Code → `git pull` on Mac → `npm run build` → `launchctl restart` (see DEVELOPMENT.md for details).

---

## Build Checklist

### Pre-MVP: Service Setup

Before building features, configure the persistent service (LaunchAgent) so it's ready to deploy:

- [ ] Pre.1 Create LaunchAgent plist at `~/Library/LaunchAgents/com.home.financial-assistant.plist`
- [ ] Pre.2 Configure plist to run `npm start` in the repo directory with correct PATH and environment
- [ ] Pre.3 Configure auto-restart on crash (KeepAlive + SuccessfulExit = false)
- [ ] Pre.4 Configure log output to `/tmp/financial-assistant.log` and `/tmp/financial-assistant-error.log`
- [ ] Pre.5 Test: `launchctl load` the plist and verify service appears in `launchctl list`
- [ ] Pre.6 Document deployment command in DEVELOPMENT.md (done in Step 7)

---

### 0. System Prompts

This is the critical foundational step. Create two separate system prompt files at the repo root, each serving a distinct purpose:

#### 0.1 SYSTEM.md (Runtime Execution Context)

This file documents the bot's behavior during runtime execution: how scheduled program runs work (push mode), how user interactions are handled (pull mode), token ceiling enforcement, pause state management, and database integration. It is loaded at startup and referenced throughout the application lifecycle.

- [x] 0.1.1 Role statement optimized for runtime execution context
- [x] 0.1.2 Define behavior during scheduled program runs (push mode)
- [x] 0.1.3 Define behavior during user interactions (pull mode)
- [x] 0.1.4 Include pause state checking and LLM token ceiling awareness
- [x] 0.1.5 Include LLM system prompt structure for runtime invocations

#### 0.2 AGENTS.md (Developer Guidelines)

This file is a reference guide for LLM assistants (like Claude Code) building the system. It contains developer-facing guidance, pointers to specs and conventions, core principles, task management instructions, and decision context. It is NOT the runtime system prompt for the bot's LLM invocations.

- [x] 0.2.1 Quick navigation links to SYSTEM.md, DEVELOPMENT.md, and all relevant specs
- [x] 0.2.2 Core principles of the system (pure computation, atomic LLM calls, spec-driven development, etc.)
- [x] 0.2.3 Key architectural decisions and rationale
- [x] 0.2.4 Database schema overview and table purposes
- [x] 0.2.5 LLM system prompt structure for runtime calls (reference, not to be modified by developers)
- [x] 0.2.6 Task state management instructions — assistants MUST mark tasks [X] upon completion
- [x] 0.2.7 Workflow for building features and when to ask for clarification
- [x] 0.2.8 Common tasks and where to find guidance

---

### 1. Repository and Project Setup

- [x] 1.1 Initialize a Git repository for the project
- [x] 1.2 Create a `README.md` describing the project, its components, and how to run it
- [x] 1.3 Create a `SYSTEM.md` file at the repo root (see section 0.1) — runtime system prompt for execution context
- [x] 1.4 Create an `AGENTS.md` file at the repo root (see section 0.2) — developer guidelines
- [x] 1.5 Create a `DEVELOPMENT.md` file at the repo root (see section 2) — developer reference and conventions
- [x] 1.6 Create an `mcp/tools/` directory at the repo root for JSON tool definitions (see section 3)
- [x] 1.7 Create a `.env.example` file documenting all required environment variables with placeholder values and descriptions:
  - Monarch credentials (email, password, MFA secret)
  - LLM API key and model identifier
  - Telegram bot token
  - Telegram group chat ID
  - Whitelisted Telegram user IDs (comma-separated)
  - Database path
  - Daily LLM token ceiling (integer)
- [x] 1.8 Add `.env` and any session/token files to `.gitignore`
- [x] 1.9 Create a `package.json` (Node.js) with all dependencies pinned, including: better-sqlite3, node-cron, node-telegram-bot-api, langchain, @langchain/anthropic, TypeScript, and testing/linting tools

---

### 2. Development Guidelines (DEVELOPMENT.md)

Create `DEVELOPMENT.md` at the repo root. This is a reference for developers implementing and extending the system. It must include:

- [x] 2.1 Directory structure — where code lives (src/, scripts/, specs/, mcp/)
- [x] 2.2 How to write analysis programs — contract, testing patterns, determinism requirement
- [x] 2.3 How to write MCP tools — binding analysis programs to tool definitions
- [x] 2.4 Security guidelines — no credentials in code, session file handling, whitelisted user IDs
- [x] 2.5 Testing conventions — Jest patterns, fixture data, integration test setup
- [x] 2.6 How to run the system — startup order, configuration, logging

---

### 3. MCP Tools Directory

The `mcp/tools/` directory contains JSON tool definitions for each analysis program. Each tool is a JSON file whose `name` field matches the tool name. The tool definition includes `name`, `description`, and `inputSchema`. The `description` field is how the LLM identifies when to invoke the tool.

Tools to create — one per analysis program:

- [x] 3.1 `mcp/tools/budget-variance.json` — Check MTD budget performance, spending by category, whether on track
- [x] 3.2 `mcp/tools/daily-spend.json` — Get yesterday's spending snapshot and category breakdown
- [x] 3.3 `mcp/tools/weekly-category-totals.json` — Spending per category for the trailing 7 days, trend analysis
- [x] 3.4 `mcp/tools/monthly-category-trends.json` — 3-month rolling totals per category, insights on changes
- [x] 3.5 `mcp/tools/net-worth.json` — Current account balances and changes since yesterday/month
- [x] 3.6 `mcp/tools/recurring-transactions.json` — Identify subscriptions and recurring bills, flag new/missing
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

### 4. Monarch Money Integration

- [x] 4.1 Install `monarchmoney` TypeScript library
- [x] 4.2 Implement `src/core/monarch-client.ts` — a wrapper for the `monarchmoney` library
- [x] 4.3 Configure authentication using Monarch email, password, and MFA secret from `.env`
- [x] 4.4 Implement session persistence — ensure sessions are saved and reused across restarts to avoid repeated MFA challenges (using `MONARCH_SESSION_PATH`)
- [x] 4.5 Write `scripts/verify-monarch.ts` — calls simple Monarch methods (e.g., getAccounts) and prints results; used to confirm connection health
- [x] 4.6 Document the Monarch data model (how transactions reference categories, how budgets are keyed, how accounts are identified) before proceeding to schema design in section 5

---

### 5. Database Layer

The database is SQLite. The schema has been designed in `specs/data-design.md` and includes: transactions, accounts, budgets, categories, analysis_results, question_log, conversation_history, program_registry, bot_state, daily_token_usage, and pending_specs tables.

- [x] 5.1 Implement the schema from `specs/data-design.md`: all tables, indexes, and data contracts
- [x] 5.2 Write a schema migration script (`src/core/schema.ts`) that creates all tables on first run and is idempotent
- [x] 5.3 Write `scripts/verify-db.ts` — confirms schema is correct, prints row counts for each table, and validates data integrity

---

### 6. Transaction Sync Job

- [x] 6.1 Write a sync job that calls the Monarch MCP server to fetch recent transactions
- [x] 6.2 Upsert transactions into the database, handling duplicates gracefully
- [x] 6.3 Prune transactions older than the configured rolling window (default 90 days)
- [x] 6.4 Log sync results: rows added, rows pruned, any errors
- [ ] 6.5 Schedule to run every 2 hours via the application scheduler (not system cron)

---

### 7. Program Registry, Job Runner, and Interpretation Agent

Analysis programs are pure computation: they query the database, compute a metric deterministically, and return a structured JSON result. They produce no narrative and make no LLM calls. The program interface contract is fully specified in `specs/analysis-programs-design.md`.

The application owns a long-running scheduler (using node-cron or equivalent). Scheduling is not delegated to any LLM platform — LLM products do not universally support job management, and owning the scheduler keeps the system portable and behavior predictable across model or provider changes. See `specs/architecture-design.md` for detailed job runner design.

- [x] 7.1 Implement the program interface (TypeScript):
  - Each program is a module with an `async function run(db: Database, monarchClient: MonarchClient): Promise<AnalysisResult>`
  - Programs read from the database and Monarch, return structured JSON result
  - The runner stores results to `analysis_results` table as JSON
  - Programs must not call the LLM, make network requests, or produce narrative text
  - Programs must handle errors gracefully; runner logs execution and status
- [x] 7.2 Build the job runner (`src/scheduler/job-runner.ts`):
  - [x] 7.2.1 On startup: connect to database, load program registry, build in-memory cron schedule
  - [x] 7.2.2 Detect and recover from missed runs (if service was down)
  - [x] 7.2.3 Execute programs on cron ticks; check pause state before each run
  - [x] 7.2.4 Store result JSON to `analysis_results` with success/error flags
  - [x] 7.2.5 Update `last_run_at`, `last_status`, `last_error` in registry
  - [x] 7.2.6 Trigger interpretation agent on success; skip on program failure
  - [x] 7.2.7 Log all executions with timestamps and durations
- [x] 7.3 Build the interpretation agent (`src/interpretation/interpreter.ts`):
  - [x] 7.3.1 Receives program result from job runner
  - [x] 7.3.2 Loads AGENTS.md (the system prompt for LLM)
  - [x] 7.3.3 Checks daily token ceiling before invoking LLM
  - [x] 7.3.4 Invokes LLM atomically with system_prompt=AGENTS.md to produce brief narrative (3–6 lines)
  - [x] 7.3.5 Stores narrative back to `analysis_results.narrative`
  - [x] 7.3.6 Records tokens consumed and timestamp
  - [x] 7.3.7 Continues gracefully if LLM call fails; stores error instead of crashing
- [x] 7.4 Write CLI command to register a program: `scripts/register-program.ts` — takes script path, cron expression, program name, description
- [x] 7.5 Write CLI command to list programs: `scripts/list-programs.ts` — shows all registered programs with last run status
- [x] 7.6 Write CLI command to manually trigger a program: `scripts/run-program.ts <name>` — for development and testing

---

### 8. Core Telegram Bot (MVP)

**Architecture:** The bot uses `node-telegram-bot-api` library to listen for Telegram messages. This MVP release focuses on the message listener, whitelisting, and essential system commands. Natural language queries are deferred to Step 10 (LLM agent).

#### 8.1 Bot Registration and Setup

- [x] 8.1.1 Register a bot with Telegram BotFather and obtain a bot token
- [x] 8.1.2 Note both users' Telegram user IDs
- [x] 8.1.3 Create a shared Telegram group and add the bot to the group
- [x] 8.1.4 Store bot token, group chat ID, and whitelist in `.env`

#### 8.2 Message Listener and Whitelist

- [x] 8.2.1 Create `src/bot/telegram.ts` — message listener using `node-telegram-bot-api` (polling, not webhook)
- [x] 8.2.2 Check sender's Telegram user ID against whitelist (`TELEGRAM_WHITELIST_USER_IDS`) before processing
- [x] 8.2.3 Silently ignore messages from non-whitelisted users (no error response sent)
- [x] 8.2.4 Route slash commands to dedicated handlers; defer non-slash messages to Step 10

#### 8.3 System Commands (MVP)

Slash commands that don't depend on analysis programs existing:

- [x] 8.3.1 `/programs` → List all registered programs with last run time and status (from `program_registry`)
- [x] 8.3.2 `/specs` → List all specs in `specs/` awaiting approval (directory scan)
- [x] 8.3.3 `/pause` → Write `bot_state` key='paused', value='true' (disables scheduler and LLM)
- [x] 8.3.4 `/resume` → Clear pause state from `bot_state` table
- [x] 8.3.5 Log all commands to console/structured logs with user ID and timestamp

#### 8.4 Pause State Management

- [x] 8.4.1 Pause state is stored in `bot_state` SQLite table as `key='paused', value='true'`
- [x] 8.4.2 JobRunner checks pause state before every program execution (already implemented in Step 7)
- [ ] 8.4.3 Agent executor checks pause state before every LLM call (implemented in Step 10)
- [x] 8.4.4 `/pause` sets state immediately; `/resume` clears it immediately
- [x] 8.4.5 Send Telegram confirmation: "Bot paused" / "Bot resumed"

#### 8.5 Bootstrap and Startup

- [x] 8.5.1 Update `src/index.ts` to initialize Telegram bot on startup
- [x] 8.5.2 Send startup notification: "Financial Assistant v0.1 online" (to Telegram group)
- [x] 8.5.3 Graceful shutdown: send "Shutting down" message on SIGTERM/SIGINT, then exit
- [x] 8.5.4 Handle Telegram API errors gracefully; log but don't crash

---

### 9. Initial Analysis Program Library

Start with 2–3 programs to validate the pattern, then expand. Detailed specifications including input/output schemas are in `specs/analysis-programs-design.md`. Each program follows the pure-computation contract from section 7.

**MVP Release (Step 9):**
- [x] 9.1 `src/programs/budget-variance.ts` — MTD spend per category vs. budget, variance %, on-track flag
- [x] 9.2 `src/programs/daily-spend-summary.ts` — previous day's total spend and category breakdown
- [x] 9.3 `src/programs/weekly-category-totals.ts` — spend per category for trailing 7 days, trend analysis

**Register and Schedule MVP Programs:**
- [x] 9.4 `npm run register-program -- budget-variance src/programs/budget-variance.ts "0 6 * * *" "Daily budget check"`
- [x] 9.5 `npm run register-program -- daily-spend-summary src/programs/daily-spend-summary.ts "30 6 * * *" "Daily spend snapshot"`
- [x] 9.6 `npm run register-program -- weekly-category-totals src/programs/weekly-category-totals.ts "0 18 * * 0" "Weekly category review"`
- [x] 9.7 Verify programs run on schedule: check `analysis_results` table for entries (registered, awaiting scheduler start)

**Subsequent Releases (Post-MVP):**
- [ ] 9.8 `src/programs/monthly-category-trends.ts` — 3-month rolling totals per category, insights
- [ ] 9.9 `src/programs/net-worth-snapshot.ts` — current account balances, changes since yesterday/month
- [ ] 9.10 `src/programs/recurring-transactions.ts` — identify recurring charges (daily/weekly/monthly), flag new/missing

---

### 10. LLM Agent Executor and Natural Language Handler

Incoming queries are routed through a langchain agent executor. The LLM receives AGENTS.md as system prompt and a list of MCP tools. The LLM decides whether to invoke a tool or answer ad hoc. See `specs/architecture-design.md` for the detailed LLM interaction model.

- [x] 10.1 At startup, load MCP tool definitions (`mcp/tools/*.json`) and AGENTS.md
- [x] 10.2 Build the agent executor (`src/routing/agent-executor.ts`):
  - [x] 10.2.1 Log user message to `question_log` table
  - [x] 10.2.2 Create langchain agent with: system_prompt=AGENTS.md, tools=[all MCP tools], model=Claude
  - [x] 10.2.3 Invoke executor with user query; LLM decides whether to use tools or answer ad hoc
  - [-] 10.2.4 If tool invoked: execute tool, pass result back to LLM for final answer (deferred: requires tool binding)
  - [x] 10.2.5 If ad hoc: LLM generates answer directly (may call Monarch MCP for live data)
- [ ] 10.3 For tool invocation:
  - [ ] 10.3.1 Tool wraps analysis program execution with error handling
  - [ ] 10.3.2 Return JSON result to LLM
- [ ] 10.4 For async queries: acknowledge immediately ("Give me a moment..."), queue for background, invoke LLM on result, push answer
- [x] 10.5 Maintain rolling conversation history per user in SQLite (cap at 20 most recent messages); load per-request for langchain context window
- [x] 10.6 Implement LLM integration wrapper (`src/llm/client.ts`): ChatAnthropic integrated directly in AgentExecutor; model configurable via env var
- [x] 10.7 Token counting and ceiling enforcement: implemented in InterpretationAgent (Step 7)
- [x] 10.8 Integrate agent executor into Telegram bot: route non-slash-command messages to agent executor, return response to group

---

### 11. Slash Commands for Analysis Tools (Post-MVP)

Once analysis programs are running and Step 10 is complete, add tool-specific slash commands:

- [ ] 11.1 `/daily` → Invoke `daily-spend-summary` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 11.2 `/weekly` → Invoke `weekly-category-totals` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 11.3 `/budget` → Invoke `budget-variance` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 11.4 `/net-worth` → Invoke `net-worth-snapshot` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)
- [ ] 11.5 `/recurring` → Invoke `recurring-transactions` tool (returns narrative from most recent `analysis_results` row; if narrative is NULL, return raw JSON)

---

### 12. Scheduled Push Notifications (Post-MVP)

After Step 9, schedule daily and weekly narrative pushes to Telegram:

- [ ] 12.1 Daily digest (default 9:00am): fetch most recent `daily-spend-summary` result from `analysis_results`, extract narrative, send to group. Must run after `daily-spend-summary` program (scheduled 6:30am).
- [ ] 12.2 Weekly review (default Sunday 7:00pm): fetch most recent `weekly-category-totals` result from `analysis_results`, extract narrative, send to group. Must run after `weekly-category-totals` program (scheduled 6:00pm).
- [ ] 12.3 Before every push: check pause state (skip if paused) and daily token ceiling (skip if exceeded)
- [ ] 12.4 **IMPORTANT:** If a push is scheduled but the program result is missing or narrative is NULL (due to token ceiling), send the raw JSON data or a placeholder message; do not fail silently

---

### 13. Spec Workflow and Program Authorship

- [ ] 13.1 Build the question log analyzer:
  - Runs weekly (Sunday afternoon, before the weekly push)
  - Groups questions by semantic similarity using the LLM
  - Identifies patterns appearing 3 or more times
  - Generates spec suggestions and sends them to the Telegram group
- [ ] 13.2 Build the spec authorship flow:
  - When a user asks to track something new (ad hoc question to the LLM) or accepts a suggestion, the LLM writes a structured spec
  - Spec covers: what is measured, how often, what data is needed from Monarch, what the result JSON structure should look like, what edge cases to handle, and what the matching tool's `description` should say
  - Spec is saved to `specs/` as a markdown file
  - Bot notifies via Telegram that a spec is ready; it appears in `/specs`
- [ ] 13.3 Build the collaborative build flow:
  - User initiates a build session via Telegram (ad hoc message to the bot)
  - LLM reads the spec and writes a candidate program to `src/programs/pending/`
  - LLM also writes a candidate MCP tool definition to `mcp/tools/pending/`
  - Bot notifies that both are ready for manual review
  - User reviews code and tool definition, requests changes if needed, then approves
  - On approval: program is moved to `src/programs/`, tool definition is moved to `mcp/tools/`, program is registered in the database
  - Neither the program nor the tool definition goes live independently — both must be approved and moved together

---

### 14. Token Ceiling and Rate Limiting

- [ ] 14.1 Store daily token usage in the `daily_token_usage` SQLite table, keyed by calendar date (already in schema)
- [ ] 14.2 After every LLM API call, record tokens consumed (prompt + completion) and add to the day's running total
- [ ] 14.3 Before every LLM API call — from the bot, the interpretation agent, or the question log analyzer — check the running total against the configured ceiling
- [ ] 14.4 If the ceiling has been reached:
  - Send a Telegram message to the group notifying that the daily LLM budget has been reached and the assistant will resume the following day
  - Decline all further LLM calls for the remainder of the day; the bot acknowledges messages with a plain-text response that does not invoke the LLM
- [ ] 14.5 At the start of each calendar day, reset the daily token counter
- [ ] 14.6 The ceiling value is configured in `.env` as `LLM_TOKEN_CEILING` and documented in `.env.example` with a suggested default (30000)

---

### 15. Persistence and Reliability

- [ ] 15.1 LaunchAgent plist is set up during Pre-MVP setup
- [ ] 15.2 Configure the LaunchAgent to restart the process if it exits unexpectedly (KeepAlive + StandardOutput/Error logs)
- [ ] 15.3 Implement JSON structured logging throughout — all jobs, bot messages, LLM calls (including token counts), and errors produce JSON log lines with timestamps and context. Use pino logger (already in use).
- [ ] 15.4 Write `scripts/healthcheck.ts` — verifies: database is accessible, Monarch MCP server responds, Telegram bot is reachable, all scheduled programs ran within their expected window
- [ ] 15.5 Send a startup message to the Telegram group when the bot (re)starts
- [ ] 15.6 Graceful shutdown: send "Shutting down" message on SIGTERM/SIGINT, flush logs, close database, exit

---

### 16. Testing

Tests are written in TypeScript using Jest. All analysis programs are testable in isolation using fixture data.

- [ ] 16.1 Write unit tests for each analysis program (`src/programs/__tests__/*.test.ts`) using a fixture database with known transaction data — verify output schema and calculations
- [ ] 16.2 Write unit tests for tool invocation via langchain agent executor (`src/routing/__tests__/agent-executor.test.ts`) — verify tool selection, error handling, conversation history
- [ ] 16.3 Write unit tests for token ceiling enforcement (`src/llm/__tests__/token-counter.test.ts`) — verify ceiling triggers, resets at day boundary, pauses LLM calls
- [ ] 16.4 Write integration test for transaction sync job (`src/sync/__tests__/transaction-sync.integration.test.ts`) using a mock Monarch MCP client
- [ ] 16.5 Write smoke test for scheduled push notifications in dry-run mode (`scripts/smoke-test.ts`) — exercises full scheduler → interpretation → push path without actually sending to Telegram
- [ ] 16.6 Write integration test for tool binding and LLM context assembly (`src/routing/__tests__/tool-binding.integration.test.ts`)
- [ ] 16.7 Write integration test for conversation history loading and persistence (`src/routing/__tests__/conversation-history.integration.test.ts`) — verify 20-message cap, order, and per-user isolation
- [ ] 16.8 Document test commands in `DEVELOPMENT.md`: `npm test`, `npm run test:watch`, `npm run test:coverage`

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
