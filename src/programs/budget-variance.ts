import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { ProgramResult } from "../types/programs";
import { DBBudget } from "../types/monarch";
import { round, formatDate } from "./helpers";

interface CategoryBudgetVariance {
  name: string;
  budget: number;
  spent: number;
  remaining: number;
  variance: number; // percentage: (spent - budget) / budget * 100
  paceToLimit: number; // (spent so far) / (budget * (days elapsed / days in month))
  onTrack: boolean;
}

interface BudgetVarianceOutput {
  month: string;
  asOf: string;
  daysIntoMonth: number;
  categories: CategoryBudgetVariance[];
  summary: {
    totalBudget: number;
    totalSpent: number;
    totalRemaining: number;
    categoriesOnTrack: number;
    categoriesOverBudget: number;
  };
}

/**
 * Analyzes monthly budget performance: MTD spend vs. budget per category.
 */
export async function run(
  db: Database,
  _monarch: MonarchClient,
): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();
  const today = new Date();
  const month =
    today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, "0");
  const asOf = formatDate(today);
  const budgets = db
    .prepare(
      `SELECT id, category, total, actual, remaining, last_synced, updated_at
       FROM budgets
       WHERE category <> 'Income'
       ORDER BY total DESC
        `,
    )
    .all() as DBBudget[];

  // Calculate days into month
  const daysInMonth = new Date(
    today.getFullYear(),
    today.getMonth() + 1,
    0,
  ).getDate();
  const daysIntoMonth = today.getDate();

  const categories: CategoryBudgetVariance[] = budgets.map((b) => ({
    name: b.category,
    budget: b.total,
    spent: b.actual,
    remaining: b.remaining,
    variance: ((b.actual - b.total) / b.total) * 100,
    paceToLimit: b.actual / (b.total * (daysIntoMonth / daysInMonth)),
    onTrack: b.actual <= b.total,
  }));

  const totalRemaining = categories.reduce(
    (val, { remaining }) => val + remaining,
    0,
  );
  const totalBudget = categories.reduce((val, { budget }) => val + budget, 0);
  const totalSpent = categories.reduce((val, { spent }) => val + spent, 0);
  const categoriesOnTrack = categories.filter(({ onTrack }) => onTrack).length;
  const categoriesOverBudget = categories.filter(
    ({ onTrack }) => !onTrack,
  ).length;

  const output: BudgetVarianceOutput = {
    month,
    asOf,
    daysIntoMonth,
    categories,
    summary: {
      totalBudget: round(totalBudget),
      totalSpent: round(totalSpent),
      totalRemaining: round(totalRemaining),
      categoriesOnTrack,
      categoriesOverBudget,
    },
  };

  return {
    success: true,
    timestamp,
    program: "budget-variance",
    data: output,
  };
}
