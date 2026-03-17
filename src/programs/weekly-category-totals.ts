import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';
import { ProgramResult } from '../types/programs';
import { DBTransactionAggregate } from '../types/monarch';
import { round, formatDate, getDaysAgo, calculateVariance } from './helpers';

interface CategoryTotals {
  name: string;
  spent: number;
  count: number;
  dailyAverage: number;
  trend: 'up' | 'down' | 'stable';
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
    trendDirection: 'up' | 'down' | 'stable';
  };
}

/**
 * Analyzes spending by category for the trailing 7 days.
 */
export async function run(db: Database, monarch: MonarchClient): Promise<ProgramResult> {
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
    const currentWeek = db
      .prepare(
        `SELECT category, SUM(amount) as total, COUNT(*) as count
         FROM transactions
         WHERE date >= ? AND date <= ?
         GROUP BY category
         ORDER BY total DESC`
      )
      .all(startDate, endDate) as DBTransactionAggregate[];

    // Query previous week for comparison
    const prevWeek = db
      .prepare(`SELECT SUM(amount) as total FROM transactions WHERE date >= ? AND date <= ?`)
      .get(prevStartDate, prevEndDate) as { total: number } | undefined;

    const currentWeekTotal = currentWeek.reduce((sum, row) => sum + row.total, 0);
    const previousWeekTotal = prevWeek && prevWeek.total ? prevWeek.total : 0;

    // Calculate week-over-week change
    const weekOverWeek = calculateVariance(currentWeekTotal, previousWeekTotal);

    // Determine trend direction
    let trendDirection: 'up' | 'down' | 'stable' = 'stable';
    if (weekOverWeek > 5) trendDirection = 'up';
    else if (weekOverWeek < -5) trendDirection = 'down';

    // Build category breakdown
    const byCategory: CategoryTotals[] = currentWeek.map((row) => {
      const spent = round(row.total);
      const dailyAverage = round(spent / 7);

      // Estimate trend (simplified)
      const trend: 'up' | 'down' | 'stable' = 'stable';

      return {
        name: row.category || 'Uncategorized',
        spent,
        count: row.count,
        dailyAverage,
        trend,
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
      program: 'weekly-category-totals',
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: 'weekly-category-totals',
      data: {},
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
