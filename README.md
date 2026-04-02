# Family Financial Assistant

A household financial assistant that connects to Monarch Money and communicates with two users via a shared Telegram group. The system is designed to be frugal with LLM API calls: routine analysis is handled by deterministic TypeScript programs that run on a schedule and write structured results to a local SQLite database. The LLM is invoked only for interpretation of results, answering questions, and authoring new analysis specs collaboratively with users.

The system runs persistently on an always-on home server (Mac Mini). There is no cloud infrastructure. All financial data stays local.

## Architecture at a Glance

- **Push Mode:** Scheduled analysis programs execute on cron schedules. They query the database and Monarch Money API, returning structured JSON results. An interpretation agent then invokes the LLM with AGENTS.md as context to produce a brief narrative, which is pushed to Telegram.

- **Pull Mode:** A user messages the bot. The bot logs the question and passes it to a langchain agent executor with AGENTS.md as system prompt and available MCP tool definitions. The LLM decides whether to invoke a tool or answer ad hoc.

- **Tool-Driven Agent Model:** MCP tool definitions enable the LLM to identify when to invoke each tool. A slash command (e.g., `/daily`) bypasses tool selection and directly invokes the matching tool. A program is not considered complete until its matching MCP tool definition exists.

## Key Features

- **Local-First:** All financial data stays on the home server. No cloud storage or third-party sharing.
- **Frugal LLM Usage:** Deterministic programs produce JSON; only interpretation and user queries invoke the LLM. Daily token ceiling prevents runaway costs.
- **Tool-Driven Agent:** LLM decides when to invoke analysis tools or query the database directly. Tools are bound to analysis programs and ad hoc queries via MCP definitions.
- **Atomic LLM Calls:** Every LLM interaction is discrete, token-counted, and subject to a daily budget. No persistent session state.
- **Persistent State:** Pause state, token usage, conversation history, and question logs live in SQLite. Restarts do not change behavior.
- **Scheduled Analysis:** Analysis programs run on configurable cron schedules (daily, weekly, monthly). Results are cached in the database and interpreted on demand.

## Project Structure

```
financial-assistant/
├── README.md                          # This file
├── SYSTEM.md                          # Runtime system prompt (push/pull modes)
├── AGENTS.md                          # LLM system prompt (included in all invocations)
├── DEVELOPMENT.md                     # Developer reference and conventions
├── .env.example                       # Environment variables template
├── .gitignore                         # Git ignore rules
├── package.json                       # Node.js dependencies
│
├── src/
│   ├── core/
│   │   ├── database.ts                # SQLite connection and schema
│   │   └── monarch-client.ts          # MCP server calls
│   ├── repositories/
│   │   ├── transaction.ts
│   │   ├── account.ts
│   │   └── analysis-result.ts
│   ├── programs/                      # Analysis programs (pure computation)
│   │   ├── budget-variance.ts
│   │   ├── daily-spend-summary.ts
│   │   ├── weekly-category-totals.ts
│   │   └── recurring-transactions.ts
│   ├── bot/
│   │   └── telegram.ts                # Telegram message listener and routing
│   ├── routing/
│   │   ├── agent-executor.ts          # Langchain agent with AGENTS.md + MCP tools
│   │   └── tool-wrapper.ts            # Tool binding to analysis programs
│   ├── interpretation/
│   │   └── agent.ts                   # Program result → LLM narrative
│   ├── llm/
│   │   ├── client.ts                  # Langchain wrapper for provider abstraction
│   │   └── token-counter.ts
│   └── scheduler/
│       └── job-runner.ts              # Application-owned scheduler
│
├── scripts/
│   ├── verify-monarch.ts              # Test Monarch MCP connectivity
│   ├── verify-db.ts                   # Test database schema
│   └── healthcheck.ts                 # Overall system health check
│
├── mcp/
│   └── tools/                         # MCP tool definitions (JSON)
│       ├── budget-variance.json
│       ├── daily-spend.json
│       ├── weekly-category-totals.json
│       └── recurring-transactions.json
│
├── specs/
│   ├── financial-assistant-spec.md    # Build checklist and spec overview
│   ├── analysis-programs-design.md    # Detailed program specifications
│   ├── architecture-design.md         # Architecture and design principles
│   └── data-design.md                 # SQLite schema and data model
│
└── tests/
    ├── fixtures/                      # Test data and fixtures
    └── integration/                   # Integration tests
```

## Quick Start

### Prerequisites

- Node.js 18+
- npm
- macOS (LaunchAgent for persistence)
- Monarch Money account
- Telegram bot token and group chat ID

### Setup

1. **Clone and install:**

   ```bash
   git clone <repo-url>
   cd financial-assistant
   npm install
   ```

2. **Configure environment:**

   ```bash
   cp .env.example .env
   # Edit .env with your credentials:
   # - Monarch email, password, MFA secret
   # - LLM API key and model
   # - Telegram bot token and group chat ID
   # - Whitelisted user IDs
   # - Database path and token ceiling
   ```

3. **Verify connectivity:**

   ```bash
   npm run verify-monarch
   npm run verify-db
   npm run healthcheck
   ```

