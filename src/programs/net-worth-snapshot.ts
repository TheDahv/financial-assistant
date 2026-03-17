import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';
import { ProgramResult } from '../types/programs';
import { MonarchAccount } from '../types/monarch';

interface AccountSnapshot {
  name: string;
  type: string;
  balance: number;
  currency: string;
}

interface NetWorthSnapshotOutput {
  timestamp: string;
  accounts: AccountSnapshot[];
  summary: {
    totalAssets: number;
    liquidAssets: number;
    byType: Record<string, number>;
  };
  change: {
    sinceYesterday: number | null;
    sinceLastMonth: number | null;
    percentChangeMonth: number | null;
  };
}

/**
 * Net Worth Snapshot: Current account balances and changes over time.
 */
export async function run(db: Database, monarch: MonarchClient): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();

  try {
    // 1. Fetch current accounts from Monarch
    const accountsResponse = await monarch.getAccounts();
    const monarchAccounts = Array.isArray(accountsResponse) ? (accountsResponse as MonarchAccount[]) : [];

    if (monarchAccounts.length === 0) {
      return {
        success: true,
        timestamp,
        program: 'net-worth-snapshot',
        data: {
          timestamp,
          accounts: [],
          summary: { totalAssets: 0, liquidAssets: 0, byType: {} },
          change: { sinceYesterday: null, sinceLastMonth: null, percentChangeMonth: null },
        },
      };
    }

    // 2. Process current accounts
    const accounts: AccountSnapshot[] = [];
    let totalAssets = 0;
    let liquidAssets = 0;
    const byType: Record<string, number> = {};

    const liquidTypes = ['checking', 'savings', 'cash'];

    for (const acc of monarchAccounts) {
      const type = acc.type.name.toLowerCase();
      const balance = Math.round(acc.currentBalance * 100) / 100;

      accounts.push({
        name: acc.displayName,
        type,
        balance,
        currency: acc.currency || 'USD',
      });

      totalAssets += balance;
      if (liquidTypes.includes(type)) {
        liquidAssets += balance;
      }

      byType[type] = Math.round(((byType[type] || 0) + balance) * 100) / 100;
    }

    // 3. Calculate changes from historical results in analysis_results
    // We look for previous net-worth-snapshot runs
    const getPreviousRun = (daysAgo: number) => {
      const date = new Date();
      date.setDate(date.getDate() - daysAgo);
      const dateStr = date.toISOString().split('T')[0];

      return db
        .prepare(
          `SELECT data FROM analysis_results 
           WHERE program_name = 'net-worth-snapshot' 
           AND ran_at LIKE ? 
           ORDER BY ran_at DESC LIMIT 1`
        )
        .get(dateStr + '%') as { data: string } | undefined;
    };

    const yesterdayRun = getPreviousRun(1);
    const lastMonthRun = getPreviousRun(30);

    let sinceYesterday = null;
    let sinceLastMonth = null;
    let percentChangeMonth = null;

    if (yesterdayRun) {
      const yesterdayData = JSON.parse(yesterdayRun.data);
      if (yesterdayData.summary?.totalAssets !== undefined) {
        sinceYesterday = Math.round((totalAssets - yesterdayData.summary.totalAssets) * 100) / 100;
      }
    }

    if (lastMonthRun) {
      const lastMonthData = JSON.parse(lastMonthRun.data);
      if (lastMonthData.summary?.totalAssets !== undefined) {
        const lastMonthTotal = lastMonthData.summary.totalAssets;
        sinceLastMonth = Math.round((totalAssets - lastMonthTotal) * 100) / 100;
        if (lastMonthTotal !== 0) {
          percentChangeMonth = Math.round((sinceLastMonth / Math.abs(lastMonthTotal)) * 10000) / 100;
        }
      }
    }

    const output: NetWorthSnapshotOutput = {
      timestamp,
      accounts: accounts.sort((a, b) => b.balance - a.balance),
      summary: {
        totalAssets: Math.round(totalAssets * 100) / 100,
        liquidAssets: Math.round(liquidAssets * 100) / 100,
        byType,
      },
      change: {
        sinceYesterday,
        sinceLastMonth,
        percentChangeMonth,
      },
    };

    return {
      success: true,
      timestamp,
      program: 'net-worth-snapshot',
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: 'net-worth-snapshot',
      data: {},
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}
