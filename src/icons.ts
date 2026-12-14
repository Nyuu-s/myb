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
