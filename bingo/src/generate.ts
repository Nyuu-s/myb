import type { BingoDef, Cell, RandomCounters } from "./types.ts";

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
  /** Cells each category will get (aligned with def.categories). */
  counts: number[];
  /** Usable (non-empty, de-duplicated) sentences per category. */
  available: number[];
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

  if (!def.title.trim()) errors.push("Give your bingo a title.");
  if (def.size < MIN_SIZE || def.size > MAX_SIZE) errors.push(`Grid size must be ${MIN_SIZE}–${MAX_SIZE}.`);
  if (def.categories.length === 0) errors.push("Add at least one category.");
  else if (!def.categories.some(isActive)) errors.push("Turn on at least one category.");
  if (percents.some((p) => p < 0)) errors.push("Percentages can't be negative.");

  const sum = percents.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 100) > 1e-9) errors.push(`Percentages add up to ${round(sum)}%, they must total 100%.`);

  const counts = allocate(percents, total);
  def.categories.forEach((c, i) => {
    if (!isActive(c)) return;
    const label = c.name.trim() || `Category ${i + 1}`;
    if (counts[i] > available[i]) {
      errors.push(`“${label}” needs ${counts[i]} sentence${counts[i] > 1 ? "s" : ""} but has ${available[i]}.`);
    }
  });

  const r = def.random;
  if (r?.on) {
    const int = (x: number) => Number.isInteger(x);
    if (!(r.percent >= 0 && r.percent <= 100)) errors.push("Random counters: % of boxes must be 0–100.");
    if (!int(r.min) || !int(r.max) || r.min < 1 || r.max > MAX_COUNT || r.min > r.max) {
      errors.push(`Random counters: min and max must be whole numbers from 1 to ${MAX_COUNT}, and min can't be above max.`);
    }
  }

  return { ok: errors.length === 0, errors, counts, available };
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
  shuffle(cells, rand);

  // Random counters are drawn after the layout, so turning them on doesn't change which sentences you get.
  const r = def.random;
  if (r?.on && r.percent > 0) {
    const eligible = shuffle(
      cells.map((c, i) => (c.target === 1 ? i : -1)).filter((i) => i >= 0),
      rand,
    );
    const n = Math.round((r.percent / 100) * eligible.length);
    for (const i of eligible.slice(0, n)) cells[i].target = r.min + Math.floor(rand() * (r.max - r.min + 1));
  }

  if (hasFreeCell(def)) {
    const centre = Math.floor((def.size * def.size) / 2);
    cells.splice(centre, 0, { text: null, category: -1, target: 1 });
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

export function completedLines(size: number, crossed: boolean[]): number[][] {
  return lines(size).filter((line) => line.every((i) => crossed[i]));
}
