import type { ThemeId } from "./themeids.ts";

export interface Category {
  name: string;
  /** Share of the playable cells, in percent. All categories must total 100. */
  percent: number;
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

export interface BingoDef {
  v: 1;
  title: string;
  /** Grid is size × size. */
  size: number;
  /** Free centre square (only meaningful for odd sizes). */
  free: boolean;
  categories: Category[];
  /** Optional, missing = off. */
  random?: RandomCounters;
  /** Category colour as the whole cell background instead of an underline. Missing = underline. */
  fill?: boolean;
  /** Accent colour (banner, FREE, counters, marks) as #rrggbb. Missing = default pink. */
  accent?: string;
  /** Font name from the picker (see fonts.ts). Missing = Fredoka. */
  font?: string;
  /** Old name for the winter title (before themes). Read, never written anymore. */
  snow?: boolean;
  /** Seasonal theme (see themes.ts). */
  theme?: ThemeId;
}

/** One cell of a generated grid. `text` is null for the free square. */
export interface Cell {
  text: string | null;
  category: number; // index into categories, -1 for free square
  /** Taps needed before the box is crossed (1 = normal box). */
  target: number;
}