4. **Register analysis programs:**

   ```bash
   npm run register-program -- \
     --script src/programs/daily-spend-summary.ts \
     --cron "30 8 * * *" \
     --name daily-spend-summary \
     --description "Previous day's spending breakdown"
   ```

5. **Start the application:**
   ```bash
   npm start
   ```

### Commands

- `npm start` — Run the application (job runner + Telegram bot)
- `npm test` — Run unit tests
- `npm run test:watch` — Run tests in watch mode
- `npm run test:coverage` — Generate coverage report
- `npm run verify-monarch` — Test Monarch MCP connectivity
- `npm run verify-db` — Verify database schema and integrity
- `npm run healthcheck` — Check all system components
- `npm run register-program` — Register a new analysis program
- `npm run list-programs` — Show all registered programs and status
- `npm run run-program <name>` — Manually trigger a program (development only)

## How It Works

### Scheduled Analysis (Push Mode)

1. Job runner wakes on cron tick (e.g., 8:30am for daily spend summary)
2. Program executes: queries database and Monarch, returns JSON result
3. Result is stored to `analysis_results` table
4. Interpretation agent is triggered:
   - Loads AGENTS.md (system prompt)
   - Checks token ceiling
   - Invokes LLM to produce narrative (3–6 lines)
   - Stores narrative back to database
5. If program is scheduled for push, notification is sent to Telegram

### User Queries (Pull Mode)

1. User sends message to Telegram group
2. Bot logs message to `question_log`
3. Bot passes message to langchain agent executor with:
   - AGENTS.md as system prompt
   - Available tools: analysis programs (budget_variance, daily_spend, etc.) and ad hoc database queries
4. LLM decides: invoke a tool or answer ad hoc?
5. If tool invoked: result is passed back to LLM for final answer
6. Response is stored to `conversation_history` and sent to Telegram

### Tools Pattern

The bot exposes tools to the LLM via two mechanisms:

**Analysis Program Tools:** Pre-built programs that produce structured results (budget variance, daily spending, etc.). Each program has a corresponding MCP tool definition in `mcp/tools/[name].json`.

**Ad Hoc Database Tool:** `query_database` allows the LLM to run read-only SELECT queries against the database schema. This is useful for answering questions not covered by pre-built programs. Queries are validated for safety (no write operations), subject to timeout (5s) and result size limits (1000 rows, 10MB).

### Pause and Token Ceiling

- `/pause` command disables all scheduled runs and LLM calls
- `/resume` clears pause state
- Daily token ceiling (default 30,000) prevents runaway costs
- When ceiling is reached, bot sends notification and pauses further LLM calls until next day

## Key Design Principles

- **Interface-First:** Define contracts before implementation. Every module exports TypeScript interfaces.
- **Pure Computation:** Analysis programs have no side effects, make no LLM calls, and return structured JSON.
- **Atomic LLM Calls:** Every invocation is discrete, token-counted, and subject to daily budget.
- **Determinism:** Programs produce the same output for the same input; results are testable with fixture data.
- **Resilience:** Failures are logged and handled gracefully. Pause state and restart behavior are persistent.

## Documentation

- **AGENTS.md** — System prompt for local AI-assisted development.
- **SYSTEM.md** — System prompt for runtime LLM analysis and responses. Covers push/pull modes, pause state, token ceiling, conversation history.
- **DEVELOPMENT.md** — Developer reference. Directory structure, coding conventions, testing patterns, how to run the system.
- **specs/architecture-design.md** — Detailed architecture, job runner design, LLM interaction model, component reuse, error handling.
- **specs/analysis-programs-design.md** — Specification for each analysis program: inputs, outputs, edge cases.
- **specs/data-design.md** — SQLite schema, data contracts, sync strategies.

## Telegram Commands

### Tool Shortcuts (Direct Invocation)

- `/daily` — Yesterday's spending summary
- `/weekly` — Last 7 days' category totals and trends
- `/budget` — Budget performance by category
- `/recurring` — Subscriptions and recurring charges

### System Commands

- `/programs` — List all registered analysis programs with status
- `/specs` — Show pending specs awaiting approval
- `/pause` — Disable all scheduled runs and LLM calls
- `/resume` — Re-enable scheduler and LLM

### Natural Language

Send any question to the group; the bot will process it and route it to a tool or answer ad hoc.

## Conversation History

The bot maintains a rolling conversation history (20 most recent messages per user) in SQLite. This enables multi-turn conversations: the LLM has context of previous messages and can follow up naturally.

## Testing

- **Unit Tests:** Jest tests co-located with source (`src/**/__tests__/*.test.ts`)
- **Integration Tests:** End-to-end tests in `tests/integration/`
- **Fixtures:** Test data in `tests/fixtures/`

Example:

```bash
npm test -- budget-variance.test.ts
npm run test:watch -- programs/
npm run test:coverage
```

## Persistence

All state lives in SQLite:

- Program registry and execution history
- Analysis results (JSON + narrative)
- Daily token usage
- Conversation history
- Question log
- Pause state

The application persists via a macOS LaunchAgent that starts on login and restarts if the process exits.

## Development Workflow

See **DEVELOPMENT.md** for:

- How to write analysis programs
- How to write MCP tools
- Security guidelines
- Testing patterns
- How to run the system

## Support

For questions or issues, see the development guide or submit an issue in GitHub.
