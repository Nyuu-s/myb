import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import ts from "typescript";

// Runs the real Worker + Durable Objects locally with `wrangler dev`, on a random
// port and a throwaway state directory. Rooms expire after 3 seconds here
// (instead of 3 days) so expiry can be tested.

let proc: ChildProcess;
let base = ""; // the room domain
let appBase = ""; // the editor domain
let INVITE = "";
const state = mkdtempSync(join(tmpdir(), "bingo-wrangler-"));
const ADMIN = "test-admin-token-0123456789abcdef";

const def = {
  v: 1,
  title: "  Room test  ",
  size: 3,
  free: true,
  categories: [
    { name: "A", percent: 100, items: ["a", "b", "c", "d", "e", "f", "g", "h", "", "a"] },
    { name: "Off", percent: 50, items: [], active: false },
  ],
};

before(async () => {
  if (!existsSync("dist/index.html")) {
    mkdirSync("dist", { recursive: true }); // wrangler needs the assets folder
    writeFileSync("dist/index.html", "<!doctype html><title>test</title>");
  }
  const port = 20000 + Math.floor(Math.random() * 20000);

  // Run on a copy of wrangler.jsonc without "routes": with routes, wrangler dev makes every
  // request look like it came to the production domain, and these tests need two local ones.
  const { config, error } = ts.parseConfigFileTextToJson("wrangler.jsonc", readFileSync("wrangler.jsonc", "utf8"));
  if (error) throw new Error("can't read wrangler.jsonc");
  delete config.routes;
  config.main = resolve(config.main);
  config.assets.directory = resolve(config.assets.directory);
  const configFile = join(state, "wrangler.json");
  writeFileSync(configFile, JSON.stringify(config));

  proc = spawn(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "dev", "-c", configFile, "--port", String(port), "--ip", "127.0.0.1",
      "--persist-to", state, "--var", "ROOM_TTL_SECONDS:3", "--var", `ADMIN_TOKEN:${ADMIN}`,
      // two domains: localhost = the editor's, 127.0.0.1 = the rooms'
      "--var", `APP_ORIGIN:http://localhost:${port}`, "--var", `ROOM_ORIGIN:http://127.0.0.1:${port}`,
      "--var", "PRIVATE_EDITOR:true",
      "--show-interactive-dev-session=false"],
    { env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  await new Promise<void>((resolve, reject) => {
    const onData = (d: Buffer) => {
      log += d;
      if (log.includes("Ready on")) resolve();
    };
    proc.stdout!.on("data", onData);
    proc.stderr!.on("data", onData);
    proc.on("exit", (code) => reject(new Error(`wrangler exited with ${code}\n${log}`)));
    setTimeout(() => reject(new Error(`wrangler didn't start\n${log}`)), 60_000);
  });
  base = `http://127.0.0.1:${port}`;
  appBase = `http://localhost:${port}`;

  // the editor is private in these tests: get an invite for the requests below
  const res = await fetch(`${base}/api/admin/invites`, {
    method: "POST",
    headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" },
    body: JSON.stringify({ label: "tests" }),
  });
  INVITE = new URL(((await res.json()) as { link: string }).link).searchParams.get("invite")!;
});

after(() => {
  proc.kill();
  rmSync(state, { recursive: true, force: true });
});

const api = (method: string, path: string, body?: unknown) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", cookie: `myb_invite=${INVITE}` },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });

/** Open a room's WebSocket, collect messages while `during` runs. */
async function listen(path: string, ms: number, during?: () => Promise<void>) {
  const ws = new WebSocket(base.replace("http", "ws") + path);
  const events: any[] = [];
  ws.addEventListener("message", (e) => e.data !== "pong" && events.push(JSON.parse(String(e.data))));
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  await new Promise((r) => setTimeout(r, 150));
  await during?.();
  await new Promise((r) => setTimeout(r, ms));
  ws.close();
  return events;
}

test("create → fetch → join → update → live events", async () => {
  const created = await api("POST", "/api/bingos", { def });
  assert.equal(created.status, 201);
  const { id, hostToken, url } = await created.json();
  assert.match(id, /^[a-z0-9]{6}$/);
  assert.equal(url, `${base}/${id}`); // links point to the room domain
  assert.equal(typeof hostToken, "string");

  const got = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.equal(got.def.title, "Room test"); // trimmed
  assert.deepEqual(got.def.categories, [{ name: "A", percent: 100, items: ["a", "b", "c", "d", "e", "f", "g", "h"] }]); // cleaned, inactive dropped
  assert.deepEqual(got.players, []);

  const short = await api("GET", `/b/${id}`);
  assert.equal(short.status, 302);
  assert.equal(short.headers.get("location"), `${base}/${id}`);

  const alice = await (await api("POST", `/api/bingos/${id}/players`, { name: "  Alice   Smith " })).json();
  assert.equal(alice.name, "Alice Smith");
  const bob = await (await api("POST", `/api/bingos/${id}/players`, { name: "Bob" })).json();

  const hits = [1, 1, 1, 0, 1, 0, 0, 0, 0];
  const events = await listen(`/api/bingos/${id}/events?player=${bob.playerId}`, 300, async () => {
    const r = await api("PUT", `/api/bingos/${id}/players/${alice.playerId}`, { token: alice.token, seed: 123, hits });
    assert.equal(r.status, 204);
  });

  const snapshot = events.find((e) => e.type === "snapshot").players;
  assert.equal(snapshot.length, 2);
  assert.ok(snapshot.every((p: any) => !("token" in p)), "tokens never leak");
  assert.ok(snapshot.find((p: any) => p.id === bob.playerId).online);
  const update = events.find((e) => e.type === "player").player;
  assert.equal(update.id, alice.playerId);
  assert.equal(update.seed, 123);
  assert.deepEqual(update.hits, hits);

  await new Promise((r) => setTimeout(r, 200));
  const after = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.deepEqual(after.players.find((p: any) => p.id === alice.playerId).hits, hits);
  assert.equal(after.players.find((p: any) => p.id === bob.playerId).online, false); // Bob's socket closed
});

test("rejects invalid input", async () => {
  assert.equal((await api("POST", "/api/bingos", { def: { v: 1 } })).status, 400);
  const short = { ...def, categories: [{ name: "A", percent: 100, items: ["only"] }] };
  const r = await api("POST", "/api/bingos", { def: short });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /needs 8/);
  assert.equal((await api("GET", "/api/bingos/zzzzzz")).status, 404);

  const { id } = await (await api("POST", "/api/bingos", { def })).json();
  assert.equal((await api("POST", `/api/bingos/${id}/players`, { name: "   " })).status, 400);
  const p = await (await api("POST", `/api/bingos/${id}/players`, { name: "Eve" })).json();
  const put = (body: unknown) => api("PUT", `/api/bingos/${id}/players/${p.playerId}`, body);
  assert.equal((await put({ token: "nope", seed: 1, hits: Array(9).fill(0) })).status, 403);
  assert.equal((await put({ token: p.token, seed: -1, hits: Array(9).fill(0) })).status, 400);
  assert.equal((await put({ token: p.token, seed: 1, hits: Array(8).fill(0) })).status, 400);
  assert.equal((await put({ token: p.token, seed: 1, hits: Array(9).fill(100) })).status, 400);
  assert.equal((await api("POST", "/api/bingos", { def: "x".repeat(300 * 1024) })).status, 413);
});

