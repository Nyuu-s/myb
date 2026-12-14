import type { BingoDef, Category } from "./types.ts";
import { categoryColor, copyText, flash, h } from "./dom.ts";
import { MAX_SIZE, MIN_SIZE, cleanItems, generate, playableCells, randomSeed, validate } from "./generate.ts";
import { renderGrid, renderLegend } from "./grid.ts";
import { DRAFT_KEY, load, save } from "./storage.ts";
import { encodeDef, shareUrl } from "./share.ts";

const EXAMPLE: BingoDef = {
  v: 1,
  title: "Monday meeting bingo",
  size: 5,
  free: true,
  categories: [
    {
      name: "Classics",
      percent: 50,
      items: [
        "“Can you see my screen?”",
        "Someone is on mute",
        "“Let's take this offline”",
        "Meeting runs over",
        "“Quick question…”",
        "Echo / feedback noise",
        "“Sorry, go ahead”",
        "Someone joins late",
        "“Circle back”",
        "Dog barks in background",
        "“Can everyone hear me?”",
        "Frozen video",
        "“Let's sync on that”",
        "Calendar invite with no agenda",
      ],
    },
    {
      name: "Boss",
      percent: 30,
      items: [
        "Mentions Q4",
        "“Synergy”",
        "Asks for a volunteer",
        "Shares a slide with tiny text",
        "“Low-hanging fruit”",
        "Says “great question”",
        "Forgets to stop sharing",
        "“Moving forward”",
        "Mentions a new tool",
      ],
    },
    {
      name: "Rare",
      percent: 20,
      items: [
        "Meeting ends early",
        "Someone's kid appears",
        "Wrong person shares screen",
        "Coffee spill",
        "Actual decision is made",
        "Everyone has cameras on",
      ],
    },
  ],
};

function freshDraft(): BingoDef {
  return structuredClone(EXAMPLE);
}

export function setDraft(def: BingoDef): void {
  save(DRAFT_KEY, def);
}

