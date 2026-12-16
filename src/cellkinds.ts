import type { Cell, CellKind } from "./types.ts";
import { L } from "./i18n.ts";

/**
 * Special cells: everything that isn't a sentence (the centre square, jokers, …).
 *
 * To add a new kind: add its id to `CellKind` in types.ts and an entry below (and its
 * picture to KIND_ICONS in grid.ts if it has one). The grid (label, picture, class
 * `kind-<id>` and `look-<look>`), play/room progress and bingo lines all read this table, so nothing else
 * needs to know about it unless the kind behaves differently.
 *
 * No browser APIs here: the Worker uses it too (through generate.ts).
 */
export type KindIcon = "jesterHat";

export interface KindInfo {
  /** Value stored in `Cell.category` (negative: not a real category, no colour). */
  category: number;
  /** Text shown in the cell. */
  label: () => string;
  /** Tooltip / accessible name. */
  title: () => string;
  /**
   * Crossed from the start and can't be tapped. It doesn't count as progress, and a line
   * made only of such cells isn't a bingo.
   */
  preCrossed: boolean;
  /** Optional picture drawn faintly behind the label (see KIND_ICONS in grid.ts). */
  icon?: KindIcon;
  /** Kinds with the same look share the CSS class `look-<look>`. */
  look: string;
}

/** The joker look: JOKER, jester hat. */
const JOKER_LOOK = {
  label: () => L().grid.joker,
  title: () => L().grid.jokerSquare,
  icon: "jesterHat",
  look: "joker",
} as const;

export const CELL_KINDS: Record<CellKind, KindInfo> = {
  // the centre square: set by "Joker in the centre", separate from the jokers setting, same look
  free: { category: -1, preCrossed: true, ...JOKER_LOOK },
  joker: { category: -2, preCrossed: true, ...JOKER_LOOK },
};

export const specialCell = (kind: CellKind): Cell => ({ text: null, category: CELL_KINDS[kind].category, target: 1, kind });
/** A sentence the player taps (as opposed to a special cell). */
export const isSentence = (c: Cell): boolean => c.kind === undefined;
export const kindInfo = (c: Cell): KindInfo | null => (c.kind ? CELL_KINDS[c.kind] : null);
export const isPreCrossed = (c: Cell): boolean => kindInfo(c)?.preCrossed ?? false;
