import 'dotenv/config';
import { DatabaseManager } from '../src/core/database';
import { MonarchClient } from '../src/core/monarch-client';
import TelegramBot from 'node-telegram-bot-api';

interface Program {
  name: string;
  cron_schedule: string;
  last_run_at: string | null;
}

function getStalenessThresholdMs(cronSchedule: string): number {
  const fields = cronSchedule.split(' ');
  const dayOfWeek = fields[4];  // '0'–'7' = specific day, '*' = any day
  const dayOfMonth = fields[2]; // '1'–'31' = specific date, '*' = any day
  if (dayOfWeek !== '*') return 8 * 24 * 60 * 60 * 1000;   // weekly → 8 days
  if (dayOfMonth !== '*') return 32 * 24 * 60 * 60 * 1000;  // monthly → 32 days
  return 25 * 60 * 60 * 1000; // daily → 25 hours
}

function formatTimestamp(isoString: string): string {
  return new Date(isoString).toISOString().substring(0, 16);
}

async function checkDatabase(): Promise<{ passed: boolean; message: string }> {
  try {
    const db = DatabaseManager.getInstance();
    const result = db.prepare('SELECT count(*) as count FROM program_registry').get() as any;
    const tableCount = db.prepare("SELECT count(*) as count FROM sqlite_master WHERE type='table'").get() as any;

    if (!result || typeof result.count !== 'number') {
      return { passed: false, message: '[DB]       ❌ Failed to query database' };
    }

    return {
      passed: true,
      message: `[DB]       ✅ Accessible, ${tableCount.count} tables OK`
    };
  } catch (err) {
    return {
      passed: false,
      message: `[DB]       ❌ ${err instanceof Error ? err.message : 'Database error'}`
    };
  }
}

async function checkMonarch(): Promise<{ passed: boolean; message: string }> {
  const email = process.env.MONARCH_EMAIL;
  const password = process.env.MONARCH_PASSWORD;
  const mfaSecretKey = process.env.MONARCH_MFA_SECRET;

  if (!email) {
    return { passed: false, message: '[MONARCH]  ❌ MONARCH_EMAIL not configured' };
  }

  const client = new MonarchClient({
    email,
    password,
    mfaSecretKey,
  });

  try {
    await client.initialize();
    const accounts = await client.getAccounts();

    if (!Array.isArray(accounts) || accounts.length === 0) {
      return { passed: false, message: '[MONARCH]  ❌ No accounts found' };
    }

    return {
      passed: true,
      message: `[MONARCH]  ✅ Session valid, ${accounts.length} account(s) found`
    };
  } catch (err) {
    return {
      passed: false,
      message: `[MONARCH]  ❌ ${err instanceof Error ? err.message : 'Monarch error'}`
    };
  } finally {
    await client.close();
  }
}

async function checkTelegram(): Promise<{ passed: boolean; message: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;

  if (!token) {
    return { passed: false, message: '[TELEGRAM] ❌ TELEGRAM_BOT_TOKEN not configured' };
  }

  try {
    const bot = new TelegramBot(token, { polling: false });
    const me = await bot.getMe();

    if (!me.username) {
      return { passed: false, message: '[TELEGRAM] ❌ Bot username not available' };
    }

    return {
      passed: true,
      message: `[TELEGRAM] ✅ Bot reachable: @${me.username}`
    };
  } catch (err) {
    return {
      passed: false,
      message: `[TELEGRAM] ❌ ${err instanceof Error ? err.message : 'Telegram error'}`
    };
  }
}

async function checkPrograms(): Promise<{ passed: boolean; messages: string[] }> {
  try {
    const db = DatabaseManager.getInstance();
    const programs = db.prepare('SELECT name, cron_schedule, last_run_at FROM program_registry WHERE enabled = 1 ORDER BY name').all() as Program[];

    const messages: string[] = [];
    let allHealthy = true;
    const now = Date.now();

    for (const program of programs) {
      const threshold = getStalenessThresholdMs(program.cron_schedule);

      if (program.last_run_at === null) {
        messages.push(`[PROGRAMS] ⚠️  ${program.name}: never ran`);
        allHealthy = false;
      } else {
        const lastRun = new Date(program.last_run_at).getTime();
        const age = now - lastRun;

        if (age > threshold) {
          const timestamp = formatTimestamp(program.last_run_at);
          messages.push(`[PROGRAMS] ⚠️  ${program.name}: last ran ${timestamp} (STALE)`);
          allHealthy = false;
        } else {
          const timestamp = formatTimestamp(program.last_run_at);
          messages.push(`[PROGRAMS] ✅ ${program.name}: last ran ${timestamp}`);
        }
      }
    }

    if (programs.length === 0) {
      messages.push('[PROGRAMS] ⚠️  No enabled programs found');
      allHealthy = false;
    }

    return { passed: allHealthy, messages };
  } catch (err) {
    return {
      passed: false,
      messages: [`[PROGRAMS] ❌ ${err instanceof Error ? err.message : 'Programs check error'}`]
    };
  }
}

async function main() {
  console.log('--- Health Check ---');

  // Run all checks
  const dbCheck = await checkDatabase();
  const monarchCheck = await checkMonarch();
  const telegramCheck = await checkTelegram();
  const programsCheck = await checkPrograms();

  // Collect results
  const results = [dbCheck, monarchCheck, telegramCheck];
  console.log('');
  console.log(dbCheck.message);
  console.log(monarchCheck.message);
  console.log(telegramCheck.message);

  console.log('');
  for (const msg of programsCheck.messages) {
    console.log(msg);
  }

  // Determine overall status
  const allPassed = results.every(r => r.passed) && programsCheck.passed;

  console.log('');
  if (allPassed) {
    console.log('✅ All checks passed');
    DatabaseManager.close();
    process.exit(0);
  } else {
    const failedCount = results.filter(r => !r.passed).length + (programsCheck.passed ? 0 : 1);
    console.log(`❌ ${failedCount} check(s) failed`);
    DatabaseManager.close();
    process.exit(1);
  }
}

main().catch(err => {
  console.error('❌ Healthcheck failed:', err);
  DatabaseManager.close();
  process.exit(1);
});
