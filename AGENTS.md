# Developer Guidelines for Financial Assistant Builders

You are an LLM assistant helping build and extend the household financial assistant system. This file is your reference guide for working in this codebase.

## Quick Navigation

**Start here:**

1. Read [SYSTEM.md](SYSTEM.md) to understand the bot's runtime behavior
2. Read [DEVELOPMENT.md](DEVELOPMENT.md) for directory structure and coding conventions
3. Read [specs/analysis-programs-design.md](specs/analysis-programs-design.md) to understand how analysis programs work
4. Read [specs/financial-assistant-spec.md](specs/financial-assistant-spec.md) to understand the project plan, what is done, and what is next.

**For specific tasks:**

- Adding a new analysis program → [specs/analysis-programs-design.md](specs/analysis-programs-design.md) + [DEVELOPMENT.md](DEVELOPMENT.md)
- Understanding the data model → [specs/data-design.md](specs/data-design.md)
- Understanding LLM integration → [specs/architecture-design.md](specs/architecture-design.md)
- Debugging the scheduler → [SYSTEM.md](SYSTEM.md) Push/Pull Mode sections
- Adding MCP tools → `mcp/tools/` directory and [specs/analysis-programs-design.md](specs/analysis-programs-design.md)

General development guideline: agents may spawn sub-agents, provided that they read this AGENTS.md file and update state on sub-tasks in the relevant specs/financial-assistant-spec.md section.

## Core Principles

1. **Analysis programs are pure computation:** no LLM calls, no network requests, no narrative. Return structured JSON. Query the database and Monarch MCP, compute deterministically.

2. **LLM calls are atomic and token-counted:** each invocation is discrete, checked against daily ceiling, and recorded. No persistent sessions. See [specs/architecture-design.md](specs/architecture-design.md) for details.

3. **Interpretation is a separate step:** runs after program completes, subject to token ceiling, can fail gracefully without failing the program.

4. **Program + Tool completeness:** a program is not complete without its matching MCP tool definition in `mcp/tools/`. Both must be approved and deployed together.

5. **Spec-driven development:** programs do not enter the registry without a reviewed spec in `specs/`. Specs are the contract between user intent and implementation.

6. **Persistent state is in SQLite:** pause state, token usage, conversation history, question log—all live in the database. Restarts do not change assistant behavior.

7. **Interface-first design:** define contracts before implementation. Every module exports interfaces describing inputs, outputs, and side effects.

## Key Decisions

- Tool-driven agent model with MCP tools (not skill-based routing)
- SYSTEM.md defines runtime context, this file (AGENTS.md) guides developers
- Analysis programs produce pure JSON output; interpretation produces narrative
- SQLite persistence for all state (pause, tokens, history, question log)
- Langchain agent executor for atomic, token-counted LLM calls
- Job runner is application-owned (not delegated to LLM platform)

## Database Schema

All state persists to SQLite. Key tables:

- `analysis_results`: program output JSON and narrative
- `bot_state`: pause state, token usage, LLM ceiling tracking
- `conversation_history`: per-user rolling message history (cap 20 messages)
- `question_log`: user queries for pattern analysis
- `program_registry`: scheduled programs with cron expressions and status

See [specs/data-design.md](specs/data-design.md) for complete schema.

## Tools and Tool Pattern

The agent has access to two types of tools:

### Analysis Program Tools
Pre-built analysis programs that produce structured results. Each program:
- Runs deterministically (no LLM calls, pure computation)
- Returns JSON results (category totals, budget variance, etc.)
- Has a corresponding MCP tool definition in `mcp/tools/[name].json`
- Example: `budget_variance`, `daily_spend`, `weekly_category_totals`

### Database Query Tool
`query_database` — Run read-only SELECT queries against the SQLite schema. Use this for ad hoc questions not covered by pre-built programs.

**Security:** Queries are validated to prevent write operations (INSERT, UPDATE, DELETE, DROP, etc.). Query execution is limited to 5 seconds with a 1000-row result limit and 10MB response cap. Error messages are sanitized to prevent schema leakage.

