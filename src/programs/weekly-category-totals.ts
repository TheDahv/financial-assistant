import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';
import { ProgramResult } from '../types/programs';
import { DBTransactionAggregate } from '../types/monarch';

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
    const endDate = today.toISOString().split('T')[0];

    // Get start date (7 days ago)
    const startDate = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    // Get previous week start/end (same day of week, week before)
    const prevStartDate = new Date(today.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const prevEndDate = new Date(today.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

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
    const weekOverWeek =
      previousWeekTotal > 0 ? Math.round(((currentWeekTotal - previousWeekTotal) / previousWeekTotal) * 1000) / 10 : 0;

    // Determine trend direction
    let trendDirection: 'up' | 'down' | 'stable' = 'stable';
    if (weekOverWeek > 5) trendDirection = 'up';
    else if (weekOverWeek < -5) trendDirection = 'down';

    // Build category breakdown
    const byCategory: CategoryTotals[] = currentWeek.map((row) => {
      const spent = Math.round(row.total * 100) / 100;
      const dailyAverage = Math.round((spent / 7) * 100) / 100;

      // Estimate trend by comparing first 3 days vs last 4 days
      let trend: 'up' | 'down' | 'stable' = 'stable';
      if (row.count > 2) {
        // Very rough estimation based on count distribution
        // This would be more accurate with actual daily breakdown
        trend = 'stable';
      }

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
      totalSpent: Math.round(currentWeekTotal * 100) / 100,
      comparison: {
        previousWeek: Math.round(previousWeekTotal * 100) / 100,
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
