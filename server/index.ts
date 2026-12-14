// Bingo server: short links + live rooms. Node built-ins only (Node >= 22.13):
//   node:http   API + serves the built site (dist/)
//   node:sqlite storage
//   SSE         live updates (EventSource on the client)
//
// API
//   POST   /api/bingos                    { def }               -> { id, hostToken }
//   GET    /api/bingos/:id                                     -> { def, players }
//   DELETE /api/bingos/:id                { hostToken }         -> 204  (end the room)
//   POST   /api/bingos/:id/players        { name }              -> { playerId, token }
//   PUT    /api/bingos/:id/players/:pid   { token, seed, hits } -> 204
//   DELETE /api/bingos/:id/players/:pid   { token | hostToken } -> 204  (leave / remove)
//   GET  /api/bingos/:id/events?player=:pid                    -> text/event-stream
//   GET  /b/:id                                                -> 302 /#b=:id
//
// Env: PORT (8787), HOST (0.0.0.0), DB_PATH (./data/bingo.db), STATIC_DIR (./dist)

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { parseBingo } from "../src/bingofile.ts";
import { cleanItems, isActive, validate } from "../src/generate.ts";
import type { BingoDef } from "../src/types.ts";

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";
const DB_PATH = resolve(process.env.DB_PATH ?? "data/bingo.db");
const STATIC_DIR = resolve(process.env.STATIC_DIR ?? "dist");

const MAX_BODY = 256 * 1024;
const MAX_PLAYERS = 100;
const MAX_NAME = 24;
const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // no look-alikes (0/o, 1/l)

// ---------- storage ----------

