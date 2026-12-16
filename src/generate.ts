import type { BingoDef, Cell, RandomCounters } from "./types.ts";
import { L } from "./i18n.ts";
import { isSentence, specialCell } from "./cellkinds.ts";

export const MIN_SIZE = 3;
export const MAX_SIZE = 7;
export const MAX_COUNT = 99;

export const DEFAULT_RANDOM: RandomCounters = { on: false, percent: 20, min: 2, max: 5 };

/** mulberry32: tiny seeded PRNG, returns floats in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

export function hasFreeCell(def: Pick<BingoDef, "size" | "free">): boolean {
  return def.free && def.size % 2 === 1;
}

export function playableCells(def: Pick<BingoDef, "size" | "free">): number {
  return def.size * def.size - (hasFreeCell(def) ? 1 : 0);
}

/**
 * Turn percentages into whole cell counts that always add up to `total`
 * (largest-remainder method).
 */
export function allocate(percents: number[], total: number): number[] {
  const exact = percents.map((p) => (p * total) / 100);
  const counts = exact.map(Math.floor);
  let left = total - counts.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .filter(({ i }) => percents[i] > 0)
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) {
    counts[order[k].i]++;
  }
  return counts;
}

export interface Validation {
  ok: boolean;
  errors: string[];
  /** Cells each category gets (aligned with def.categories), before any joker. */
  counts: number[];
  /** Usable (non-empty, de-duplicated) sentences per category. */
  available: number[];
  /** Cells no sentence fills (auto jokers fill them; otherwise it's an error unless 0). */
  missing: number;
  /** Jokers per grid (min–max over all players), 0–0 when jokers are off. */
  jokers: { min: number; max: number };
}

export const jokersOn = (def: Pick<BingoDef, "jokers">) => def.jokers?.on === true;
/** Jokers replace min–max random sentences of each player's grid (the sentences must fill it first). */
export const rangeJokers = (def: Pick<BingoDef, "jokers">) =>
  jokersOn(def) && def.jokers!.min !== undefined && def.jokers!.max !== undefined;
/** Jokers fill exactly the cells the sentences don't (the default). */
export const autoJokers = (def: Pick<BingoDef, "jokers">) => jokersOn(def) && !rangeJokers(def);
export const countMode = (def: Pick<BingoDef, "mode">) => def.mode === "count";

/** Cells a category asks for in "count" mode: its count, at most its sentences. */
export function wantedCells(def: BingoDef, available: number[]): number[] {
  return def.categories.map((c, i) => {
    if (!isActive(c)) return 0;
    const n = c.count ?? available[i];
    return Math.max(0, Math.min(Number.isFinite(n) ? Math.floor(n) : available[i], available[i]));
  });
}

/**
 * Sentence cells per category. With jokers on, a category never gets more cells than it
 * has sentences: what's left becomes jokers.
 */
export function layout(def: BingoDef, available = def.categories.map((c) => parseItems(c.items).length)): number[] {
  const total = playableCells(def);
  if (countMode(def)) {
    const want = wantedCells(def, available);
    const sum = want.reduce((a, b) => a + b, 0);
    if (sum <= total) return want;
    // more cells asked for than the grid has: scale the categories down proportionally
    return allocate(want.map((w) => (w * 100) / sum), total);
  }
  const counts = allocate(effectivePercents(def), total);
  return jokersOn(def) ? counts.map((n, i) => Math.min(n, available[i])) : counts;
}

export interface Item {
  text: string;
  /** Taps needed, 1 unless the line ends with "xN" / "×N". */
  count: number;
}

const COUNT_SUFFIX = /^(.*\S)\s+[x×](\d{1,3})$/i;

/** "Someone sneezes x3" → { text: "Someone sneezes", count: 3 } */
export function parseItem(line: string): Item {
  const s = line.trim();
  const m = s.match(COUNT_SUFFIX);
  if (!m) return { text: s, count: 1 };
  return { text: m[1], count: Math.min(MAX_COUNT, Math.max(1, Number(m[2]))) };
}

/** Non-empty sentences, de-duplicated by text (first one wins). */
export function parseItems(items: string[]): Item[] {
  const seen = new Set<string>();
  const out: Item[] = [];
  for (const raw of items) {
    const it = parseItem(raw);
    if (it.text && !seen.has(it.text)) {
      seen.add(it.text);
      out.push(it);
    }
  }
  return out;
}

