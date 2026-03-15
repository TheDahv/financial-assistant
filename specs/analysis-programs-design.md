# Analysis Programs Design

## Overview

Analysis programs are pure computation functions that:
- Query the local SQLite database and/or live Monarch data
- Compute a metric or aggregate deterministically
- Return a structured JSON result
- Produce no narrative text, make no LLM calls
- Are invoked by the job runner on a schedule
- Each has a corresponding MCP tool definition for tool invocation and LLM routing

## Program Contracts

Each program implements this interface:

```typescript
interface AnalysisProgram {
  name: string;              // e.g. "budget-variance"
  cron: string;              // Schedule: "0 9 * * *"

  // The actual computation
  run(db: Database, monarch: MonarchClient): Promise<ProgramResult>;
}

interface ProgramResult {
  success: boolean;
  timestamp: ISO8601;        // When this was computed
  program: string;           // Which program produced this
  data: Record<string, any>; // The actual metrics
  error?: string;            // If success: false
}
```

---

## Program Specifications

### 1. budget-variance

**Purpose:** Monthly budget performance — what categories are on track, which are over?

**Trigger:** Daily at 6am (before morning check-in)

**Input Data:**
- Current month's transactions from Monarch (grouped by category)
- Budget configuration from Monarch (monthly limits per category)

**Output Schema:**
```json
{
  "month": "2026-03",
  "asOf": "2026-03-14",
  "daysIntoMonth": 14,
  "categories": [
    {
      "name": "Groceries",
      "budget": 500,
      "spent": 320,
      "remaining": 180,
      "variance": -36,
      "paceToLimit": 0.73,
      "onTrack": true
    },
    {
      "name": "Dining",
      "budget": 200,
      "spent": 280,
      "remaining": -80,
      "variance": 40,
      "paceToLimit": 1.4,
      "onTrack": false
    }
  ],
  "summary": {
    "totalBudget": 2500,
    "totalSpent": 1890,
    "totalRemaining": 610,
    "categoriesOnTrack": 6,
    "categoriesOverBudget": 2
  }
}
```

**Logic:**
- Fetch categories from Monarch
- Sum MTD transactions per category
- Compare to monthly budget
- Calculate variance % and pace-to-limit
- Flag if on track (based on daily burn rate)

---

### 2. daily-spend-summary

**Purpose:** "What did I spend yesterday?" — snapshot of the previous day

**Trigger:** Daily at 6:30am (before push notification)

**Input Data:**
- Transactions from yesterday
- Categories and merchants

**Output Schema:**
```json
{
  "date": "2026-03-13",
  "totalSpent": 87.45,
  "transactionCount": 5,
  "byCategory": [
    {
      "name": "Coffee & Tea",
      "spent": 12.50,
      "count": 2
    },
    {
      "name": "Groceries",
      "spent": 45.00,
      "count": 1
    },
    {
      "name": "Transport",
      "spent": 29.95,
      "count": 2
    }
  ],
  "topTransaction": {
    "merchant": "Whole Foods",
    "amount": 45.00,
    "category": "Groceries"
  },
  "noteworthy": {
    "hasUnusualCategory": false,
    "hasLargeTransaction": false
  }
}
```

**Logic:**
- Query transactions for date = yesterday
- Group by category
- Sort by spend, identify top transaction
- Flag if any transaction >2x daily average (noteworthy)

---

### 3. weekly-category-totals

**Purpose:** "How much am I spending per category this week?" — trailing 7 days

**Trigger:** Every Sunday at 6:30pm (before weekly push)

**Input Data:**
- Transactions from last 7 days
- Categories

**Output Schema:**
```json
{
  "period": {
    "startDate": "2026-03-08",
    "endDate": "2026-03-14",
    "days": 7
  },
  "byCategory": [
    {
      "name": "Groceries",
      "spent": 310,
      "count": 8,
      "dailyAverage": 44.29,
      "trend": "stable"
    },
    {
      "name": "Dining",
      "spent": 125,
      "count": 5,
      "dailyAverage": 17.86,
      "trend": "up"
    }
  ],
  "totalSpent": 890,
  "comparison": {
    "previousWeek": 850,
    "weekOverWeek": 4.7,
    "trendDirection": "up"
  }
}
```

**Logic:**
- Query transactions for last 7 calendar days
- Group by category, compute totals and daily averages
- Compare to previous week (same day-of-week)
- Flag trend direction (up, down, stable)

---

### 4. monthly-category-trends

**Purpose:** "What's changing month-to-month?" — rolling 3-month view per category

**Trigger:** First day of month at 6am

**Input Data:**
- Transactions from last 3 months
- Categories
- Budget limits (for context)

**Output Schema:**
```json
{
  "months": ["2025-12", "2026-01", "2026-02"],
  "byCategory": [
    {
      "name": "Groceries",
      "monthlyTotals": [450, 480, 500],
      "budget": 500,
      "trend": "increasing",
      "monthOverMonthChange": [6.7, 4.2],
      "monthOverMonthPercentage": 10.2,
      "onTrackAverage": true
    },
    {
      "name": "Discretionary",
      "monthlyTotals": [200, 150, 175],
      "budget": 250,
      "trend": "stable",
      "monthOverMonthChange": [-25, 25],
      "monthOverMonthPercentage": -12.5,
      "onTrackAverage": true
    }
  ],
  "insights": {
    "fastestGrowing": "Groceries",
    "mostImproved": "Dining",
    "consistentlyOverBudget": ["Discretionary"]
  }
}
```

**Logic:**
- Query last 3 calendar months of transactions
- Group by month and category
- Calculate month-over-month change
- Identify trend (increasing, decreasing, stable)
- Compare averages against budgets

