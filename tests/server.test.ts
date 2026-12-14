import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Starts the real server on a random port with a throwaway database.

let proc: ChildProcess;
let base = "";
const dir = mkdtempSync(join(tmpdir(), "bingo-test-"));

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
  const port = 20000 + Math.floor(Math.random() * 20000);
  proc = spawn(
    process.execPath,
    ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", "server/index.ts"],
    { env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", DB_PATH: join(dir, "t.db"), STATIC_DIR: dir }, stdio: ["ignore", "pipe", "inherit"] },
  );
  await new Promise<void>((resolve, reject) => {
    proc.stdout!.on("data", (d) => String(d).includes("bingo server") && resolve());
    proc.on("exit", (code) => reject(new Error(`server exited with ${code}`)));
  });
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  proc.kill();
  rmSync(dir, { recursive: true, force: true });
});

const api = (method: string, path: string, body?: unknown) =>
  fetch(base + path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });

/** Collect SSE events for a while. */
async function listen(path: string, ms: number, during?: () => Promise<void>) {
  const ctrl = new AbortController();
  const res = await fetch(base + path, { signal: ctrl.signal });
  const events: { event: string; data: any }[] = [];
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = block.match(/^event: (.*)$/m)?.[1];
          const data = block.match(/^data: (.*)$/m)?.[1];
          if (ev && data) events.push({ event: ev, data: JSON.parse(data) });
        }
      }
    } catch {
      /* aborted */
    }
  })();
  await new Promise((r) => setTimeout(r, 100));
  await during?.();
  await new Promise((r) => setTimeout(r, ms));
  ctrl.abort();
  await pump;
  return events;
}

test("create → fetch → join → update → live events", async () => {
  const created = await api("POST", "/api/bingos", { def });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.match(id, /^[a-z0-9]{6}$/);

  const got = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.equal(got.def.title, "Room test"); // trimmed
  assert.deepEqual(got.def.categories, [{ name: "A", percent: 100, items: ["a", "b", "c", "d", "e", "f", "g", "h"] }]); // cleaned, inactive dropped
  assert.deepEqual(got.players, []);

  const short = await api("GET", `/b/${id}`);
  assert.equal(short.status, 302);
  assert.equal(short.headers.get("location"), `/#b=${id}`);

  const alice = await (await api("POST", `/api/bingos/${id}/players`, { name: "  Alice   Smith " })).json();
  assert.equal(alice.name, "Alice Smith");
  const bob = await (await api("POST", `/api/bingos/${id}/players`, { name: "Bob" })).json();

  const hits = [1, 1, 1, 0, 1, 0, 0, 0, 0];
  const events = await listen(`/api/bingos/${id}/events?player=${bob.playerId}`, 200, async () => {
    const r = await api("PUT", `/api/bingos/${id}/players/${alice.playerId}`, { token: alice.token, seed: 123, hits });
    assert.equal(r.status, 204);
  });

  const snapshot = events.find((e) => e.event === "snapshot")!.data.players;
  assert.equal(snapshot.length, 2);
  assert.ok(snapshot.every((p: any) => !("token" in p)), "tokens never leak");
  assert.ok(snapshot.find((p: any) => p.id === bob.playerId).online);
  const update = events.find((e) => e.event === "player")!.data;
  assert.equal(update.id, alice.playerId);
  assert.equal(update.seed, 123);
  assert.deepEqual(update.hits, hits);

  const after = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.deepEqual(after.players.find((p: any) => p.id === alice.playerId).hits, hits);
  assert.equal(after.players.find((p: any) => p.id === bob.playerId).online, false); // Bob's stream closed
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
  assert.equal((await api("POST", "/api/bingos", "x".repeat(300 * 1024))).status, 413);
});

test("static files are served without path traversal", async () => {
  assert.equal((await fetch(base + "/../../etc/passwd")).status, 404);
  assert.equal((await fetch(base + "/%2e%2e/%2e%2e/etc/passwd")).status, 404);
});

test("leaving, removing players and ending the room", async () => {
  const created = await (await api("POST", "/api/bingos", { def })).json();
  const { id, hostToken } = created;
  assert.equal(typeof hostToken, "string");
  const join = async (name: string) => (await api("POST", `/api/bingos/${id}/players`, { name })).json();
  const ann = await join("Ann");
  const ben = await join("Ben");
  const cat = await join("Cat");
  const del = (pid: string, body: unknown) => api("DELETE", `/api/bingos/${id}/players/${pid}`, body);

  // nobody else can remove you
  assert.equal((await del(ann.playerId, { token: ben.token })).status, 403);
  assert.equal((await del(ann.playerId, { hostToken: "nope" })).status, 403);

  const events = await listen(`/api/bingos/${id}/events?player=${cat.playerId}`, 200, async () => {
    assert.equal((await del(ann.playerId, { token: ann.token })).status, 204); // Ann leaves
    assert.equal((await del(ben.playerId, { hostToken })).status, 204); // host removes Ben
  });
  const left = events.filter((e) => e.event === "left").map((e) => e.data);
  assert.deepEqual(left, [
    { id: ann.playerId, by: "self" },
    { id: ben.playerId, by: "host" },
  ]);
  const after = await (await api("GET", `/api/bingos/${id}`)).json();
  assert.deepEqual(after.players.map((p: any) => p.name), ["Cat"]);
  assert.equal((await del(ann.playerId, { token: ann.token })).status, 404);
  // a removed player can't push anymore
  const put = await api("PUT", `/api/bingos/${id}/players/${ben.playerId}`, { token: ben.token, seed: 1, hits: Array(9).fill(0) });
  assert.equal(put.status, 404);

  // only the host can end the room
  assert.equal((await api("DELETE", `/api/bingos/${id}`, { hostToken: "nope" })).status, 403);
  const ended = await listen(`/api/bingos/${id}/events?player=${cat.playerId}`, 200, async () => {
    assert.equal((await api("DELETE", `/api/bingos/${id}`, { hostToken })).status, 204);
  });
  assert.ok(ended.some((e) => e.event === "ended"));
  assert.equal((await api("GET", `/api/bingos/${id}`)).status, 404);
  assert.equal((await api("GET", `/b/${id}`)).status, 302); // short link still redirects; the page then says it's gone
});
