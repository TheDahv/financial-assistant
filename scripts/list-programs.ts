import 'dotenv/config';
import { DatabaseManager } from '../src/core/database';
import { RegistryEntry } from '../src/types/programs';

/**
 * List all programs in the registry.
 * Shows name, schedule, enabled status, last run time, and status.
 */
async function main(): Promise<void> {
  try {
    const db = DatabaseManager.getInstance();

    const entries = db.prepare('SELECT * FROM program_registry ORDER BY name').all() as RegistryEntry[];

    if (entries.length === 0) {
      console.log('No programs registered.');
      db.close();
      return;
    }

    // Format as a table
    console.log('');
    console.log(
      'NAME'.padEnd(25) +
        'SCHEDULE'.padEnd(20) +
        'ENABLED'.padEnd(10) +
        'LAST RUN'.padEnd(20) +
        'STATUS'
    );
    console.log('-'.repeat(85));

    for (const entry of entries) {
      const lastRun = entry.last_run_at ? new Date(entry.last_run_at).toISOString().replace('T', ' ').substring(0, 16) : 'never';
      const status = entry.last_status || '—';
      const enabled = entry.enabled ? 'yes' : 'no';

      console.log(
        entry.name.padEnd(25) +
          entry.cron_schedule.padEnd(20) +
          enabled.padEnd(10) +
          lastRun.padEnd(20) +
          status
      );
    }

    console.log('');
    db.close();
  } catch (error) {
    console.error(`✗ Failed to list programs: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main();
