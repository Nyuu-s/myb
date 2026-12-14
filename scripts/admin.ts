// Admin tool for the deployed bingo (or a local one).
//
//   npm run admin -- setup https://bingo.yourdomain.com   create a token, store it as a Worker secret + in .admin.env
//   npm run admin -- setup --local                        same for `npm start` (writes .dev.vars)
//   npm run admin -- list                                 all rooms, most recently active first
//   npm run admin -- delete <id> [<id>…]                  end + delete rooms
//   npm run admin -- prune <days>                         delete rooms inactive for more than <days>
//   npm run admin -- wipe                                 delete every room (asks to confirm)
//
// Config: BINGO_URL / BINGO_ADMIN_TOKEN from the environment, else from .admin.env.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

const CONFIG = ".admin.env";

interface Room {
  id: string;
  title: string;
  players: number;
  created: number;
  updated: number;
}

function fail(msg: string): never {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim();
}

function readConfig(): { url: string; token: string } {
  const file: Record<string, string> = {};
  if (existsSync(CONFIG)) {
    for (const line of readFileSync(CONFIG, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m) file[m[1]] = m[2];
    }
  }
  const url = (process.env.BINGO_URL ?? file.BINGO_URL ?? "").replace(/\/+$/, "");
  const token = process.env.BINGO_ADMIN_TOKEN ?? file.BINGO_ADMIN_TOKEN ?? "";
  if (!url || !token) fail(`No config. Run "npm run admin -- setup <your site URL>" first (or set BINGO_URL and BINGO_ADMIN_TOKEN).`);
  return { url, token };
}

async function call(method: string, path: string): Promise<Response> {
  const { url, token } = readConfig();
  let res: Response;
  try {
    res = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}` } });
  } catch (e) {
    fail(`Can't reach ${url}: ${(e as Error).message}`);
  }
  if (res.status === 401) fail("Wrong admin token. Run setup again, then deploy.");
  if (res.status === 404 && path === "/api/admin/rooms") {
    fail("Admin API not found: the ADMIN_TOKEN secret isn't set on the Worker, or the site isn't deployed with this version.");
  }
  return res;
}

async function listRooms(): Promise<Room[]> {
  const res = await call("GET", "/api/admin/rooms");
  if (!res.ok) fail(`List failed (${res.status})`);
  return (await res.json()) as Room[];
}

async function deleteRoom(id: string): Promise<boolean> {
  const res = await call("DELETE", `/api/admin/rooms/${encodeURIComponent(id)}`);
  return res.status === 204;
}

function ago(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function printRooms(rooms: Room[]): void {
  if (rooms.length === 0) return console.log("No rooms.");
  const rows = rooms.map((r) => [r.id, r.title.slice(0, 40), String(r.players), ago(r.updated), new Date(r.created).toISOString().slice(0, 16).replace("T", " ")]);
  const head = ["ID", "TITLE", "PLAYERS", "ACTIVE", "CREATED (UTC)"];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cols: string[]) => cols.map((c, i) => c.padEnd(widths[i])).join("  ");
  console.log(line(head));
  for (const r of rows) console.log(line(r));
  console.log(`\n${rooms.length} room${rooms.length === 1 ? "" : "s"}`);
}

async function deleteMany(ids: string[]): Promise<void> {
  let n = 0;
  for (const id of ids) {
    const ok = await deleteRoom(id);
    console.log(`${ok ? "✓ deleted" : "· already gone"}  ${id}`);
    if (ok) n++;
  }
  console.log(`\n${n} room${n === 1 ? "" : "s"} deleted`);
}

async function setup(args: string[]): Promise<void> {
  const local = args.includes("--local");
  let url = args.find((a) => !a.startsWith("--")) ?? (local ? "http://localhost:8787" : "");
  if (!url) url = await ask("Your site URL (e.g. https://bingo.yourdomain.com): ");
  if (!/^https?:\/\//.test(url)) fail("The URL must start with https:// (or http:// for local)");
  const token = randomBytes(32).toString("base64url");

  if (local) {
    // wrangler dev reads secrets for local runs from .dev.vars
    const lines = existsSync(".dev.vars") ? readFileSync(".dev.vars", "utf8").split("\n").filter((l) => l && !l.startsWith("ADMIN_TOKEN=")) : [];
    writeFileSync(".dev.vars", [...lines, `ADMIN_TOKEN=${token}`].join("\n") + "\n");
    console.log("✓ token written to .dev.vars (restart `npm start` / `npm run worker`)");
  } else {
    console.log("Storing the token as the Worker secret ADMIN_TOKEN (wrangler may ask you to log in)…");
    const r = spawnSync("npx", ["wrangler", "secret", "put", "ADMIN_TOKEN"], {
      input: token,
      stdio: ["pipe", "inherit", "inherit"],
      shell: process.platform === "win32",
    });
    if (r.status !== 0) fail("wrangler secret put failed (see above). Nothing was changed locally.");
  }
  writeFileSync(CONFIG, `BINGO_URL=${url.replace(/\/+$/, "")}\nBINGO_ADMIN_TOKEN=${token}\n`);
  console.log(`✓ ${CONFIG} written (keep it private, it's git-ignored)`);
  console.log(`\nTry: npm run admin -- list`);
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case "setup":
      return setup(args);
    case "list":
    case "ls":
      return printRooms(await listRooms());
    case "delete":
    case "rm":
      if (args.length === 0) fail("Usage: npm run admin -- delete <id> [<id>…]");
      return deleteMany(args);
    case "prune": {
      const days = Number(args[0]);
      if (!Number.isFinite(days) || days < 0) fail("Usage: npm run admin -- prune <days>");
      const old = (await listRooms()).filter((r) => Date.now() - r.updated > days * 86400_000);
      if (old.length === 0) return console.log(`No room inactive for more than ${days} day${days === 1 ? "" : "s"}.`);
      printRooms(old);
      if ((await ask(`\nDelete these ${old.length} rooms? [y/N] `)).toLowerCase() !== "y") return console.log("Cancelled.");
      return deleteMany(old.map((r) => r.id));
    }
    case "wipe": {
      const rooms = await listRooms();
      if (rooms.length === 0) return console.log("No rooms.");
      printRooms(rooms);
      if ((await ask(`\nThis ends and deletes ALL ${rooms.length} rooms. Type "wipe" to confirm: `)) !== "wipe") return console.log("Cancelled.");
      return deleteMany(rooms.map((r) => r.id));
    }
    default:
      console.log(`Bingo admin

  npm run admin -- setup <site URL>     create a token, store it as a Worker secret + in ${CONFIG}
  npm run admin -- setup --local        same, for the local Worker (npm start)
  npm run admin -- list                 list rooms
  npm run admin -- delete <id> [<id>…]  delete rooms
  npm run admin -- prune <days>         delete rooms inactive for more than <days>
  npm run admin -- wipe                 delete every room`);
  }
}

await main();
