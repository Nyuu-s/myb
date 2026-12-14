// Cloudflare Worker: serves the built site (dist/, via Workers Static Assets) and the API.
//
//   POST   /api/bingos                    { def }               -> { id, hostToken }
//   GET    /api/bingos/:id                                     -> { def, players }
//   DELETE /api/bingos/:id                { hostToken }         -> 204  (end the room)
//   POST   /api/bingos/:id/players        { name }              -> { playerId, token, name }
//   PUT    /api/bingos/:id/players/:pid   { token, seed, hits } -> 204
//   DELETE /api/bingos/:id/players/:pid   { token | hostToken } -> 204  (leave / remove)
//   GET    /api/bingos/:id/events?player=:pid                   -> WebSocket (live updates)
//   GET    /:id                                                -> the room page
//   GET    /b/:id                                              -> 302 /:id (older short links)
//
// Two domains (optional): set APP_ORIGIN (editor, e.g. https://myb.example.com) and
// ROOM_ORIGIN (rooms, e.g. https://bingo.example.com). Room links then use ROOM_ORIGIN,
// /:id on the app domain redirects there, and / on the room domain redirects to the editor.
//
// Admin (Authorization: Bearer ADMIN_TOKEN, a Worker secret; disabled if unset):
//   GET    /api/admin/rooms         -> [{ id, title, players, created, updated }]
//   DELETE /api/admin/rooms/:id     -> 204  (end + delete the room)
//
// Each room is a Durable Object (worker/room.ts). Requests are rate limited per IP.

import { Room } from "./room.ts";
import { Registry } from "./registry.ts";
import { parseBingo } from "../src/bingoparse.ts";
import { cleanItems, isActive, validate } from "../src/generate.ts";
import type { BingoDef } from "../src/types.ts";

export { Room, Registry };

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  REGISTRY: DurableObjectNamespace<Registry>;
  /** Secret (wrangler secret put ADMIN_TOKEN). Admin API is off without it. */
  ADMIN_TOKEN?: string;
  ASSETS: Fetcher;
  CREATE_LIMIT?: RateLimit;
  JOIN_LIMIT?: RateLimit;
  WRITE_LIMIT?: RateLimit;
  /** Optional: seconds of inactivity before a room is deleted (default 3 days). */
  ROOM_TTL_SECONDS?: string;
  /** Optional: where the editor lives, e.g. "https://myb.example.com". */
  APP_ORIGIN?: string;
  /** Optional: where rooms live, e.g. "https://bingo.example.com". */
  ROOM_ORIGIN?: string;
}

const MAX_BODY = 256 * 1024;
const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // no look-alikes (0/o, 1/l)

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

function randomId(len: number): string {
  const b = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(b, (x) => ID_ALPHABET[x % ID_ALPHABET.length]).join("");
}

function randomToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** true if this IP is over the limit (bindings missing = no limit, e.g. in some local setups). */
async function limited(limiter: RateLimit | undefined, request: Request): Promise<boolean> {
  if (!limiter) return false;
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const { success } = await limiter.limit({ key: ip });
  return !success;
}

const tooMany = () => json(429, { error: "Too many requests" });

const room = (env: Env, id: string) => env.ROOMS.get(env.ROOMS.idFromName(id));

/** "https://x.com/" -> "https://x.com"; empty when not configured. */
const origin = (v: string | undefined) => (v ?? "").trim().replace(/\/+$/, "");
const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

/** The site itself (dist/): its index.html, whatever the path. */
const appPage = (request: Request, env: Env) => env.ASSETS.fetch(new Request(new URL("/", request.url), request));

