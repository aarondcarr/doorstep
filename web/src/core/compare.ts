/** Side-by-side comparison of several origins' errand results. */
import type { ErrandKey } from './errandKeys';
import type { ErrandResult } from './errands';

/**
 * The number people see; 0 stands for "under a minute" (shown as "<1"). Ties are
 * judged on it, not on hidden seconds.
 */
export function displayMinutes(seconds: number): number {
  return seconds < 60 ? 0 : Math.round(seconds / 60);
}

export const NEARBY_MINUTES = 10;

/**
 * "Within 10 min" uses the same rounding as the printed minutes: round to the
 * nearest whole minute first. So anything shown as "10" counts (up to 10 min
 * 29 s) and anything shown as "11" does not.
 */
export function isNearby(seconds: number): boolean {
  return displayMinutes(seconds) <= NEARBY_MINUTES;
}

export interface CompareRow {
  errand: ErrandKey;
  /** null where nothing is within the cutoff. */
  minutes: (number | null)[];
  /** Columns to highlight; several when tied, none when all are null. */
  best: number[];
}

/** columns[i] is origin i's results, all for the same errands in the same order. */
export function compare(columns: ErrandResult[][]): { rows: CompareRow[]; wins: number[] } {
  const rows = (columns[0] ?? []).map(({ errand }, row): CompareRow => {
    const minutes = columns.map((column) => {
      const result = column[row];
      return result.status === 'found' ? displayMinutes(result.seconds) : null;
    });
    const low = Math.min(...minutes.map((m) => m ?? Infinity));
    const best = minutes.flatMap((m, i) => (m === low ? [i] : []));
    return { errand, minutes, best };
  });
  const wins = columns.map((_, i) => rows.filter((row) => row.best.includes(i)).length);
  return { rows, wins };
}
