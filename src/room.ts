import type { BingoDef, Cell } from "./types.ts";
import { ApiError, type Identity, type RemotePlayer, endRoom, fetchBingo, join, pushState, removePlayer, subscribe } from "./api.ts";
import { applyAccent, h } from "./dom.ts";
import { applyFont } from "./fonts.ts";
import { completedLines, generate } from "./generate.ts";
import { renderGrid } from "./grid.ts";
import { closeIcon } from "./icons.ts";
import { loadPlayState, mountGame, showError } from "./play.ts";
import { snowify } from "./snow.ts";
import { hostKey, load, remove, save } from "./storage.ts";

// Live room (#b=<id>): the bingo lives on the server, every player joins with a
// name, their seed + taps are synced, and everyone sees everyone's progress.

const meKey = (id: string) => `bingo:me:${id}`;
const stateKey = (id: string) => `bingo:room:${id}`;
const shortUrl = (id: string) => `${location.origin}/b/${id}`;

let closeRoom: (() => void) | null = null;

/** Stop live updates when leaving the room (called by the router). */
export function leaveRoom(): void {
  closeRoom?.();
  closeRoom = null;
}

/** Re-open the room, e.g. after leaving it. `notice` is shown on the join screen. */
export async function renderRoom(app: HTMLElement, id: string, notice?: string): Promise<void> {
  leaveRoom();
  app.replaceChildren(h("p", { class: "muted" }, "Loading bingo…"));
  let def: BingoDef, players: RemotePlayer[];
  try {
    ({ def, players } = await fetchBingo(id));
  } catch (e) {
    return showError(
      app,
      e instanceof ApiError && e.status === 404
        ? "This bingo doesn't exist (anymore). Check the link."
        : "Can't reach the bingo server right now. Try again in a moment.",
    );
  }

  let me = load<Identity>(meKey(id));
  if (me && !players.some((p) => p.id === me!.playerId)) {
    // the server doesn't know this player anymore (they left or the host removed them)
    forgetMe(id);
    me = null;
    notice ??= "You're no longer in this room. Join again to play.";
  }
  if (!me) return renderJoin(app, id, def, players, notice);
  startGame(app, id, def, players, me);
}

function forgetMe(id: string): void {
  remove(meKey(id));
  remove(stateKey(id));
}

function renderEnded(app: HTMLElement, id: string): void {
  leaveRoom();
  forgetMe(id);
  remove(hostKey(id));
  applyAccent(app, undefined);
  applyFont(app, undefined);
  app.replaceChildren(
    h("header", { class: "top" }, h("h1", {}, "This room has ended")),
    h("p", {}, "The host closed this bingo. Thanks for playing!"),
    h("p", {}, h("a", { href: "#" }, "Make your own bingo")),
  );
}

/** Host-only "End room" button (shown when this browser created the room). */
function endRoomButton(app: HTMLElement, id: string): HTMLButtonElement | null {
  const token = load<string>(hostKey(id));
  if (!token) return null;
  return h("button", {
    type: "button",
    class: "danger",
    title: "You created this room: end it for everyone",
    onclick: async () => {
      if (!confirm("End this room for everyone? All cards are deleted and the link stops working.")) return;
      try {
        await endRoom(id, token);
        renderEnded(app, id);
      } catch (e) {
        alert((e as Error).message);
      }
    },
  }, "End room");
}

// ---------- join screen ----------

