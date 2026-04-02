# Monarch Money Data Model

This document describes the structure of data retrieved from the Monarch Money API and how it maps to our local system.

## Core Entities

### Accounts

Accounts represent financial accounts linked to Monarch.

- `id`: Unique identifier (UUID).
- `displayName`: User-friendly name of the account.
- `type.name`: Major category (e.g., `depository`, `credit`, `brokerage`).
- `displayBalance`: The current balance as shown in the UI.
- `currentBalance`: Numerical balance.
- `isAsset`: Boolean indicating if it's an asset or liability.

### Transactions

Transactions are individual line items of spending or income.

- `id`: Unique identifier (UUID).
- `date`: YYYY-MM-DD.
- `amount`: Numerical amount (negative for spending, positive for income).
- `merchant.name`: The name of the merchant.
- `merchant.id`: Unique identifier for the merchant.
- `category.id`: Reference to a Transaction Category.
- `category.name`: Name of the category.
- `accountId`: Reference to the account where the transaction occurred.
- `isRecurring`: Boolean indicating if Monarch has flagged this as recurring.
- `notes`: Optional user notes.

### Categories

Categories are used to classify transactions.

- `id`: Unique identifier (UUID).
- `name`: Name of the category (e.g., "Groceries", "Rent").
- `group.id`: Reference to a Category Group.
- `group.name`: Name of the group (e.g., "Food & Dining").

### Budgets

Budgets define monthly spending targets.

- `monthlyAmountsByCategory`: An array of budget targets per category.
  - `category.id`: Reference to the category.
  - `monthlyAmounts`: Array of month-specific budget data.
    - `month`: YYYY-MM-01.
    - `plannedCashFlowAmount`: The target budget for the month.
    - `actualAmount`: Amount spent so far this month.
    - `remainingAmount`: Budget left for the month.

## Relationships

- **Transactions → Accounts:** Each transaction belongs to exactly one account (`accountId`).
- **Transactions → Categories:** Each transaction is assigned to one category (`category.id`).
- **Categories → Category Groups:** Each category belongs to one group.
- **Budgets → Categories:** Budgets are primarily set at the category level.

## Integration Notes

- **Identifiers:** We use Monarch's UUIDs as our primary keys for accounts and transactions to handle updates and duplicates gracefully.
- **Sync Logic:** When syncing, we look for transactions within a rolling window (e.g., last 90 days) and upsert them based on their Monarch ID.
- **Currency:** All amounts are assumed to be in the currency of the Monarch account (typically USD for our use case).
