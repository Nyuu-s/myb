import type { BingoDef } from "./types.ts";

// Client for the bingo server (server/index.ts). Everything is same-origin under /api.

export interface RemotePlayer {
  id: string;
  name: string;
  seed: number | null;
  hits: number[] | null;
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
export async function createShort(def: BingoDef): Promise<{ id: string; hostToken: string } | null> {
  try {
    return await call<{ id: string; hostToken: string }>("POST", "/api/bingos", { def });
  } catch (e) {
    if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.message !== "No bingo server here") throw e;
    return null;
  }
}

export function fetchBingo(id: string) {
  return call<{ def: BingoDef; players: RemotePlayer[] }>("GET", `/api/bingos/${id}`);
}

export function join(id: string, name: string) {
  return call<Identity>("POST", `/api/bingos/${id}/players`, { name });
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

/** Live updates for a room. EventSource reconnects by itself; the server re-sends a snapshot each time. */
export function subscribe(id: string, playerId: string | null, on: RoomEvents): () => void {
  const es = new EventSource(`/api/bingos/${id}/events${playerId ? `?player=${playerId}` : ""}`);
  es.addEventListener("snapshot", (e) => on.snapshot(JSON.parse((e as MessageEvent).data).players));
  es.addEventListener("player", (e) => on.player(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("presence", (e) => on.presence(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("left", (e) => on.left(JSON.parse((e as MessageEvent).data)));
  es.addEventListener("ended", () => {
    es.close(); // don't reconnect to a room that no longer exists
    on.ended();
  });
  es.addEventListener("open", () => on.status?.(true));
  es.addEventListener("error", () => on.status?.(false));
  return () => es.close();
}
