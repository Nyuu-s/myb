import type { BingoDef, Jokers } from "./types.ts";
import { playableCells, validate } from "./generate.ts";

// Per-player setup in rooms: which categories of the room's bingo a player gets, and
// their jokers. null = what the room's bingo says (what every player had before).
// No browser APIs: the Worker uses this too.

export interface PlayerSetup {
  /** Category indices; null = all. */
  cats: number[] | null;
  /** Jokers: auto ({ on: true }) or a random range; null = the room's setting. */
  jokers: Jokers | null;
}

export const ROOM_SETUP: PlayerSetup = { cats: null, jokers: null };

/** The bingo as one player sees it. */
export function defForPlayer(def: BingoDef, setup: PlayerSetup): BingoDef {
  const { cats, jokers } = setup;
  if (!cats && !jokers) return def;
  return {
    ...def,
    ...(jokers ? { jokers } : {}),
    categories: cats ? def.categories.map((c, i) => ({ ...c, active: cats.includes(i) })) : def.categories,
  };
}

/**
 * Clean a list of categories from a link or a request: sorted, no duplicates, in range.
 * Returns null for "all categories" (missing, empty or every one) and undefined if it isn't a list at all.
 */
export function cleanCats(v: unknown, count: number): number[] | null | undefined {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v)) return undefined;
  const cats = [...new Set(v.filter((x): x is number => Number.isInteger(x) && x >= 0 && x < count))].sort((a, b) => a - b);
  return cats.length === 0 || cats.length === count ? null : cats;
}

/**
 * Clean a player's jokers: null = the room's setting, { on: true } = auto, or a range
 * (clamped to the grid, min ≤ max). undefined if it isn't one of these.
 */
export function cleanJokers(v: unknown, cells: number): Jokers | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "object") return undefined;
  const j = v as Record<string, unknown>;
  if (j.on !== true) return undefined;
  if (j.min === undefined && j.max === undefined) return { on: true };
  if (!Number.isInteger(j.min) || !Number.isInteger(j.max)) return undefined;
  const clamp = (x: number) => Math.min(cells, Math.max(0, x));
  const [a, b] = [clamp(j.min as number), clamp(j.max as number)];
  return { on: true, min: Math.min(a, b), max: Math.max(a, b) };
}

/** Clean a whole setup; undefined if a part is invalid. */
export function cleanSetup(def: BingoDef, cats: unknown, jokers: unknown): PlayerSetup | undefined {
  const c = cleanCats(cats, def.categories.length);
  const j = cleanJokers(jokers, playableCells(def));
  return c === undefined || j === undefined ? undefined : { cats: c, jokers: j };
}

export const sameSetup = (a: PlayerSetup, b: PlayerSetup) =>
  JSON.stringify([a.cats, a.jokers]) === JSON.stringify([b.cats, b.jokers]);

// In links: #cats=0.2&jk=auto or jk=2-4
export const catsToParam = (cats: readonly number[]) => cats.join(".");
export const catsFromParam = (s: string | null | undefined, count: number) =>
  s ? cleanCats(s.split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : -1)), count) ?? null : null;
export const jokersToParam = (j: Jokers) => (j.min !== undefined && j.max !== undefined ? `${j.min}-${j.max}` : "auto");
export function jokersFromParam(s: string | null | undefined, cells: number): Jokers | null {
  if (s === "auto") return { on: true };
  const m = s?.match(/^(\d{1,2})-(\d{1,2})$/);
  return m ? cleanJokers({ on: true, min: Number(m[1]), max: Number(m[2]) }, cells) ?? null : null;
}

/** Why this setup can't make a grid (first problem), or null if it can. */
export function setupProblem(def: BingoDef, setup: PlayerSetup): string | null {
  const v = validate(defForPlayer(def, setup));
  return v.ok ? null : v.errors[0];
}
