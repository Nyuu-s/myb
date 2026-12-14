import type { BingoDef } from "./types.ts";
import { L } from "./i18n.ts";
import { h } from "./dom.ts";
import { generate, randomSeed } from "./generate.ts";
import { renderGrid, renderLegend } from "./grid.ts";
import { decorateTitle } from "./themes.ts";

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
          h("p", { class: "print-foot" }, L().print.foot(k + 1, count, seed.toString(36))),
        );
        decorateTitle(title, def);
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
    "aria-label": L().print.count,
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
      h("h1", {}, L().print.heading),
      h(
        "div",
        { class: "row" },
        h("label", { class: "row" }, L().print.cards, countInput),
        h("button", { type: "button", onclick: draw }, L().print.shuffle),
        h("button", { type: "button", class: "primary", onclick: () => window.print() }, L().print.print),
        h("button", { type: "button", onclick: onBack }, L().common.back),
      ),
    ),
    h(
      "p",
      { class: "muted small print-controls" },
      L().print.help,
    ),
    cardsHost,
  );
  draw();
  window.scrollTo(0, 0);
}
