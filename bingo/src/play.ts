import type { BingoDef } from "./types.ts";
import { copyText, flash, h } from "./dom.ts";
import { completedLines, generate, randomSeed, validate } from "./generate.ts";
import { renderGrid, renderLegend } from "./grid.ts";
import { type PlayState, load, playKey, save } from "./storage.ts";
import { bingoId, decodeDef } from "./share.ts";
import { setDraft } from "./editor.ts";

export async function renderPlay(app: HTMLElement, payload: string): Promise<void> {
  let def: BingoDef;
  try {
    def = await decodeDef(payload);
  } catch {
    return showError(app, "This bingo link is broken or incomplete. Check that the whole link was copied.");
  }
  const v = validate(def);
  if (!v.ok) return showError(app, v.errors.join(" "));

  const key = playKey(bingoId(payload));
  const cellCount = def.size * def.size;

  const freshState = (): PlayState => ({ seed: randomSeed(), crossed: Array(cellCount).fill(false) });
  let state = load<PlayState>(key);
  if (!state || typeof state.seed !== "number" || state.crossed?.length !== cellCount) state = freshState();

  const banner = h("p", { class: "banner", "aria-live": "polite" });
  const gridHost = h("div", { class: "grid-host" });
  let shownLines = -1;

  const draw = () => {
    const cells = generate(def, state!.seed);
    cells.forEach((c, i) => {
      if (c.text === null) state!.crossed[i] = true; // free square is always crossed
    });

    const { root, buttons } = renderGrid(def, cells, (i) => {
      state!.crossed[i] = !state!.crossed[i];
      save(key, state);
      update();
    });

    const update = () => {
      const done = completedLines(def.size, state!.crossed);
      const winning = new Set(done.flat());
      buttons.forEach((b, i) => {
        b.classList.toggle("crossed", state!.crossed[i]);
        b.classList.toggle("win", winning.has(i));
        b.setAttribute("aria-pressed", String(state!.crossed[i]));
      });
      const all = state!.crossed.every(Boolean);
      banner.textContent = all ? "FULL CARD! 🎉" : done.length > 0 ? `BINGO!${done.length > 1 ? ` ×${done.length}` : ""}` : "";
      banner.classList.toggle("show", done.length > 0);
      if (shownLines >= 0 && done.length > shownLines) {
        banner.classList.remove("pop");
        void banner.offsetWidth; // restart animation
        banner.classList.add("pop");
      }
      shownLines = done.length;
    };

    gridHost.replaceChildren(root);
    shownLines = -1;
    update();
    save(key, state);
  };

  const copyBtn = h("button", { type: "button" }, "Copy link");
  copyBtn.addEventListener("click", async () =>
    flash(copyBtn, (await copyText(location.href)) ? "Copied!" : "Copy failed"),
  );

  app.replaceChildren(
    h(
      "header",
      { class: "top" },
      h("h1", {}, def.title),
      h(
        "div",
        { class: "row" },
        copyBtn,
        h("button", {
          type: "button",
          onclick: () => {
            if (state!.crossed.some(Boolean) && !confirm("Clear all your crossed boxes?")) return;
            state!.crossed.fill(false);
            draw();
          },
        }, "Clear"),
        h("button", {
          type: "button",
          onclick: () => {
            if (!confirm("Get a new shuffled grid? Your crossed boxes will be cleared.")) return;
            state = freshState();
            draw();
          },
        }, "New grid"),
      ),
    ),
    banner,
    gridHost,
    renderLegend(def),
    h(
      "footer",
      { class: "foot" },
      h("a", { href: "#" }, "Make your own bingo"),
      " · ",
      h("button", {
        type: "button",
        class: "link",
        onclick: () => {
          if (!confirm("Open a copy of this bingo in the editor? This replaces your current draft.")) return;
          setDraft(structuredClone(def));
          location.hash = "";
        },
      }, "Edit a copy"),
    ),
  );
  draw();
}

function showError(app: HTMLElement, msg: string): void {
  app.replaceChildren(
    h("header", { class: "top" }, h("h1", {}, "Can't open this bingo")),
    h("p", { class: "errors" }, msg),
    h("p", {}, h("a", { href: "#" }, "Make a new bingo")),
  );
}
