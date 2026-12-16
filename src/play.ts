import type { BingoDef } from "./types.ts";
import { langSwitch } from "./langswitch.ts";
import { L } from "./i18n.ts";
import { applyAccent, categoryColor, copyText, flash, h } from "./dom.ts";
import { confetti } from "./confetti.ts";
import { renderPrint } from "./print.ts";
import { applyFont } from "./fonts.ts";
import { decorateTitle, startAmbient, stopAmbient } from "./themes.ts";
import { partyIcon } from "./icons.ts";
import { isPreCrossed } from "./cellkinds.ts";
import { MAX_COUNT, completedLines, generate, randomSeed, validate } from "./generate.ts";
import { renderGrid, renderLegend, showWinLines } from "./grid.ts";
import { type PlayState, load, playKey, save } from "./storage.ts";
import { bingoId, decodeDef } from "./share.ts";

/** Offline link (#d=…): the whole bingo is in the URL, state stays in this browser. */
export async function renderPlay(app: HTMLElement, payload: string): Promise<void> {
  let def: BingoDef;
  try {
    def = await decodeDef(payload);
  } catch {
    return showError(app, L().game.brokenLink);
  }
  const v = validate(def);
  if (!v.ok) return showError(app, v.errors.join(" "));
  mountGame(app, def, {
    storageKey: playKey(bingoId(payload)),
    shareUrl: location.href,
    reopen: () => void renderPlay(app, payload),
  });
}

export interface GameOptions {
  /** localStorage key for this player's seed + taps. */
  storageKey: string;
  /** What "Copy link" copies. */
  shareUrl: string;
  /** Re-render this page (used by "Back" in the print view). */
  reopen: () => void;
  /** State to start from when this browser has none (e.g. from the server). */
  initialState?: PlayState | null;
  /** Called after every change, and once after mounting. */
  onChange?: (state: PlayState) => void;
  /** Extra content under the grid (e.g. the live room's player list). */
  extra?: Node[];
}

export function loadPlayState(key: string, cellCount: number): PlayState | null {
  let state = load<PlayState>(key);
  if (state && typeof state.seed === "number" && !state.hits && state.crossed?.length === cellCount) {
    // migrate pre-counter saves: a crossed box becomes "fully hit"
    state = { seed: state.seed, hits: state.crossed.map((c) => (c ? MAX_COUNT : 0)) };
  }
  return state && typeof state.seed === "number" && state.hits?.length === cellCount ? state : null;
}

