import { DurableObject } from "cloudflare:workers";
import type { Env } from "./index.ts";

// One single instance (named "registry") that keeps the list of rooms, so the admin
// tools can list them: Durable Objects can't be enumerated otherwise.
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
    `);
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
