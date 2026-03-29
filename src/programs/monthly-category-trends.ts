import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { ProgramResult } from "../types/programs";
import { MonarchBudget } from "../types/monarch";
import { round, calculateVariance } from "./helpers";

interface CategoryTrend {
  name: string;
  monthlyTotals: number[];
  budget: number;
  trend: "increasing" | "decreasing" | "stable";
  monthOverMonthChange: number[];
  monthOverMonthPercentage: number;
  onTrackAverage: boolean;
}

interface MonthlyCategoryTrendsOutput {
  months: string[];
  byCategory: CategoryTrend[];
  insights: {
    fastestGrowing: string | null;
    mostImproved: string | null;
    consistentlyOverBudget: string[];
  };
}

/**
 * Monthly Category Trends: 3-month rolling view per category.
 */
export async function run(
  db: Database,
  monarch: MonarchClient,
): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();

  try {
    // 1. Determine the last 3 full months
    const today = new Date();
    const months: string[] = [];
    for (let i = 3; i >= 1; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      months.push(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      );
    }

    // 2. Fetch budgets for context
    // TODO Read from database snapshot instead
    const budgetsResponse = await monarch.getBudgets();
    const budgets = Array.isArray(budgetsResponse)
      ? (budgetsResponse as MonarchBudget[])
      : [];
    const budgetMap = new Map<string, number>();
    for (const b of budgets) {
      const catName = b.category?.name?.toLowerCase() || "uncategorized";
      budgetMap.set(catName, b.limitAmount);
    }

    // 3. Query monthly totals per category for those months
    const categoryMonthMap = new Map<string, number[]>(); // category -> [m1, m2, m3]

    for (let i = 0; i < months.length; i++) {
      const monthStr = months[i];
      const start = `${monthStr}-01`;
      const end = new Date(
        parseInt(monthStr.split("-")[0]),
        parseInt(monthStr.split("-")[1]),
        0,
      )
        .toISOString()
        .split("T")[0];

      const rows = db
        .prepare(
          `
        SELECT category, SUM(amount) as total
        FROM transactions
        WHERE date >= ? AND date <= ?
        GROUP BY category
      `,
        )
        .all(start, end) as Array<{ category: string; total: number }>;

      for (const row of rows) {
        const cat = row.category || "Uncategorized";
        if (!categoryMonthMap.has(cat)) {
          categoryMonthMap.set(cat, [0, 0, 0]);
        }
        categoryMonthMap.get(cat)![i] = round(row.total);
      }
    }

    // 4. Analyze each category
    const byCategory: CategoryTrend[] = [];
    let fastestGrowing: string | null = null;
    let maxGrowth = -Infinity;
    let mostImproved: string | null = null; // Biggest decrease
    let maxImprovement = Infinity;
    const consistentlyOverBudget: string[] = [];

    for (const [name, totals] of categoryMonthMap) {
      const budget = budgetMap.get(name.toLowerCase()) || 0;

      // Calculate month-over-month changes
      const momChange: number[] = [];
      for (let i = 1; i < totals.length; i++) {
        momChange.push(round(totals[i] - totals[i - 1]));
      }

      // Calculate trend and percentage
      const momPercentage = calculateVariance(totals[2], totals[0]);

      let trend: "increasing" | "decreasing" | "stable" = "stable";
      if (momPercentage > 10) trend = "increasing";
      else if (momPercentage < -10) trend = "decreasing";

      const average = totals.reduce((a, b) => a + b, 0) / totals.length;
      const onTrackAverage = budget === 0 || average <= budget;

      if (budget > 0 && totals.every((t) => t > budget)) {
        consistentlyOverBudget.push(name);
      }

      if (momPercentage > maxGrowth) {
        maxGrowth = momPercentage;
        fastestGrowing = name;
      }

      if (momPercentage < maxImprovement) {
        maxImprovement = momPercentage;
        mostImproved = name;
      }

      byCategory.push({
        name,
        monthlyTotals: totals,
        budget,
        trend,
        monthOverMonthChange: momChange,
        monthOverMonthPercentage: momPercentage,
        onTrackAverage,
      });
    }

    const output: MonthlyCategoryTrendsOutput = {
      months,
      byCategory: byCategory.sort(
        (a, b) => b.monthlyTotals[2] - a.monthlyTotals[2],
      ),
      insights: {
        fastestGrowing,
        mostImproved: maxImprovement < -5 ? mostImproved : null,
        consistentlyOverBudget,
      },
    };

    return {
      success: true,
      timestamp,
      program: "monthly-category-trends",
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: "monthly-category-trends",
      data: {},
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