test("rooms keep cell counts and jokers", async () => {
  const jdef = {
    v: 1, title: "Jokers", size: 3, free: true, mode: "count", jokers: { on: true, min: 1, max: 3 },
    categories: [{ name: "A", percent: 0, count: 8, color: "#123456", items: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] }],
  };
  // own address, so these two rooms don't count against the other tests' creation limit
  const post = (body: unknown) =>
    fetch(base + "/api/bingos", { method: "POST", headers: { "content-type": "application/json", cookie: `myb_invite=${INVITE}`, "cf-connecting-ip": "203.0.113.40" }, body: JSON.stringify(body) });
  const created = await post({ def: jdef });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const got = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.equal(got.def.mode, "count");
  assert.equal(got.def.categories[0].count, 8);
  assert.deepEqual(got.def.jokers, { on: true, min: 1, max: 3 });
  assert.equal(got.def.categories[0].color, "#123456");
  // random jokers replace sentences: 4 sentences for an 8-cell grid is refused
  const strict = await post({ def: { ...jdef, categories: [{ ...jdef.categories[0], count: 4 }] } });
  assert.equal(strict.status, 400);
});

test("per-player categories: join links and host changes", async () => {
  const call = (method: string, path: string, body?: unknown) =>
    fetch(base + path, {
      method,
      headers: { "content-type": "application/json", cookie: `myb_invite=${INVITE}`, "cf-connecting-ip": "203.0.113.41" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const cdef = {
    v: 1, title: "Cats", size: 3, free: true, mode: "count",
    categories: [
      { name: "A", percent: 0, items: ["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8"] },
      { name: "B", percent: 0, items: ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8"] },
    ],
  };
  // strict and both categories → 16 sentences for 8 cells is refused; jokers on (auto) scales it
  const created = await call("POST", "/api/bingos", { def: { ...cdef, jokers: { on: true } } });
  assert.equal(created.status, 201);
  const { id, hostToken } = await created.json();

  const alice = await (await call("POST", `/api/bingos/${id}/players`, { name: "Alice", cats: [1] })).json();
  const bob = await (await call("POST", `/api/bingos/${id}/players`, { name: "Bob" })).json();
  let players = (await (await call("GET", `/api/bingos/${id}`)).json()).players;
  assert.deepEqual(players.find((p: any) => p.id === alice.playerId).cats, [1]);
  assert.equal(players.find((p: any) => p.id === bob.playerId).cats, null);
  assert.equal((await call("POST", `/api/bingos/${id}/players`, { name: "Eve", cats: "0" })).status, 400);

  // Bob plays a bit, then the host gives him category A: his taps are cleared
  await call("PUT", `/api/bingos/${id}/players/${bob.playerId}`, { token: bob.token, seed: 7, hits: [1, 0, 0, 0, 1, 0, 0, 0, 0] });
  assert.equal((await call("PATCH", `/api/bingos/${id}/players/${bob.playerId}`, { hostToken: "nope", cats: [0] })).status, 403);
  assert.equal((await call("PATCH", `/api/bingos/${id}/players/${bob.playerId}`, { token: bob.token, cats: [0] })).status, 403);
  const events = await listen(`/api/bingos/${id}/events`, 600, async () => {
    assert.equal((await call("PATCH", `/api/bingos/${id}/players/${bob.playerId}`, { hostToken, cats: [0] })).status, 204);
  });
  const update = events.find((e) => e.type === "player" && e.player.id === bob.playerId);
  assert.deepEqual(update.player.cats, [0]);
  assert.equal(update.player.hits, null);
  assert.equal(update.player.seed, 7);
  // the host gives Bob a random jokers range; bad jokers are refused
  assert.equal((await call("PATCH", `/api/bingos/${id}/players/${bob.playerId}`, { hostToken, cats: [0], jokers: { on: true, min: 1, max: 2 } })).status, 204);
  players = (await (await call("GET", `/api/bingos/${id}`)).json()).players;
  assert.deepEqual(players.find((p: any) => p.id === bob.playerId).jokers, { on: true, min: 1, max: 2 });
  assert.equal((await call("PATCH", `/api/bingos/${id}/players/${bob.playerId}`, { hostToken, jokers: { on: "yes" } })).status, 400);
  // back to all categories
  assert.equal((await call("PATCH", `/api/bingos/${id}/players/${bob.playerId}`, { hostToken, cats: null })).status, 204);
  players = (await (await call("GET", `/api/bingos/${id}`)).json()).players;
  assert.equal(players.find((p: any) => p.id === bob.playerId).cats, null);
  assert.equal(players.find((p: any) => p.id === bob.playerId).jokers, null);
});

test("leaving, removing players and ending the room", async () => {
  const { id, hostToken } = await (await api("POST", "/api/bingos", { def })).json();
  const join = async (name: string) => (await api("POST", `/api/bingos/${id}/players`, { name })).json();
  const ann = await join("Ann");
  const ben = await join("Ben");
  const cat = await join("Cat");
  const del = (pid: string, body: unknown) => api("DELETE", `/api/bingos/${id}/players/${pid}`, body);

  assert.equal((await del(ann.playerId, { token: ben.token })).status, 403);
  assert.equal((await del(ann.playerId, { hostToken: "nope" })).status, 403);

  const events = await listen(`/api/bingos/${id}/events?player=${cat.playerId}`, 300, async () => {
    assert.equal((await del(ann.playerId, { token: ann.token })).status, 204);
    assert.equal((await del(ben.playerId, { hostToken })).status, 204);
  });
  assert.deepEqual(
    events.filter((e) => e.type === "left").map(({ id, by }) => ({ id, by })),
    [{ id: ann.playerId, by: "self" }, { id: ben.playerId, by: "host" }],
  );
  const after = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.deepEqual(after.players.map((p: any) => p.name), ["Cat"]);
  const put = await api("PUT", `/api/bingos/${id}/players/${ben.playerId}`, { token: ben.token, seed: 1, hits: Array(9).fill(0) });
  assert.equal(put.status, 404);

  assert.equal((await api("DELETE", `/api/bingos/${id}`, { hostToken: "nope" })).status, 403);
  const ended = await listen(`/api/bingos/${id}/events?player=${cat.playerId}`, 300, async () => {
    assert.equal((await api("DELETE", `/api/bingos/${id}`, { hostToken })).status, 204);
  });
  assert.ok(ended.some((e) => e.type === "ended"));
  assert.equal((await api("GET", `/api/bingos/${id}`)).status, 404);
});

test("rooms expire after the TTL without activity", async () => {
  const { id } = await (await api("POST", "/api/bingos", { def })).json();
  const p = await (await api("POST", `/api/bingos/${id}/players`, { name: "Zed" })).json();
  // activity pushes the expiry back
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal((await api("PUT", `/api/bingos/${id}/players/${p.playerId}`, { token: p.token, seed: 1, hits: Array(9).fill(0) })).status, 204);
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal((await api("GET", `/api/bingos/${id}`)).status, 200, "still alive: last change was 2 s ago");
  // then nothing for longer than the TTL: an open socket is told the room ended
  const events = await listen(`/api/bingos/${id}/events?player=${p.playerId}`, 4500);
  assert.ok(events.some((e) => e.type === "ended"));
  assert.equal((await api("GET", `/api/bingos/${id}`)).status, 404);
});

test("admin: list and delete rooms (token required)", async () => {
  const adminApi = (method: string, path: string, token = ADMIN) =>
    fetch(base + path, { method, headers: { authorization: `Bearer ${token}` } });
  assert.equal((await adminApi("GET", "/api/admin/rooms", "wrong-token-0123456789abcdef00")).status, 401);
  assert.equal((await fetch(base + "/api/admin/rooms")).status, 401);

  const { id, hostToken } = await (await api("POST", "/api/bingos", { def: { ...def, title: "Admin me" } })).json();
  await api("POST", `/api/bingos/${id}/players`, { name: "Pat" });
  const listed = (await (await adminApi("GET", "/api/admin/rooms")).json()) as any[];
  const mine = listed.find((r) => r.id === id);
  assert.equal(mine.title, "Admin me");
  assert.equal(mine.players, 1);

  // the CLI talks to the same API
  const out = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "scripts/admin.ts", "list"], {
    env: { ...process.env, BINGO_URL: base, BINGO_ADMIN_TOKEN: ADMIN },
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, new RegExp(`${id}\\s+Admin me\\s+1`));

  // admin delete ends the room for connected players
  const events = await listen(`/api/bingos/${id}/events`, 300, async () => {
    assert.equal((await adminApi("DELETE", `/api/admin/rooms/${id}`)).status, 204);
  });
  assert.ok(events.some((e) => e.type === "ended"));
  assert.equal((await api("GET", `/api/bingos/${id}`)).status, 404);
  assert.equal((await adminApi("DELETE", `/api/admin/rooms/${id}`)).status, 404);
  assert.ok(!((await (await adminApi("GET", "/api/admin/rooms")).json()) as any[]).some((r) => r.id === id));

  // a room ended by its host leaves the list too
  const other = await (await api("POST", "/api/bingos", { def })).json();
  assert.equal((await api("DELETE", `/api/bingos/${other.id}`, { hostToken: other.hostToken })).status, 204);
  assert.ok(!((await (await adminApi("GET", "/api/admin/rooms")).json()) as any[]).some((r) => r.id === other.id));
  void hostToken;
});

test("private editor: invites, cookie, public rooms and offline links", async () => {
  // another visitor IP, so earlier tests don't eat this one's rate limit
  const ip = { "cf-connecting-ip": "203.0.113.7" };
  const get = (u: string, cookie = "") => fetch(u, { redirect: "manual", headers: { ...ip, ...(cookie ? { cookie } : {}) } });
  // no invite: the private page, and no room creation
  const locked = await get(`${appBase}/`);
  assert.equal(locked.status, 403);
  const lockedHtml = await locked.text();
  assert.match(lockedHtml, /This page is private/);
  assert.match(lockedHtml, /<form method="get" action="\/">[\s\S]*name="invite"/, "a box to type the code");
  const noInvite = await fetch(`${base}/api/bingos`, { method: "POST", headers: ip, body: JSON.stringify({ def }) });
  assert.equal(noInvite.status, 403);

  // a wrong code: the page says so and shows the box again
  const wrong = await (await get(`${appBase}/?invite=nope`)).text();
  assert.match(wrong, /isn't valid/);
  assert.match(wrong, /name="invite"/);

  // the CLI creates an invite link; opening it stores a cookie and cleans the URL
  const env = { ...process.env, BINGO_URL: base, BINGO_ADMIN_TOKEN: ADMIN };
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "scripts/admin.ts", ...args], { env, encoding: "utf8" });
  const add = cli("invite", "add", "Alice");
  assert.equal(add.status, 0, add.stderr);
  const link = add.stdout.match(/https?:\/\/\S+\?invite=\S+/)![0];
  assert.ok(link.startsWith(appBase), "invite links point to the editor domain");
  const code = add.stdout.match(/code:\s+(\S+)/)![1];
  assert.match(code, /^[a-z2-9]{4}-[a-z2-9]{4}$/, "short readable code");
  // typed sloppily (capitals, spaces instead of the dash): still accepted
  const typed = await get(`${appBase}/?invite=${encodeURIComponent(" " + code.toUpperCase().replace("-", " ") + " ")}`);
  assert.equal(typed.status, 302);
  const open = await get(link);
  assert.equal(open.status, 302);
  assert.equal(open.headers.get("location"), "/");
  const setCookie = open.headers.get("set-cookie")!;
  assert.match(setCookie, /myb_invite=.+; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Lax/);
  const cookie = setCookie.split(";")[0];
  assert.equal((await get(`${appBase}/`, cookie)).status, 200);
  assert.equal((await fetch(`${base}/api/bingos`, { method: "POST", headers: { ...ip, cookie }, body: JSON.stringify({ def }) })).status, 201);

  // listed, then revoked: locked again
  const list = cli("invite", "list");
  assert.match(list.stdout, /Alice/);
  assert.equal(cli("invite", "revoke", "Alice").status, 0);
  assert.equal((await get(`${appBase}/`, cookie)).status, 403);
  assert.equal((await fetch(`${base}/api/bingos`, { method: "POST", headers: { ...ip, cookie }, body: JSON.stringify({ def }) })).status, 403);
  assert.notEqual(cli("invite", "revoke", "Alice").status, 0, "already gone");

  // your own code: case, spaces and dashes don't matter; too short or duplicate refused
  assert.equal(cli("invite", "add", "Friends", "--code", "Noel 2026 party").status, 0);
  assert.equal((await get(`${appBase}/?invite=noel-2026-PARTY`)).status, 302);
  assert.notEqual(cli("invite", "add", "Short", "--code", "abc").status, 0);
  assert.notEqual(cli("invite", "add", "Again", "--code", "noel2026party").status, 0);

  // guessing codes is rate limited per IP
  let slowed = false;
  for (let i = 0; i < 15 && !slowed; i++) {
    const r = await fetch(`${appBase}/?invite=guess${i}xyz`, { redirect: "manual", headers: { "cf-connecting-ip": "203.0.113.99" } });
    slowed = r.status === 429;
  }
  assert.ok(slowed, "expected 429 after repeated wrong codes");

  // still public: rooms and offline links
  const created = await fetch(`${base}/api/bingos`, { method: "POST", headers: { ...ip, cookie: `myb_invite=${INVITE}` }, body: JSON.stringify({ def }) });
  const { id } = await created.json();
  assert.equal((await get(`${base}/${id}`)).status, 200);
  assert.equal((await get(`${appBase}/play`)).status, 200);
});

test("invites: limited uses, expiry, revoke --all, and the CLI refuses an older site", async () => {
  const ip = { "cf-connecting-ip": "203.0.113.50" };
  const get = (u: string, cookie = "") => fetch(u, { redirect: "manual", headers: { ...ip, ...(cookie ? { cookie } : {}) } });
  const redeem = async (code: string) => {
    const r = await get(`${appBase}/?invite=${encodeURIComponent(code)}`);
    return { status: r.status, cookie: (r.headers.get("set-cookie") ?? "").split(";")[0], text: r.status === 302 ? "" : await r.text() };
  };
  const env = { ...process.env, BINGO_URL: base, BINGO_ADMIN_TOKEN: ADMIN };
  const cli = (args: string[], input = "") =>
    spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "scripts/admin.ts", ...args], { env, input, encoding: "utf8" });

  // --uses 2: two browsers get in, the third is refused, the first two keep access
  const two = cli(["invite", "add", "Two", "--code", "two-browsers-only", "--uses", "2"]);
  assert.equal(two.status, 0, two.stderr);
  assert.match(two.stdout, /uses:\s+2 browsers/);
  const a = await redeem("two-browsers-only");
  const b = await redeem("TWO BROWSERS ONLY");
  assert.equal(a.status, 302);
  assert.equal(b.status, 302);
  assert.match(a.cookie, /^myb_invite=g:/, "each browser gets its own access token");
  const c = await redeem("two-browsers-only");
  assert.equal(c.status, 403);
  assert.match(c.text, /as many times as allowed/);
  assert.equal((await get(`${appBase}/`, a.cookie)).status, 200);
  assert.equal((await get(`${appBase}/`, b.cookie)).status, 200);
  assert.match(cli(["invite", "list"]).stdout, /Two\s+2\/2 \(used up\)/);

  // "-uses" works like "--uses"; an unknown option is refused instead of joining the name
  const dash = cli(["invite", "add", "Dash", "--code", "single-dash-uses", "-uses", "1"]);
  assert.equal(dash.status, 0, dash.stderr);
  assert.match(dash.stdout, /invite "Dash"/);
  assert.match(dash.stdout, /uses:\s+1 browser\b/);
  const typo = cli(["invite", "add", "Typo", "--usse", "2"]);
  assert.notEqual(typo.status, 0);
  assert.match(typo.stderr, /Unknown option --usse/);
  assert.doesNotMatch(cli(["invite", "list"]).stdout, /Typo/, "nothing created on a typo");

  // expiry: the code and the access it gave both end
  const res = await fetch(`${base}/api/admin/invites`, {
    method: "POST",
    headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" },
    body: JSON.stringify({ label: "Soon", code: "expires-very-soon", expires: Date.now() + 2500 }),
  });
  assert.equal(res.status, 201);
  const soon = await redeem("expires-very-soon");
  assert.equal(soon.status, 302);
  assert.equal((await get(`${appBase}/`, soon.cookie)).status, 200);
  await new Promise((r) => setTimeout(r, 3000));
  assert.equal((await get(`${appBase}/`, soon.cookie)).status, 403);
  assert.match((await redeem("expires-very-soon")).text, /has expired/);

  // CLI expiry formats (local time) and a past date
  const week = cli(["invite", "add", "Week", "--expires", "7d"]);
  assert.equal(week.status, 0, week.stderr);
  assert.match(week.stdout, /expires:\s+\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  assert.equal(cli(["invite", "add", "Day", "--expires", "2099-12-31"]).status, 0);
  assert.match(cli(["invite", "list"]).stdout, /Day\s+0\s+2099-12-31 23:59/);
  assert.notEqual(cli(["invite", "add", "Past", "--expires", "2020-01-01"]).status, 0);
  assert.notEqual(cli(["invite", "add", "Bad", "--expires", "soonish"]).status, 0);

  // revoke --all (asks to type "revoke"): every code and every access ends
  assert.match(cli(["invite", "revoke", "--all"], "no\n").stdout, /Cancelled/);
  assert.equal((await get(`${appBase}/`, a.cookie)).status, 200);
  const all = cli(["invite", "revoke", "--all"], "revoke\n");
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /revoked \d+ invites/);
  assert.equal((await get(`${appBase}/`, a.cookie)).status, 403);
  assert.match(cli(["invite", "list"]).stdout, /No invites/);
  // put back the invite the other tests use
  await fetch(`${base}/api/admin/invites`, {
    method: "POST",
    headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" },
    body: JSON.stringify({ label: "tests", code: INVITE }),
  });

  // an older site (no /api/admin/version): the CLI stops before changing anything
  const seen: string[] = [];
  const old = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    res.writeHead(404, { "content-type": "application/json" }).end('{"error":"Not found"}');
  });
  await new Promise<void>((r) => old.listen(0, "127.0.0.1", r));
  const oldUrl = `http://127.0.0.1:${(old.address() as AddressInfo).port}`;
  const out = await new Promise<{ code: number | null; err: string }>((resolveRun) => {
    const child = spawn(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "scripts/admin.ts", "invite", "add", "X", "--code", "whatever-code"], {
      env: { ...process.env, BINGO_URL: oldUrl, BINGO_ADMIN_TOKEN: ADMIN },
    });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => resolveRun({ code, err }));
  });
  old.close();
  assert.notEqual(out.code, 0);
  assert.match(out.err, /older version than this tool.*npm run deploy/);
  assert.deepEqual(seen, ["GET /api/admin/version"], "nothing created on the old site");
});