**Usage:** Provide a SELECT query; the tool returns JSON with the result set. See [SYSTEM.md Database Schema](SYSTEM.md#database-schema) for table structures, column types, and enum values.

## LLM System Prompt for Runtime Calls

When the bot invokes the LLM at runtime (interpretation, user queries, question log analysis), it uses the following system prompt structure:

**Role:** "You are a household financial assistant running on a Mac Mini home server. You help track spending, monitor budgets, and understand financial patterns. All data is local; there is no cloud storage or third-party sharing."

**Tools:**
- Analysis programs: `budget_variance`, `daily_spend`, `weekly_category_totals`, `net_worth`, `recurring_transactions`
- Database tool: `query_database` (read-only SELECT queries)

**Constraints:**

- Always reference actual numbers from tool results
- Be direct and practical; avoid hedging
- No financial advice; stick to facts and trends
- Brief narratives for interpretation (3–6 lines)
- Only use `query_database` for SELECT queries; write operations are forbidden
- Check pause state before proceeding
- Daily token ceiling (~30,000) is enforced by the application layer
- Data never leaves the home server

For detailed tool descriptions and invocation rules, see [SYSTEM.md](SYSTEM.md) Pull Mode and Database Schema sections.

## Task State Management

**IMPORTANT:** When you complete a task in a todo list or checklist, you MUST update the task state from `[ ]` to `[X]` immediately upon completion. This applies to:

- Build checklist items in the spec
- Todo lists created during planning
- Test items or verification steps

Update task state in the SAME commit or operation where you complete the work. Do not batch state updates. If a task is partially complete, mark it in progress with `[-]` or leave it incomplete `[ ]`, but mark it complete `[X]` only when fully done and verified.

## Workflow for Building New Features

1. **Plan first:** Read the relevant spec, understand the contract
2. **Verify plan:** Check with the user before starting implementation
3. **Track progress:** Update todo state as you complete subtasks
4. **Verify correctness:** Run tests, check logs, demonstrate the feature works
5. **Document results:** Update the build checklist and capture lessons learned

## Coding Conventions

See [DEVELOPMENT.md](DEVELOPMENT.md) for:

- Directory structure and file organization
- TypeScript conventions
- How to write analysis programs
- How to write MCP tool definitions
- Testing patterns (Jest)
- How to run the system locally
- Security guidelines (no credentials in code, session file handling)

## Common Tasks and Where to Find Guidance

| Task                                 | Reference                                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Write a new analysis program         | [specs/analysis-programs-design.md](specs/analysis-programs-design.md) + [DEVELOPMENT.md](DEVELOPMENT.md) |
| Create an MCP tool definition        | [specs/analysis-programs-design.md](specs/analysis-programs-design.md) + existing `mcp/tools/*.json`      |
| Debug the scheduler                  | [specs/architecture-design.md](specs/architecture-design.md) + [SYSTEM.md](SYSTEM.md)                     |
| Understand token ceiling enforcement | [SYSTEM.md](SYSTEM.md) Token Ceiling section                                                              |
| Add a new Telegram slash command     | [DEVELOPMENT.md](DEVELOPMENT.md) + [specs/architecture-design.md](specs/architecture-design.md)           |
| Modify the database schema           | [specs/data-design.md](specs/data-design.md)                                                              |
| Implement pause state checking       | [SYSTEM.md](SYSTEM.md) Pause State section                                                                |

## When to Ask for Clarification

Before making changes, ask yourself:

1. Do I understand the existing architecture? If not, read the relevant spec.
2. Is this change driven by a spec or a clear user request? If not, ask the user.
3. Will this change break existing behavior? If maybe, verify with the user.
4. Is there a more elegant way to do this? Pause and consider before implementing.

---

**Last updated:** 2026-03-14
**For runtime execution details, see:** [SYSTEM.md](SYSTEM.md)
