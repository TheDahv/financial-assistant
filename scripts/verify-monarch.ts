import 'dotenv/config';
import { MonarchClient } from '../src/core/monarch-client';

// Define strict local interfaces to verify against runtime reality
// instead of relying solely on potentially out-of-sync library types.
interface VerifiedAccount {
  displayName: string;
  type: { name: string };
  currentBalance: number;
}

interface VerifiedTransaction {
  date: string;
  amount: number;
  merchant: { name: string };
  category?: { name: string };
}

function assert(condition: any, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion Failed: ${message}`);
  }
}

async function main() {
  const email = process.env.MONARCH_EMAIL;
  const password = process.env.MONARCH_PASSWORD;
  const mfaSecretKey = process.env.MONARCH_MFA_SECRET;

  if (!email) {
    console.error('MONARCH_EMAIL is missing from .env');
    process.exit(1);
  }

  const client = new MonarchClient({
    email,
    password,
    mfaSecretKey,
  });

  try {
    await client.initialize();
    
    console.log('\n--- Verifying Accounts ---');
    const accounts = await client.getAccounts() as unknown as VerifiedAccount[];
    assert(Array.isArray(accounts) && accounts.length > 0, 'No accounts found');
    
    for (const acc of accounts) {
      assert(acc.displayName, 'Account missing displayName');
      assert(acc.type?.name, `Account ${acc.displayName} missing type.name`);
      assert(typeof acc.currentBalance === 'number', `Account ${acc.displayName} missing currentBalance`);
      console.log(`- Verified: ${acc.displayName} ($${acc.currentBalance})`);
    }

    console.log('\n--- Verifying Recent Transactions ---');
    const result = await client.getTransactions({ limit: 5 }) as any;
    const transactions = result.transactions as VerifiedTransaction[];
    
    assert(Array.isArray(transactions) && transactions.length > 0, 'No transactions found');
    
    for (const tx of transactions) {
      assert(tx.date, 'Transaction missing date');
      assert(typeof tx.amount === 'number', `Transaction on ${tx.date} missing amount`);
      assert(tx.merchant?.name, `Transaction on ${tx.date} missing merchant.name`);
      // category.name is optional but let's at least check the object if it exists
      if (tx.category) {
        assert(tx.category.name, `Transaction on ${tx.date} has category object but missing name`);
      }
      console.log(`- Verified: ${tx.date}: ${tx.merchant.name} ($${tx.amount})`);
    }

    console.log('\n--- Verifying Categories ---');
    const categories = await client.getCategories();
    assert(Array.isArray(categories) && categories.length > 0, 'No categories found');
    console.log(`- Verified: Found ${categories.length} categories.`);

    console.log('\n✅ Monarch Integration Verification Successful! Data integrity confirmed.');
  } catch (err) {
    console.error('\n❌ Monarch Verification Failed (Data Integrity Issue):');
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  } finally {
    if (client) {
      await client.close();
    }
    process.exit(0);
  }
}

main().catch(err => {
  console.error('Unhandled error in main:', err);
  process.exit(1);
});