function renderJoin(app: HTMLElement, id: string, def: BingoDef, players: RemotePlayer[], notice?: string): void {
  applyAccent(app, def.accent);
  applyFont(app, def.font);
  const title = h("h1", {}, def.title);
  if (def.snow) snowify(title, def.title);

  const input = h("input", {
    type: "text",
    maxlength: 24,
    placeholder: "Your name",
    "aria-label": "Your name",
    autocomplete: "nickname",
    value: load<string>("bingo:lastName") ?? "",
  });
  const error = h("p", { class: "errors", "aria-live": "polite" });
  const button = h("button", { type: "submit", class: "primary" }, "Join");

  const form = h("form", { class: "join" }, h("label", {}, "Pick a name so the others can see your card"), h("div", { class: "row" }, input, button), error);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return input.focus();
    button.disabled = true;
    try {
      const me = await join(id, name);
      save(meKey(id), me);
      save("bingo:lastName", name);
      const fresh = await fetchBingo(id).catch(() => ({ def, players }));
      startGame(app, id, fresh.def, fresh.players, me);
    } catch (err) {
      error.textContent = (err as Error).message;
      button.disabled = false;
    }
  });

  app.replaceChildren(
    h("header", { class: "top" }, title, endRoomButton(app, id)),
    ...(notice ? [h("p", { class: "notice" }, notice)] : []),
    form,
    players.length
      ? h("p", { class: "muted small" }, `Already playing: ${players.map((p) => p.name).join(", ")}`)
      : h("p", { class: "muted small" }, "You're the first one here."),
  );
  input.focus();
}

// ---------- game + players panel ----------

