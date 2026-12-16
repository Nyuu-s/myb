import type { BingoDef, Jokers } from "./types.ts";
import { type PlayerSetup, ROOM_SETUP } from "./playercats.ts";

// Client for the bingo server (server/index.ts). Everything is same-origin under /api.

export interface RemotePlayer {
  id: string;
  name: string;
  seed: number | null;
  hits: number[] | null;
  /** Category indices this player gets; null = all. */
  cats: number[] | null;
  /** This player's jokers; null = the room's setting. */
  jokers: Jokers | null;
  online: boolean;
  updated: number;
}

export interface Identity {
  playerId: string;
  token: string;
  name: string;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const type = res.headers.get("content-type") ?? "";
  // A static host (no server) answers with HTML or 404: treat as "no backend".
  if (!type.includes("application/json")) throw new ApiError(res.status || 503, "No bingo server here");
  const data = await res.json();
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Error ${res.status}`);
  return data as T;
}

/** Store a bingo on the server. Returns its short id + host token, or null if there's no server. */
export async function createShort(def: BingoDef): Promise<{ id: string; hostToken: string; url?: string } | null> {
  try {
    return await call<{ id: string; hostToken: string; url?: string }>("POST", "/api/bingos", { def });
  } catch (e) {
    if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.message !== "No bingo server here") throw e;
    return null;
  }
}

export function fetchBingo(id: string) {
  return call<{ def: BingoDef; players: RemotePlayer[] }>("GET", `/api/bingos/${id}`);
}

export function join(id: string, name: string, setup: PlayerSetup = ROOM_SETUP) {
  return call<Identity>("POST", `/api/bingos/${id}/players`, { name, cats: setup.cats, jokers: setup.jokers });
}

/** Host only: choose a player's categories and jokers (null = the room's). Their card starts over. */
export function setSetup(id: string, playerId: string, hostToken: string, setup: PlayerSetup) {
  return call<void>("PATCH", `/api/bingos/${id}/players/${playerId}`, { hostToken, cats: setup.cats, jokers: setup.jokers });
}

export function pushState(id: string, me: Identity, seed: number, hits: number[]) {
  return call<void>("PUT", `/api/bingos/${id}/players/${me.playerId}`, { token: me.token, seed, hits });
}

/** Host only: delete the room for everyone. */
export function endRoom(id: string, hostToken: string) {
  return call<void>("DELETE", `/api/bingos/${id}`, { hostToken });
}

/** Leave (with your own token) or, as host, remove someone (with the host token). */
export function removePlayer(id: string, playerId: string, auth: { token: string } | { hostToken: string }) {
  return call<void>("DELETE", `/api/bingos/${id}/players/${playerId}`, auth);
}

export interface RoomEvents {
  snapshot: (players: RemotePlayer[]) => void;
  player: (p: RemotePlayer) => void;
  presence: (p: { id: string; online: boolean }) => void;
  left: (p: { id: string; by: "self" | "host" }) => void;
  ended: () => void;
  status?: (connected: boolean) => void;
}

/**
 * Live updates for a room over a WebSocket. Reconnects by itself (the server sends
 * a fresh snapshot on every connection) and pings every 30 s to keep proxies happy.
 */
export function subscribe(id: string, playerId: string | null, on: RoomEvents): () => void {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/bingos/${id}/events${playerId ? `?player=${playerId}` : ""}`;
  let ws: WebSocket | null = null;
  let closed = false;
  let retry = 0;
  let retryTimer = 0;
  let pingTimer = 0;

  const connect = () => {
    ws = new WebSocket(url);
    ws.addEventListener("open", () => {
      retry = 0;
      on.status?.(true);
      pingTimer = window.setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
    });
    ws.addEventListener("message", (e) => {
      if (e.data === "pong") return;
      const msg = JSON.parse(String(e.data));
      switch (msg.type) {
        case "snapshot": return on.snapshot(msg.players);
        case "player": return on.player(msg.player);
        case "presence": return on.presence(msg);
        case "left": return on.left(msg);
        case "ended":
          closed = true; // the room is gone: don't reconnect
          return on.ended();
      }
    });
    ws.addEventListener("close", () => {
      clearInterval(pingTimer);
      if (closed) return;
      on.status?.(false);
      retryTimer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
    });
  };
  connect();

  return () => {
    closed = true;
    clearTimeout(retryTimer);
    clearInterval(pingTimer);
    ws?.close();
  };
}