test("creating rooms is rate limited per IP", async () => {
  let limited = false;
  for (let i = 0; i < 20 && !limited; i++) {
    const r = await api("POST", "/api/bingos", { def });
    if (r.status === 429) limited = true;
    else assert.equal(r.status, 201);
  }
  assert.ok(limited, "expected a 429 within 20 creations");
});

test("two domains: editor on one, rooms on the other", async () => {
  const get = (u: string) => fetch(u, { redirect: "manual" });
  // editor domain: the site (with an invite: the editor is private here)
  const home = await fetch(`${appBase}/`, { redirect: "manual", headers: { cookie: `myb_invite=${INVITE}` } });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<div id="app">|<title>/);
  // room domain front page -> editor
  const roomHome = await get(`${base}/`);
  assert.equal(roomHome.status, 302);
  assert.equal(roomHome.headers.get("location"), `${appBase}/`);
  // a room on the editor domain -> room domain
  const r1 = await get(`${appBase}/abcdef`);
  assert.equal(r1.status, 302);
  assert.equal(r1.headers.get("location"), `${base}/abcdef`);
  // a room on its domain: the app page; trailing slash removed
  const r2 = await get(`${base}/abcdef`);
  assert.equal(r2.status, 200);
  assert.match(r2.headers.get("content-type") ?? "", /text\/html/);
  assert.equal((await get(`${base}/abcdef/`)).headers.get("location"), "/abcdef");
  // the API answers on both domains
  assert.equal((await get(`${appBase}/api/bingos/zzzzzz`)).status, 404);
  assert.equal((await api("GET", "/api/nope")).status, 404);
});
