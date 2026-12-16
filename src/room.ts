import type { BingoDef, Cell } from "./types.ts";
import { langSwitch } from "./langswitch.ts";
import { L, serverMessage } from "./i18n.ts";
import { ApiError, type Identity, type RemotePlayer, endRoom, fetchBingo, join, pushState, removePlayer, setSetup, subscribe } from "./api.ts";
import { applyAccent, categoryColor, copyText, flash, h } from "./dom.ts";
import { applyFont } from "./fonts.ts";
import { completedLines, generate, jokersOn, playableCells, rangeJokers } from "./generate.ts";
import { isSentence } from "./cellkinds.ts";
import { score } from "./score.ts";
import { type PlayerSetup, ROOM_SETUP, catsFromParam, catsToParam, cleanCats, defForPlayer, jokersFromParam, jokersToParam, sameSetup, setupProblem } from "./playercats.ts";
import { renderGrid, showWinLines } from "./grid.ts";
import { chevronIcon, closeIcon, layersIcon, trophyIcon } from "./icons.ts";
import { loadPlayState, mountGame, showError } from "./play.ts";
import { decorateTitle, startAmbient, stopAmbient } from "./themes.ts";
import { hostKey, load, remove, save } from "./storage.ts";

// Live room (#b=<id>): the bingo lives on the server, every player joins with a
// name, their seed + taps are synced, and everyone sees everyone's progress.

const meKey = (id: string) => `bingo:me:${id}`;
const stateKey = (id: string) => `bingo:room:${id}`;
/** Categories and jokers the card on this device was made with. */
const setupKey = (id: string) => `bingo:roomsetup:${id}`;
/** Join link that gives a setup (categories, jokers); the room's own: the plain link. */
function setupLink(id: string, setup: PlayerSetup): string {
  const params = new URLSearchParams();
  if (setup.cats) params.set("cats", catsToParam(setup.cats));
  if (setup.jokers) params.set("jk", jokersToParam(setup.jokers));
  const p = params.toString();
  return p ? `${shortUrl(id)}#${p}` : shortUrl(id);
}
/** "auto", "2–4 jokers"… for a player's own jokers setting. */
const jokersLabel = (j: PlayerSetup["jokers"]) =>
  !j ? "" : j.min !== undefined && j.max !== undefined ? L().room.jokersRange(j.min, j.max) : L().room.jokersAuto;
const catNames = (def: BingoDef, cats: readonly number[]) =>
  cats.map((i) => def.categories[i]?.name.trim() || L().grid.category(i + 1)).join(", ");
// Rooms live at /<id>. With two domains, the Worker sends /<id> to the room domain.
const shortUrl = (id: string) => `${location.origin}/${id}`;
/** Private links: the secret is in the #fragment, which browsers never send to the server. */
const hostLink = (id: string, hostToken: string) => `${shortUrl(id)}#host=${hostToken}`;
const deviceLink = (id: string, me: Identity) => `${shortUrl(id)}#me=${me.playerId}.${me.token}`;

let closeRoom: (() => void) | null = null;

/** Stop live updates when leaving the room (called by the router). */
export function leaveRoom(): void {
  closeRoom?.();
  closeRoom = null;
}

