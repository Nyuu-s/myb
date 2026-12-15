// Admin tool for the deployed bingo (or a local one).
//
//   npm run admin -- setup https://bingo.yourdomain.com   create a token, store it as a Worker secret + in .admin.env
//   npm run admin -- setup --local                        same for `npm start` (writes .dev.vars)
//   npm run admin -- list                                 all rooms, most recently active first
//   npm run admin -- delete <id> [<id>…]                  end + delete rooms
//   npm run admin -- prune <days>                         delete rooms inactive for more than <days>
//   npm run admin -- wipe                                 delete every room (asks to confirm)
//   npm run admin -- invite add <name> [--code <code>] [--expires <when>] [--uses <n>]
//                                                         create an invite code (and link) for the private editor
//   npm run admin -- invite list                          list invites (uses, expiry, last use)
//   npm run admin -- invite revoke <name or id>           revoke an invite
//   npm run admin -- invite revoke --all                  revoke every invite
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

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const { url, token } = readConfig();
  let res: Response;
  try {
    res = await fetch(url + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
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

interface Invite {
  id: string;
  label: string;
  created: number;
  lastUsed: number | null;
  expires: number | null;
  maxUses: number | null;
  uses: number;
}

/** The site must run at least this admin API version (see ADMIN_API_VERSION in worker/index.ts). */
const REQUIRED_API = 2;

async function requireUpToDateSite(): Promise<void> {
  const { url, token } = readConfig();
  let version = 0;
  try {
    const res = await fetch(`${url}/api/admin/version`, { headers: { authorization: `Bearer ${token}` } });
    if (res.status === 401) fail("Wrong admin token. Run setup again, then deploy.");
    if (res.ok) version = Number(((await res.json()) as { version?: unknown }).version) || 0;
  } catch (e) {
    fail(`Can't reach ${url}: ${(e as Error).message}`);
  }
  if (version < REQUIRED_API) {
    fail(`${url} runs an older version than this tool. Run "npm run deploy" first, then try again. Nothing was changed.`);
  }
}

/** Local date and time, e.g. 2026-12-31 18:00 */
function fmt(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "30m", "12h", "7d", "2w", "2026-12-31" (end of that day) or "2026-12-31 18:00", in local time. */
function parseExpiry(text: string): number {
  const rel = text.trim().match(/^(\d+)\s*(m|min|h|d|w)$/i);
  if (rel) {
    const unit = { m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[rel[2].toLowerCase() as "m"];
    return Date.now() + Number(rel[1]) * unit;
  }
  const abs = text.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (abs) {
    const [, y, mo, d, h, mi] = abs;
    const date = h === undefined
      ? new Date(Number(y), Number(mo) - 1, Number(d), 23, 59, 59, 999)
      : new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
    if (!Number.isNaN(date.getTime())) return date.getTime();
  }
  fail(`Can't read the expiry "${text}". Use e.g. 12h, 7d, 2w, 2026-12-31 or "2026-12-31 18:00".`);
}

/**
 * Split "<name words…> --flag value …" into the name and the flags.
 * "-flag" works like "--flag"; anything else starting with "-" is refused rather than
 * silently becoming part of the name.
 */
function parseArgs(args: string[], flags: string[]): { words: string; opts: Record<string, string> } {
  const words: string[] = [];
  const opts: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-{1,2}[a-z]/i.test(a)) {
      const name = a.replace(/^-+/, "").toLowerCase();
      if (!flags.includes(name)) fail(`Unknown option ${a}. Options here: ${flags.map((f) => `--${f}`).join(", ")}`);
      if (name === "all") {
        opts.all = "yes";
        continue;
      }
      const value = args[++i];
      if (value === undefined || /^-{1,2}[a-z]/i.test(value)) fail(`${a} needs a value`);
      opts[name] = value;
    } else words.push(a);
  }
  return { words: words.join(" ").trim(), opts };
}

const INVITE_USAGE = `Usage:
  npm run admin -- invite add <name> [--code <code>] [--expires <when>] [--uses <n>]
  npm run admin -- invite list
  npm run admin -- invite revoke <name or id>
  npm run admin -- invite revoke --all`;

async function invite(args: string[]): Promise<void> {
  const [sub, ...rest] = args;
  if (!["add", "list", "ls", "revoke", "rm", undefined].includes(sub)) fail(INVITE_USAGE);
  await requireUpToDateSite();

  if (sub === "add") {
    const { words: label, opts } = parseArgs(rest, ["code", "expires", "uses"]);
    if (!label) fail(INVITE_USAGE);
    const body: Record<string, unknown> = { label };
    if (opts.code) body.code = opts.code;
    if (opts.expires) {
      body.expires = parseExpiry(opts.expires);
      if ((body.expires as number) <= Date.now()) fail("The expiry must be in the future.");
    }
    if (opts.uses) {
      const n = Number(opts.uses);
      if (!Number.isInteger(n) || n < 1) fail("--uses must be a whole number, 1 or more.");
      body.maxUses = n;
    }
    const res = await call("POST", "/api/admin/invites", body);
    if (!res.ok) fail(`Couldn't create the invite: ${(await res.json().catch(() => ({}))).error ?? res.status}`);
    const inv = (await res.json()) as { id: string; label: string; code?: string; link: string; expires?: number | null; maxUses?: number | null };
    if (!inv.code) {
      // an older site ignored the options: undo, so no unexpected invite is left behind
      await call("DELETE", `/api/admin/invites/${encodeURIComponent(inv.id)}`);
      fail(`The site runs an older version than this tool. Run "npm run deploy", then try again. (The invite it made was removed.)`);
    }
    console.log(`✓ invite "${inv.label}" (${inv.id}). Shown only once, note it down:\n`);
    console.log(`  code:     ${inv.code}`);
    console.log(`  link:     ${inv.link}`);
    console.log(`  expires:  ${inv.expires ? fmt(inv.expires) : "never"}`);
    console.log(`  uses:     ${inv.maxUses ? `${inv.maxUses} browser${inv.maxUses === 1 ? "" : "s"}` : "unlimited"}\n`);
    console.log("Type the code on the private page, or open the link. The browser then remembers it.");
    return;
  }

  if (sub === "list" || sub === "ls" || sub === undefined) {
    const res = await call("GET", "/api/admin/invites");
    if (!res.ok) fail(`List failed (${res.status})`);
    const invites = (await res.json()) as Invite[];
    if (invites.length === 0) return console.log("No invites. Create one with: npm run admin -- invite add <name>");
    const now = Date.now();
    const rows = invites.map((i) => [
      i.id,
      i.label,
      i.maxUses ? `${i.uses}/${i.maxUses}${i.uses >= i.maxUses ? " (used up)" : ""}` : String(i.uses),
      i.expires ? `${fmt(i.expires)}${i.expires <= now ? " (expired)" : ""}` : "never",
      i.lastUsed ? ago(i.lastUsed) : "never",
    ]);
    const head = ["ID", "NAME", "USES", "EXPIRES", "LAST USED"];
    const widths = head.map((h, k) => Math.max(h.length, ...rows.map((r) => r[k].length)));
    const line = (cols: string[]) => cols.map((c, k) => c.padEnd(widths[k])).join("  ");
    console.log(line(head));
    for (const r of rows) console.log(line(r));
    return;
  }

  // revoke
  const { words: which, opts } = parseArgs(rest, ["all"]);
  if (opts.all) {
    if (which) fail("Use either a name or --all, not both.");
    const list = (await (await call("GET", "/api/admin/invites")).json()) as Invite[];
    if (list.length === 0) return console.log("No invites.");
    const answer = await ask(`Revoke ALL ${list.length} invite${list.length === 1 ? "" : "s"}? Everyone who got in with one loses access. Type "revoke" to confirm: `);
    if (answer !== "revoke") return console.log("Cancelled.");
    const res = await call("DELETE", "/api/admin/invites");
    if (!res.ok) fail(`Revoke failed (${res.status})`);
    const { revoked } = (await res.json()) as { revoked: number };
    return console.log(`✓ revoked ${revoked} invite${revoked === 1 ? "" : "s"}`);
  }
  if (!which) fail(INVITE_USAGE);
  const res = await call("DELETE", `/api/admin/invites/${encodeURIComponent(which)}`);
  if (res.status === 204) return console.log(`✓ revoked "${which}" (and the access it gave)`);
  fail(res.status === 404 ? `No invite named or with id "${which}"` : `Revoke failed (${res.status})`);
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
    case "invite":
    case "invites":
      return invite(args);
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
  npm run admin -- wipe                 delete every room
  npm run admin -- invite add <name> [--code <code>] [--expires <when>] [--uses <n>]
                                        invite code for the private editor
                                        <when>: 12h, 7d, 2w, 2026-12-31 or "2026-12-31 18:00" (local time)
  npm run admin -- invite list          list invites
  npm run admin -- invite revoke <name> revoke an invite
  npm run admin -- invite revoke --all  revoke every invite`);
  }
}

await main();
