/** The comparison table's model: which place each cell shows, and who wins. */
import { compare, isNearby } from '../core/compare';
import type { ErrandKey } from '../core/errandKeys';
import type { ErrandResult } from '../core/errands';
import type { ErrandNearest, PlaceOption } from './types';

/** A column's results, undefined while computing, or why it has none. */
export type Column = ErrandNearest[] | 'no_step_free' | undefined;

export const NO_STEP_FREE = 'No step-free street near this address';

export interface Cell {
  /** The place shown; undefined when nothing is within the cutoff. */
  option?: PlaceOption;
  /** Stairs are avoided and there is no step-free street to start from. */
  blocked?: boolean;
  /** Position of that place among the candidates, 0 being the nearest. */
  index: number;
  total: number;
  countWithin10: number;
}

export interface Row {
  errand: ErrandKey;
  /** undefined while that column is still being computed. */
  cells: (Cell | undefined)[];
  /** Columns to highlight; always empty with fewer than two columns. */
  best: number[];
}

export interface Table {
  rows: Row[];
  summary: string;
}

export const letter = (column: number) => 'ABC'[column];

function asResult(errand: ErrandKey, cell: Cell): ErrandResult {
  if (!cell.option) return { status: 'none_within', errand, cutoffMin: 20 };
  const { id, name, lon, lat, seconds } = cell.option;
  const path = { points: [], edgeIds: [], ascentMeters: 0, descentMeters: 0 };
  return { status: 'found', errand, id, name, lon, lat, seconds, countWithin10: cell.countWithin10, path };
}

const list = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

function summarize(rows: Row[], columns: number): string {
  const total = rows.length;
  if (total === 0) return 'Pick at least one errand.';
  if (rows.some((row) => row.cells.some((cell) => !cell))) return '';
  if (rows[0].cells.every((cell) => cell!.blocked)) {
    return columns === 1 ? NO_STEP_FREE : 'No step-free street near these addresses';
  }
  if (columns === 1) {
    const near = rows.filter((row) => {
      const option = row.cells[0]!.option;
      return option && isNearby(option.seconds);
    }).length;
    return `${near} of ${total} errands within 10 minutes`;
  }
  const wins = Array.from(
    { length: columns },
    (_, column) => rows.filter((row) => row.best.includes(column)).length,
  );
  const most = Math.max(...wins);
  if (most === 0) return 'None of your errands is within 20 minutes of these addresses.';
  const leaders = wins.flatMap((count, column) => (count === most ? [letter(column)] : []));
  const verb = leaders.length === 1 ? 'is closest' : 'are each closest';
  const ties = rows.some((row) => row.best.length > 1) ? ' (ties count for each)' : '';
  return `${list(leaders)} ${verb} for ${most} of ${total} errands${ties}`;
}

/**
 * @param columns per origin, its errand results, or undefined while computing.
 * @param skipped how many nearer places the reader rejected in a cell.
 */
export function buildTable(
  errands: readonly ErrandKey[],
  columns: Column[],
  skipped: (column: number, errand: ErrandKey) => number = () => 0,
): Table {
  const rows = errands.map((errand): Row => {
    const cells = columns.map((column, i): Cell | undefined => {
      if (column === 'no_step_free') return { blocked: true, index: 0, total: 0, countWithin10: 0 };
      const nearest = column?.find((entry) => entry.errand === errand);
      if (!nearest) return undefined;
      const total = nearest.options.length;
      const index = total ? skipped(i, errand) % total : 0;
      return { option: nearest.options[index], index, total, countWithin10: nearest.countWithin10 };
    });
    let best: number[] = [];
    if (cells.length > 1 && cells.every((cell) => cell !== undefined)) {
      best = compare(cells.map((cell) => [asResult(errand, cell)])).rows[0].best;
    }
    return { errand, cells, best };
  });
  return { rows, summary: summarize(rows, columns.length) };
}
