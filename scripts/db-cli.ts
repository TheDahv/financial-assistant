import 'dotenv/config';
import { DatabaseManager } from '../src/core/database';

// Simple CLI for database queries
// Usage:
//   npm run db -- list accounts
//   npm run db -- list transactions [--limit N] [--days N] [--account ACCOUNT_ID]

interface CLIArgs {
  command: string;
  subcommand: string;
  options: Record<string, string | number | boolean>;
}

function parseArgs(): CLIArgs {
  const args = process.argv.slice(2);

  const command = args[0] || 'help';
  const subcommand = args[1] || '';
  const options: Record<string, string | number | boolean> = {};

  for (let i = 2; i < args.length; i++) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      const value = args[i + 1];
      if (!value || value.startsWith('--')) {
        options[key] = true;
      } else {
        options[key] = isNaN(Number(value)) ? value : Number(value);
        i++;
      }
    }
  }

  return { command, subcommand, options };
}

function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(amount);
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function listAccounts() {
  const db = DatabaseManager.getInstance();

  try {
    const accounts = db.prepare(`
      SELECT id, name, type, balance, currency, last_synced
      FROM accounts
      ORDER BY name
    `).all() as any[];

    if (accounts.length === 0) {
      console.log('No accounts found.');
      return;
    }

    console.log('\n📊 ACCOUNTS');
    console.log('─'.repeat(90));
    console.log(
      'NAME'.padEnd(25) +
      'TYPE'.padEnd(15) +
      'BALANCE'.padEnd(20) +
      'LAST SYNCED'
    );
    console.log('─'.repeat(90));

    for (const acc of accounts) {
      console.log(
        acc.name.slice(0, 24).padEnd(25) +
        acc.type.slice(0, 14).padEnd(15) +
        formatCurrency(acc.balance).padEnd(20) +
        formatDate(acc.last_synced)
      );
    }

    console.log('─'.repeat(90));
    console.log(`Total: ${accounts.length} accounts\n`);
  } catch (err) {
    console.error('Error fetching accounts:', err);
    process.exit(1);
  }
}

function listTransactions(options: Record<string, string | number | boolean>) {
  const db = DatabaseManager.getInstance();

  try {
    const limit = Number(options.limit) || 20;
    const days = Number(options.days) || 30;
    const accountId = options.account ? `'${options.account}'` : null;

    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);
    const cutoffDateStr = cutoffDate.toISOString().split('T')[0];

    let query = `
      SELECT id, date, merchant, amount, category, account_name
      FROM transactions
      WHERE date >= ?
    `;

    const params: any[] = [cutoffDateStr];

    if (accountId) {
      query += ` AND account_id = ?`;
      params.push(accountId.slice(1, -1)); // Remove quotes
    }

    query += ` ORDER BY date DESC LIMIT ?`;
    params.push(limit);

    const transactions = db.prepare(query).all(...params) as any[];

    if (transactions.length === 0) {
      console.log(`No transactions found in the last ${days} days.`);
      return;
    }

    console.log(`\n💳 TRANSACTIONS (last ${days} days, showing ${Math.min(limit, transactions.length)} of ${transactions.length})`);
    console.log('─'.repeat(110));
    console.log(
      'DATE'.padEnd(12) +
      'MERCHANT'.padEnd(30) +
      'CATEGORY'.padEnd(20) +
      'ACCOUNT'.padEnd(20) +
      'AMOUNT'.padEnd(15)
    );
    console.log('─'.repeat(110));

    let totalSpent = 0;
    for (const tx of transactions) {
      console.log(
        formatDate(tx.date).padEnd(12) +
        tx.merchant.slice(0, 29).padEnd(30) +
        tx.category.slice(0, 19).padEnd(20) +
        tx.account_name.slice(0, 19).padEnd(20) +
        formatCurrency(tx.amount).padEnd(15)
      );
      totalSpent += tx.amount;
    }

    console.log('─'.repeat(110));
    console.log(`Total: ${formatCurrency(totalSpent)}\n`);

    // Show summary by category
    const summary = db.prepare(`
      SELECT category, COUNT(*) as count, SUM(amount) as total
      FROM transactions
      WHERE date >= ?
      ${accountId ? 'AND account_id = ?' : ''}
      GROUP BY category
      ORDER BY total DESC
    `).all(...params.slice(0, -1)) as any[];

    if (summary.length > 0) {
      console.log('📈 BY CATEGORY');
      console.log('─'.repeat(50));
      for (const row of summary) {
        console.log(
          row.category.padEnd(25) +
          `${row.count} txns`.padEnd(15) +
          formatCurrency(row.total)
        );
      }
      console.log('─'.repeat(50) + '\n');
    }
  } catch (err) {
    console.error('Error fetching transactions:', err);
    process.exit(1);
  }
}

function showHelp() {
  console.log(`
📱 Financial Assistant Database CLI

USAGE:
  npm run db -- COMMAND [SUBCOMMAND] [OPTIONS]

COMMANDS:
  list accounts                         List all accounts with balances
  list transactions [OPTIONS]           List transactions
    --limit N                           Show N transactions (default: 20)
    --days N                            Show transactions from last N days (default: 30)
    --account ACCOUNT_ID                Filter by account ID
  help                                  Show this help message

EXAMPLES:
  npm run db -- list accounts
  npm run db -- list transactions
  npm run db -- list transactions --limit 50
  npm run db -- list transactions --days 7
  npm run db -- list transactions --days 90 --limit 100
  `);
}

async function main() {
  const args = parseArgs();

  if (args.command === 'help' || args.command === '--help' || args.command === '-h') {
    showHelp();
    process.exit(0);
  }

  if (args.command === 'list') {
    if (args.subcommand === 'accounts') {
      listAccounts();
    } else if (args.subcommand === 'transactions') {
      listTransactions(args.options);
    } else {
      console.error(`Unknown subcommand: list ${args.subcommand}`);
      showHelp();
      process.exit(1);
    }
  } else {
    console.error(`Unknown command: ${args.command}`);
    showHelp();
    process.exit(1);
  }

  DatabaseManager.close();
}

main().catch(err => {
  console.error('Unhandled error:', err);
  process.exit(1);
});
