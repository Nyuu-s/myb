import type { BingoDef, Cell } from "./types.ts";
import { L } from "./i18n.ts";
import { categoryColor, h } from "./dom.ts";
import { isActive } from "./generate.ts";

/** Render a grid of cells. `onToggle` makes cells clickable (play mode). */
export function renderGrid(
  def: BingoDef,
  cells: Cell[],
  onToggle?: (index: number) => void,
): { root: HTMLElement; buttons: HTMLButtonElement[] } {
  const buttons = cells.map((cell, i) => {
    const free = cell.text === null;
    const btn = h(
      "button",
      {
        type: "button",
        class: "cell" + (free ? " free" : ""),
        style: free ? undefined : `--cat:${categoryColor(cell.category)}`,
        title: free ? L().grid.freeSquare : def.categories[cell.category]?.name || undefined,
        disabled: !onToggle || free,
        "aria-pressed": "false",
      },
      h("span", { class: "cell-text" }, free ? L().grid.free : cell.text!),
      cell.target > 1 ? h("span", { class: "count", "aria-hidden": "true" }, `×${cell.target}`) : null,
    );
    if (onToggle && !free) btn.addEventListener("click", () => onToggle(i));
    return btn;
  });

  const root = h("div", { class: "grid" + (def.fill ? " fill" : ""), style: `--n:${def.size}` }, ...buttons);
  return { root, buttons };
}

export function renderLegend(def: BingoDef): HTMLElement {
  return h(
    "ul",
    { class: "legend" },
    ...def.categories.map((c, i) =>
      isActive(c) ? h("li", { style: `--cat:${categoryColor(i)}` }, c.name.trim() || L().grid.category(i + 1)) : null,
    ),
  );
}