/** Same as parseItems but keeps the original lines (with their "xN" suffix), for sharing. */
export function cleanItems(items: string[]): string[] {
  return parseItems(items).map((it) => (it.count > 1 ? `${it.text} x${it.count}` : it.text));
}

export function isActive(c: { active?: boolean }): boolean {
  return c.active !== false;
}

/** Percentages as used for allocation: inactive or invalid entries count as 0. */
export function effectivePercents(def: BingoDef): number[] {
  return def.categories.map((c) => (isActive(c) && Number.isFinite(c.percent) ? c.percent : 0));
}

export function validate(def: BingoDef): Validation {
  const errors: string[] = [];
  const total = playableCells(def);
  const percents = effectivePercents(def);
  const available = def.categories.map((c) => parseItems(c.items).length);
  const count = countMode(def);
  const range = rangeJokers(def);
  const anyActive = def.categories.some(isActive);

  if (!def.title.trim()) errors.push(L().validate.title);
  if (def.size < MIN_SIZE || def.size > MAX_SIZE) errors.push(L().validate.size(MIN_SIZE, MAX_SIZE));
  if (def.categories.length === 0) errors.push(L().validate.addCategory);
  else if (!anyActive) errors.push(L().validate.turnOnCategory);

  if (!count) {
    if (percents.some((p) => p < 0)) errors.push(L().validate.negative);
    const sum = percents.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 1e-9) errors.push(L().validate.total(round(sum)));
  }

  const counts = layout(def, available);
  // (with too many cells asked for, layout scales the categories down to fit)
  const missing = total - counts.reduce((a, b) => a + b, 0);
  const label = (i: number) => def.categories[i].name.trim() || L().grid.category(i + 1);

  if (autoJokers(def)) {
    // jokers fill whatever the sentences don't, but there must be some sentences
    if (anyActive && missing === total) errors.push(L().validate.needSentence);
  } else if (range) {
    // random jokers: the cells the sentences don't fill are jokers too, so up to `min` may be missing
    const min = def.jokers!.min!;
    if (anyActive && Number.isInteger(min) && missing > min) errors.push(L().validate.rangeNeedsFull(total - missing, min, total));
  } else {
    // strict (jokers off): the categories must fill the grid exactly
    def.categories.forEach((c, i) => {
      if (!isActive(c)) return;
      const asked = count ? c.count : counts[i];
      if (asked !== undefined && asked > available[i]) errors.push(L().validate.short(label(i), asked, available[i]));
    });
    if (count && anyActive) {
      const given = wantedCells(def, available).reduce((a, b) => a + b, 0);
      if (given !== total) errors.push(L().validate.countsTotal(given, total));
    }
  }

  let jokers = { min: 0, max: 0 };
  if (autoJokers(def)) jokers = { min: missing, max: missing };
  if (range) {
    const { min, max } = def.jokers as { min: number; max: number };
    const ok = (x: number) => Number.isInteger(x) && x >= 0 && x <= total;
    if (!ok(min) || !ok(max) || min > max) errors.push(L().validate.jokerRange(total));
    jokers = { min, max };
  }

  const r = def.random;
  if (r?.on) {
    const int = (x: number) => Number.isInteger(x);
    if (!(r.percent >= 0 && r.percent <= 100)) errors.push(L().validate.randomPercent);
    if (!int(r.min) || !int(r.max) || r.min < 1 || r.max > MAX_COUNT || r.min > r.max) {
      errors.push(L().validate.randomRange(MAX_COUNT));
    }
  }

  return { ok: errors.length === 0, errors, counts, available, missing, jokers };
}

