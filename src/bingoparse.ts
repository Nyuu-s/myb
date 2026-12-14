import type { BingoDef, Category } from "./types.ts";
import { MAX_COUNT, MAX_SIZE, MIN_SIZE } from "./generate.ts";
import { isHexColor } from "./color.ts";
import { isThemeId } from "./themeids.ts";
import { L } from "./i18n.ts";

// Parsing + cleaning of a bingo coming from outside (imported file, server request).
// No browser APIs here: the Worker uses it too.

/** Parse and clean an imported file. Throws with a readable message if it isn't a bingo. */
export function parseBingo(text: string): BingoDef {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(L().file.notJson);
  }
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== "object" || o.v !== 1 || !Array.isArray(o.categories)) {
    throw new Error(L().file.notBingo);
  }

  const num = (x: unknown, fallback: number) => (typeof x === "number" && Number.isFinite(x) ? x : fallback);
  const int = (x: unknown, lo: number, hi: number, fallback: number) =>
    Math.min(hi, Math.max(lo, Math.round(num(x, fallback))));

  const categories: Category[] = (o.categories as unknown[]).map((c, i) => {
    const cat = (c ?? {}) as Record<string, unknown>;
    if (!Array.isArray(cat.items)) throw new Error(L().file.noItems(i + 1));
    return {
      name: typeof cat.name === "string" ? cat.name : "",
      percent: Math.max(0, num(cat.percent, 0)),
      items: (cat.items as unknown[]).filter((s): s is string => typeof s === "string"),
      ...(cat.active === false ? { active: false } : {}),
    };
  });

  const def: BingoDef = {
    v: 1,
    title: typeof o.title === "string" ? o.title : "",
    size: int(o.size, MIN_SIZE, MAX_SIZE, 5),
    free: o.free !== false,
    categories,
  };

  const r = o.random as Record<string, unknown> | undefined;
  if (r && typeof r === "object") {
    def.random = {
      on: r.on === true,
      percent: Math.min(100, Math.max(0, num(r.percent, 20))),
      min: int(r.min, 1, MAX_COUNT, 2),
      max: int(r.max, 1, MAX_COUNT, 5),
    };
  }
  if (o.fill === true) def.fill = true;
  if (isThemeId(o.theme)) def.theme = o.theme;
  else if (o.snow === true) def.theme = "winter"; // files saved before themes existed
  if (isHexColor(o.accent)) def.accent = o.accent;
  if (typeof o.font === "string") def.font = o.font; // unknown fonts fall back to the default
  return def;
}
