import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index.ts";

// One single instance (named "registry") that keeps the list of rooms, so the admin
// tools can list them: Durable Objects can't be enumerated otherwise.
// It also holds the invites for the private editor (only a hash of each key is stored).
// Rooms report themselves when created, now and then while active, and when they end.
// Also browsable in the dashboard: Durable Objects > Registry > Data Studio > name "registry".

export interface RoomInfo {
  id: string;
  title: string;
  players: number;
  created: number;
  updated: number;
  [key: string]: SqlStorageValue;
}

export interface InviteInfo {
  id: string;
  label: string;
  created: number;
  lastUsed: number | null;
  expires: number | null;
  maxUses: number | null;
  uses: number;
  [key: string]: SqlStorageValue;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomString(bytes: number): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Codes are typed by people: ignore case, spaces and dashes. */
export function normalizeCode(code: string): string {
  return code.toLowerCase().replace(/[\s-]+/g, "");
}

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i
function readableCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const c = Array.from(b, (x) => CODE_ALPHABET[x % CODE_ALPHABET.length]).join("");
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

export class Registry extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        players INTEGER NOT NULL,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS invites (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        hash TEXT NOT NULL UNIQUE,
        created INTEGER NOT NULL,
        last_used INTEGER
      );
      -- one row per browser that entered a code: its cookie holds the token (hashed here)
      CREATE TABLE IF NOT EXISTS grants (
        hash TEXT PRIMARY KEY,
        invite TEXT NOT NULL,
        created INTEGER NOT NULL
      );
    `);
    // columns added after invites existed
    const cols = this.sql.exec<{ name: string }>("PRAGMA table_info(invites)").toArray().map((c) => c.name);
    if (!cols.includes("expires")) this.sql.exec("ALTER TABLE invites ADD COLUMN expires INTEGER");
    if (!cols.includes("max_uses")) this.sql.exec("ALTER TABLE invites ADD COLUMN max_uses INTEGER");
    if (!cols.includes("uses")) this.sql.exec("ALTER TABLE invites ADD COLUMN uses INTEGER NOT NULL DEFAULT 0");
  }

  // ---------- invites (private editor) ----------
  //
  // A code is typed by people; entering it ("redeeming") gives that browser its own
  // access token (a "grant", kept in a cookie). That's what lets a code be limited to
  // N browsers while the ones already in keep their access. Expiry and revoke end the
  // code and every access that came from it. Only hashes are stored.

  /** Create an invite with a readable code (or the given one); returned once. */
  async addInvite(
    label: string,
    custom?: string,
    limits: { expires?: number | null; maxUses?: number | null } = {},
  ): Promise<{ id: string; label: string; code: string; expires: number | null; maxUses: number | null } | { error: string }> {
    const code = custom?.trim() || readableCode();
    const normalized = normalizeCode(code);
    if (normalized.length < 8) return { error: "The code must be at least 8 characters (spaces and dashes don't count)" };
    if (normalized.length > 64) return { error: "The code is too long (64 characters max)" };
    const expires = limits.expires ?? null;
    if (expires !== null && (!Number.isFinite(expires) || expires <= Date.now())) return { error: "The expiry must be in the future" };
    const maxUses = limits.maxUses ?? null;
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) return { error: "The number of uses must be a whole number, 1 or more" };
    const hash = await sha256(normalized);
    if (this.sql.exec("SELECT 1 FROM invites WHERE hash = ?", hash).toArray().length) return { error: "That code is already used by another invite" };
    const id = randomString(4).toLowerCase().replace(/[^a-z0-9]/g, "x");
    this.sql.exec(
      "INSERT INTO invites (id, label, hash, created, expires, max_uses) VALUES (?, ?, ?, ?, ?, ?)",
      id, label, hash, Date.now(), expires, maxUses,
    );
    return { id, label, code, expires, maxUses };
  }

  async listInvites(): Promise<InviteInfo[]> {
    return this.sql
      .exec<InviteInfo>(
        `SELECT id, label, created, last_used AS lastUsed, expires, max_uses AS maxUses, uses
         FROM invites ORDER BY created`,
      )
      .toArray();
  }

  /** Revoke by id or label (with the access it gave). Returns how many were removed. */
  async revokeInvite(idOrLabel: string): Promise<number> {
    const ids = this.sql.exec<{ id: string }>("SELECT id FROM invites WHERE id = ? OR label = ?", idOrLabel, idOrLabel).toArray().map((r) => r.id);
    for (const id of ids) {
      this.sql.exec("DELETE FROM grants WHERE invite = ?", id);
      this.sql.exec("DELETE FROM invites WHERE id = ?", id);
    }
    return ids.length;
  }

  /** Revoke every invite and every access. Returns how many invites were removed. */
  async revokeAllInvites(): Promise<number> {
    const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM invites").one().n;
    this.sql.exec("DELETE FROM grants");
    this.sql.exec("DELETE FROM invites");
    return n;
  }

  private findInvite(hashes: string[]) {
    return this.sql
      .exec<{ id: string; expires: number | null; max_uses: number | null; uses: number; last_used: number | null }>(
        `SELECT id, expires, max_uses, uses, last_used FROM invites WHERE hash IN (${hashes.map(() => "?").join(", ")})`,
        ...hashes,
      )
      .toArray()[0];
  }

  private markUsed(id: string, lastUsed: number | null): void {
    const now = Date.now();
    if (!lastUsed || now - lastUsed > 60 * 60_000) this.sql.exec("UPDATE invites SET last_used = ? WHERE id = ?", now, id);
  }

  /** Someone typed a code: check it, count one use, and return their own access token. */
  async redeem(code: string): Promise<{ grant: string } | { error: "bad" | "expired" | "used" }> {
    if (!code || code.length > 100) return { error: "bad" };
    // typed codes are normalized; invites made before codes existed were hashed as-is
    const inv = this.findInvite([await sha256(normalizeCode(code)), await sha256(code)]);
    if (!inv) return { error: "bad" };
    if (inv.expires !== null && Date.now() >= inv.expires) return { error: "expired" };
    if (inv.max_uses !== null && inv.uses >= inv.max_uses) return { error: "used" };
    const grant = randomString(24);
    this.sql.exec("INSERT INTO grants (hash, invite, created) VALUES (?, ?, ?)", await sha256(grant), inv.id, Date.now());
    this.sql.exec("UPDATE invites SET uses = uses + 1 WHERE id = ?", inv.id);
    this.markUsed(inv.id, inv.last_used);
    return { grant };
  }

  /** Does this cookie still give access? ("g:<token>", or a code stored by an older version) */
  async checkAccess(cookie: string): Promise<boolean> {
    if (!cookie || cookie.length > 120) return false;
    let inv;
    if (cookie.startsWith("g:")) {
      const row = this.sql.exec<{ invite: string }>("SELECT invite FROM grants WHERE hash = ?", await sha256(cookie.slice(2))).toArray()[0];
      if (!row) return false;
      inv = this.sql
        .exec<{ id: string; expires: number | null; max_uses: number | null; uses: number; last_used: number | null }>(
          "SELECT id, expires, max_uses, uses, last_used FROM invites WHERE id = ?",
          row.invite,
        )
        .toArray()[0];
    } else {
      inv = this.findInvite([await sha256(normalizeCode(cookie)), await sha256(cookie)]);
    }
    if (!inv) return false;
    if (inv.expires !== null && Date.now() >= inv.expires) return false;
    this.markUsed(inv.id, inv.last_used);
    return true;
  }

  async report(r: RoomInfo): Promise<void> {
    this.sql.exec(
      `INSERT INTO rooms (id, title, players, created, updated) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET title = excluded.title, players = excluded.players, updated = excluded.updated`,
      r.id, r.title, r.players, r.created, r.updated,
    );
  }

  async remove(id: string): Promise<void> {
    this.sql.exec("DELETE FROM rooms WHERE id = ?", id);
  }

  async list(): Promise<RoomInfo[]> {
    return this.sql.exec<RoomInfo>("SELECT * FROM rooms ORDER BY updated DESC").toArray();
  }
}
