import 'dotenv/config';
import { DatabaseManager } from '../src/core/database';
import pino from 'pino';

const logger = pino();

/**
 * Register a program in the registry.
 * Usage: npm run register-program -- <name> <script_path> <cron> [description]
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length < 3) {
    console.error('Usage: register-program <name> <script_path> <cron> [description]');
    console.error('Example: register-program budget-variance src/programs/budget-variance.ts "0 9 * * *" "Daily budget check"');
    process.exit(1);
  }

  const [name, scriptPath, cron, description] = args;

  try {
    const db = DatabaseManager.getInstance();

    // Insert into registry
    db.prepare(
      `INSERT INTO program_registry (name, script_path, cron_schedule, description, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
    ).run(name, scriptPath, cron, description || null);

    console.log(`✓ Program '${name}' registered successfully`);
    console.log(`  Script: ${scriptPath}`);
    console.log(`  Schedule: ${cron}`);
    if (description) {
      console.log(`  Description: ${description}`);
    }

    db.close();
  } catch (error) {
    logger.error(error, 'Failed to register program');
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('UNIQUE constraint failed')) {
      console.error(`✗ Program '${name}' already registered`);
    } else {
      console.error(`✗ Failed to register: ${msg}`);
    }
    process.exit(1);
  }
}

main();
