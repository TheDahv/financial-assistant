/**
 * Types for Monarch Money API responses.
 * These model the actual structures returned by the Monarch Money API.
 * Note: The monarchmoney library's types are incomplete/incorrect, so we define our own.
 */

export interface MonarchMerchant {
  name: string;
  id?: string;
  transactionsCount?: number;
  logoUrl?: string;
  recurringTransactionStream?: any;
}

export interface MonarchBudget {
  id: string;
  category?: {
    id: string;
    name: string;
  };
  limitAmount: number;
  period?: string;
  startDate?: string;
  endDate?: string;
}

export interface MonarchCategory {
  id: string;
  name: string;
  parent?: MonarchCategory;
}

export interface MonarchCategoryGroupMonthlyAmount {
  categoryGroup: {
    id: string;
  };
  monthlyAmounts: {
    month: string;
    plannedCashFlowAmount: number;
    actualAmount: number;
    remainingAmount: number;
  }[];
}

export interface MonarchCategoryGroup {
  id: string;
  name: string;
  updatedAt: string;
}

export interface MonarchAccount {
  id: string;
  displayName: string;
  type: {
    name: string;
  };
  currentBalance: number;
  currency?: string;
}

export interface MonarchTransaction {
  id: string;
  date: string;
  merchant: MonarchMerchant; // Correct structure: merchant.name not merchantName
  amount: number;
  category?: MonarchCategory;
  account: MonarchAccount;
  notes?: string;
}

/**
 * Database transaction row as returned from SQLite queries.
 */
export interface DBTransaction {
  id: string;
  date: string;
  merchant: string;
  amount: number;
  category: string;
  account_id: string;
  account_name: string;
  notes: string | null;
  synced_at: string;
  created_at: string;
}

/**
 * Aggregated transaction query result (with SUM and COUNT).
 */
export interface DBTransactionAggregate {
  category: string;
  total: number;
  count: number;
}

export interface DBBudget {
  id: string;
  category: string;
  total: number;
  actual: number;
  remaining: number;
  lastSynced: string;
  updated: string;
}
