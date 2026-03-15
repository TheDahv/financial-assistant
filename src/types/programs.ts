import { Database } from 'better-sqlite3';
import { MonarchClient } from '../core/monarch-client';

/**
 * Result of a single program execution.
 */
export interface ProgramResult {
  success: boolean;
  timestamp: string; // ISO8601
  program: string; // e.g. "budget-variance"
  data: Record<string, any>;
  error?: string;
}

/**
 * A runnable analysis program.
 */
export interface AnalysisProgram {
  name: string;
  cron: string;
  run(db: Database, monarch: MonarchClient): Promise<ProgramResult>;
}

/**
 * A stored analysis result in the database.
 */
export interface StoredAnalysisResult {
  id: number;
  program_name: string;
  program_run_id: string;
  ran_at: string;
  data: string; // JSON string
  success: boolean;
  error?: string;
  narrative?: string;
  tokens_used?: number;
  interpreted_at?: string;
}

/**
 * A program registry entry.
 */
export interface RegistryEntry {
  id: number;
  name: string;
  cron_schedule: string;
  script_path: string;
  description?: string;
  enabled: boolean;
  last_run_at?: string;
  last_status?: string;
  last_error?: string;
}