---

### 5. net-worth-snapshot

**Purpose:** "What are my account balances?" — current moment in time

**Trigger:** Daily at 6:30am (before any other analysis)

**Input Data:**
- All accounts from Monarch (checking, savings, credit cards, investments)
- Account types and balances

**Output Schema:**
```json
{
  "timestamp": "2026-03-14T07:00:00Z",
  "accounts": [
    {
      "name": "Checking",
      "type": "checking",
      "balance": 5200.45,
      "currency": "USD"
    },
    {
      "name": "Savings",
      "type": "savings",
      "balance": 25000.00,
      "currency": "USD"
    },
    {
      "name": "Investment Account",
      "type": "investment",
      "balance": 75000.00,
      "currency": "USD"
    }
  ],
  "summary": {
    "totalAssets": 105200.45,
    "liquidAssets": 30200.45,
    "byType": {
      "checking": 5200.45,
      "savings": 25000.00,
      "investment": 75000.00
    }
  },
  "change": {
    "sinceYesterday": 250.00,
    "sinceLastMonth": 1500.00,
    "percentChangeMonth": 1.45
  }
}
```

**Logic:**
- Fetch all accounts from Monarch
- Sum by type and total
- Compare to yesterday and last month (from database history)
- Calculate changes and percentage changes

---

### 6. recurring-transactions

**Purpose:** "What recurring charges do I have?" — subscriptions, regular bills, etc.

**Trigger:** First day of month at 11am

**Input Data:**
- All transactions from last 120 days (to detect recurring patterns)
- Merchants and amounts
- Previous month's identified recurring charges

**Output Schema:**
```json
{
  "asOf": "2026-03-01",
  "lookbackDays": 120,
  "recurring": [
    {
      "id": "recurring_spotify",
      "merchant": "Spotify",
      "amount": 14.99,
      "frequency": "monthly",
      "lastSeen": "2026-03-01",
      "occurrences": 3,
      "daysApart": [30, 31],
      "category": "Entertainment",
      "status": "active",
      "isNew": false,
      "confidence": 0.95
    },
    {
      "id": "recurring_gym",
      "merchant": "24 Hour Fitness",
      "amount": 49.99,
      "frequency": "monthly",
      "lastSeen": "2026-02-28",
      "occurrences": 3,
      "daysApart": [31, 29],
      "category": "Health & Fitness",
      "status": "active",
      "isNew": false,
      "confidence": 0.92
    },
    {
      "id": "recurring_coffee",
      "merchant": "Local Coffee Co",
      "amount": 6.50,
      "frequency": "daily",
      "lastSeen": "2026-03-14",
      "occurrences": 45,
      "daysApart": null,
      "category": "Coffee & Tea",
      "status": "active",
      "isNew": false,
      "confidence": 0.88
    }
  ],
  "changes": {
    "newRecurring": [
      {
        "merchant": "HBO Max",
        "amount": 19.99,
        "frequency": "monthly",
        "confidence": 0.78,
        "flagged": "new subscription detected"
      }
    ],
    "missingRecurring": [
      {
        "merchant": "Old VPN Service",
        "lastSeen": "2026-01-15",
        "expectedFrequency": "monthly",
        "flagged": "recurring charge not seen in 2 months"
      }
    ]
  },
  "summary": {
    "totalRecurringMonthly": 340.97,
    "countActive": 8,
    "countDaily": 1,
    "countWeekly": 2,
    "countMonthly": 5
  }
}
```

**Logic:**
- Query last 120 days of transactions
- For each merchant+amount combination, check:
  - How many times does it appear?
  - What are the intervals between appearances?
  - Is the interval regular (monthly, weekly, daily)?
- Confidence scoring: based on regularity of intervals
- Compare against previous month's detected recurring to find new/missing
- Flag unusual changes for user attention

---

## Interpretation Guidance

Programs produce raw JSON output. The interpretation agent must turn this into a brief, user-friendly narrative (3–6 lines). While all programs use AGENTS.md as the system prompt, implementers should be aware of the key numbers in each program's output:

| Program | Key Numbers to Highlight | Interpretation Priority |
|---------|--------------------------|------------------------|
| **budget-variance** | Categories over budget, % variance, on-track count | Emphasize overspending categories and days remaining in month |
| **daily-spend-summary** | Total spent, top transaction, category breakdown | Highlight largest transactions and categories; call out unusual spending |
| **weekly-category-totals** | Total spent this week, week-over-week trend, trending categories | Emphasize categories with biggest increases; compare to previous week |
| **monthly-category-trends** | Fastest growing category, consistent overspenders, month-over-month % | Highlight trends and patterns; flag categories consistently over budget |
| **net-worth-snapshot** | Total assets, changes (since yesterday/month), liquid vs. invested | Lead with significant changes; note gains or losses |
| **recurring-transactions** | New subscriptions, canceled charges, total monthly recurring | Highlight new recurring charges and cancellations; summarize monthly commitment |

The interpretation agent loads AGENTS.md and receives the program's raw JSON output, then invokes the LLM with: `system_prompt=AGENTS.md` + `"Interpret this [program_type] analysis as a 3–6 line narrative: [JSON]"`.

---

## Design Principles

**All programs must:**
1. Be deterministic (same input data → same output)
2. Return results even with partial data (no crashes)
3. Include a `timestamp` showing when they ran
4. Include a `success` flag and optional `error` for failures
5. Not produce narrative text (that's the LLM's job)
6. Not make network requests except to Monarch (and only for data, not interpretation)
7. Be testable with fixture data

**All results stored to `analysis_results` table with:**
- Program name
- Result JSON
- Timestamp
- Narrative (added later by interpretation agent, nullable initially)