export function renderEditor(app: HTMLElement): void {
  let def: BingoDef = load<BingoDef>(DRAFT_KEY) ?? freshDraft();

  const status = h("div", { class: "status", "aria-live": "polite" });
  const preview = h("div", { class: "preview" });
  const shareOut = h("div", { class: "share-out" });
  const createBtn = h("button", { type: "button", class: "primary" }, "Create share link");
  const badges: HTMLElement[] = [];

  const commit = () => {
    save(DRAFT_KEY, def);
    refresh();
  };

  const refresh = () => {
    const v = validate(def);
    const total = def.categories.reduce((a, c) => a + (Number.isFinite(c.percent) ? c.percent : 0), 0);
    def.categories.forEach((_, i) => {
      const b = badges[i];
      if (!b) return;
      b.textContent = `${v.counts[i]} cell${v.counts[i] === 1 ? "" : "s"} · ${v.available[i]} sentence${v.available[i] === 1 ? "" : "s"}`;
      b.classList.toggle("bad", v.counts[i] > v.available[i]);
    });
    status.replaceChildren(
      h(
        "p",
        { class: "totals" },
        `${playableCells(def)} cells to fill · `,
        h("span", { class: Math.abs(total - 100) < 1e-9 ? "ok" : "bad" }, `${+total.toFixed(2)}% assigned`),
      ),
      v.ok
        ? h("p", { class: "ok" }, "Ready to generate.")
        : h("ul", { class: "errors" }, ...v.errors.map((e) => h("li", {}, e))),
    );
    createBtn.disabled = !v.ok;
    shareOut.replaceChildren();
  };

  const showPreview = () => {
    const v = validate(def);
    if (!v.ok) {
      preview.replaceChildren(h("p", { class: "muted" }, "Fix the issues above to see a preview."));
      return;
    }
    const { root } = renderGrid(def, generate(def, randomSeed()));
    preview.replaceChildren(
      h("h3", {}, "Preview (each player gets their own shuffle)"),
      root,
      renderLegend(def),
    );
  };

  const createLink = async () => {
    if (!validate(def).ok) return;
    // Store cleaned sentences only, keeps links shorter.
    const clean: BingoDef = {
      ...def,
      title: def.title.trim(),
      categories: def.categories.map((c) => ({ ...c, name: c.name.trim(), items: cleanItems(c.items) })),
    };
    const url = shareUrl(await encodeDef(clean));
    const input = h("input", { type: "text", readonly: true, value: url, "aria-label": "Share link" });
    input.addEventListener("focus", () => input.select());
    const copyBtn = h("button", { type: "button" }, "Copy");
    copyBtn.addEventListener("click", async () => flash(copyBtn, (await copyText(url)) ? "Copied!" : "Copy failed"));
    shareOut.replaceChildren(
      h("label", {}, "Share this link. Anyone who opens it gets their own grid:"),
      h("div", { class: "row" }, input, copyBtn, h("a", { href: url, class: "button" }, "Play")),
      h("p", { class: "muted small" }, `Link length: ${url.length} characters`),
    );
  };
  createBtn.addEventListener("click", createLink);

  const categoryCard = (c: Category, i: number) => {
    const badge = h("span", { class: "badge" });
    badges[i] = badge;
    return h(
      "fieldset",
      { class: "category", style: `--cat:${categoryColor(i)}` },
      h(
        "div",
        { class: "row" },
        h("input", {
          type: "text",
          class: "cat-name",
          placeholder: `Category ${i + 1}`,
          value: c.name,
          "aria-label": "Category name",
          oninput: (e: Event) => {
            c.name = (e.target as HTMLInputElement).value;
            commit();
          },
        }),
        h(
          "label",
          { class: "percent" },
          h("input", {
            type: "number",
            min: 0,
            max: 100,
            step: 1,
            value: c.percent,
            "aria-label": "Percentage",
            oninput: (e: Event) => {
              c.percent = (e.target as HTMLInputElement).valueAsNumber;
              commit();
            },
          }),
          "%",
        ),
        h("button", {
          type: "button",
          class: "icon",
          title: "Remove category",
          "aria-label": "Remove category",
          onclick: () => {
            def.categories.splice(i, 1);
            save(DRAFT_KEY, def);
            draw();
          },
        }, "✕"),
      ),
      h("textarea", {
        rows: 6,
        placeholder: "One sentence per line",
        "aria-label": "Sentences, one per line",
        value: c.items.join("\n"),
        oninput: (e: Event) => {
          c.items = (e.target as HTMLTextAreaElement).value.split("\n");
          commit();
        },
      }),
      badge,
    );
  };

  const draw = () => {
    badges.length = 0;
    const sizeSelect = h(
      "select",
      {
        "aria-label": "Grid size",
        onchange: (e: Event) => {
          def.size = Number((e.target as HTMLSelectElement).value);
          save(DRAFT_KEY, def);
          draw();
        },
      },
      ...Array.from({ length: MAX_SIZE - MIN_SIZE + 1 }, (_, k) => {
        const n = MIN_SIZE + k;
        return h("option", { value: n, selected: n === def.size }, `${n} × ${n}`);
      }),
    );
    const evenSize = def.size % 2 === 0;

    app.replaceChildren(
      h(
        "header",
        { class: "top" },
        h("h1", {}, "Make a bingo"),
        h("button", {
          type: "button",
          class: "link",
          onclick: () => {
            if (confirm("Replace your current draft with the example?")) {
              def = freshDraft();
              save(DRAFT_KEY, def);
              draw();
            }
          },
        }, "Load example"),
        h("button", {
          type: "button",
          class: "link",
          onclick: () => {
            if (confirm("Clear everything and start from scratch?")) {
              def = { v: 1, title: "", size: 5, free: true, categories: [{ name: "", percent: 100, items: [] }] };
              save(DRAFT_KEY, def);
              draw();
            }
          },
        }, "Start blank"),
      ),
      h(
        "section",
        { class: "settings" },
        h("label", {}, "Title", h("input", {
          type: "text",
          value: def.title,
          placeholder: "e.g. Family dinner bingo",
          oninput: (e: Event) => {
            def.title = (e.target as HTMLInputElement).value;
            commit();
          },
        })),
        h("label", {}, "Grid", sizeSelect),
        h(
          "label",
          { class: "check" + (evenSize ? " disabled" : ""), title: evenSize ? "Only odd sizes have a centre square" : undefined },
          h("input", {
            type: "checkbox",
            checked: def.free,
            disabled: evenSize,
            onchange: (e: Event) => {
              def.free = (e.target as HTMLInputElement).checked;
              commit();
            },
          }),
          "Free centre",
        ),
      ),
      h("h2", {}, "Categories"),
      h("div", { class: "categories" }, ...def.categories.map(categoryCard)),
      h(
        "div",
        { class: "row" },
        h("button", {
          type: "button",
          onclick: () => {
            def.categories.push({ name: "", percent: 0, items: [] });
            save(DRAFT_KEY, def);
            draw();
          },
        }, "+ Add category"),
        h("button", {
          type: "button",
          disabled: def.categories.length === 0,
          onclick: () => {
            const n = def.categories.length;
            const base = Math.floor(100 / n);
            def.categories.forEach((c, i) => (c.percent = base + (i < 100 - base * n ? 1 : 0)));
            save(DRAFT_KEY, def);
            draw();
          },
        }, "Split % evenly"),
      ),
      status,
      h("div", { class: "row actions" }, h("button", { type: "button", onclick: showPreview }, "Preview a grid"), createBtn),
      shareOut,
      preview,
    );
    refresh();
  };

  draw();
}
