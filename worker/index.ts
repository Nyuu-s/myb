// Cloudflare Worker: serves the built site (dist/, via Workers Static Assets) and the API.
//
//   POST   /api/bingos                    { def }               -> { id, hostToken }
//   GET    /api/bingos/:id                                     -> { def, players }
//   DELETE /api/bingos/:id                { hostToken }         -> 204  (end the room)
//   POST   /api/bingos/:id/players        { name, cats?, jokers? } -> { playerId, token, name }
//   PUT    /api/bingos/:id/players/:pid   { token, seed, hits } -> 204
//   PATCH  /api/bingos/:id/players/:pid   { hostToken, cats, jokers } -> 204  (host: this player's setup)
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
//   GET    /api/admin/invites       -> [{ id, label, created, lastUsed }]
//   POST   /api/admin/invites       { label, code?, expires?, maxUses? } -> { id, label, code, expires, maxUses, link }
//   DELETE /api/admin/invites/:idOrLabel -> 204
//   DELETE /api/admin/invites        -> { revoked }   (all of them)
//   GET    /api/admin/version        -> { version }   (lets the CLI check the site is up to date)
//
// Private editor (PRIVATE_EDITOR = "true"): the editor page and room creation need an
// invite: type the code on the private page, or open /?invite=CODE. It's then kept in a
// cookie. Rooms and /play (offline links) stay public.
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
  INVITE_LIMIT?: RateLimit;
  /** Optional: seconds of inactivity before a room is deleted (default 3 days). */
  ROOM_TTL_SECONDS?: string;
  /** Optional: where the editor lives, e.g. "https://myb.example.com". */
  APP_ORIGIN?: string;
  /** Optional: where rooms live, e.g. "https://bingo.example.com". */
  ROOM_ORIGIN?: string;
  /** "true": the editor needs an invite (see npm run admin -- invite). */
  PRIVATE_EDITOR?: string;
}

const MAX_BODY = 256 * 1024;
/** Bump when the admin API changes; the CLI refuses to work with an older site. */
const ADMIN_API_VERSION = 2; // (not exported: a Worker's main module may only export handlers)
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

// ---------- private editor ----------

const INVITE_COOKIE = "myb_invite";
const isPrivate = (env: Env) => env.PRIVATE_EDITOR?.trim().toLowerCase() === "true";
const registryOf = (env: Env) => env.REGISTRY.get(env.REGISTRY.idFromName("registry"));

