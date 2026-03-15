import 'dotenv/config';
import { MonarchClient } from '../src/core/monarch-client';
import { SyncService } from '../src/core/sync';
import { DatabaseManager } from '../src/core/database';

async function main() {
  const email = process.env.MONARCH_EMAIL;
  const password = process.env.MONARCH_PASSWORD;
  const mfaSecretKey = process.env.MONARCH_MFA_SECRET;

  if (!email) {
    console.error('MONARCH_EMAIL is missing from .env');
    process.exit(1);
  }

  const monarch = new MonarchClient({
    email,
    password,
    mfaSecretKey,
  });

  try {
    console.log('--- Initializing Monarch Client ---');
    await monarch.initialize();

    console.log('\n--- Starting Sync Job ---');
    const syncService = new SyncService(monarch);
    const stats = await syncService.performSync();

    console.log('\nSync Job Results:');
    console.log(`- Accounts Processed: ${stats.accountsProcessed}`);
    console.log(`- Transactions Added: ${stats.transactionsAdded}`);
    console.log(`- Transactions Skipped: ${stats.transactionsSkipped}`);
    console.log(`- Transactions Pruned: ${stats.transactionsPruned}`);
    console.log(`- Duration: ${(stats.endTime!.getTime() - stats.startTime.getTime()) / 1000}s`);

    if (stats.error) {
      console.error(`- Error: ${stats.error}`);
    }

    console.log('\n✅ Sync Completed Successfully');
  } catch (err) {
    console.error('\n❌ Sync Job Failed:');
    console.error(err);
    process.exit(1);
  } finally {
    if (monarch) {
      await monarch.close();
    }
    DatabaseManager.close();
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
