import 'dotenv/config';
import { DatabaseManager } from '../src/core/database';
import { MonarchClient } from '../src/core/monarch-client';
import { InterpretationAgent } from '../src/interpretation/interpreter';
import { JobRunner } from '../src/scheduler/job-runner';
import { RegistryEntry } from '../src/types/programs';
import pino from 'pino';

const logger = pino();

/**
 * Manually run a program by name.
 * Usage: npm run run-program -- <name>
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length < 1) {
    console.error('Usage: run-program <name>');
    console.error('Example: run-program budget-variance');
    process.exit(1);
  }

  const programName = args[0];

  try {
    const db = DatabaseManager.getInstance();

    // Look up program in registry
    const entry = db.prepare('SELECT * FROM program_registry WHERE name = ?').get(programName) as RegistryEntry | undefined;

    if (!entry) {
      console.error(`✗ Program '${programName}' not found in registry`);
      db.close();
      process.exit(1);
    }

    // Initialize clients
    const monarch = new MonarchClient({
      email: process.env.MONARCH_EMAIL || '',
      password: process.env.MONARCH_PASSWORD,
      mfaSecretKey: process.env.MONARCH_MFA_SECRET,
    });
    await monarch.initialize();
    const interpreter = new InterpretationAgent(db);
    const runner = new JobRunner(monarch, interpreter, db);

    // Run the program
    console.log(`Running program: ${programName}`);
    console.log('---');
    await runner.runProgram(programName);
    console.log('---');
    console.log('✓ Program executed');

    db.close();
  } catch (error) {
    logger.error(error, 'Failed to run program');
    console.error(`✗ Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main();
