import type { BingoDef, Category } from "./types.ts";
import { DEFAULT_ACCENT, applyAccent, categoryColor, copyText, flash, h } from "./dom.ts";
import { DEFAULT_FONT, FONTS, applyFont } from "./fonts.ts";
import { THEMES, decorateTitle, startAmbient } from "./themes.ts";
import { L, lang, serverMessage } from "./i18n.ts";
import { langSwitch } from "./langswitch.ts";
import { closeIcon, resetIcon } from "./icons.ts";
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
  theme: "winter",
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

const EXAMPLE_FR: BingoDef = {
  v: 1,
  title: "Bingo de la réunion du lundi",
  size: 5,
  free: true,
  theme: "winter",
  categories: [
    {
      name: "Classiques",
      percent: 50,
      items: [
        "«\u00a0Vous voyez mon écran\u00a0?\u00a0»",
        "Quelqu'un est en sourdine",
        "«\u00a0On en reparle en dehors\u00a0»",
        "La réunion déborde",
        "«\u00a0Petite question…\u00a0»",
        "Écho / larsen",
        "«\u00a0Pardon, vas-y\u00a0»",
        "Quelqu'un arrive en retard",
        "«\u00a0On y revient\u00a0»",
        "Un chien aboie au loin x2",
        "«\u00a0Vous m'entendez\u00a0?\u00a0»",
        "Vidéo figée",
        "«\u00a0On se synchronise là-dessus\u00a0»",
        "Invitation sans ordre du jour",
      ],
    },
    {
      name: "Chef",
      percent: 30,
      items: [
        "Parle du T4",
        "«\u00a0Synergie\u00a0» x3",
        "Cherche un volontaire",
        "Slide avec un texte minuscule",
        "«\u00a0Quick win\u00a0»",
        "Dit «\u00a0bonne question\u00a0»",
        "Oublie d'arrêter le partage",
        "«\u00a0Pour la suite\u00a0»",
        "Parle d'un nouvel outil",
      ],
    },
    {
      name: "Rare",
      percent: 20,
      items: [
        "La réunion finit en avance",
        "Un enfant apparaît à l'écran",
        "La mauvaise personne partage son écran",
        "Café renversé",
        "Une vraie décision est prise",
        "Tout le monde a la caméra allumée",
      ],
    },
  ],
};

/** What a first visit (and "Start blank") shows: one empty category. */
function blankDraft(): BingoDef {
  return { v: 1, title: "", size: 5, free: true, categories: [{ name: "", percent: 100, items: [] }] };
}

/** The example ("Load example"), in the current language. */
function exampleDraft(): BingoDef {
  return structuredClone(lang() === "fr" ? EXAMPLE_FR : EXAMPLE);
}


