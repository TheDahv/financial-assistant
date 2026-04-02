import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { ProgramResult } from "../types/programs";
import { calculateVariance, formatDate, getDaysAgo, round } from "./helpers";
import { DBTransactionAggregate } from "../types/monarch";

type trendDirection = "up" | "down" | "stable";

interface CategoryTotals {
  name: string;
  spent: number;
  count: number;
  dailyAverage: number;
  trend: trendDirection;
}

interface WeeklyCategoryTotalsOutput {
  period: {
    startDate: string;
    endDate: string;
    days: number;
  };
  byCategory: CategoryTotals[];
  totalSpent: number;
  comparison: {
    previousWeek: number;
    weekOverWeek: number; // percentage
    trendDirection: trendDirection;
  };
}

/**
 * Analyzes spending by category for the trailing 7 days.
 */
export async function run(
  db: Database,
  _monarch: MonarchClient,
): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();

  try {
    const today = new Date();
    const endDate = formatDate(today);

    // Get start date (7 days ago)
    const startDate = getDaysAgo(7);

    // Get previous week start/end (same day of week, week before)
    const prevStartDate = getDaysAgo(14);
    const prevEndDate = getDaysAgo(8);

    // Query current week transactions
    const query = `SELECT category, SUM(ABS(amount)) as total, COUNT(*) as count
         FROM transactions
         WHERE category NOT IN ('Paychecks', 'Other Income') AND date >= ? AND date <= ?
         GROUP BY category
         ORDER BY total DESC`;
    const currentWeek = db
      .prepare(query)
      .all(startDate, endDate) as DBTransactionAggregate[];

    // Query previous week for comparison
    const prevWeek = db
      .prepare(query)
      .all(prevStartDate, prevEndDate) as DBTransactionAggregate[];

    const currentWeekTotal = currentWeek.reduce(
      (sum, row) => sum + row.total,
      0,
    );
    const previousWeekTotal = prevWeek.reduce((sum, row) => sum + row.total, 0);

    // Calculate week-over-week change
    const weekOverWeek = calculateVariance(currentWeekTotal, previousWeekTotal);

    // Determine trend direction
    let trendDirection: trendDirection = "stable";
    if (weekOverWeek > 5) trendDirection = "up";
    else if (weekOverWeek < -5) trendDirection = "down";

    // Build category breakdown
    const prevByCategory: { [key: string]: number } = {};
    prevWeek.reduce(
      (memo, row) => ({ ...memo, [row.category]: row.total }),
      prevByCategory,
    );
    const byCategory: CategoryTotals[] = currentWeek.map((row) => {
      const spent = round(row.total);
      const dailyAverage = round(spent / 7);

      return {
        name: row.category || "Uncategorized",
        spent,
        count: row.count,
        dailyAverage,
        trend: prevByCategory[row.category] <= spent ? "up" : "down",
      };
    });

    const output: WeeklyCategoryTotalsOutput = {
      period: {
        startDate,
        endDate,
        days: 7,
      },
      byCategory,
      totalSpent: round(currentWeekTotal),
      comparison: {
        previousWeek: round(previousWeekTotal),
        weekOverWeek,
        trendDirection,
      },
    };

    return {
      success: true,
      timestamp,
      program: "weekly-category-totals",
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: "weekly-category-totals",
      data: {},
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
