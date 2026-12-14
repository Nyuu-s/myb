export interface Category {
  name: string;
  /** Share of the playable cells, in percent. All categories must total 100. */
  percent: number;
  /** One sentence per entry. */
  items: string[];
}

export interface BingoDef {
  v: 1;
  title: string;
  /** Grid is size × size. */
  size: number;
  /** Free centre square (only meaningful for odd sizes). */
  free: boolean;
  categories: Category[];
}

/** One cell of a generated grid. `text` is null for the free square. */
export interface Cell {
  text: string | null;
  category: number; // index into categories, -1 for free square
}
