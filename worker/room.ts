import { DurableObject } from "cloudflare:workers";
import type { BingoDef, Jokers } from "../src/types.ts";
import type { Env } from "./index.ts";
import { type PlayerSetup, cleanSetup, setupProblem } from "../src/playercats.ts";

// One Durable Object per room, with its own SQLite database.
// Live updates go over WebSockets using the Hibernation API: idle connections
// don't keep the object awake (and don't cost anything).
//
// Expiry: every change pushes an alarm ROOM_TTL_SECONDS (default 3 days) ahead.
// When it fires and nothing happened since, the room is deleted.

const MAX_PLAYERS = 100;
const MAX_NAME = 24;
const DEFAULT_TTL = 3 * 24 * 60 * 60; // seconds

interface PlayerRow {
  id: string;
  token: string;
  name: string;
  seed: number | null;
  hits: string | null;
  /** JSON list of category indices this player gets; null = all. */
  cats: string | null;
  /** JSON jokers setting for this player; null = the room's. */
  jokers: string | null;
  updated: number;
  [key: string]: SqlStorageValue;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const json = (status: number, body?: unknown) =>
  body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });

function randomToken(bytes = 18): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const ID_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
function randomId(len: number): string {
  const b = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(b, (x) => ID_ALPHABET[x % ID_ALPHABET.length]).join("");
}

