import type { BingoDef, Category } from "./types.ts";
import { DEFAULT_ACCENT, applyAccent, categoryColor, copyText, flash, h } from "./dom.ts";
import { DEFAULT_FONT, FONTS, applyFont } from "./fonts.ts";
import { snowify } from "./snow.ts";
import { closeIcon, resetIcon, snowflakeIcon } from "./icons.ts";
import { downloadBingo, parseBingo, pickFile } from "./bingofile.ts";
import { renderPrint } from "./print.ts";
import { createShort } from "./api.ts";
import { DEFAULT_RANDOM, MAX_COUNT, MAX_SIZE, MIN_SIZE, cleanItems, autoBalance, effectivePercents, generate, isActive, parseItems, playableCells, randomSeed, validate } from "./generate.ts";
import { renderGrid, renderLegend } from "./grid.ts";
import { DRAFT_KEY, hostKey, load, save } from "./storage.ts";
import { encodeDef, shareUrl } from "./share.ts";

const EXAMPLE: BingoDef = {
  v: 1,
  title: "Monday meeting bingo",
  size: 5,
  free: true,
  snow: true,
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
        "Dog barks in background x2",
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
        "“Synergy” x3",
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
  def.random = { ...DEFAULT_RANDOM, ...def.random };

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
    const total = effectivePercents(def).reduce((a, b) => a + b, 0);
    def.categories.forEach((c, i) => {
      const b = badges[i];
      if (!b) return;
      if (!isActive(c)) {
        b.textContent = `Off · ${v.available[i]} sentence${v.available[i] === 1 ? "" : "s"}`;
        b.classList.remove("bad");
        return;
      }
      const counted = parseItems(c.items).filter((it) => it.count > 1).length;
      b.textContent =
        `${v.counts[i]} cell${v.counts[i] === 1 ? "" : "s"} · ${v.available[i]} sentence${v.available[i] === 1 ? "" : "s"}` +
        (counted ? ` · ${counted} with a counter` : "");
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

  const previewTitle = () => {
    const t = h("h1", { class: "preview-title" }, def.title);
    if (def.snow) snowify(t, def.title);
    return t;
  };

  const showPreviewIfShown = () => {
    if (preview.querySelector(".grid")) showPreview();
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
      previewTitle(),
      root,
      renderLegend(def),
    );
  };

  const createLink = async () => {
    if (!validate(def).ok) return;
    // Store active categories and cleaned sentences only, keeps links shorter.
    const clean: BingoDef = {
      ...def,
      title: def.title.trim(),
      categories: def.categories
        .filter(isActive)
        .map((c) => ({ name: c.name.trim(), percent: c.percent, items: cleanItems(c.items) })),
      random: def.random?.on && def.random.percent > 0 ? def.random : undefined,
      fill: def.fill || undefined,
      accent: def.accent || undefined,
      font: def.font && def.font !== DEFAULT_FONT ? def.font : undefined,
      snow: def.snow || undefined,
    };
    createBtn.disabled = true;
    const offline = shareUrl(await encodeDef(clean));
    let short: string | null = null;
    let serverError = "";
    try {
      const created = await createShort(clean);
      if (created) {
        short = `${location.origin}/b/${created.id}`;
        save(hostKey(created.id), created.hostToken); // this browser is the host: can remove players / end the room
      }
    } catch (e) {
      serverError = (e as Error).message;
    }
    createBtn.disabled = false;

    const linkRow = (url: string, label: string) => {
      const input = h("input", { type: "text", readonly: true, value: url, "aria-label": label });
      input.addEventListener("focus", () => input.select());
      const copyBtn = h("button", { type: "button" }, "Copy");
      copyBtn.addEventListener("click", async () => flash(copyBtn, (await copyText(url)) ? "Copied!" : "Copy failed"));
      return h("div", { class: "row" }, input, copyBtn, h("a", { href: url, class: "button" }, "Play"));
    };

    shareOut.replaceChildren(
      ...(short
        ? [
            h("label", {}, "Live room link: everyone gets their own grid and sees each other's progress."),
            linkRow(short, "Live room link"),
            h("label", { class: "secondary" }, "Offline link: works without the server, no live room."),
            linkRow(offline, "Offline link"),
          ]
        : [
            h("label", {}, "Share this link. Anyone who opens it gets their own grid:"),
            linkRow(offline, "Share link"),
            h(
              "p",
              { class: "muted small" },
              serverError
                ? `The server refused the bingo: ${serverError}`
                : "Short links and live rooms need the bingo server (npm run server). This page is running without it.",
            ),
          ]),
    );
  };
  createBtn.addEventListener("click", createLink);

  const categoryCard = (c: Category, i: number) => {
    const badge = h("span", { class: "badge" });
    badges[i] = badge;
    const on = isActive(c);
    return h(
      "fieldset",
      { class: "category" + (on ? "" : " off"), style: `--cat:${categoryColor(i)}` },
      h(
        "div",
        { class: "row" },
        h("button", {
          type: "button",
          class: "switch",
          role: "switch",
          "aria-checked": String(on),
          title: on ? "Category is on: click to leave it out" : "Category is off: click to use it",
          "aria-label": "Use this category",
          onclick: () => {
            c.active = !on;
            save(DRAFT_KEY, def);
            draw();
          },
        }),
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
            step: "any",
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
        }, closeIcon()),
      ),
      h("textarea", {
        rows: 6,
        placeholder: "One sentence per line.\nEnd a line with x3 to need 3 taps.",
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

  const randomPanel = () => {
    const r = def.random!;
    const num = (field: "percent" | "min" | "max", label: string, min: number, max: number) =>
      h(
        "label",
        {},
        label,
        h("input", {
          type: "number",
          min,
          max,
          step: 1,
          value: r[field],
          disabled: !r.on,
          oninput: (e: Event) => {
            r[field] = (e.target as HTMLInputElement).valueAsNumber;
            commit();
          },
        }),
      );
    return h(
      "section",
      { class: "counters" + (r.on ? "" : " off") },
      h("h2", {}, "Counters"),
      h(
        "p",
        { class: "muted small" },
        "Some boxes can need several taps before they're crossed. Set it per sentence by ending the line with ",
        h("code", {}, "x3"),
        ", or give a random share of the other boxes a random count:",
      ),
      h(
        "div",
        { class: "settings" },
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: r.on,
            onchange: (e: Event) => {
              r.on = (e.target as HTMLInputElement).checked;
              save(DRAFT_KEY, def);
              draw();
            },
          }),
          "Random counters",
        ),
        num("percent", "% of boxes", 0, 100),
        num("min", "Min taps", 1, MAX_COUNT),
        num("max", "Max taps", 1, MAX_COUNT),
      ),
    );
  };

  const draw = () => {
    badges.length = 0;
    def.random = { ...DEFAULT_RANDOM, ...def.random }; // drafts from older versions / "Start blank" have none
    applyAccent(app, def.accent);
    applyFont(app, def.font);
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
        h("h1", {}, "Make your bingo"),
        h("button", {
          type: "button",
          class: "link",
          title: "Download this bingo as a .json file",
          onclick: () => downloadBingo(def),
        }, "Save"),
        h("button", {
          type: "button",
          class: "link",
          title: "Load a bingo from a .json file saved with Save",
          onclick: async () => {
            const text = await pickFile();
            if (text === null) return;
            let imported: BingoDef;
            try {
              imported = parseBingo(text);
            } catch (e) {
              alert((e as Error).message);
              return;
            }
            if (!confirm(`Replace your current draft with “${imported.title || "untitled"}”?`)) return;
            def = imported;
            save(DRAFT_KEY, def);
            draw();
          },
        }, "Import"),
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
        h(
          "label",
          {},
          "Category colour",
          h(
            "select",
            {
              onchange: (e: Event) => {
                def.fill = (e.target as HTMLSelectElement).value === "fill";
                save(DRAFT_KEY, def);
                showPreviewIfShown();
              },
            },
            h("option", { value: "line", selected: !def.fill }, "Underline"),
            h("option", { value: "fill", selected: !!def.fill }, "Filled"),
          ),
        ),
        h(
          "label",
          {},
          "Font",
          h(
            "select",
            {
              onchange: (e: Event) => {
                def.font = (e.target as HTMLSelectElement).value;
                applyFont(app, def.font);
                save(DRAFT_KEY, def);
              },
            },
            ...FONTS.map((f) =>
              h("option", { value: f.name, selected: f.name === (def.font ?? DEFAULT_FONT) }, f.name),
            ),
          ),
        ),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: !!def.snow,
            onchange: (e: Event) => {
              def.snow = (e.target as HTMLInputElement).checked;
              save(DRAFT_KEY, def);
              showPreviewIfShown();
            },
          }),
          "Snowy title ",
          snowflakeIcon(),
        ),
        h(
          "label",
          {},
          "Accent colour",
          h(
            "span",
            { class: "accent-pick" },
            h("input", {
              type: "color",
              value: def.accent ?? DEFAULT_ACCENT,
              "aria-label": "Accent colour",
              oninput: (e: Event) => {
                def.accent = (e.target as HTMLInputElement).value;
                applyAccent(app, def.accent);
                save(DRAFT_KEY, def);
              },
            }),
            h("button", {
              type: "button",
              class: "icon",
              title: "Back to the default pink",
              "aria-label": "Reset accent colour",
              onclick: () => {
                delete def.accent;
                save(DRAFT_KEY, def);
                draw();
              },
            }, resetIcon()),
          ),
        ),
      ),
      h("h2", {}, "Categories"),
      h("div", { class: "categories" }, ...def.categories.map(categoryCard)),
      h(
        "div",
        { class: "row cat-actions" },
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
          disabled: !def.categories.some(isActive),
          onclick: () => {
            const active = def.categories.filter(isActive);
            const n = active.length;
            const base = Math.floor(100 / n);
            active.forEach((c, i) => (c.percent = base + (i < 100 - base * n ? 1 : 0)));
            save(DRAFT_KEY, def);
            draw();
          },
        }, "Split % evenly (active)"),
        h("button", {
          type: "button",
          title: "Spread cells as evenly as possible without asking a category for more sentences than it has",
          disabled: !def.categories.some(isActive),
          onclick: () => {
            const p = autoBalance(def);
            if (!p) {
              alert(`Not enough sentences: the active categories need at least ${playableCells(def)} in total.`);
              return;
            }
            def.categories.forEach((c, i) => (c.percent = p[i]));
            save(DRAFT_KEY, def);
            draw();
          },
        }, "Auto balance"),
      ),
      randomPanel(),
      status,
      h(
        "div",
        { class: "row actions" },
        h("button", { type: "button", onclick: showPreview }, "Preview a grid"),
        h("button", {
          type: "button",
          onclick: () => {
            const v = validate(def);
            if (!v.ok) return alert("Fix these first:\n" + v.errors.join("\n"));
            renderPrint(app, structuredClone(def), draw);
          },
        }, "Print cards"),
        createBtn,
      ),
      shareOut,
      preview,
    );
    refresh();
  };

  draw();
}