mkdirSync(dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS bingos (
    id TEXT PRIMARY KEY,
    def TEXT NOT NULL,
    created INTEGER NOT NULL,
    host TEXT
  );
  CREATE TABLE IF NOT EXISTS players (
    bingo TEXT NOT NULL,
    id TEXT NOT NULL,
    token TEXT NOT NULL,
    name TEXT NOT NULL,
    seed INTEGER,
    hits TEXT,
    updated INTEGER NOT NULL,
    PRIMARY KEY (bingo, id)
  );
`);

// databases created before host tokens existed: add the column
if (!(db.prepare("PRAGMA table_info(bingos)").all() as { name: string }[]).some((c) => c.name === "host")) {
  db.exec("ALTER TABLE bingos ADD COLUMN host TEXT");
}

const q = {
  insertBingo: db.prepare("INSERT INTO bingos (id, def, created, host) VALUES (?, ?, ?, ?)"),
  getBingo: db.prepare("SELECT def FROM bingos WHERE id = ?"),
  getHost: db.prepare("SELECT host FROM bingos WHERE id = ?"),
  deleteBingo: db.prepare("DELETE FROM bingos WHERE id = ?"),
  deletePlayers: db.prepare("DELETE FROM players WHERE bingo = ?"),
  deletePlayer: db.prepare("DELETE FROM players WHERE bingo = ? AND id = ?"),
  countPlayers: db.prepare("SELECT COUNT(*) AS n FROM players WHERE bingo = ?"),
  insertPlayer: db.prepare("INSERT INTO players (bingo, id, token, name, updated) VALUES (?, ?, ?, ?, ?)"),
  getPlayer: db.prepare("SELECT * FROM players WHERE bingo = ? AND id = ?"),
  listPlayers: db.prepare("SELECT * FROM players WHERE bingo = ? ORDER BY updated DESC"),
  updatePlayer: db.prepare("UPDATE players SET seed = ?, hits = ?, updated = ? WHERE bingo = ? AND id = ?"),
};

interface PlayerRow {
  bingo: string; id: string; token: string; name: string;
  seed: number | null; hits: string | null; updated: number;
}

function randomId(len: number): string {
  const bytes = randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  return s;
}

function loadDef(id: string): BingoDef | null {
  const row = q.getBingo.get(id) as { def: string } | undefined;
  return row ? (JSON.parse(row.def) as BingoDef) : null;
}

// ---------- live rooms (SSE) ----------

interface Client { res: ServerResponse; player: string | null; }
const rooms = new Map<string, Set<Client>>();

function onlineIds(bingo: string): Set<string> {
  const ids = new Set<string>();
  for (const c of rooms.get(bingo) ?? []) if (c.player) ids.add(c.player);
  return ids;
}

function publicPlayer(p: PlayerRow, online: Set<string>) {
  return {
    id: p.id,
    name: p.name,
    seed: p.seed,
    hits: p.hits ? (JSON.parse(p.hits) as number[]) : null,
    online: online.has(p.id),
    updated: p.updated,
  };
}

function send(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function broadcast(bingo: string, event: string, data: unknown): void {
  for (const c of rooms.get(bingo) ?? []) send(c.res, event, data);
}

setInterval(() => {
  for (const set of rooms.values()) for (const c of set) c.res.write(": ping\n\n");
}, 25_000).unref();

// ---------- HTTP helpers ----------

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(text);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, "Too large");
    chunks.push(chunk as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!v || typeof v !== "object") throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ---------- API ----------

async function createBingo(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req);
  let def: BingoDef;
  try {
    def = parseBingo(JSON.stringify(body.def));
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  // same cleaning as the editor's share link: active categories, clean sentences
  def.categories = def.categories
    .filter(isActive)
    .map((c) => ({ name: c.name.trim(), percent: c.percent, items: cleanItems(c.items) }));
  def.title = def.title.trim();
  const v = validate(def);
  if (!v.ok) throw new HttpError(400, v.errors.join(" "));

  const hostToken = randomBytes(18).toString("base64url");
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = randomId(6 + attempt);
    try {
      q.insertBingo.run(id, JSON.stringify(def), Date.now(), hostToken);
      return json(res, 201, { id, hostToken });
    } catch {
      /* id collision: try a longer one */
    }
  }
  throw new HttpError(500, "Could not allocate an id");
}

function getBingo(res: ServerResponse, id: string): void {
  const def = loadDef(id);
  if (!def) throw new HttpError(404, "No such bingo");
  const online = onlineIds(id);
  const players = (q.listPlayers.all(id) as unknown as PlayerRow[]).map((p) => publicPlayer(p, online));
  json(res, 200, { def, players });
}

async function joinBingo(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!loadDef(id)) throw new HttpError(404, "No such bingo");
  const body = await readJson(req);
  const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "";
  if (!name) throw new HttpError(400, "Pick a name");
  const { n } = q.countPlayers.get(id) as { n: number };
  if (n >= MAX_PLAYERS) throw new HttpError(409, "This room is full");

  const playerId = randomId(10);
  const token = randomBytes(18).toString("base64url");
  q.insertPlayer.run(id, playerId, token, name, Date.now());
  const row = q.getPlayer.get(id, playerId) as unknown as PlayerRow;
  broadcast(id, "player", publicPlayer(row, onlineIds(id)));
  json(res, 201, { playerId, token, name });
}

async function updatePlayer(req: IncomingMessage, res: ServerResponse, id: string, pid: string): Promise<void> {
  const def = loadDef(id);
  if (!def) throw new HttpError(404, "No such bingo");
  const row = q.getPlayer.get(id, pid) as unknown as PlayerRow | undefined;
  if (!row) throw new HttpError(404, "No such player");
  const body = await readJson(req);
  if (typeof body.token !== "string" || !sameToken(body.token, row.token)) throw new HttpError(403, "Wrong token");

  const seed = body.seed;
  const hits = body.hits;
  const cells = def.size * def.size;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new HttpError(400, "Bad seed");
  }
  if (!Array.isArray(hits) || hits.length !== cells || !hits.every((h) => Number.isInteger(h) && h >= 0 && h <= 99)) {
    throw new HttpError(400, "Bad hits");
  }
  const now = Date.now();
  q.updatePlayer.run(seed, JSON.stringify(hits), now, id, pid);
  broadcast(id, "player", publicPlayer({ ...row, seed, hits: JSON.stringify(hits), updated: now }, onlineIds(id)));
  json(res, 204);
}

function isHost(id: string, token: unknown): boolean {
  const row = q.getHost.get(id) as { host: string | null } | undefined;
  return !!row?.host && typeof token === "string" && sameToken(token, row.host);
}

/** Host ends the room: everything is deleted and every open page is told. */
async function endBingo(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  if (!loadDef(id)) throw new HttpError(404, "No such bingo");
  const body = await readJson(req);
  if (!isHost(id, body.hostToken)) throw new HttpError(403, "Only the host can end this room");
  q.deletePlayers.run(id);
  q.deleteBingo.run(id);
  broadcast(id, "ended", {});
  for (const c of rooms.get(id) ?? []) c.res.end();
  rooms.delete(id);
  json(res, 204);
}

/** A player leaves (own token), or the host removes them (host token). */
async function removePlayer(req: IncomingMessage, res: ServerResponse, id: string, pid: string): Promise<void> {
  const row = q.getPlayer.get(id, pid) as unknown as PlayerRow | undefined;
  if (!row) throw new HttpError(404, "No such player");
  const body = await readJson(req);
  const self = typeof body.token === "string" && sameToken(body.token, row.token);
  if (!self && !isHost(id, body.hostToken)) throw new HttpError(403, "Not allowed");
  q.deletePlayer.run(id, pid);
  broadcast(id, "left", { id: pid, by: self ? "self" : "host" });
  for (const c of rooms.get(id) ?? []) if (c.player === pid) c.player = null; // no longer counts as online
  json(res, 204);
}

function events(req: IncomingMessage, res: ServerResponse, id: string, url: URL): void {
  if (!loadDef(id)) throw new HttpError(404, "No such bingo");
  const pid = url.searchParams.get("player");
  const player = pid && q.getPlayer.get(id, pid) ? pid : null;

  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    connection: "keep-alive",
    "x-accel-buffering": "no", // don't let nginx buffer the stream
  });
  res.write("retry: 3000\n\n");

  const wasOnline = player ? onlineIds(id).has(player) : true;
  const client: Client = { res, player };
  if (!rooms.has(id)) rooms.set(id, new Set());
  rooms.get(id)!.add(client);

  const online = onlineIds(id);
  send(res, "snapshot", { players: (q.listPlayers.all(id) as unknown as PlayerRow[]).map((p) => publicPlayer(p, online)) });
  if (player && !wasOnline) broadcast(id, "presence", { id: player, online: true });

  req.on("close", () => {
    const set = rooms.get(id);
    set?.delete(client);
    if (set && set.size === 0) rooms.delete(id);
    if (player && !onlineIds(id).has(player)) broadcast(id, "presence", { id: player, online: false });
  });
}

// ---------- static files ----------

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

const NOT_BUILT = `<!doctype html><meta charset="utf-8"><title>Bingo server</title>
<body style="font-family:system-ui;max-width:40rem;margin:3rem auto;line-height:1.5">
<h1>The bingo server is running, but the site isn't built</h1>
<p>No <code>index.html</code> in <code>${STATIC_DIR}</code>.</p>
<p>Run <code>npm run build</code> in the project folder (or start everything with <code>npm start</code>), then reload.
For development, use <code>npm run dev</code> next to this server instead.</p>`;

function serveStatic(res: ServerResponse, pathname: string): void {
  let rel = decodeURIComponent(pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  if (rel === "/index.html" && !existsSync(join(STATIC_DIR, "index.html"))) {
    res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(NOT_BUILT);
    return;
  }
  const file = normalize(join(STATIC_DIR, rel));
  if (!file.startsWith(STATIC_DIR)) throw new HttpError(404, "Not found");
  let data: Buffer;
  try {
    if (!statSync(file).isFile()) throw new Error();
    data = readFileSync(file);
  } catch {
    throw new HttpError(404, "Not found");
  }
  const immutable = rel.startsWith("/assets/"); // Vite puts content hashes in these names
  res.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
  });
  res.end(data);
}

// ---------- router ----------

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  const m = path.match(/^\/api\/bingos(?:\/([a-z0-9]{6,12}))?(?:\/(players|events))?(?:\/([a-z0-9]{10}))?\/?$/);

  if (m) {
    const [, id, sub, pid] = m;
    const method = req.method ?? "GET";
    if (!id && !sub && method === "POST") return createBingo(req, res);
    if (id && !sub && method === "GET") return getBingo(res, id);
    if (id && !sub && method === "DELETE") return endBingo(req, res, id);
    if (id && sub === "players" && !pid && method === "POST") return joinBingo(req, res, id);
    if (id && sub === "players" && pid && method === "PUT") return updatePlayer(req, res, id, pid);
    if (id && sub === "players" && pid && method === "DELETE") return removePlayer(req, res, id, pid);
    if (id && sub === "events" && !pid && method === "GET") return events(req, res, id, url);
    throw new HttpError(405, "Method not allowed");
  }
  if (path.startsWith("/api/")) throw new HttpError(404, "Not found");

  const short = path.match(/^\/b\/([a-z0-9]{6,12})\/?$/);
  if (short) {
    res.writeHead(302, { location: `/#b=${short[1]}` }).end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed");
  serveStatic(res, path);
}

const server = createServer((req, res) => {
  handle(req, res).catch((e: unknown) => {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) json(res, status, { error: e instanceof HttpError ? e.message : "Server error" });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`bingo server on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}  (db: ${DB_PATH}, static: ${STATIC_DIR})`);
  if (!existsSync(join(STATIC_DIR, "index.html"))) {
    console.warn(`warning: ${STATIC_DIR} has no index.html. Run "npm run build" first (or "npm start"), or use "npm run dev" for development.`);
  }
});

export { server };
