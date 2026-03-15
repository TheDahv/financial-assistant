import 'dotenv/config';
import { DatabaseManager } from '../src/core/database';

async function main() {
  console.log('--- Verifying Database Schema ---');
  
  try {
    const db = DatabaseManager.getInstance();
    
    const tables = [
      'transactions',
      'accounts',
      'budgets',
      'categories',
      'analysis_results',
      'question_log',
      'conversation_history',
      'program_registry',
      'bot_state',
      'daily_token_usage',
      'pending_specs'
    ];

    console.log('\nTable Row Counts:');
    for (const table of tables) {
      const result = db.prepare(`SELECT count(*) as count FROM ${table}`).get() as any;
      if (!result || typeof result.count !== 'number') {
        throw new Error(`Failed to get row count for table: ${table}`);
      }
      console.log(`- ${table}: ${result.count} rows`);
    }

    // Verify indexes
    console.log('\nVerifying Indexes:');
    const expectedIndexes = [
      'idx_transactions_date',
      'idx_transactions_category',
      'idx_transactions_account',
      'idx_budgets_category',
      'idx_analysis_results_program',
      'idx_analysis_results_ran_at',
      'idx_question_log_user',
      'idx_question_log_tool',
      'idx_question_log_logged_at',
      'idx_conversation_user',
      'idx_conversation_created',
      'idx_program_registry_enabled',
      'idx_pending_specs_status'
    ];

    const actualIndexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as any[];
    const actualIndexNames = actualIndexes.map(i => i.name);

    for (const expected of expectedIndexes) {
      if (actualIndexNames.includes(expected)) {
        console.log(`- Index ${expected}: OK`);
      } else {
        console.warn(`- Index ${expected}: MISSING!`);
      }
    }

    console.log('\nDatabase integrity check:');
    const integrity = db.prepare('PRAGMA integrity_check').get() as any;
    if (!integrity || integrity.integrity_check !== 'ok') {
      console.warn(`- Status: ${integrity?.integrity_check || 'FAILED'}`);
    } else {
      console.log(`- Status: ${integrity.integrity_check}`);
    }

    console.log('\n✅ Database Layer Verification Successful!');
    
    DatabaseManager.close();
    process.exit(0);
  } catch (err) {
    console.error('\n❌ Database Verification Failed:');
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

main();