/** Constant-time check of "Authorization: Bearer <ADMIN_TOKEN>". */
function isAdmin(request: Request, env: Env): boolean {
  const expected = env.ADMIN_TOKEN;
  const got = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!expected || expected.length < 16 || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function admin(request: Request, env: Env, path: string): Promise<Response> {
  if (!env.ADMIN_TOKEN) return json(404, { error: "Not found" }); // admin API disabled
  if (!isAdmin(request, env)) {
    await new Promise((r) => setTimeout(r, 500)); // slow down guessing
    return json(401, { error: "Unauthorized" });
  }
  const registry = env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
  if (path === "/api/admin/rooms" && request.method === "GET") return json(200, await registry.list());
  const m = path.match(/^\/api\/admin\/rooms\/([a-z0-9]{6,12})$/);
  if (m && request.method === "DELETE") {
    const existed = await room(env, m[1]).adminEnd();
    await registry.remove(m[1]); // also clears stale entries
    return existed ? new Response(null, { status: 204 }) : json(404, { error: "No such bingo" });
  }
  return json(404, { error: "Not found" });
}

async function createBingo(request: Request, env: Env): Promise<Response> {
  if (await limited(env.CREATE_LIMIT, request)) return tooMany();
  const text = await request.text();
  if (text.length > MAX_BODY) return json(413, { error: "Too large" });

  let def: BingoDef;
  try {
    const body = JSON.parse(text) as { def?: unknown };
    def = parseBingo(JSON.stringify(body?.def));
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }
  // same cleaning as the editor's share link: active categories, clean sentences
  def.categories = def.categories
    .filter(isActive)
    .map((c) => ({ name: c.name.trim(), percent: c.percent, items: cleanItems(c.items) }));
  def.title = def.title.trim();
  const v = validate(def);
  if (!v.ok) return json(400, { error: v.errors.join(" ") });

  const hostToken = randomToken();
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = randomId(6 + attempt);
    if (await room(env, id).create(id, def, hostToken)) {
      // the room's address: on the room domain if there is one, else relative to this site
      return json(201, { id, hostToken, url: `${origin(env.ROOM_ORIGIN)}/${id}` });
    }
  }
  return json(500, { error: "Could not allocate an id" });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    const appOrigin = origin(env.APP_ORIGIN);
    const roomOrigin = origin(env.ROOM_ORIGIN);
    const onRoomDomain = !!roomOrigin && url.origin === roomOrigin;
    const twoDomains = !!appOrigin && !!roomOrigin && appOrigin !== roomOrigin;

    // older short links /b/:id -> /:id (relative unless rooms have their own domain)
    const short = path.match(/^\/b\/([a-z0-9]{6,12})\/?$/);
    if (short) return redirect(`${roomOrigin}/${short[1]}`);

    // a room: /:id (a trailing slash would break the page's relative asset paths)
    const roomPath = path.match(/^\/([a-z0-9]{6,12})(\/?)$/);
    if (roomPath && request.method === "GET") {
      if (twoDomains && !onRoomDomain) return redirect(`${roomOrigin}/${roomPath[1]}`);
      if (roomPath[2]) return redirect(`/${roomPath[1]}`, 301);
      return appPage(request, env);
    }

    // the room domain's front page is the editor's
    if (path === "/" && twoDomains && onRoomDomain) return redirect(`${appOrigin}/`);

    if (path === "/api/bingos" || path === "/api/bingos/") {
      return request.method === "POST" ? createBingo(request, env) : json(405, { error: "Method not allowed" });
    }

    if (path.startsWith("/api/admin/")) return admin(request, env, path);

    const m = path.match(/^\/api\/bingos\/([a-z0-9]{6,12})(\/(?:players|events).*)?$/);
    if (m) {
      const isJoin = request.method === "POST" && m[2]?.startsWith("/players");
      const isWrite = request.method === "PUT" || request.method === "DELETE";
      if (isJoin && (await limited(env.JOIN_LIMIT, request))) return tooMany();
      if (isWrite && (await limited(env.WRITE_LIMIT, request))) return tooMany();
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return json(413, { error: "Too large" });
      const forwarded = new Request(request);
      forwarded.headers.set("x-room-id", m[1]); // lets rooms created before the registry learn their id
      return room(env, m[1]).fetch(forwarded);
    }
    if (path.startsWith("/api/")) return json(404, { error: "Not found" });

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