export function renderEditor(app: HTMLElement): void {
  let def: BingoDef = load<BingoDef>(DRAFT_KEY) ?? blankDraft();
  if (def.snow && !def.theme) def.theme = "winter"; // drafts from before themes
  delete def.snow;
  def.random = { ...DEFAULT_RANDOM, ...def.random };

  const status = h("div", { class: "status", "aria-live": "polite" });
  const preview = h("div", { class: "preview" });
  const shareOut = h("div", { class: "share-out" });
  const createBtn = h("button", { type: "button", class: "primary" }, L().editor.create);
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
        b.textContent = L().editor.badgeOff(v.available[i]);
        b.classList.remove("bad");
        return;
      }
      const counted = parseItems(c.items).filter((it) => it.count > 1).length;
      b.textContent = L().editor.badge(v.counts[i], v.available[i], counted);
      b.classList.toggle("bad", v.counts[i] > v.available[i]);
    });
    status.replaceChildren(
      h(
        "p",
        { class: "totals" },
        L().editor.cellsToFill(playableCells(def)),
        h("span", { class: Math.abs(total - 100) < 1e-9 ? "ok" : "bad" }, L().editor.assigned(+total.toFixed(2))),
      ),
      v.ok
        ? h("p", { class: "ok" }, L().editor.ready)
        : h("ul", { class: "errors" }, ...v.errors.map((e) => h("li", {}, e))),
    );
    createBtn.disabled = !v.ok;
    shareOut.replaceChildren();
  };

  const previewTitle = () => {
    const t = h("h1", { class: "preview-title" }, def.title);
    decorateTitle(t, def);
    return t;
  };

  const showPreviewIfShown = () => {
    if (preview.querySelector(".grid")) showPreview();
  };

  const showPreview = () => {
    const v = validate(def);
    if (!v.ok) {
      preview.replaceChildren(h("p", { class: "muted" }, L().editor.fixFirst));
      return;
    }
    const { root } = renderGrid(def, generate(def, randomSeed()));
    preview.replaceChildren(
      h("h3", {}, L().editor.previewHeading),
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
      snow: undefined,
      theme: def.theme,
    };
    createBtn.disabled = true;
    const offline = shareUrl(await encodeDef(clean));
    let short: string | null = null;
    let host = "";
    let serverError = "";
    try {
      const created = await createShort(clean);
      if (created) {
        // the server knows the room domain (it may differ from this one)
        short = new URL(created.url ?? `/${created.id}`, location.origin).href;
        host = `${short}#host=${created.hostToken}`;
        save(hostKey(created.id), created.hostToken); // this browser is the host: can remove players / end the room
      }
    } catch (e) {
      serverError = (e as Error).message;
    }
    createBtn.disabled = false;

    const linkRow = (url: string, label: string, playUrl = url) => {
      const input = h("input", { type: "text", readonly: true, value: url, "aria-label": label });
      input.addEventListener("focus", () => input.select());
      const copyBtn = h("button", { type: "button" }, L().common.copy);
      copyBtn.addEventListener("click", async () => flash(copyBtn, (await copyText(url)) ? L().common.copied : L().common.copyFailed));
      return h("div", { class: "row" }, input, copyBtn, h("a", { href: playUrl, class: "button" }, L().common.play));
    };

    shareOut.replaceChildren(
      ...(short
        ? [
            h("label", {}, L().editor.liveLink),
            // you play through the host link, so the room's domain knows you're the host
            linkRow(short, L().editor.liveLinkLabel, host),
            h("label", { class: "secondary" }, L().editor.hostLink),
            linkRow(host, L().editor.hostLinkLabel),
            h("label", { class: "secondary" }, L().editor.offlineLink),
            linkRow(offline, L().editor.offlineLinkLabel),
          ]
        : [
            h("label", {}, L().editor.shareLink),
            linkRow(offline, L().editor.shareLinkLabel),
            h(
              "p",
              { class: "muted small" },
              serverError
                ? L().editor.serverRefused(serverMessage(serverError))
                : L().editor.noServer,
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
          title: on ? L().editor.categoryOn : L().editor.categoryOff,
          "aria-label": L().editor.useCategory,
          onclick: () => {
            c.active = !on;
            save(DRAFT_KEY, def);
            draw();
          },
        }),
        h("input", {
          type: "text",
          class: "cat-name",
          placeholder: L().grid.category(i + 1),
          value: c.name,
          "aria-label": L().editor.categoryName,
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
            "aria-label": L().editor.percentage,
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
          title: L().editor.removeCategory,
          "aria-label": L().editor.removeCategory,
          onclick: () => {
            def.categories.splice(i, 1);
            save(DRAFT_KEY, def);
            draw();
          },
        }, closeIcon()),
      ),
      h("textarea", {
        rows: 6,
        placeholder: L().editor.sentencesPlaceholder,
        "aria-label": L().editor.sentencesLabel,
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
      h("h2", {}, L().editor.countersTitle),
      h("p", { class: "muted small" }, L().editor.countersHelp1, h("code", {}, "x3"), L().editor.countersHelp2),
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
          L().editor.randomCounters,
        ),
        num("percent", L().editor.percentBoxes, 0, 100),
        num("min", L().editor.minTaps, 1, MAX_COUNT),
        num("max", L().editor.maxTaps, 1, MAX_COUNT),
      ),
    );
  };

  const draw = () => {
    badges.length = 0;
    def.random = { ...DEFAULT_RANDOM, ...def.random }; // drafts from older versions / "Start blank" have none
    applyAccent(app, def.accent);
    applyFont(app, def.font);
    startAmbient(def);
    const sizeSelect = h(
      "select",
      {
        "aria-label": L().editor.gridSize,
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
        { class: "top editor-top" },
        h("h1", {}, L().editor.heading),
        langSwitch(),
        h(
          "div",
          { class: "editor-actions" },
        h("button", {
          type: "button",
          class: "link",
          title: L().editor.saveTitle,
          onclick: () => downloadBingo(def),
        }, L().editor.save),
        h("button", {
          type: "button",
          class: "link",
          title: L().editor.importTitle,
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
            if (!confirm(L().editor.confirmImport(imported.title || L().editor.untitled))) return;
            def = imported;
            save(DRAFT_KEY, def);
            draw();
          },
        }, L().editor.import),
        h("button", {
          type: "button",
          class: "link",
          onclick: () => {
            if (confirm(L().editor.confirmExample)) {
              def = exampleDraft();
              save(DRAFT_KEY, def);
              draw();
            }
          },
        }, L().editor.loadExample),
        h("button", {
          type: "button",
          class: "link",
          onclick: () => {
            if (confirm(L().editor.confirmBlank)) {
              def = blankDraft();
              save(DRAFT_KEY, def);
              draw();
            }
          },
        }, L().editor.startBlank),
        ),
      ),
      h(
        "section",
        { class: "settings main-settings" },
        h("label", {}, L().editor.title, h("input", {
          type: "text",
          value: def.title,
          placeholder: L().editor.titlePlaceholder,
          oninput: (e: Event) => {
            def.title = (e.target as HTMLInputElement).value;
            commit();
          },
        })),
        h("label", {}, L().editor.grid, sizeSelect),
        h(
          "label",
          { class: "check" + (evenSize ? " disabled" : ""), title: evenSize ? L().editor.oddOnly : undefined },
          h("input", {
            type: "checkbox",
            checked: def.free,
            disabled: evenSize,
            onchange: (e: Event) => {
              def.free = (e.target as HTMLInputElement).checked;
              commit();
            },
          }),
          L().editor.freeCentre,
        ),
        h(
          "label",
          {},
          L().editor.colourStyle,
          h(
            "select",
            {
              onchange: (e: Event) => {
                def.fill = (e.target as HTMLSelectElement).value === "fill";
                save(DRAFT_KEY, def);
                showPreviewIfShown();
              },
            },
            h("option", { value: "line", selected: !def.fill }, L().editor.underline),
            h("option", { value: "fill", selected: !!def.fill }, L().editor.filled),
          ),
        ),
        h(
          "label",
          {},
          L().editor.font,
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
          {},
          L().editor.theme,
          h(
            "select",
            {
              onchange: (e: Event) => {
                const id = (e.target as HTMLSelectElement).value;
                const theme = THEMES.find((t) => t.id === id);
                def.theme = theme?.id;
                if (theme) def.accent = theme.accent; // a starting point, the picker can still change it
                save(DRAFT_KEY, def);
                draw();
                showPreviewIfShown();
              },
            },
            h("option", { value: "", selected: !def.theme }, L().editor.themeNone),
            ...THEMES.map((t) => h("option", { value: t.id, selected: def.theme === t.id }, L().editor.themes[t.id])),
          ),
        ),
        h(
          "label",
          {},
          L().editor.accent,
          h(
            "span",
            { class: "accent-pick" },
            h("input", {
              type: "color",
              value: def.accent ?? DEFAULT_ACCENT,
              "aria-label": L().editor.accent,
              oninput: (e: Event) => {
                def.accent = (e.target as HTMLInputElement).value;
                applyAccent(app, def.accent);
                save(DRAFT_KEY, def);
              },
            }),
            h("button", {
              type: "button",
              class: "icon",
              title: L().editor.accentReset,
              "aria-label": L().editor.accentResetLabel,
              onclick: () => {
                delete def.accent;
                save(DRAFT_KEY, def);
                draw();
              },
            }, resetIcon()),
          ),
        ),
      ),
      h("h2", {}, L().editor.categories),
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
        }, L().editor.addCategory),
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
        }, L().editor.split),
        h("button", {
          type: "button",
          title: L().editor.autoBalanceTitle,
          disabled: !def.categories.some(isActive),
          onclick: () => {
            const p = autoBalance(def);
            if (!p) {
              alert(L().editor.notEnough(playableCells(def)));
              return;
            }
            def.categories.forEach((c, i) => (c.percent = p[i]));
            save(DRAFT_KEY, def);
            draw();
          },
        }, L().editor.autoBalance),
      ),
      randomPanel(),
      status,
      h(
        "div",
        { class: "row actions" },
        h("button", { type: "button", onclick: showPreview }, L().editor.preview),
        h("button", {
          type: "button",
          onclick: () => {
            const v = validate(def);
            if (!v.ok) return alert(L().editor.fixThese + "\n" + v.errors.join("\n"));
            renderPrint(app, structuredClone(def), draw);
          },
        }, L().common.printCards),
        createBtn,
      ),
      shareOut,
      preview,
    );
    refresh();
  };

  draw();
}