/** Re-open the room, e.g. after leaving it. `notice` is shown on the join screen. */
export async function renderRoom(app: HTMLElement, id: string, notice?: string, params?: URLSearchParams): Promise<void> {
  leaveRoom();
  // older #b=<id> links: reload as /<id>, so the Worker can send it to the room domain if there is one
  if (location.pathname !== `/${id}`) {
    const rest = params?.toString();
    location.replace(`/${id}${rest ? `#${rest}` : ""}`);
    return;
  }
  // secrets from a host / device link: keep them, then drop them from the address bar
  const hostParam = params?.get("host");
  const catsParam = params?.get("cats");
  const jokersParam = params?.get("jk");
  const meParam = params?.get("me")?.match(/^([a-z0-9]{10})\.([A-Za-z0-9_-]{10,64})$/);
  if (hostParam && /^[A-Za-z0-9_-]{10,64}$/.test(hostParam)) save(hostKey(id), hostParam);
  // drop the secrets from the address bar
  if (params?.toString()) history.replaceState(null, "", `/${id}`);
  app.replaceChildren(h("p", { class: "muted" }, L().room.loading));
  let def: BingoDef, players: RemotePlayer[];
  try {
    ({ def, players } = await fetchBingo(id));
  } catch (e) {
    return showError(
      app,
      e instanceof ApiError && e.status === 404
        ? L().room.notFound
        : L().room.unreachable,
    );
  }

  if (meParam) {
    const found = players.find((p) => p.id === meParam[1]);
    const current = load<Identity>(meKey(id));
    if (found && current?.playerId !== found.id) {
      remove(stateKey(id)); // this device's old card isn't this player's: take theirs from the server
      save(meKey(id), { playerId: found.id, token: meParam[2], name: found.name });
    }
    if (found) notice ??= L().room.nowYou(found.name);
  } else if (hostParam) {
    notice ??= L().room.nowHost;
  }

  let me = load<Identity>(meKey(id));
  if (me && !players.some((p) => p.id === me!.playerId)) {
    // the server doesn't know this player anymore (they left or the host removed them)
    forgetMe(id);
    me = null;
    notice ??= L().room.noLonger;
  }
  if (!me) {
    const setup = {
      cats: catsFromParam(catsParam, def.categories.length),
      jokers: jokersFromParam(jokersParam, playableCells(def)),
    };
    return renderJoin(app, id, def, players, notice, setupProblem(def, setup) ? ROOM_SETUP : setup);
  }
  startGame(app, id, def, players, me, notice);
}

/** A link-styled button that copies a private link. */
/** A "+N" / "−N" that rises from the middle of `el` and fades away, slightly randomised. */
/** Last tap/click on my card, so the +N appears where the finger was. */
let lastTap = { x: 0, y: 0, t: 0 };
document.addEventListener(
  "pointerdown",
  (e) => {
    if ((e.target as Element | null)?.closest?.(".grid-host .cell")) lastTap = { x: e.clientX, y: e.clientY, t: Date.now() };
  },
  { capture: true, passive: true },
);

/**
 * A "+N" / "−N" that pops up at a random spot within a small radius of (x, y), then
 * travels in a straight line in a random direction while fading away
 * (Web Animations API: no library needed).
 */
function floatPoints(x: number, y: number, n: number): void {
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  // start: uniformly inside a circle of RADIUS px around the tap
  const RADIUS = 26;
  const r = RADIUS * Math.sqrt(Math.random());
  const a = rnd(0, 2 * Math.PI);
  const [sx, sy] = [x + r * Math.cos(a), y + r * Math.sin(a)];
  // path: a random direction, 50–95 px
  const dir = rnd(0, 2 * Math.PI);
  const dist = rnd(50, 95);
  const [dx, dy] = [dist * Math.cos(dir), dist * Math.sin(dir)];
  const rot = rnd(-15, 15);
  const f = h(
    "span",
    {
      class: "float-pts" + (n < 0 ? " minus" : "") + (Math.abs(n) >= 100 ? " big" : ""),
      "aria-hidden": "true",
      style: `left:${sx}px;top:${sy}px`,
    },
    `${n > 0 ? "+" : "−"}${Math.abs(n)}`,
  );
  document.body.append(f);
  const at = (tx: number, ty: number, scale: number) => `translate(-50%, -50%) translate(${tx}px, ${ty}px) rotate(${rot}deg) scale(${scale})`;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const anim = still
    ? f.animate([{ opacity: 1, transform: at(0, 0, 1) }, { opacity: 1, offset: 0.7 }, { opacity: 0, transform: at(0, 0, 1) }], { duration: 1100 })
    : f.animate(
        [
          { opacity: 0, transform: at(0, 0, 0.5) },
          { opacity: 1, transform: at(dx * 0.12, dy * 0.12, 1.15), offset: 0.15 },
          { opacity: 1, transform: at(dx * 0.55, dy * 0.55, 1), offset: 0.55 },
          { opacity: 0, transform: at(dx, dy, 0.9) },
        ],
        { duration: 1150, easing: "linear" },
      );
  anim.onfinish = () => f.remove();
  setTimeout(() => f.remove(), 2000); // in case the animation never finishes (hidden tab)
}

function linkButton(label: string, title: string, copied: string, url: () => string): HTMLButtonElement {
  const b = h("button", { type: "button", class: "link", title }, label);
  b.addEventListener("click", async () => flash(b, (await copyText(url())) ? copied : L().common.copyFailed));
  return b;
}

function forgetMe(id: string): void {
  remove(meKey(id));
  remove(stateKey(id));
  remove(setupKey(id));
}

function renderEnded(app: HTMLElement, id: string): void {
  leaveRoom();
  stopAmbient();
  forgetMe(id);
  remove(hostKey(id));
  applyAccent(app, undefined);
  applyFont(app, undefined);
  app.replaceChildren(
    h("header", { class: "top" }, h("h1", {}, L().room.endedTitle)),
    h("p", {}, L().room.endedText),
  );
}

/** Host-only "End room" button (shown when this browser created the room). */
function endRoomButton(app: HTMLElement, id: string): HTMLButtonElement | null {
  const token = load<string>(hostKey(id));
  if (!token) return null;
  return h("button", {
    type: "button",
    class: "danger",
    title: L().room.endRoomTitle,
    onclick: async () => {
      if (!confirm(L().room.confirmEnd)) return;
      try {
        await endRoom(id, token);
        renderEnded(app, id);
      } catch (e) {
        alert(serverMessage((e as Error).message));
      }
    },
  }, L().room.endRoom);
}

// ---------- join screen ----------

function renderJoin(app: HTMLElement, id: string, def: BingoDef, players: RemotePlayer[], notice?: string, setup: PlayerSetup = ROOM_SETUP): void {
  applyAccent(app, def.accent);
  applyFont(app, def.font);
  const title = h("h1", {}, def.title);
  decorateTitle(title, def);
  startAmbient(def);

  const input = h("input", {
    type: "text",
    maxlength: 24,
    placeholder: L().room.yourName,
    "aria-label": L().room.yourName,
    autocomplete: "nickname",
    value: load<string>("bingo:lastName") ?? "",
  });
  const error = h("p", { class: "errors", "aria-live": "polite" });
  const button = h("button", { type: "submit", class: "primary" }, L().room.join);

  const form = h("form", { class: "join" }, h("label", {}, L().room.pickName), h("div", { class: "row" }, input, button), error);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    button.disabled = true;
    try {
      const me = await join(id, name, setup);
      save(meKey(id), me);
      save("bingo:lastName", name);
      const fresh = await fetchBingo(id).catch(() => ({ def, players }));
      startGame(app, id, fresh.def, fresh.players, me);
    } catch (err) {
      error.textContent = serverMessage((err as Error).message);
      button.disabled = false;
    }
  });

  app.replaceChildren(
    h("header", { class: "top" }, title, endRoomButton(app, id)),
    ...(notice ? [h("p", { class: "notice" }, notice)] : []),
    form,
    ...(setup.cats ? [h("p", { class: "muted small" }, L().room.yourCats(catNames(def, setup.cats)))] : []),
    ...(setup.jokers ? [h("p", { class: "muted small" }, L().room.yourJokers(jokersLabel(setup.jokers)))] : []),
    players.length
      ? h("p", { class: "muted small" }, L().room.alreadyPlaying(players.map((p) => p.name).join(", ")))
      : h("p", { class: "muted small" }, L().room.first),
    h("footer", { class: "foot" }, langSwitch()),
  );
  input.focus();
}