function cookie(request: Request, name: string): string {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

async function hasInvite(request: Request, env: Env): Promise<boolean> {
  const key = cookie(request, INVITE_COOKIE);
  return !!key && (await registryOf(env).checkAccess(key));
}

/** The editor page, or the "private" page. /?invite=KEY stores the invite and cleans the URL. */
async function editorGate(request: Request, env: Env, url: URL): Promise<Response> {
  const key = url.searchParams.get("invite");
  if (key !== null) {
    if (await limited(env.INVITE_LIMIT, request)) return lockedPage("slow");
    const result = await registryOf(env).redeem(key);
    if ("error" in result) return lockedPage(result.error);
    const secure = url.protocol === "https:" ? "; Secure" : "";
    return new Response(null, {
      status: 302,
      headers: {
        location: "/",
        // this browser's own access token (not the code: the code may be limited to N browsers)
        "set-cookie": `${INVITE_COOKIE}=g:${result.grant}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`,
        "cache-control": "no-store",
      },
    });
  }
  if (await hasInvite(request, env)) {
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    out.headers.set("cache-control", "no-store");
    return out;
  }
  return lockedPage("private");
}

/** The private page, with a box to type an invite code (in the browser's language). */
function lockedPage(reason: "private" | "bad" | "expired" | "used" | "slow"): Response {
  const t = {
    en: {
      title: "This page is private",
      text: "Making bingos needs an invite code. Bingo links you were given still work.",
      label: "Invite code",
      button: "Enter",
      bad: "This code isn't valid (anymore). Check it, or ask for a new one.",
      expired: "This code has expired. Ask for a new one.",
      used: "This code has already been used as many times as allowed. Ask for a new one.",
      slow: "Too many tries. Wait a minute and try again.",
    },
    fr: {
      title: "Cette page est privée",
      text: "Créer des bingos nécessite un code d'invitation. Les liens de bingo qu'on vous a donnés fonctionnent toujours.",
      label: "Code d'invitation",
      button: "Valider",
      bad: "Ce code n'est pas (ou plus) valide. Vérifiez-le, ou demandez-en un nouveau.",
      expired: "Ce code a expiré. Demandez-en un nouveau.",
      used: "Ce code a déjà été utilisé le nombre de fois autorisé. Demandez-en un nouveau.",
      slow: "Trop d'essais. Attendez une minute avant de réessayer.",
    },
  };
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bingo</title>
<script>/* old offline links (/#d=…) are public: send them to /play */
if (location.hash.startsWith("#d=")) location.replace("/play" + location.hash);
const T = ${JSON.stringify(t)};
const L = (localStorage.getItem("bingo:lang") || navigator.language || "en").toLowerCase().startsWith("fr") ? T.fr : T.en;
document.addEventListener("DOMContentLoaded", () => {
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = L[el.dataset.t];
  document.documentElement.lang = L === T.fr ? "fr" : "en";
});</script>
<style>
/* colours as variables: each mode sets background AND text together (the app's own palette) */
:root{color-scheme:light dark;--bg:#f6f4ef;--panel:#fff;--ink:#1d1b18;--line:#dcd6cb;--accent:#d6336c;--bad:#c92a2a}
@media (prefers-color-scheme:dark){:root{--bg:#17161a;--panel:#222127;--ink:#eceae6;--line:#3a3842;--accent:#f06595;--bad:#ff8787}}
body{font-family:system-ui,sans-serif;max-width:30rem;margin:14vh auto;padding:0 1.5rem;line-height:1.5;color:var(--ink);background:var(--bg)}
h1{font-size:1.5rem;margin:0 0 .5rem}p{margin:.25rem 0 1rem}
form{display:flex;flex-wrap:wrap;gap:.5rem;align-items:end}label{flex:1 1 12rem;display:flex;flex-direction:column;gap:.25rem;font-size:.9rem}
input,button{font:inherit;padding:.6rem .8rem;border:1px solid var(--line);border-radius:8px}
input{font-size:1.1rem;letter-spacing:.05em;color:var(--ink);background:var(--panel);caret-color:var(--accent)}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
button{cursor:pointer;background:var(--accent);border-color:var(--accent);color:#fff;font-weight:700}
.err{color:var(--bad);font-weight:600}
</style></head>
<body>
<h1 data-t="title">${t.en.title}</h1>
<p data-t="text">${t.en.text}</p>
${reason !== "private" ? `<p class="err" data-t="${reason}">${t.en[reason]}</p>` : ""}
<form method="get" action="/">
  <label><span data-t="label">${t.en.label}</span>
    <input name="invite" required autocomplete="off" autocapitalize="none" spellcheck="false" autofocus maxlength="100">
  </label>
  <button type="submit" data-t="button">${t.en.button}</button>
</form>
</body></html>`;
  return new Response(html, {
    status: reason === "slow" ? 429 : 403,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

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
  if (path === "/api/admin/version" && request.method === "GET") return json(200, { version: ADMIN_API_VERSION });
  if (path === "/api/admin/rooms" && request.method === "GET") return json(200, await registry.list());

  if (path === "/api/admin/invites" && request.method === "GET") return json(200, await registry.listInvites());
  if (path === "/api/admin/invites" && request.method === "POST") {
    let label = "";
    let code: string | undefined;
    let expires: number | null = null;
    let maxUses: number | null = null;
    try {
      const body = (await request.json()) as { label?: unknown; code?: unknown; expires?: unknown; maxUses?: unknown };
      label = typeof body.label === "string" ? body.label.trim().slice(0, 40) : "";
      code = typeof body.code === "string" ? body.code : undefined;
      if (body.expires != null) expires = Number(body.expires);
      if (body.maxUses != null) maxUses = Number(body.maxUses);
    } catch {
      /* no body */
    }
    if (!label) return json(400, { error: "Give the invite a name" });
    const inv = await registry.addInvite(label, code, { expires, maxUses });
    if ("error" in inv) return json(400, { error: inv.error });
    const site = origin(env.APP_ORIGIN) || new URL(request.url).origin;
    return json(201, { ...inv, link: `${site}/?invite=${encodeURIComponent(inv.code)}` });
  }
  if (path === "/api/admin/invites" && request.method === "DELETE") {
    return json(200, { revoked: await registry.revokeAllInvites() });
  }
  const inv = path.match(/^\/api\/admin\/invites\/(.+)$/);
  if (inv && request.method === "DELETE") {
    const n = await registry.revokeInvite(decodeURIComponent(inv[1]));
    return n > 0 ? new Response(null, { status: 204 }) : json(404, { error: "No such invite" });
  }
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
  if (isPrivate(env) && !(await hasInvite(request, env))) return json(403, { error: "An invite is needed to create bingos" });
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
    .map((c) => ({
      name: c.name.trim(),
      percent: c.percent,
      ...(c.count !== undefined ? { count: c.count } : {}),
      ...(c.color ? { color: c.color } : {}),
      items: cleanItems(c.items),
    }));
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

    // offline links (#d=…) are public, at /play
    if (path === "/play" && request.method === "GET") return appPage(request, env);

    // the editor, possibly behind invites
    if (path === "/" && request.method === "GET" && isPrivate(env)) return editorGate(request, env, url);

    if (path === "/api/bingos" || path === "/api/bingos/") {
      return request.method === "POST" ? createBingo(request, env) : json(405, { error: "Method not allowed" });
    }

    if (path.startsWith("/api/admin/")) return admin(request, env, path);

    const m = path.match(/^\/api\/bingos\/([a-z0-9]{6,12})(\/(?:players|events).*)?$/);
    if (m) {
      const isJoin = request.method === "POST" && m[2]?.startsWith("/players");
      const isWrite = request.method === "PUT" || request.method === "PATCH" || request.method === "DELETE";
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
