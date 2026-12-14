import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the real Worker + Durable Objects locally with `wrangler dev`, on a random
// port and a throwaway state directory. Rooms expire after 3 seconds here
// (instead of 3 days) so expiry can be tested.

let proc: ChildProcess;
let base = ""; // the room domain
let appBase = ""; // the editor domain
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
  proc = spawn(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "dev", "--port", String(port), "--ip", "127.0.0.1",
      "--persist-to", state, "--var", "ROOM_TTL_SECONDS:3", "--var", `ADMIN_TOKEN:${ADMIN}`,
      // two domains: localhost = the editor's, 127.0.0.1 = the rooms'
      "--var", `APP_ORIGIN:http://localhost:${port}`, "--var", `ROOM_ORIGIN:http://127.0.0.1:${port}`,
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
});

after(() => {
  proc.kill();
  rmSync(state, { recursive: true, force: true });
});

const api = (method: string, path: string, body?: unknown) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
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
  // editor domain: the site
  const home = await get(`${appBase}/`);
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
