import { Database } from "better-sqlite3";

/**
 * Rounds a number to 2 decimal places (cents).
 */
export function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Returns YYYY-MM-DD string for a given Date object.
 */
export function formatDate(date: Date): string {
  return date.toISOString().split("T")[0];
}

/**
 * Gets a specific day ago as YYYY-MM-DD.
 */
export function getDaysAgo(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return formatDate(date);
}

/**
 * Gets the start of the current month as YYYY-MM-DD.
 */
export function getMonthStart(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

/**
 * Fetches the most recent analysis result for a program from a specific day (optional).
 */
export function getPreviousAnalysisResult(
  db: Database,
  programName: string,
  daysAgo?: number,
): any | null {
  let query = `SELECT data FROM analysis_results WHERE program_name = ?`;
  const params: any[] = [programName];

  if (daysAgo !== undefined) {
    query += ` AND ran_at LIKE ?`;
    params.push(getDaysAgo(daysAgo) + "%");
  }

  query += ` ORDER BY ran_at DESC LIMIT 1`;

  const row = db.prepare(query).get(...params) as { data: string } | undefined;
  return row ? JSON.parse(row.data) : null;
}

/**
 * Calculates percentage variance: (actual - target) / target * 100.
 */
export function calculateVariance(actual: number, target: number): number {
  if (target === 0) return 0;
  return Math.round(((actual - target) / Math.abs(target)) * 1000) / 10;
}