/** The game itself: title, banner, grid, buttons. Shared by offline links and live rooms. */
export function mountGame(app: HTMLElement, def: BingoDef, opts: GameOptions): void {
  applyAccent(app, def.accent); // ignored unless it's a valid #rrggbb
  applyFont(app, def.font); // ignored unless it's in the FONTS list

  const key = opts.storageKey;
  const cellCount = def.size * def.size;

  const freshState = (): PlayState => ({ seed: randomSeed(), hits: Array(cellCount).fill(0) });
  let state: PlayState =
    loadPlayState(key, cellCount) ??
    (opts.initialState?.hits?.length === cellCount ? structuredClone(opts.initialState) : null) ??
    freshState();
  const changed = () => {
    save(key, state);
    opts.onChange?.(state);
  };

  const banner = h("p", { class: "banner", "aria-live": "polite" });
  const gridHost = h("div", { class: "grid-host" });
  let shownLines = -1;
  let wasFull = false;

  const confettiColors = () => [
    getComputedStyle(app).getPropertyValue("--accent").trim(),
    ...def.categories.map((c, i) => categoryColor(i, c)),
    "#ffffff",
    "#fcc419",
  ];
  const celebrate = (full: boolean) => {
    if (full) {
      confetti({ mode: "cannons", count: 260, colors: confettiColors() });
      return;
    }
    const r = banner.getBoundingClientRect();
    confetti({ origin: { x: r.left + r.width / 2, y: r.top + r.height / 2 }, count: 110, colors: confettiColors() });
  };


  const draw = () => {
    const cells = generate(def, state.seed);
    const hits = state.hits;
    cells.forEach((c, i) => {
      if (isPreCrossed(c)) hits[i] = 1; // centre square, jokers…
      hits[i] = Math.min(hits[i], c.target);
    });
    const isCrossed = (i: number) => hits[i] >= cells[i].target;

    const { root, buttons } = renderGrid(def, cells, (i) => {
      hits[i] = isCrossed(i) ? 0 : hits[i] + 1;
      changed();
      update();
    });
    // undo one tap (right-click on desktop, long-press on most phones)
    buttons.forEach((b, i) =>
      b.addEventListener("contextmenu", (e) => {
        if (isPreCrossed(cells[i])) return;
        e.preventDefault();
        if (hits[i] > 0) {
          hits[i]--;
          changed();
          update();
        }
      }),
    );

    const update = () => {
      const crossed = cells.map((_, i) => isCrossed(i));
      const done = completedLines(def.size, crossed, cells);
      const winning = new Set(done.flat());
      buttons.forEach((b, i) => {
        const t = cells[i].target;
        b.classList.toggle("crossed", crossed[i]);
        b.classList.toggle("win", winning.has(i));
        b.setAttribute("aria-pressed", String(crossed[i]));
        if (t > 1) {
          // countdown: ×4 → ×3 → ×2 → plain box (last tap crosses it)
          const left = t - hits[i];
          const badge = b.querySelector<HTMLElement>(".count")!;
          badge.textContent = `×${left}`;
          badge.hidden = left <= 1;
          b.setAttribute("aria-label", left > 1 ? L().game.tapsLeft(cells[i].text!, left) : cells[i].text!);
        }
      });
      const all = crossed.every(Boolean);
      if (all) banner.replaceChildren(L().game.fullCard, partyIcon());
      else banner.textContent = done.length > 0 ? L().game.bingo(done.length) : "";
      banner.classList.toggle("show", done.length > 0);
      if (shownLines >= 0 && done.length > shownLines) {
        banner.classList.remove("pop");
        void banner.offsetWidth; // restart animation
        banner.classList.add("pop");
        celebrate(all && !wasFull);
      }
      showWinLines(root, def.size, done, shownLines >= 0);
      shownLines = done.length;
      wasFull = all;
    };

    gridHost.replaceChildren(root);
    shownLines = -1;
    update(); // first update never celebrates (shownLines = -1), so a reload doesn't replay confetti
    changed();
  };

  const title = h("h1", {}, def.title);
  decorateTitle(title, def);
  startAmbient(def);

  const copyBtn = h("button", { type: "button" }, L().game.copyLink);
  copyBtn.addEventListener("click", async () =>
    flash(copyBtn, (await copyText(opts.shareUrl)) ? L().common.copied : L().common.copyFailed),
  );

  app.replaceChildren(
    h(
      "header",
      { class: "top" },
      title,
      h(
        "div",
        { class: "row" },
        copyBtn,
        h("button", {
          type: "button",
          onclick: () => {
            const cells = generate(def, state.seed);
            // centre square, jokers… are always crossed: they don't count as progress to lose
            if (state.hits.some((x, i) => x > 0 && !isPreCrossed(cells[i])) && !confirm(L().game.confirmClear)) return;
            state.hits.fill(0);
            draw();
          },
        }, L().game.clear),
        h("button", {
          type: "button",
          onclick: () => {
            if (!confirm(L().game.confirmNewGrid)) return;
            state = freshState();
            draw();
          },
        }, L().game.newGrid),
      ),
    ),
    banner,
    gridHost,
    renderLegend(def),
    ...(opts.extra ?? []),
    h(
      "footer",
      { class: "foot" },
      h("button", {
        type: "button",
        class: "link",
        onclick: () => renderPrint(app, def, opts.reopen),
      }, L().common.printCards),
      " · ",
      langSwitch(),
    ),
  );
  draw();
}

export function showError(app: HTMLElement, msg: string): void {
  stopAmbient();
  applyAccent(app, undefined);
  applyFont(app, undefined);
  app.replaceChildren(
    h("header", { class: "top" }, h("h1", {}, L().game.cantOpen)),
    h("p", { class: "errors" }, msg),
  );
}
