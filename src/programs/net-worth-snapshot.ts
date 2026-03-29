import { Database } from "better-sqlite3";
import { MonarchClient } from "../core/monarch-client";
import { ProgramResult } from "../types/programs";
import { MonarchAccount } from "../types/monarch";
import { round, getPreviousAnalysisResult } from "./helpers";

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
export async function run(
  db: Database,
  monarch: MonarchClient,
): Promise<ProgramResult> {
  const timestamp = new Date().toISOString();

  try {
    // 1. Fetch current accounts from Monarch
    const accountsResponse = await monarch.getAccounts();
    const monarchAccounts = Array.isArray(accountsResponse)
      ? (accountsResponse as MonarchAccount[])
      : [];

    if (monarchAccounts.length === 0) {
      return {
        success: true,
        timestamp,
        program: "net-worth-snapshot",
        data: {
          timestamp,
          accounts: [],
          summary: { totalAssets: 0, liquidAssets: 0, byType: {} },
          change: {
            sinceYesterday: null,
            sinceLastMonth: null,
            percentChangeMonth: null,
          },
        },
      };
    }

    // 2. Process current accounts
    const accounts: AccountSnapshot[] = [];
    let totalAssets = 0;
    let liquidAssets = 0;
    const byType: Record<string, number> = {};

    const liquidTypes = ["checking", "savings", "cash"];

    for (const acc of monarchAccounts) {
      const type = acc.type.name.toLowerCase();
      const balance = round(acc.currentBalance);

      accounts.push({
        name: acc.displayName,
        type,
        balance,
        currency: acc.currency || "USD",
      });

      totalAssets += balance;
      if (liquidTypes.includes(type)) {
        liquidAssets += balance;
      }

      byType[type] = round((byType[type] || 0) + balance);
    }

    // 3. Calculate changes from historical results in analysis_results
    const yesterdayData = getPreviousAnalysisResult(
      db,
      "net-worth-snapshot",
      1,
    );
    const lastMonthData = getPreviousAnalysisResult(
      db,
      "net-worth-snapshot",
      30,
    );

    let sinceYesterday = null;
    let sinceLastMonth = null;
    let percentChangeMonth = null;

    if (yesterdayData?.summary?.totalAssets !== undefined) {
      sinceYesterday = round(totalAssets - yesterdayData.summary.totalAssets);
    }

    if (lastMonthData?.summary?.totalAssets !== undefined) {
      const lastMonthTotal = lastMonthData.summary.totalAssets;
      sinceLastMonth = round(totalAssets - lastMonthTotal);
      if (lastMonthTotal !== 0) {
        percentChangeMonth =
          Math.round((sinceLastMonth / Math.abs(lastMonthTotal)) * 10000) / 100;
      }
    }

    const output: NetWorthSnapshotOutput = {
      timestamp,
      accounts: accounts.sort((a, b) => b.balance - a.balance),
      summary: {
        totalAssets: round(totalAssets),
        liquidAssets: round(liquidAssets),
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
      program: "net-worth-snapshot",
      data: output,
    };
  } catch (error) {
    return {
      success: false,
      timestamp,
      program: "net-worth-snapshot",
      data: {},
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}