/** Largest-remainder rounding of `values` to integers summing to `sum`. */
function roundTo(values: number[], sum: number): number[] {
  const out = values.map(Math.floor);
  let left = sum - out.reduce((a, b) => a + b, 0);
  const order = values.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (let k = 0; left > 0 && order.length > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

/**
 * Percentages that spread the cells as evenly as possible over the active categories,
 * without giving any category more cells than it has sentences.
 * Returns null if the active categories don't have enough sentences in total.
 * Inactive categories keep their current percentage.
 */
export function autoBalance(def: BingoDef): number[] | null {
  const total = playableCells(def);
  const available = def.categories.map((c) => (isActive(c) ? parseItems(c.items).length : 0));
  const active = def.categories.map((c, i) => (isActive(c) ? i : -1)).filter((i) => i >= 0);
  if (active.length === 0 || active.reduce((a, i) => a + available[i], 0) < total) return null;

  // Water-filling: small categories take all their sentences, the rest share what's left evenly.
  const cells = def.categories.map(() => 0);
  let remaining = total;
  let open = [...active].sort((a, b) => available[a] - available[b] || a - b);
  while (open.length > 0) {
    const share = remaining / open.length;
    const capped = open.filter((i) => available[i] <= share);
    if (capped.length === 0) {
      const even = roundTo(open.map(() => share), remaining);
      open.forEach((i, k) => (cells[i] = even[k]));
      break;
    }
    for (const i of capped) {
      cells[i] = available[i];
      remaining -= available[i];
    }
    open = open.filter((i) => !capped.includes(i));
  }

  // Turn cell counts into percentages; prefer whole numbers, fall back to 2 decimals.
  const fits = (p: number[]) => allocate(p, total).every((n, k) => n === cells[active[k]]);
  const exact = active.map((i) => (cells[i] * 100) / total);
  let percents = roundTo(exact, 100);
  if (!fits(percents)) percents = roundTo(exact.map((x) => x * 100), 10000).map((x) => x / 100);

  const out = def.categories.map((c) => c.percent);
  active.forEach((i, k) => (out[i] = percents[k]));
  return out;
}

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Build one player's grid. The same def + seed always gives the same grid. */
export function generate(def: BingoDef, seed: number): Cell[] {
  const v = validate(def);
  if (!v.ok) throw new Error(v.errors.join("\n"));
  const rand = rng(seed);

  const cells: Cell[] = [];
  def.categories.forEach((c, ci) => {
    const pool = shuffle(parseItems(c.items), rand);
    for (let k = 0; k < v.counts[ci]; k++) cells.push({ text: pool[k].text, category: ci, target: pool[k].count });
  });
  // jokers take the cells no sentence fills (0 when there are enough sentences)
  for (let k = 0; k < v.missing; k++) cells.push(specialCell("joker"));
  shuffle(cells, rand);

  // random jokers: each player gets min–max jokers in all; those not already filling
  // missing cells replace sentences
  if (rangeJokers(def)) {
    const n = v.jokers.min + Math.floor(rand() * (v.jokers.max - v.jokers.min + 1));
    const spots = shuffle(cells.map((c, i) => (isSentence(c) ? i : -1)).filter((i) => i >= 0), rand);
    for (const i of spots.slice(0, Math.max(0, n - v.missing))) cells[i] = specialCell("joker");
  }

  // Random counters are drawn after the layout, so turning them on doesn't change which sentences you get.
  const r = def.random;
  if (r?.on && r.percent > 0) {
    const eligible = shuffle(
      cells.map((c, i) => (c.target === 1 && isSentence(c) ? i : -1)).filter((i) => i >= 0),
      rand,
    );
    const n = Math.round((r.percent / 100) * eligible.length);
    for (const i of eligible.slice(0, n)) cells[i].target = r.min + Math.floor(rand() * (r.max - r.min + 1));
  }

  if (hasFreeCell(def)) {
    const centre = Math.floor((def.size * def.size) / 2);
    cells.splice(centre, 0, specialCell("free"));
  }
  return cells;
}

/** All winning lines (rows, columns, both diagonals) as lists of cell indices. */
export function lines(size: number): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < size; r++) out.push(Array.from({ length: size }, (_, c) => r * size + c));
  for (let c = 0; c < size; c++) out.push(Array.from({ length: size }, (_, r) => r * size + c));
  out.push(Array.from({ length: size }, (_, i) => i * size + i));
  out.push(Array.from({ length: size }, (_, i) => i * size + (size - 1 - i)));
  return out;
}

/**
 * Lines whose cells are all crossed. With `cells`, a line made only of special cells (the
 * centre, jokers) doesn't count: a bingo needs at least one sentence crossed by the player.
 */
export function completedLines(size: number, crossed: boolean[], cells?: Cell[]): number[][] {
  return lines(size).filter((line) => line.every((i) => crossed[i]) && (!cells || line.some((i) => isSentence(cells[i]))));
}
