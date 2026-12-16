import type { Cell } from "./types.ts";
import { completedLines } from "./generate.ts";
import { isPreCrossed, isSentence } from "./cellkinds.ts";

/** Points used in rooms. Change them here. */
export const POINTS = {
  /** Each tap on a sentence (a ×3 counter gives 3 × this once fully crossed). */
  tap: 10,
  /** Completing a row, column or diagonal… */
  line: 100,
  /** …plus this for each sentence cell on it (a ×n counter counts as n cells; jokers and the centre don't count). */
  lineCell: 10,
  /** Full card: this × grid size (3 to 7)… */
  fullPerSize: 100,
  /** …plus this for each sentence cell on the card (a ×n counter counts as n cells). */
  fullCell: 10,
};

/** How many cells a cell counts as in line and full-card bonuses: a ×n counter is n, special cells 0. */
const weight = (c: Cell) => (isSentence(c) ? c.target : 0);

export interface Score {
  total: number;
  /** Points from taps. */
  cells: number;
  /** Points from completed lines. */
  lines: number;
  /** Full-card bonus (0 until the card is full). */
  full: number;
  /** Number of completed lines. */
  lineCount: number;
  crossed: boolean[];
}

/** Score of one card: `hits` are the taps per cell (as stored in the play state). */
export function score(size: number, cells: Cell[], hits: readonly number[]): Score {
  const crossed = cells.map((c, i) => isPreCrossed(c) || (hits[i] ?? 0) >= c.target);
  let cellPts = 0;
  cells.forEach((c, i) => {
    if (isSentence(c)) cellPts += Math.min(hits[i] ?? 0, c.target) * POINTS.tap;
  });
  const done = completedLines(size, crossed, cells);
  const linePts = done.reduce((sum, line) => sum + POINTS.line + POINTS.lineCell * line.reduce((n, i) => n + weight(cells[i]), 0), 0);
  const isFull = crossed.every(Boolean) && cells.some(isSentence);
  const full = isFull
    ? POINTS.fullPerSize * size +
      POINTS.fullCell * cells.reduce((n, c) => n + weight(c), 0)
    : 0;
  return { total: cellPts + linePts + full, cells: cellPts, lines: linePts, full, lineCount: done.length, crossed };
}