function startGame(app: HTMLElement, id: string, def: BingoDef, initial: RemotePlayer[], me: Identity): void {
  const cellCount = def.size * def.size;
  const mine = initial.find((p) => p.id === me.playerId);
  const players = new Map(initial.map((p) => [p.id, p]));
  const cellsBySeed = new Map<number, Cell[]>();
  const cellsFor = (seed: number) => {
    if (!cellsBySeed.has(seed)) cellsBySeed.set(seed, generate(def, seed));
    return cellsBySeed.get(seed)!;
  };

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
        return exit("You're no longer in this room. Join again to play.");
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
  const status = h("span", { class: "live-status" });
  const toasts = h("div", { class: "toasts", "aria-live": "polite" });
  let viewing: string | null = null;
  const lastLines = new Map<string, number>();

  const progress = (p: RemotePlayer) => {
    if (p.seed === null || !p.hits) return null;
    const cells = cellsFor(p.seed);
    const crossed = cells.map((c, i) => (p.hits![i] ?? 0) >= c.target);
    const playable = cells.filter((c) => c.text !== null).length;
    const done = cells.filter((c, i) => c.text !== null && crossed[i]).length;
    const lines = completedLines(def.size, crossed).length;
    return { cells, crossed, done, playable, lines, full: crossed.every(Boolean) };
  };

  const toast = (text: string) => {
    const t = h("div", { class: "toast" }, text);
    toasts.append(t);
    setTimeout(() => t.classList.add("out"), 3500);
    setTimeout(() => t.remove(), 4000);
  };

  const renderList = () => {
    const rows = [...players.values()]
      .map((p) => ({ p, pr: progress(p) }))
      .sort((a, b) => (b.pr?.lines ?? 0) - (a.pr?.lines ?? 0) || (b.pr?.done ?? 0) - (a.pr?.done ?? 0) || a.p.name.localeCompare(b.p.name));
    const online = rows.filter((r) => r.p.online || r.p.id === identity.playerId).length;
    list.replaceChildren(
      ...rows.map(({ p, pr }) => {
        const isMe = p.id === identity.playerId;
        const state = !pr ? "Not started" : pr.full ? "FULL CARD" : pr.lines ? `BINGO${pr.lines > 1 ? ` ×${pr.lines}` : ""}` : `${pr.done}/${pr.playable}`;
        const kick =
          hostToken && !isMe
            ? h("button", {
                type: "button",
                class: "icon kick",
                title: `Remove ${p.name} from the room`,
                "aria-label": `Remove ${p.name}`,
                onclick: async () => {
                  if (!confirm(`Remove ${p.name} from the room? Their card is deleted.`)) return;
                  try {
                    await removePlayer(id, p.id, { hostToken });
                  } catch (e) {
                    alert((e as Error).message);
                  }
                },
              }, closeIcon())
            : null;
        return h(
          "li",
          { class: "player-row" },
          h(
            "button",
            {
              type: "button",
              class: "player" + (viewing === p.id ? " active" : "") + (pr && pr.lines ? " won" : ""),
              "aria-pressed": String(viewing === p.id),
              title: isMe ? "That's you" : `See ${p.name}'s card`,
              onclick: () => {
                viewing = viewing === p.id || isMe ? null : p.id;
                renderList();
                renderViewer();
              },
            },
            h("span", { class: "dot" + (p.online || isMe ? " on" : ""), title: p.online || isMe ? "Online" : "Offline" }),
            h("span", { class: "pname" }, p.name, isMe ? h("span", { class: "muted" }, " (you)") : null),
            h("span", { class: "bar" }, h("span", { style: `width:${pr ? Math.round((pr.done / pr.playable) * 100) : 0}%` })),
            h("span", { class: "pstate" }, state),
          ),
          kick,
        );
      }),
    );
    status.textContent = `${online} online · ${players.size} player${players.size === 1 ? "" : "s"}`;
  };

  const renderViewer = () => {
    const p = viewing ? players.get(viewing) : null;
    const pr = p ? progress(p) : null;
    if (!p) return viewer.replaceChildren();
    if (!pr) {
      viewer.replaceChildren(h("p", { class: "muted" }, `${p.name} hasn't started yet.`));
      return;
    }
    const { root, buttons } = renderGrid(def, pr.cells);
    const winning = new Set(completedLines(def.size, pr.crossed).flat());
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
        h("h3", {}, `${p.name}'s card`),
        h("button", {
          type: "button",
          class: "icon",
          "aria-label": "Close",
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

  const onPlayer = (p: RemotePlayer) => {
    players.set(p.id, p);
    const pr = progress(p);
    const before = lastLines.get(p.id);
    if (pr) {
      if (before !== undefined && p.id !== identity.playerId) {
        if (pr.full && before < 2 * def.size + 2) toast(`${p.name} filled the whole card!`);
        else if (pr.lines > before) toast(`${p.name} got BINGO!`);
      }
      lastLines.set(p.id, pr.full ? 2 * def.size + 2 : pr.lines);
    }
    renderList();
    if (viewing === p.id) renderViewer();
  };

  const connect = () =>
    subscribe(id, identity.playerId, {
      snapshot: (all) => {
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
          return exit(by === "host" ? "The host removed you from this room." : "You left the room.");
        }
        const p = players.get(pid);
        players.delete(pid);
        lastLines.delete(pid);
        if (viewing === pid) viewing = null;
        if (p) toast(by === "host" ? `${p.name} was removed` : `${p.name} left`);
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

  const panel = h(
    "section",
    { class: "room" },
    h("div", { class: "room-head" }, h("h2", {}, "Players"), status, endRoomButton(app, id)),
    list,
    viewer,
    h(
      "p",
      { class: "muted small" },
      `Playing as ${identity.name}. `,
      h("button", {
        type: "button",
        class: "link",
        onclick: async () => {
          if (!confirm("Leave this room? Your card is removed from the list. You can join again later (with any name).")) return;
          gone = true; // don't push anything after this
          clearTimeout(timer);
          try {
            await removePlayer(id, identity.playerId, { token: identity.token });
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 404)) {
              gone = false;
              return alert((e as Error).message);
            }
          }
          gone = false;
          exit("You left the room.");
        },
      }, "Leave room"),
    ),
  );

  mountGame(app, def, {
    storageKey: stateKey(id),
    shareUrl: shortUrl(id),
    reopen: () => void renderRoom(app, id),
    // a new device: pick up the card this player already has on the server
    initialState: loadPlayState(stateKey(id), cellCount) ? null : mine?.seed != null && mine.hits ? { seed: mine.seed, hits: mine.hits } : null,
    onChange: (s) => {
      queue(s.seed, s.hits);
      // show my own progress right away, without waiting for the server echo
      const self = players.get(identity.playerId);
      if (self) onPlayer({ ...self, seed: s.seed, hits: [...s.hits], online: true });
    },
    extra: [panel, toasts],
  });
}
