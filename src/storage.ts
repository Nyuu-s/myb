// Thin, failure-tolerant wrapper around localStorage
// (private browsing or blocked storage must not break the app).

export function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: play still works, it just won't survive a reload */
  }
}

export function remove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export interface PlayState {
  seed: number;
  /** Taps per cell. A cell is crossed once hits >= its target. */
  hits: number[];
  /** Old format (before counters), migrated on load. */
  crossed?: boolean[];
}

export const playKey = (id: string) => `bingo:play:${id}`;
export const DRAFT_KEY = "bingo:draft";

/** Host token of a live room created in this browser. */
export const hostKey = (id: string) => `bingo:host:${id}`;