// ---------- game + players panel ----------

function startGame(app: HTMLElement, id: string, def: BingoDef, initial: RemotePlayer[], me: Identity, notice?: string): void {
  const cellCount = def.size * def.size;
  const mine = initial.find((p) => p.id === me.playerId);
  const players = new Map(initial.map((p) => [p.id, p]));
  const cellsBySeed = new Map<string, Cell[]>();
  const setupOf = (p: { cats?: number[] | null; jokers?: PlayerSetup["jokers"] }): PlayerSetup => ({ cats: p.cats ?? null, jokers: p.jokers ?? null });
  const cellsFor = (seed: number, setup: PlayerSetup) => {
    const key = `${seed}|${JSON.stringify(setup)}`;
    if (!cellsBySeed.has(key)) cellsBySeed.set(key, generate(defForPlayer(def, setup), seed));
    return cellsBySeed.get(key)!;
  };
  // my setup: the card on this device must have been made with the same one
  const mySetup = mine ? setupOf(mine) : ROOM_SETUP;
  if (!sameSetup(load<PlayerSetup>(setupKey(id)) ?? ROOM_SETUP, mySetup)) {
    remove(stateKey(id));
    save(setupKey(id), mySetup);
  }
  const hostToken0 = load<string>(hostKey(id));
  const canPickCats = !!hostToken0;
  /** The room's own jokers setting, in words. */
  const roomJokersLabel = () =>
    !jokersOn(def) ? L().room.jokersNone : rangeJokers(def) ? L().room.jokersRange(def.jokers!.min!, def.jokers!.max!) : L().room.jokersAuto;
  let editingCats: string | null = null;

  // --- syncing my state (debounced, retried on network errors) ---
  let pending: { seed: number; hits: number[] } | null = null;
  let timer = 0;
  let gone = false;
  const identity = me;
  const hostToken = load<string>(hostKey(id));

  /** Stop everything and go back to the join screen (left / removed). */
  const exit = (notice: string) => {
    if (gone) return;
    gone = true;
    pending = null;
    clearTimeout(timer);
    unsubscribe();
    closeRoom = null;
    forgetMe(id);
    void renderRoom(app, id, notice);
  };

  const flush = async () => {
    if (!pending || gone) return;
    const { seed, hits } = pending;
    pending = null;
    try {
      await pushState(id, identity, seed, hits);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // player or room deleted while we were away
        return exit(L().room.noLonger);
      }
      pending ??= { seed, hits };
      timer = window.setTimeout(flush, 2000);
    }
  };
  const queue = (seed: number, hits: number[]) => {
    pending = { seed, hits: [...hits] };
    clearTimeout(timer);
    timer = window.setTimeout(flush, 150);
  };

  // --- players panel ---
  const list = h("ul", { class: "players" });
  const viewer = h("div", { class: "viewer" });
  const status = h("span", { class: "live-status", "data-offline": L().room.reconnecting });
  const toasts = h("div", { class: "toasts", "aria-live": "polite" });
  // phones: the panel is a bar at the bottom; this button opens/closes it
  const barText = h("span", { class: "bar-text" });
  const barToggle = h("button", { type: "button", class: "room-toggle", "aria-expanded": "false" }, barText, chevronIcon());
  let viewing: string | null = null;
  const lastLines = new Map<string, number>();

  const progress = (p: RemotePlayer) => {
    if (p.seed === null || !p.hits) return null;
    const cells = cellsFor(p.seed, setupOf(p));
    const sc = score(def.size, cells, p.hits);
    const crossed = sc.crossed;
    const playable = cells.filter(isSentence).length;
    const done = cells.filter((c, i) => isSentence(c) && crossed[i]).length;
    return { cells, crossed, done, playable, lines: sc.lineCount, full: crossed.every(Boolean), score: sc };
  };

  const pts = (pr: ReturnType<typeof progress>) => pr?.score.total ?? 0;

  const toast = (text: string) => {
    const t = h("div", { class: "toast" }, text);
    toasts.append(t);
    setTimeout(() => t.classList.add("out"), 3500);
    setTimeout(() => t.remove(), 4000);
  };

  const renderList = () => {
    const rows = [...players.values()]
      .map((p) => ({ p, pr: progress(p) }))
      .sort((a, b) => pts(b.pr) - pts(a.pr) || a.p.name.localeCompare(b.p.name));
    // the trophy goes to whoever has the most points (all of them if tied), once someone scored
    const top = rows.length ? pts(rows[0].pr) : 0;
    const online = rows.filter((r) => r.p.online || r.p.id === identity.playerId).length;
    list.replaceChildren(
      ...rows.map(({ p, pr }) => {
        const isMe = p.id === identity.playerId;
        const state = !pr ? L().room.notStarted : pr.full ? L().room.fullCard : pr.lines ? L().room.bingo(pr.lines) : `${pr.done}/${pr.playable}`;
        const catsBtn = canPickCats
          ? h("button", {
              type: "button",
              class: "icon cats-btn" + (editingCats === p.id ? " active" : ""),
              title: L().room.catsOf(p.name),
              "aria-label": L().room.catsOf(p.name),
              "aria-expanded": String(editingCats === p.id),
              onclick: () => {
                editingCats = editingCats === p.id ? null : p.id;
                renderList();
              },
            }, layersIcon())
          : null;
        const editor =
          canPickCats && editingCats === p.id
            ? h(
                "li",
                { class: "cats-edit" },
                h("p", { class: "small" }, L().room.catsOf(p.name), " ", h("span", { class: "muted" }, L().room.catsResets)),
                catsPicker(
                  setupOf(p),
                  L().room.save,
                  async (setup) => {
                    await setSetup(id, p.id, hostToken0!, setup);
                    editingCats = null;
                    renderList();
                  },
                  () => {
                    editingCats = null;
                    renderList();
                  },
                ),
              )
            : null;
        const kick =
          hostToken && !isMe
            ? h("button", {
                type: "button",
                class: "icon kick",
                title: L().room.remove(p.name),
                "aria-label": L().room.removeLabel(p.name),
                onclick: async () => {
                  if (!confirm(L().room.confirmRemove(p.name))) return;
                  try {
                    await removePlayer(id, p.id, { hostToken });
                  } catch (e) {
                    alert(serverMessage((e as Error).message));
                  }
                },
              }, closeIcon())
            : null;
        const row = h(
          "li",
          { class: "player-row" },
          h(
            "button",
            {
              type: "button",
              class: "player" + (viewing === p.id ? " active" : "") + (pr && pr.lines ? " won" : ""),
              "aria-pressed": String(viewing === p.id),
              title: isMe ? L().room.thatsYou : L().room.seeCard(p.name),
              onclick: () => {
                viewing = viewing === p.id || isMe ? null : p.id;
                renderList();
                renderViewer();
              },
            },
            h("span", { class: "dot" + (p.online || isMe ? " on" : ""), title: p.online || isMe ? L().room.online : L().room.offline }),
            h(
              "span",
              { class: "pname" },
              top > 0 && pts(pr) === top ? h("span", { class: "trophy-wrap" }, trophyIcon(L().room.leader)) : null,
              h("span", { class: "pname-text" }, p.name),
              isMe ? h("span", { class: "muted" }, L().room.you) : null,
              p.cats
                ? h(
                    "span",
                    { class: "pcats", title: catNames(def, p.cats) },
                    ...p.cats.map((i) => h("span", { class: "cat-dot", style: `--cat:${categoryColor(i, def.categories[i])}` })),
                  )
                : null,
              p.jokers ? h("span", { class: "pjk", title: L().room.jokersOf(jokersLabel(p.jokers)) }, jokersLabel(p.jokers)) : null,
            ),
            h("span", { class: "bar" }, h("span", { style: `width:${pr ? Math.round((pr.done / pr.playable) * 100) : 0}%` })),
            h("span", { class: "pstate" }, state),
            h(
              "span",
              { class: "ppts", title: pr ? L().room.scoreDetail(pr.score.cells, pr.score.lines, pr.score.full) : undefined },
              L().room.points(pts(pr)),
            ),
          ),
          catsBtn,
          kick,
        );
        return editor ? [row, editor] : [row];
      }).flat(),
    );
    status.textContent = L().room.status(online, players.size);
    const leader = rows[0];
    const lead = top > 0 ? L().room.lead(leader.p.name, L().room.points(top)) : "";
    barText.textContent = L().room.bar(online, lead);
  };

  const renderViewer = () => {
    const p = viewing ? players.get(viewing) : null;
    const pr = p ? progress(p) : null;
    if (!p) return viewer.replaceChildren();
    if (!pr) {
      viewer.replaceChildren(h("p", { class: "muted" }, L().room.notStartedYet(p.name)));
      return;
    }
    const { root, buttons } = renderGrid(def, pr.cells);
    const done = completedLines(def.size, pr.crossed, pr.cells);
    const winning = new Set(done.flat());
    showWinLines(root, def.size, done, false);
    buttons.forEach((b, i) => {
      b.classList.toggle("crossed", pr.crossed[i]);
      b.classList.toggle("win", winning.has(i));
      const t = pr.cells[i].target;
      const badge = b.querySelector<HTMLElement>(".count");
      if (badge) {
        const left = t - (p.hits![i] ?? 0);
        badge.textContent = `×${left}`;
        badge.hidden = left <= 1;
      }
    });
    root.classList.add("small");
    viewer.replaceChildren(
      h(
        "div",
        { class: "viewer-head" },
        h("h3", {}, L().room.cardOf(p.name)),
        h("button", {
          type: "button",
          class: "icon",
          "aria-label": L().common.close,
          onclick: () => {
            viewing = null;
            renderList();
            renderViewer();
          },
        }, closeIcon()),
      ),
      root,
    );
  };

  /**
   * Checkboxes for the room's categories and a jokers choice (the room's, auto, or a
   * random range), with a button that gets the chosen setup. Setups that can't make a
   * grid are refused here already.
   */
  const catsPicker = (
    selected: PlayerSetup,
    actionLabel: string,
    onAction: (setup: PlayerSetup) => Promise<void> | void,
    onCancel: () => void,
  ) => {
    const boxes = def.categories.map((_, i) =>
      h("input", { type: "checkbox", checked: !selected.cats || selected.cats.includes(i) }) as HTMLInputElement,
    );
    const cells = playableCells(def);
    const j = selected.jokers;
    const group = `jk-${Math.random().toString(36).slice(2)}`;
    const radio = (value: string, checked: boolean) =>
      h("input", { type: "radio", name: group, value, checked }) as HTMLInputElement;
    const modes = {
      room: radio("room", !j),
      auto: radio("auto", !!j && j.min === undefined),
      range: radio("range", !!j && j.min !== undefined),
    };
    const minBox = h("input", { type: "number", min: 0, max: cells, step: 1, value: j?.min ?? Math.min(2, cells), "aria-label": L().editor.jokersMin }) as HTMLInputElement;
    const maxBox = h("input", { type: "number", min: 0, max: cells, step: 1, value: j?.max ?? Math.min(4, cells), "aria-label": L().editor.jokersMax }) as HTMLInputElement;
    const jokersChoice = (): PlayerSetup["jokers"] =>
      modes.auto.checked ? { on: true }
        : modes.range.checked ? { on: true, min: minBox.valueAsNumber, max: maxBox.valueAsNumber }
          : null;
    const error = h("p", { class: "errors small", "aria-live": "polite" });
    const go = h("button", { type: "button", class: "primary" }, actionLabel) as HTMLButtonElement;
    go.addEventListener("click", async () => {
      const picked = boxes.flatMap((b, i) => (b.checked ? [i] : []));
      if (!picked.length) return void (error.textContent = L().room.pickOne);
      const setup: PlayerSetup = { cats: cleanCats(picked, def.categories.length) ?? null, jokers: jokersChoice() };
      const problem = setupProblem(def, setup);
      if (problem) return void (error.textContent = problem);
      error.textContent = "";
      go.disabled = true;
      try {
        await onAction(setup);
      } catch (e) {
        error.textContent = serverMessage((e as Error).message);
      } finally {
        go.disabled = false;
      }
    });
    return h(
      "div",
      { class: "cats-picker" },
      def.categories.length > 1
        ? h(
            "div",
            { class: "cats-boxes" },
            ...def.categories.map((c, i) =>
              h("label", { class: "check", style: `--cat:${categoryColor(i, c)}` }, boxes[i], h("span", { class: "cat-dot" }), c.name.trim() || L().grid.category(i + 1)),
            ),
          )
        : null,
      h(
        "div",
        { class: "jk-modes", role: "radiogroup", "aria-label": L().editor.jokersTitle },
        h("span", { class: "small muted" }, L().editor.jokersTitle),
        h("label", { class: "check" }, modes.room, L().room.jokersRoom(roomJokersLabel())),
        h("label", { class: "check" }, modes.auto, L().room.jokersAutoOption),
        h("label", { class: "check" }, modes.range, L().room.jokersRandom, minBox, "–", maxBox),
      ),
      error,
      h("div", { class: "row" }, go, h("button", { type: "button", onclick: onCancel }, L().common.cancel)),
    );
  };

  /**
   * Floating +N / −N where I tapped, for the points that tap earned or lost
   * (line and full-card bonuses included). Nothing for Shuffle (a new card).
   */
  const pointsFeedback = (before: RemotePlayer, now: { seed: number; hits: number[] }) => {
    if (before.seed !== null && before.seed !== now.seed) return;
    const cells = cellsFor(now.seed, mySetup);
    const zero = cells.map(() => 0);
    const delta = score(def.size, cells, now.hits).total - score(def.size, cells, before.hits ?? zero).total;
    if (!delta) return;
    const old = before.hits ?? zero;
    // sentence cells only: the centre and jokers are ticked automatically, not by the player
    const changed = now.hits.flatMap((x, i) => (x !== old[i] && isSentence(cells[i]) ? [i] : []));
    const buttons = app.querySelectorAll<HTMLElement>(".grid-host .grid > .cell");
    const target = changed.length === 1 ? buttons[changed[0]] : app.querySelector<HTMLElement>(".grid-host .grid");
    if (!target) return;
    const box = target.getBoundingClientRect();
    // where the finger was, if this was a tap on that cell just now; else the middle of it
    const tapped =
      changed.length === 1 && Date.now() - lastTap.t < 1500 &&
      lastTap.x >= box.left && lastTap.x <= box.right && lastTap.y >= box.top && lastTap.y <= box.bottom;
    floatPoints(tapped ? lastTap.x : box.left + box.width / 2, tapped ? lastTap.y : box.top + box.height / 2, delta);
  };

  /** The host gave me other categories or jokers: start a new card with them. */
  const catsChangedForMe = (p: RemotePlayer) => {
    if (p.id !== identity.playerId || sameSetup(setupOf(p), mySetup)) return false;
    gone = true;
    clearTimeout(timer);
    pending = null;
    remove(stateKey(id));
    void renderRoom(app, id, L().room.catsChanged);
    return true;
  };

  const onPlayer = (p: RemotePlayer) => {
    if (catsChangedForMe(p)) return;
    players.set(p.id, p);
    const pr = progress(p);
    const before = lastLines.get(p.id);
    if (pr) {
      if (before !== undefined && p.id !== identity.playerId) {
        if (pr.full && before < 2 * def.size + 2) toast(L().room.filledCard(p.name));
        else if (pr.lines > before) toast(L().room.gotBingo(p.name));
      }
      lastLines.set(p.id, pr.full ? 2 * def.size + 2 : pr.lines);
    }
    renderList();
    if (viewing === p.id) renderViewer();
  };

  const connect = () =>
    subscribe(id, identity.playerId, {
      snapshot: (all) => {
        const self = all.find((p) => p.id === identity.playerId);
        if (self && catsChangedForMe(self)) return;
        players.clear();
        for (const p of all) {
          players.set(p.id, p);
          const pr = progress(p);
          if (pr) lastLines.set(p.id, pr.full ? 2 * def.size + 2 : pr.lines);
        }
        renderList();
        renderViewer();
      },
      player: onPlayer,
      presence: ({ id: pid, online }) => {
        const p = players.get(pid);
        if (p) {
          p.online = online;
          renderList();
        }
      },
      left: ({ id: pid, by }) => {
        if (pid === identity.playerId) {
          return exit(by === "host" ? L().room.removedByHost : L().room.youLeft);
        }
        const p = players.get(pid);
        players.delete(pid);
        lastLines.delete(pid);
        if (viewing === pid) viewing = null;
        if (p) toast(by === "host" ? L().room.wasRemoved(p.name) : L().room.left(p.name));
        renderList();
        renderViewer();
      },
      ended: () => {
        gone = true;
        clearTimeout(timer);
        renderEnded(app, id);
      },
      status: (ok) => status.classList.toggle("offline", !ok),
    });
  let unsubscribe = connect();
  closeRoom = () => {
    unsubscribe();
    void flush();
  };

  // host: a join link that gives only some categories
  const catsLinkPanel = h("div", { class: "cats-link" });
  const catsLinkToggle = h("button", { type: "button", class: "link", title: L().room.catsLinkTitle, "aria-expanded": "false" }, L().room.catsLink) as HTMLButtonElement;
  catsLinkToggle.addEventListener("click", () => {
    const open = !catsLinkPanel.hasChildNodes();
    catsLinkToggle.setAttribute("aria-expanded", String(open));
    if (!open) return catsLinkPanel.replaceChildren();
    const close = () => {
      catsLinkPanel.replaceChildren();
      catsLinkToggle.setAttribute("aria-expanded", "false");
    };
    const picker = catsPicker(ROOM_SETUP, L().room.copyCatsLink, async (setup) => {
      const go = picker.querySelector<HTMLButtonElement>("button.primary")!;
      const ok = await copyText(setupLink(id, setup));
      setTimeout(() => flash(go, ok ? L().common.copied : L().common.copyFailed));
    }, close);
    catsLinkPanel.replaceChildren(h("p", { class: "small muted" }, L().room.catsLinkHelp), picker);
  });

  const panel = h(
    "section",
    { class: "room" },
    h("div", { class: "room-head" }, barToggle, h("h2", {}, L().room.players), status, endRoomButton(app, id)),
    list,
    viewer,
    h(
      "p",
      { class: "muted small" },
      L().room.playingAs(identity.name),
      h("button", {
        type: "button",
        class: "link",
        onclick: async () => {
          if (!confirm(L().room.confirmLeave)) return;
          gone = true; // don't push anything after this
          clearTimeout(timer);
          try {
            await removePlayer(id, identity.playerId, { token: identity.token });
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 404)) {
              gone = false;
              return alert(serverMessage((e as Error).message));
            }
          }
          gone = false;
          exit(L().room.youLeft);
        },
      }, L().room.leave),
      " · ",
      linkButton(L().room.deviceLink, L().room.deviceLinkTitle, L().room.deviceCopied, () => deviceLink(id, identity)),
      ...(hostToken ? [" · ", linkButton(L().room.hostLink, L().room.hostLinkTitle, L().room.hostCopied, () => hostLink(id, hostToken))] : []),
      ...(canPickCats ? [" · ", catsLinkToggle] : []),
    ),
    catsLinkPanel,
  );

  barToggle.addEventListener("click", () => {
    const open = panel.classList.toggle("open");
    barToggle.setAttribute("aria-expanded", String(open));
  });

  mountGame(app, defForPlayer(def, mySetup), {
    storageKey: stateKey(id),
    shareUrl: shortUrl(id),
    reopen: () => void renderRoom(app, id),
    // a new device: pick up the card this player already has on the server
    initialState: loadPlayState(stateKey(id), cellCount) ? null : mine?.seed != null && mine.hits ? { seed: mine.seed, hits: mine.hits } : null,
    onChange: (s) => {
      queue(s.seed, s.hits);
      // show my own progress right away, without waiting for the server echo
      const self = players.get(identity.playerId);
      if (self) {
        pointsFeedback(self, s);
        onPlayer({ ...self, seed: s.seed, hits: [...s.hits], online: true });
      }
    },
    extra: [panel, toasts],
  });
  if (notice) toast(notice);
}
