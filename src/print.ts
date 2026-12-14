import type { BingoDef } from "./types.ts";
import { h } from "./dom.ts";
import { generate, randomSeed } from "./generate.ts";
import { renderGrid, renderLegend } from "./grid.ts";
import { snowify } from "./snow.ts";

const MAX_CARDS = 200;

/** Print view: N different random cards of one bingo, one card per page. */
export function renderPrint(app: HTMLElement, def: BingoDef, onBack: () => void): void {
  let count = 6;
  const cardsHost = h("div", { class: "print-cards" });

  const draw = () => {
    cardsHost.replaceChildren(
      ...Array.from({ length: count }, (_, k) => {
        const seed = randomSeed();
        const title = h("h1", { class: "print-title" }, def.title);
        const card = h(
          "section",
          { class: "print-card" },
          title,
          renderGrid(def, generate(def, seed)).root,
          renderLegend(def),
          h("p", { class: "print-foot" }, `Card ${k + 1} of ${count} · #${seed.toString(36)}`),
        );
        if (def.snow) snowify(title, def.title);
        return card;
      }),
    );
  };

  const countInput = h("input", {
    type: "number",
    min: 1,
    max: MAX_CARDS,
    step: 1,
    value: count,
    "aria-label": "Number of cards",
  });
  countInput.addEventListener("change", () => {
    const n = Math.round(countInput.valueAsNumber);
    count = Number.isFinite(n) ? Math.min(MAX_CARDS, Math.max(1, n)) : 6;
    countInput.value = String(count);
    draw();
  });

  app.replaceChildren(
    h(
      "header",
      { class: "top print-controls" },
      h("h1", {}, "Print cards"),
      h(
        "div",
        { class: "row" },
        h("label", { class: "row" }, "Cards", countInput),
        h("button", { type: "button", onclick: draw }, "Shuffle again"),
        h("button", { type: "button", class: "primary", onclick: () => window.print() }, "Print"),
        h("button", { type: "button", onclick: onBack }, "Back"),
      ),
    ),
    h(
      "p",
      { class: "muted small print-controls" },
      "Every card is a different random grid, one per page. Use your browser's print dialog to print or save as PDF.",
    ),
    cardsHost,
  );
  draw();
  window.scrollTo(0, 0);
}