/** Constant-time string comparison for tokens. */
function sameToken(a: unknown, b: string | null): boolean {
  if (typeof a !== "string" || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class Room extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.schema();
    // answered by the runtime without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private schema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS bingo (
        one INTEGER PRIMARY KEY CHECK (one = 1),
        def TEXT NOT NULL,
        host TEXT NOT NULL,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS players (
        id TEXT PRIMARY KEY,
        token TEXT NOT NULL,
        name TEXT NOT NULL,
        seed INTEGER,
        hits TEXT,
        updated INTEGER NOT NULL
      );
    `);
    this.ensureRid();
    const cols = this.sql.exec<{ name: string }>("PRAGMA table_info(players)").toArray();
    if (!cols.some((c) => c.name === "cats")) this.sql.exec("ALTER TABLE players ADD COLUMN cats TEXT");
    if (!cols.some((c) => c.name === "jokers")) this.sql.exec("ALTER TABLE players ADD COLUMN jokers TEXT");
  }

  private get ttlMs(): number {
    const s = Number(this.env.ROOM_TTL_SECONDS);
    return (Number.isFinite(s) && s > 0 ? s : DEFAULT_TTL) * 1000;
  }

  private ensureRid(): void {
    const cols = this.sql.exec<{ name: string }>("PRAGMA table_info(bingo)").toArray();
    if (!cols.some((c) => c.name === "rid")) this.sql.exec("ALTER TABLE bingo ADD COLUMN rid TEXT");
  }

  /** This room's public id (the short link id), if known. */
  private rid(): string | null {
    return this.sql.exec<{ rid: string | null }>("SELECT rid FROM bingo").toArray()[0]?.rid ?? null;
  }

  private registry() {
    return this.env.REGISTRY.get(this.env.REGISTRY.idFromName("registry"));
  }

  private lastReport = 0;

  /** Tell the registry about this room (always when `force`, else at most once a minute). */
  private async report(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.lastReport < 60_000) return;
    const row = this.sql.exec<{ rid: string | null; def: string; created: number; updated: number }>("SELECT rid, def, created, updated FROM bingo").toArray()[0];
    if (!row?.rid) return;
    this.lastReport = now;
    const players = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM players").one().n;
    const title = (JSON.parse(row.def) as BingoDef).title;
    try {
      await this.registry().report({ id: row.rid, title, players, created: row.created, updated: row.updated });
    } catch (e) {
      console.error("registry report failed", e); // never block the game on the admin list
    }
  }

  private exists(): boolean {
    return this.sql.exec("SELECT 1 FROM bingo").toArray().length > 0;
  }

  private bingo(): { def: BingoDef; host: string; updated: number } | null {
    const row = this.sql.exec<{ def: string; host: string; updated: number }>("SELECT def, host, updated FROM bingo").toArray()[0];
    return row ? { def: JSON.parse(row.def) as BingoDef, host: row.host, updated: row.updated } : null;
  }

  /** Any change keeps the room alive for another TTL. */
  private async touch(reportNow = false): Promise<void> {
    const now = Date.now();
    this.sql.exec("UPDATE bingo SET updated = ?", now);
    await this.ctx.storage.setAlarm(now + this.ttlMs);
    await this.report(reportNow);
  }

  // ---------- called by the Worker (RPC) ----------

  /** Store a new room. Returns false if this id is already taken. */
  async create(id: string, def: BingoDef, host: string): Promise<boolean> {
    if (this.exists()) return false;
    const now = Date.now();
    this.sql.exec("INSERT INTO bingo (one, def, host, created, updated, rid) VALUES (1, ?, ?, ?, ?, ?)", JSON.stringify(def), host, now, now, id);
    await this.ctx.storage.setAlarm(now + this.ttlMs);
    await this.report(true);
    return true;
  }

  /** Admin: end this room. Returns false if it doesn't exist. */
  async adminEnd(): Promise<boolean> {
    if (!this.exists()) return false;
    await this.end();
    return true;
  }

  // ---------- expiry ----------

  async alarm(): Promise<void> {
    const b = this.bingo();
    if (!b) {
      await this.ctx.storage.deleteAll();
      return this.schema();
    }
    const due = b.updated + this.ttlMs;
    if (Date.now() >= due - 1000) await this.end();
    else await this.ctx.storage.setAlarm(due);
  }

  private async end(): Promise<void> {
    const rid = this.rid();
    if (rid) {
      try {
        await this.registry().remove(rid);
      } catch (e) {
        console.error("registry remove failed", e);
      }
    }
    this.broadcast({ type: "ended" });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "ended");
      } catch {
        /* already closed */
      }
    }
    await this.ctx.storage.deleteAll(); // also clears the alarm
    this.schema(); // the object may stay in memory: later requests must see an empty room, not missing tables
  }

  // ---------- players ----------

  /** A player's categories and jokers from a request (null = the room's). Refused if they can't make a grid. */
  private checkSetup(def: BingoDef, body: Record<string, unknown>): PlayerSetup {
    const setup = cleanSetup(def, body.cats, body.jokers);
    if (!setup) throw new HttpError(400, "Bad categories or jokers");
    const problem = setupProblem(def, setup);
    if (problem) throw new HttpError(400, problem);
    return setup;
  }

  private online(): Set<string> {
    const ids = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      for (const tag of this.ctx.getTags(ws)) if (tag.startsWith("p:")) ids.add(tag.slice(2));
    }
    return ids;
  }

  private publicPlayer(p: PlayerRow, online = this.online()) {
    return {
      id: p.id,
      name: p.name,
      seed: p.seed,
      hits: p.hits ? (JSON.parse(p.hits) as number[]) : null,
      cats: p.cats ? (JSON.parse(p.cats) as number[]) : null,
      jokers: p.jokers ? (JSON.parse(p.jokers) as Jokers) : null,
      online: online.has(p.id),
      updated: p.updated,
    };
  }

  private players() {
    const online = this.online();
    return this.sql.exec<PlayerRow>("SELECT * FROM players ORDER BY updated DESC").toArray().map((p) => this.publicPlayer(p, online));
  }

  private player(id: string): PlayerRow | undefined {
    return this.sql.exec<PlayerRow>("SELECT * FROM players WHERE id = ?", id).toArray()[0];
  }

  private broadcast(msg: unknown, except?: WebSocket): void {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try {
        ws.send(data);
      } catch {
        /* closing */
      }
    }
  }

  // ---------- HTTP API (forwarded by the Worker) ----------

  async fetch(request: Request): Promise<Response> {
    try {
      return await this.route(request);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: "Server error" });
    }
  }

  private async body(request: Request): Promise<Record<string, unknown>> {
    try {
      const v = await request.json();
      if (!v || typeof v !== "object") throw new Error();
      return v as Record<string, unknown>;
    } catch {
      throw new HttpError(400, "Invalid JSON");
    }
  }

  private async route(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/api\/bingos\/[a-z0-9]{6,12}(?:\/(players|events))?(?:\/([a-z0-9]{10}))?\/?$/);
    if (!m) throw new HttpError(404, "Not found");
    const [, sub, pid] = m;
    const method = request.method;
    const b = this.bingo();
    if (!b) throw new HttpError(404, "No such bingo");
    const headerId = request.headers.get("x-room-id");
    if (headerId && !this.rid()) {
      this.sql.exec("UPDATE bingo SET rid = ?", headerId);
      await this.report(true);
    }

    // GET /api/bingos/:id
    if (!sub && method === "GET") return json(200, { def: b.def, players: this.players() });

    // DELETE /api/bingos/:id  { hostToken }  -> end the room
    if (!sub && method === "DELETE") {
      const body = await this.body(request);
      if (!sameToken(body.hostToken, b.host)) throw new HttpError(403, "Only the host can end this room");
      await this.end();
      return json(204);
    }

    // POST /api/bingos/:id/players  { name }  -> join
    if (sub === "players" && !pid && method === "POST") {
      const body = await this.body(request);
      const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "";
      if (!name) throw new HttpError(400, "Pick a name");
      const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM players").one().n;
      if (n >= MAX_PLAYERS) throw new HttpError(409, "This room is full");
      const { cats, jokers } = this.checkSetup(b.def, body);
      const playerId = randomId(10);
      const token = randomToken();
      this.sql.exec(
        "INSERT INTO players (id, token, name, cats, jokers, updated) VALUES (?, ?, ?, ?, ?, ?)",
        playerId, token, name, cats ? JSON.stringify(cats) : null, jokers ? JSON.stringify(jokers) : null, Date.now(),
      );
      await this.touch(true);
      this.broadcast({ type: "player", player: this.publicPlayer(this.player(playerId)!) });
      return json(201, { playerId, token, name });
    }

    // PUT /api/bingos/:id/players/:pid  { token, seed, hits }  -> save my card
    if (sub === "players" && pid && method === "PUT") {
      const row = this.player(pid);
      if (!row) throw new HttpError(404, "No such player");
      const body = await this.body(request);
      if (!sameToken(body.token, row.token)) throw new HttpError(403, "Wrong token");
      const { seed, hits } = body;
      if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new HttpError(400, "Bad seed");
      const cells = b.def.size * b.def.size;
      if (!Array.isArray(hits) || hits.length !== cells || !hits.every((x) => Number.isInteger(x) && x >= 0 && x <= 99)) {
        throw new HttpError(400, "Bad hits");
      }
      const now = Date.now();
      this.sql.exec("UPDATE players SET seed = ?, hits = ?, updated = ? WHERE id = ?", seed, JSON.stringify(hits), now, pid);
      await this.touch();
      this.broadcast({ type: "player", player: this.publicPlayer({ ...row, seed, hits: JSON.stringify(hits), updated: now }) });
      return json(204);
    }

    // PATCH /api/bingos/:id/players/:pid  { hostToken, cats, jokers }  -> host picks this player's
    // categories and jokers (their card changes, so their taps are cleared)
    if (sub === "players" && pid && method === "PATCH") {
      const row = this.player(pid);
      if (!row) throw new HttpError(404, "No such player");
      const body = await this.body(request);
      if (!sameToken(body.hostToken, b.host)) throw new HttpError(403, "Only the host can change categories");
      const { cats, jokers } = this.checkSetup(b.def, body);
      const catsText = cats ? JSON.stringify(cats) : null;
      const jokersText = jokers ? JSON.stringify(jokers) : null;
      const now = Date.now();
      this.sql.exec("UPDATE players SET cats = ?, jokers = ?, hits = NULL, updated = ? WHERE id = ?", catsText, jokersText, now, pid);
      await this.touch();
      this.broadcast({ type: "player", player: this.publicPlayer({ ...row, cats: catsText, jokers: jokersText, hits: null, updated: now }) });
      return json(204);
    }

    // DELETE /api/bingos/:id/players/:pid  { token } (leave) or { hostToken } (remove)
    if (sub === "players" && pid && method === "DELETE") {
      const row = this.player(pid);
      if (!row) throw new HttpError(404, "No such player");
      const body = await this.body(request);
      const self = sameToken(body.token, row.token);
      if (!self && !sameToken(body.hostToken, b.host)) throw new HttpError(403, "Not allowed");
      this.sql.exec("DELETE FROM players WHERE id = ?", pid);
      await this.touch(true);
      this.broadcast({ type: "left", id: pid, by: self ? "self" : "host" });
      return json(204);
    }

    // GET /api/bingos/:id/events?player=:pid  (WebSocket)
    if (sub === "events" && !pid && method === "GET") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") throw new HttpError(426, "Expected a WebSocket");
      const asked = url.searchParams.get("player");
      const player = asked && this.player(asked) ? asked : null;
      const wasOnline = player ? this.online().has(player) : true;

      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server, [player ? `p:${player}` : "anon"]);
      server.send(JSON.stringify({ type: "snapshot", players: this.players() }));
      if (player && !wasOnline) this.broadcast({ type: "presence", id: player, online: true }, server);
      return new Response(null, { status: 101, webSocket: client });
    }

    throw new HttpError(405, "Method not allowed");
  }

  // ---------- WebSocket events (wake the object only when needed) ----------

  async webSocketMessage(): Promise<void> {
    // clients only send "ping", answered automatically
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    this.presenceChanged(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.presenceChanged(ws);
  }

  private presenceChanged(ws: WebSocket): void {
    const tag = this.ctx.getTags(ws).find((t) => t.startsWith("p:"));
    if (!tag || !this.exists()) return;
    const id = tag.slice(2);
    const stillOnline = this.ctx.getWebSockets(tag).some((w) => w !== ws && w.readyState === WebSocket.OPEN);
    if (!stillOnline && this.player(id)) this.broadcast({ type: "presence", id, online: false }, ws);
  }
}
