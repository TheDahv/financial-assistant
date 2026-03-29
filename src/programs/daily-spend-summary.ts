import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { ProgramResult } from "../types/programs";
import { round, getDaysAgo } from "./helpers";

interface CategorySpend {
  name: string;
  spent: number;
  count: number;
}

interface DailySpendSummaryOutput {
  date: string;
  totalSpent: number;
  transactionCount: number;
  byCategory: CategorySpend[];
  topTransaction: {
    merchant: string;
    amount: number;
    category: string;
  } | null;
  noteworthy: {
    hasUnusualCategory: boolean;
    hasLargeTransaction: boolean;
  };
}

/**
 * Summarizes previous day's spending by category.
 */
export async function run(
  db: Database,
  _monarch: MonarchClient,
): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();

  try {
    // Calculate yesterday's date
    const dateStr = getDaysAgo(1);

    // Query yesterday's transactions
    const transactions = db
      .prepare(
        `SELECT id, merchant, amount, category
         FROM transactions
         WHERE date = ?
         ORDER BY amount DESC`,
      )
      .all(dateStr) as Array<{
      id: string;
      merchant: string;
      amount: number;
      category: string;
    }>;

    if (transactions.length === 0) {
      const output: DailySpendSummaryOutput = {
        date: dateStr,
        totalSpent: 0,
        transactionCount: 0,
        byCategory: [],
        topTransaction: null,
        noteworthy: {
          hasUnusualCategory: false,
          hasLargeTransaction: false,
        },
      };

      return {
        success: true,
        timestamp,
        program: "daily-spend-summary",
        data: output,
      };
    }

    // Aggregate by category
    const categoryMap = new Map<string, { spent: number; count: number }>();
    let totalSpent = 0;

    for (const tx of transactions) {
      const category = tx.category || "Uncategorized";
      const amount = round(tx.amount);

      const current = categoryMap.get(category) || { spent: 0, count: 0 };
      categoryMap.set(category, {
        spent: round(current.spent + amount),
        count: current.count + 1,
      });

      totalSpent += amount;
    }

    // Format categories (sorted by spend desc)
    const byCategory: CategorySpend[] = Array.from(categoryMap)
      .map(([name, data]) => ({
        name,
        spent: round(data.spent),
        count: data.count,
      }))
      .sort((a, b) => b.spent - a.spent);

    // Get top transaction
    const topTx = transactions[0];
    const topTransaction = topTx
      ? {
          merchant: topTx.merchant || "Unknown",
          amount: round(topTx.amount),
          category: topTx.category || "Uncategorized",
        }
      : null;

    // Calculate daily average (past 30 days)
    const thirtyDaysAgo = getDaysAgo(30);
    const last30Days = db
      .prepare(
        `SELECT SUM(amount) as total, COUNT(*) as count FROM transactions WHERE date >= ?`,
      )
      .get(thirtyDaysAgo) as { total: number; count: number } | undefined;
    const dailyAverage =
      last30Days && last30Days.count > 0
        ? last30Days.total / last30Days.count
        : 0;

    // Flag if any transaction is unusually large (>2x daily average)
    const hasLargeTransaction =
      dailyAverage > 0 &&
      transactions.some((tx) => round(tx.amount) > dailyAverage * 2);

    // Flag if unusual category (not in top 5 most common categories)
    const topCategories = new Set(
      byCategory.slice(0, 5).map((c) => c.name.toLowerCase()),
    );
    const hasUnusualCategory = byCategory.some(
      (c) => !topCategories.has(c.name.toLowerCase()),
    );

    const output: DailySpendSummaryOutput = {
      date: dateStr,
      totalSpent: round(totalSpent),
      transactionCount: transactions.length,
      byCategory,
      topTransaction,
      noteworthy: {
        hasUnusualCategory,
        hasLargeTransaction,
      },
    };

    return {
      success: true,
      timestamp,
      program: "daily-spend-summary",
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: "daily-spend-summary",
      data: {},
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
