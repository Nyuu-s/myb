import type { ThemeId } from "./themeids.ts";

export interface Category {
  name: string;
  /** Share of the playable cells, in percent (used when the bingo's mode is "percent"). */
  percent: number;
  /** Cells for this category (used when the mode is "count"). Missing = all its sentences. */
  count?: number;
  /** Colour as #rrggbb. Missing = the default colour for its position. */
  color?: string;
  /** One sentence per entry. */
  items: string[];
  /** Inactive categories are kept in the editor but ignored everywhere else. Missing = active. */
  active?: boolean;
}

/** Give a random share of boxes a counter: they need `min`–`max` taps to be crossed. */
export interface RandomCounters {
  on: boolean;
  /** Share of the eligible boxes (those without their own count), in percent. */
  percent: number;
  min: number;
  max: number;
}

/**
 * Jokers: already-crossed squares (like the centre square) that fill cells the sentences don't.
 * Without min/max ("auto") there are exactly as many as needed to fill the grid.
 * With min/max, each player's grid gets a random number in that range (at least the
 * number needed to fill it).
 */
export interface Jokers {
  on: boolean;
  min?: number;
  max?: number;
}

export interface BingoDef {
  v: 1;
  title: string;
  /** Grid is size × size. */
  size: number;
  /** Joker in the centre (only meaningful for odd sizes), separate from `jokers`. */
  free: boolean;
  categories: Category[];
  /** How category sizes are given. Missing = "percent" (bingos made before counts). */
  mode?: "count" | "percent";
  /** Missing = off: strict, the categories must fill the grid exactly. */
  jokers?: Jokers;
  /** Optional, missing = off. */
  random?: RandomCounters;
  /** Category colour as the whole cell background instead of an underline. Missing = underline. */
  fill?: boolean;
  /** Accent colour (banner, jokers, counters, marks) as #rrggbb. Missing = default pink. */
  accent?: string;
  /** Font name from the picker (see fonts.ts). Missing = Fredoka. */
  font?: string;
  /** Old name for the winter title (before themes). Read, never written anymore. */
  snow?: boolean;
  /** Seasonal theme (see themes.ts). */
  theme?: ThemeId;
}

/** Special (non-sentence) cells, described in cellkinds.ts. */
export type CellKind = "free" | "joker";

/** One cell of a generated grid. */
export interface Cell {
  /** The sentence, null for special cells. */
  text: string | null;
  /** Index into categories; negative for special cells (see cellkinds.ts). */
  category: number;
  /** Taps needed before the box is crossed (1 = normal box). */
  target: number;
  /** Set on special cells only: missing = a sentence. */
  kind?: CellKind;
}
