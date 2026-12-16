import type { BingoDef, Cell } from "./types.ts";
import { langSwitch } from "./langswitch.ts";
import { L, serverMessage } from "./i18n.ts";
import { ApiError, type Identity, type RemotePlayer, endRoom, fetchBingo, join, pushState, removePlayer, subscribe } from "./api.ts";
import { applyAccent, copyText, flash, h } from "./dom.ts";
import { applyFont } from "./fonts.ts";
import { completedLines, generate } from "./generate.ts";
import { isSentence } from "./cellkinds.ts";
import { score } from "./score.ts";
import { renderGrid, showWinLines } from "./grid.ts";
import { chevronIcon, closeIcon, trophyIcon } from "./icons.ts";
import { loadPlayState, mountGame, showError } from "./play.ts";
import { decorateTitle, startAmbient, stopAmbient } from "./themes.ts";
import { hostKey, load, remove, save } from "./storage.ts";

// Live room (#b=<id>): the bingo lives on the server, every player joins with a
// name, their seed + taps are synced, and everyone sees everyone's progress.

const meKey = (id: string) => `bingo:me:${id}`;
const stateKey = (id: string) => `bingo:room:${id}`;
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
  if (!me) return renderJoin(app, id, def, players, notice);
  startGame(app, id, def, players, me, notice);
}

/** A link-styled button that copies a private link. */
function linkButton(label: string, title: string, copied: string, url: () => string): HTMLButtonElement {
  const b = h("button", { type: "button", class: "link", title }, label);
  b.addEventListener("click", async () => flash(b, (await copyText(url())) ? copied : L().common.copyFailed));
  return b;
}

function forgetMe(id: string): void {
  remove(meKey(id));
  remove(stateKey(id));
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

function renderJoin(app: HTMLElement, id: string, def: BingoDef, players: RemotePlayer[], notice?: string): void {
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
      const me = await join(id, name);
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
    const cells = cellsFor(p.seed);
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
        return h(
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
              top > 0 && pts(pr) === top ? trophyIcon(L().room.leader) : null,
              p.name,
              isMe ? h("span", { class: "muted" }, L().room.you) : null,
            ),
            h("span", { class: "bar" }, h("span", { style: `width:${pr ? Math.round((pr.done / pr.playable) * 100) : 0}%` })),
            h("span", { class: "pstate" }, state),
            h(
              "span",
              { class: "ppts", title: pr ? L().room.scoreDetail(pr.score.cells, pr.score.lines, pr.score.full) : undefined },
              L().room.points(pts(pr)),
            ),
          ),
          kick,
        );
      }),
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

  const onPlayer = (p: RemotePlayer) => {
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
    ),
  );

  barToggle.addEventListener("click", () => {
    const open = panel.classList.toggle("open");
    barToggle.setAttribute("aria-expanded", String(open));
  });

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
  if (notice) toast(notice);
}
