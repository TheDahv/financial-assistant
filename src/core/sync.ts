import { Database } from "better-sqlite3";
import { MonarchClient } from "./monarch-client";
import { DatabaseManager } from "./database";
import {
  MonarchCategoryGroupMonthlyAmount,
  MonarchTransaction,
  MonarchCategoryGroup,
} from "../types/monarch";

export interface SyncStats {
  accountsProcessed: number;
  transactionsAdded: number;
  transactionsSkipped: number;
  transactionsPruned: number;
  startTime: Date;
  endTime?: Date;
  error?: string;
}

export class SyncService {
  private db: Database;
  private monarch: MonarchClient;

  constructor(monarch: MonarchClient, db?: Database) {
    this.monarch = monarch;
    this.db = db || DatabaseManager.getInstance();
  }

  /**
   * Performs a full sync of accounts and recent transactions.
   */
  async performSync(): Promise<SyncStats> {
    const stats: SyncStats = {
      accountsProcessed: 0,
      transactionsAdded: 0,
      transactionsSkipped: 0,
      transactionsPruned: 0,
      startTime: new Date(),
    };

    try {
      console.log("Sync started...");
      // 1. Sync Accounts first (required for foreign keys)
      const accounts = await this.monarch.getAccounts();
      this.upsertAccounts(accounts as any);
      stats.accountsProcessed = accounts.length;

      // 2. Sync Transactions (90-day rolling window)
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - 90);
      const startDateStr = startDate.toISOString().split("T")[0];

      const transactionsResponse = await this.monarch.getTransactions({
        startDate: startDateStr,
      });

      const { added, skipped } = this.upsertTransactions(
        transactionsResponse.transactions as any,
      );
      stats.transactionsAdded = added;
      stats.transactionsSkipped = skipped;

      // 3. Prune old transactions
      stats.transactionsPruned = this.pruneOldTransactions(90);

      stats.endTime = new Date();

      // 4. Sync Budgets
      const budgetsResponse = await this.monarch.getBudgets();
      this.upsertBudgets(
        budgetsResponse.categoryGroups,
        budgetsResponse.budgetData.monthlyAmountsByCategoryGroup,
      );

      // Record successful sync in bot_state
      this.db
        .prepare(
          `
        INSERT INTO bot_state (key, value, updated_at)
        VALUES ('last_sync', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = CURRENT_TIMESTAMP
      `,
        )
        .run(stats.endTime.toISOString());

      console.log(
        `Sync completed: ${stats.transactionsAdded} added, ${stats.transactionsPruned} pruned.`,
      );
    } catch (error) {
      stats.error = error instanceof Error ? error.message : String(error);
      stats.endTime = new Date();
      console.error("Sync failed:", stats.error);
      throw error;
    }

    return stats;
  }

  /**
   * Upserts accounts into the database.
   */
  private upsertAccounts(accounts: any[]): void {
    const upsertStmt = this.db.prepare(`
      INSERT INTO accounts (id, name, type, balance, currency, last_synced, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        type = excluded.type,
        balance = excluded.balance,
        currency = excluded.currency,
        last_synced = excluded.last_synced,
        updated_at = CURRENT_TIMESTAMP
    `);

    const transaction = this.db.transaction((items: any[]) => {
      for (const acc of items) {
        upsertStmt.run(
          acc.id,
          acc.displayName,
          acc.type.name,
          acc.currentBalance,
          "USD", // Library doesn't easily expose currency code on Account
          new Date().toISOString(),
        );
      }
    });

    transaction(accounts);
  }

  /**
   * Upserts transactions and returns counts of added/skipped.
   */
  private upsertTransactions(transactions: MonarchTransaction[]): {
    added: number;
    skipped: number;
  } {
    let added = 0;
    let skipped = 0;

    const checkStmt = this.db.prepare(
      "SELECT 1 FROM transactions WHERE id = ?",
    );
    const insertStmt = this.db.prepare(`
      INSERT INTO transactions (
        id, date, merchant, amount, category,
        account_id, account_name, notes, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const syncedAt = new Date().toISOString();

    const transaction = this.db.transaction((items: MonarchTransaction[]) => {
      for (const tx of items) {
        const exists = checkStmt.get(tx.id);
        if (exists) {
          skipped++;
          continue;
        }

        insertStmt.run(
          tx.id,
          tx.date,
          (tx.merchant?.name || "Unknown").normalize(),
          tx.amount,
          tx.category?.name || "Uncategorized",
          tx.account.id,
          tx.account.displayName,
          tx.notes || null,
          syncedAt,
        );
        added++;
      }
    });

    transaction(transactions);
    return { added, skipped };
  }

  private upsertBudgets(
    categoryGroups: MonarchCategoryGroup[],
    budgets: MonarchCategoryGroupMonthlyAmount[],
  ): void {
    const metadata: { [key: string]: MonarchCategoryGroup } = {};
    for (const group of categoryGroups) {
      metadata[group.id] = group;
    }

    const upsertStmt = this.db.prepare(`
      INSERT INTO budgets (id, category, total, actual, remaining, period, last_synced, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        total = excluded.total,
        actual = excluded.actual,
        remaining = excluded.remaining,
        last_synced = CURRENT_TIMESTAMP,
        updated_at = excluded.updated_at
    `);

    const transaction = this.db.transaction(
      (budgets: MonarchCategoryGroupMonthlyAmount[]) => {
        for (const b of budgets) {
          const latest = b.monthlyAmounts.sort((a, b) =>
            a.month > b.month ? -1 : 1,
          )[0];
          upsertStmt.run(
            b.categoryGroup.id,
            metadata[b.categoryGroup.id].name,
            latest.plannedCashFlowAmount,
            latest.actualAmount,
            latest.remainingAmount,
            new Date().toISOString(),
            metadata[b.categoryGroup.id].updatedAt,
          );
        }
      },
    );

    transaction(budgets);
  }

  /**
   * Deletes transactions older than X days.
   */
  private pruneOldTransactions(days: number): number {
    const pruneDate = new Date();
    pruneDate.setDate(pruneDate.getDate() - days);
    const pruneDateStr = pruneDate.toISOString().split("T")[0];

    const stmt = this.db.prepare("DELETE FROM transactions WHERE date < ?");
    const result = stmt.run(pruneDateStr);

    return result.changes;
  }
}
