/**
 * Types for Monarch Money API responses.
 * These model the structures returned by the monarchmoney library.
 */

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
  merchantName?: string;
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
