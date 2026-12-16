// Tiny inline SVG icons, used instead of emoji / symbol characters that
// some systems can't display (they show up as empty squares).
// They use currentColor, so they follow the text colour.

const NS = "http://www.w3.org/2000/svg";

function icon(paths: string[], label?: string): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon-svg");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
  }
  for (const d of paths) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

export const closeIcon = () => icon(["M6 6l12 12", "M18 6L6 18"]);

export const resetIcon = () => icon(["M4 12a8 8 0 1 0 2.4-5.7", "M4 4v4.5h4.5"]);

export const snowflakeIcon = () =>
  icon([
    "M12 2v20", "M3.3 7l17.4 10", "M20.7 7L3.3 17",
    "M9.5 3.5L12 6l2.5-2.5", "M9.5 20.5L12 18l2.5 2.5",
    "M3.6 10.2l3.4-.9-.9-3.4", "M20.4 13.8l-3.4.9.9 3.4",
    "M6.1 17.6l.9-3.4-3.4-.9", "M17.9 6.4l-.9 3.4 3.4.9",
  ]);

/** Party popper: a cone with confetti bits. */
export const partyIcon = () =>
  icon(
    [
      "M4 20l4.5-11 6.5 6.5z",
      "M13 4.5c.6 1.4.2 2.6-1 3.4",
      "M19.5 11c-1.4-.6-2.6-.2-3.4 1",
      "M16 3v2", "M21 8h-2", "M19.5 4.5l-1.4 1.4",
    ],
    "party",
  );

export const chevronIcon = () => icon(["M6 15l6-6 6 6"]);

/** Jester hat (behind joker cells): a tall point and two drooping ones with bells, on a band. Filled shape. */
export const jesterHatIcon = (): SVGSVGElement => {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("class", "kind-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "currentColor");
  const add = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  };
  // side points droop outwards, bells at the tips
  add("path", { d: "M14 47 C12 34 14 22 22 16 C14 17 7 22 4 33 C10 31 13 38 20 47 Z" });
  add("path", { d: "M50 47 C52 34 50 22 42 16 C50 17 57 22 60 33 C54 31 51 38 44 47 Z" });
  add("path", { d: "M21 46 C22 30 26 16 32 7 C38 16 42 30 43 46 Z", opacity: 0.85 });
  add("rect", { x: 11, y: 45, width: 42, height: 10, rx: 4 });
  for (const [cx, cy] of [[4, 35], [60, 35], [32, 6]]) add("circle", { cx, cy, r: 4.5 });
  return svg;
};

/** Gold trophy (room leader). Filled, with its own colour. */
export const trophyIcon = (label: string): SVGSVGElement => {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "trophy");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  const title = document.createElementNS(NS, "title");
  title.textContent = label;
  svg.append(title);
  const add = (d: string, filled: boolean) => {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", filled ? "currentColor" : "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", filled ? "1" : "2");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.append(p);
  };
  add("M7 5H4.5v1.5A3.5 3.5 0 0 0 8 10", false);
  add("M17 5h2.5v1.5A3.5 3.5 0 0 1 16 10", false);
  add("M7 3h10v5.5a5 5 0 0 1-10 0z", true);
  add("M10.8 13.5h2.4v4h-2.4z", true);
  add("M7.5 17.5h9a1 1 0 0 1 1 1v2.5h-11v-2.5a1 1 0 0 1 1-1z", true);
  return svg;
};

/** Stacked layers: "categories". */
export const layersIcon = (): SVGSVGElement => icon(["M12 3 3 8l9 5 9-5-9-5z", "M3 13l9 5 9-5", "M3 17.5l9 5 9-5"]);
