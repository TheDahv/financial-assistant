import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';
import { ProgramResult } from '../types/programs';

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
export async function run(db: Database, monarch: MonarchClient): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();

  try {
    // Get today's date and month boundaries
    const today = new Date();
    const month = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');
    const asOf = today.toISOString().split('T')[0];

    // Calculate days into month
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const daysIntoMonth = today.getDate();

    // Fetch budgets from Monarch
    const budgetsResponse: any = await monarch.getBudgets();
    let budgets: any[] = [];

    if (Array.isArray(budgetsResponse)) {
      budgets = budgetsResponse;
    } else if (budgetsResponse && typeof budgetsResponse === 'object') {
      // Handle object responses
      budgets = (budgetsResponse as any).budgets || Object.values(budgetsResponse);
    }

    const budgetMap = new Map<string, number>();

    for (const budget of budgets) {
      // Normalize category name
      const categoryName = budget?.category?.name || 'Uncategorized';
      budgetMap.set(categoryName.toLowerCase(), budget?.limitAmount || 0);
    }

    // Query MTD transactions from database
    const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`;
    const mtdTransactions = db
      .prepare(
        `SELECT category, SUM(amount) as total, COUNT(*) as count
         FROM transactions
         WHERE date >= ? AND date <= ?
         GROUP BY category`
      )
      .all(monthStart, asOf) as any[];

    // Build category analysis
    const categoryMap = new Map<string, CategoryBudgetVariance>();
    let totalBudget = 0;
    let totalSpent = 0;

    // Add all transactions
    for (const tx of mtdTransactions) {
      const categoryName = tx.category || 'Uncategorized';
      const categoryLower = categoryName.toLowerCase();
      const spent = Math.round(tx.total * 100) / 100; // Round to cents

      const budget = budgetMap.get(categoryLower) || 0;
      const remaining = budget - spent;
      const variance = budget > 0 ? Math.round(((spent - budget) / budget) * 1000) / 10 : 0; // percentage
      const paceToLimit = budget > 0 ? spent / (budget * (daysIntoMonth / daysInMonth)) : 0;
      const onTrack = paceToLimit <= 1.0; // On track if pace is <= 1.0

      categoryMap.set(categoryName, {
        name: categoryName,
        budget,
        spent,
        remaining,
        variance,
        paceToLimit: Math.round(paceToLimit * 100) / 100,
        onTrack,
      });

      totalBudget += budget;
      totalSpent += spent;
    }

    // Add categories with budgets but no transactions
    for (const [categoryLower, budget] of budgetMap) {
      if (!categoryMap.has(categoryLower)) {
        // Find original case from monarch
        let original = categoryLower;
        for (const b of budgets) {
          const bCategoryName = ((b as any).category?.name || 'Uncategorized').toLowerCase();
          if (bCategoryName === categoryLower) {
            original = (b as any).category?.name || 'Uncategorized';
            break;
          }
        }

        categoryMap.set(original, {
          name: original,
          budget,
          spent: 0,
          remaining: budget,
          variance: -100,
          paceToLimit: 0,
          onTrack: true,
        });

        totalBudget += budget;
      }
    }

    // Sort by budget (descending)
    const categories = Array.from(categoryMap.values()).sort((a, b) => b.budget - a.budget);

    const totalRemaining = totalBudget - totalSpent;
    const categoriesOnTrack = categories.filter((c) => c.onTrack).length;
    const categoriesOverBudget = categories.filter((c) => !c.onTrack).length;

    const output: BudgetVarianceOutput = {
      month,
      asOf,
      daysIntoMonth,
      categories,
      summary: {
        totalBudget: Math.round(totalBudget * 100) / 100,
        totalSpent: Math.round(totalSpent * 100) / 100,
        totalRemaining: Math.round(totalRemaining * 100) / 100,
        categoriesOnTrack,
        categoriesOverBudget,
      },
    };

    return {
      success: true,
      timestamp,
      program: 'budget-variance',
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: 'budget-variance',
      data: {},
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
