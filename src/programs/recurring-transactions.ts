import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';
import { ProgramResult } from '../types/programs';
import { DBTransaction } from '../types/monarch';

interface RecurringTransaction {
  id: string;
  merchant: string;
  amount: number;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'irregular';
  lastSeen: string;
  occurrences: number;
  daysApart: number[] | null;
  category: string;
  status: 'active' | 'missing';
  isNew: boolean;
  confidence: number;
}

interface RecurringTransactionsOutput {
  asOf: string;
  lookbackDays: number;
  recurring: RecurringTransaction[];
  changes: {
    newRecurring: RecurringTransaction[];
    missingRecurring: RecurringTransaction[];
  };
  summary: {
    totalRecurringMonthly: number;
    countActive: number;
    countDaily: number;
    countWeekly: number;
    countMonthly: number;
  };
}

/**
 * Recurring Transactions: Detect subscriptions and recurring bills.
 */
export async function run(db: Database, monarch: MonarchClient): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();
  const lookbackDays = 120;

  try {
    // 1. Query last 120 days of transactions
    const lookbackDate = new Date();
    lookbackDate.setDate(lookbackDate.getDate() - lookbackDays);
    const lookbackStr = lookbackDate.toISOString().split('T')[0];

    const transactions = db.prepare(`
      SELECT id, date, merchant, amount, category
      FROM transactions
      WHERE date >= ?
      ORDER BY date ASC
    `).all(lookbackStr) as DBTransaction[];

    // 2. Group by merchant and amount to find patterns
    const patterns = new Map<string, DBTransaction[]>();
    for (const tx of transactions) {
      // Create a key based on merchant and absolute amount
      const key = `${tx.merchant.toLowerCase()}|${Math.abs(tx.amount)}`;
      if (!patterns.has(key)) {
        patterns.set(key, []);
      }
      patterns.get(key)!.push(tx);
    }

    // 3. Analyze patterns for periodicity
    const recurring: RecurringTransaction[] = [];
    
    for (const [key, txs] of patterns) {
      if (txs.length < 2) continue; // Need at least 2 occurrences to see a pattern

      const merchant = txs[0].merchant;
      const amount = Math.abs(txs[0].amount);
      const category = txs[0].category;
      const lastSeen = txs[txs.length - 1].date;

      // Calculate days apart
      const daysApart: number[] = [];
      for (let i = 1; i < txs.length; i++) {
        const d1 = new Date(txs[i-1].date);
        const d2 = new Date(txs[i].date);
        const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
        daysApart.push(diff);
      }

      // Determine frequency
      const avgDays = daysApart.reduce((a, b) => a + b, 0) / daysApart.length;
      let frequency: RecurringTransaction['frequency'] = 'irregular';
      let confidence = 0.5;

      if (avgDays >= 25 && avgDays <= 35) {
        frequency = 'monthly';
        confidence = daysApart.every(d => d >= 25 && d <= 35) ? 0.95 : 0.8;
      } else if (avgDays >= 6 && avgDays <= 8) {
        frequency = 'weekly';
        confidence = daysApart.every(d => d >= 6 && d <= 8) ? 0.95 : 0.8;
      } else if (avgDays >= 0.8 && avgDays <= 1.2) {
        frequency = 'daily';
        confidence = daysApart.every(d => d >= 0.8 && d <= 1.2) ? 0.95 : 0.8;
      } else if (avgDays >= 360 && avgDays <= 370) {
        frequency = 'yearly';
        confidence = 0.9;
      }

      if (frequency === 'irregular' && txs.length < 3) continue; // Skip irregular with few occurrences

      // Basic status detection
      const lastSeenDate = new Date(lastSeen);
      const daysSinceLast = Math.round((new Date().getTime() - lastSeenDate.getTime()) / (1000 * 60 * 60 * 24));
      
      let status: 'active' | 'missing' = 'active';
      if (frequency === 'monthly' && daysSinceLast > 45) status = 'missing';
      if (frequency === 'weekly' && daysSinceLast > 14) status = 'missing';

      recurring.push({
        id: `rec_${key.replace(/\|/g, '_').replace(/\s+/g, '_')}`,
        merchant,
        amount,
        frequency,
        lastSeen,
        occurrences: txs.length,
        daysApart,
        category,
        status,
        isNew: txs.length === 2 && daysSinceLast < 45, // Rough heuristic
        confidence
      });
    }

    // 4. Find new and missing recurring from analysis_results history
    const previousRun = db.prepare(`
      SELECT data FROM analysis_results 
      WHERE program_name = 'recurring-transactions' 
      ORDER BY ran_at DESC LIMIT 1
    `).get() as { data: string } | undefined;

    const newRecurring: RecurringTransaction[] = [];
    const missingRecurring: RecurringTransaction[] = [];

    if (previousRun) {
      const prevData = JSON.parse(previousRun.data) as RecurringTransactionsOutput;
      const prevIds = new Set(prevData.recurring.map(r => r.id));
      
      for (const r of recurring) {
        if (!prevIds.has(r.id) && r.status === 'active' && r.confidence > 0.8) {
          r.isNew = true;
          newRecurring.push(r);
        }
      }

      for (const r of prevData.recurring) {
        const current = recurring.find(curr => curr.id === r.id);
        if (r.status === 'active' && (!current || current.status === 'missing')) {
          missingRecurring.push(r);
        }
      }
    }

    // Summary calculation
    let totalMonthly = 0;
    let countDaily = 0;
    let countWeekly = 0;
    let countMonthly = 0;

    for (const r of recurring) {
      if (r.status === 'active') {
        if (r.frequency === 'monthly') {
          totalMonthly += r.amount;
          countMonthly++;
        } else if (r.frequency === 'weekly') {
          totalMonthly += (r.amount * 4);
          countWeekly++;
        } else if (r.frequency === 'daily') {
          totalMonthly += (r.amount * 30);
          countDaily++;
        }
      }
    }

    const output: RecurringTransactionsOutput = {
      asOf: timestamp.split('T')[0],
      lookbackDays,
      recurring: recurring.sort((a, b) => b.amount - a.amount),
      changes: {
        newRecurring,
        missingRecurring
      },
      summary: {
        totalRecurringMonthly: Math.round(totalMonthly * 100) / 100,
        countActive: recurring.filter(r => r.status === 'active').length,
        countDaily,
        countWeekly,
        countMonthly
      }
    };

    return {
      success: true,
      timestamp,
      program: 'recurring-transactions',
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: 'recurring-transactions',
      data: {},
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
