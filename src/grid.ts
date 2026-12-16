import type { BingoDef, Cell } from "./types.ts";
import { L } from "./i18n.ts";
import { categoryColor, h } from "./dom.ts";
import { isActive } from "./generate.ts";
import { isPreCrossed, kindInfo, type KindIcon } from "./cellkinds.ts";
import { jesterHatIcon } from "./icons.ts";

/** Pictures drawn behind special cells (cellkinds.ts). */
const KIND_ICONS: Record<KindIcon, () => SVGElement> = { jesterHat: jesterHatIcon };

/** Render a grid of cells. `onToggle` makes cells clickable (play mode). */
export function renderGrid(
  def: BingoDef,
  cells: Cell[],
  onToggle?: (index: number) => void,
): { root: HTMLElement; buttons: HTMLButtonElement[] } {
  const buttons = cells.map((cell, i) => {
    const kind = kindInfo(cell);
    const btn = h(
      "button",
      {
        type: "button",
        class: "cell" + (kind ? ` special kind-${cell.kind} look-${kind.look}` : ""),
        style: kind ? undefined : `--cat:${categoryColor(cell.category, def.categories[cell.category])}`,
        title: kind ? kind.title() : def.categories[cell.category]?.name || undefined,
        disabled: !onToggle || isPreCrossed(cell),
        "aria-pressed": "false",
      },
      kind?.icon ? KIND_ICONS[kind.icon]() : null,
      h("span", { class: "cell-text" }, kind ? kind.label() : cell.text!),
      cell.target > 1 ? h("span", { class: "count", "aria-hidden": "true" }, `×${cell.target}`) : null,
    );
    if (onToggle && !isPreCrossed(cell)) btn.addEventListener("click", () => onToggle(i));
    return btn;
  });

  const root = h("div", { class: "grid" + (def.fill ? " fill" : ""), style: `--n:${def.size}` }, ...buttons);
  return { root, buttons };
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Draw a stroke across each completed line of a grid made by renderGrid. Lines already
 * shown stay as they are; new ones are drawn with an animation when `animate` is set.
 */
export function showWinLines(root: HTMLElement, size: number, done: number[][], animate: boolean): void {
  let svg = root.querySelector<SVGSVGElement>(":scope > svg.win-lines");
  if (!svg) {
    svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "win-lines");
    svg.setAttribute("aria-hidden", "true");
    root.append(svg);
  }
  const keys = new Set(done.map((l) => l.join(",")));
  for (const el of [...svg.children]) if (!keys.has(el.getAttribute("data-line")!)) el.remove();
  for (const line of done) {
    const key = line.join(",");
    if (svg.querySelector(`[data-line="${key}"]`)) continue;
    // from the centre of the first cell to the centre of the last, a bit past both
    const [a, b] = [line[0], line[line.length - 1]];
    const [ra, ca, rb, cb] = [Math.floor(a / size), a % size, Math.floor(b / size), b % size];
    const [dx, dy] = [Math.sign(cb - ca), Math.sign(rb - ra)];
    const pct = (v: number) => `${((v + 0.5) / size) * 100}%`;
    const reach = 0.32;
    const el = document.createElementNS(SVG_NS, "line");
    el.setAttribute("data-line", key);
    el.setAttribute("x1", pct(ca - dx * reach));
    el.setAttribute("y1", pct(ra - dy * reach));
    el.setAttribute("x2", pct(cb + dx * reach));
    el.setAttribute("y2", pct(rb + dy * reach));
    el.setAttribute("pathLength", "1");
    if (animate) el.setAttribute("class", "draw");
    svg.append(el);
  }
}

export function renderLegend(def: BingoDef): HTMLElement {
  return h(
    "ul",
    { class: "legend" },
    ...def.categories.map((c, i) =>
      isActive(c) ? h("li", { style: `--cat:${categoryColor(i, c)}` }, c.name.trim() || L().grid.category(i + 1)) : null,
    ),
  );
}
