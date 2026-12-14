import { test } from "node:test";
import assert from "node:assert/strict";
import type { BingoDef } from "../src/types.ts";
import { bingoId, decodeDef, encodeDef } from "../src/share.ts";
import { parseBingo } from "../src/bingofile.ts";

const def: BingoDef = {
  v: 1,
  title: "Fête de Noël 🎄",
  size: 4,
  free: false,
  categories: [{ name: "A", percent: 100, items: ["Un", "Deux x2", "“Trois”"] }],
  random: { on: true, percent: 30, min: 2, max: 5 },
  fill: true,
  accent: "#c92a2a",
  font: "Nunito",
  theme: "winter",
};

test("share links round-trip (compressed, URL-safe)", async () => {
  const payload = await encodeDef(def);
  assert.match(payload, /^z[A-Za-z0-9_-]+$/);
  assert.deepEqual(await decodeDef(payload), def);
});

test("broken share links are rejected", async () => {
  await assert.rejects(decodeDef("zAAAA"));
  await assert.rejects(decodeDef("qabc"));
});

test("bingoId is stable and differs between payloads", () => {
  assert.equal(bingoId("zabc"), bingoId("zabc"));
  assert.notEqual(bingoId("zabc"), bingoId("zabd"));
});

test("saved files import back unchanged", () => {
  assert.deepEqual(parseBingo(JSON.stringify(def)), def);
});

test("imported files are cleaned", () => {
  const messy = {
    v: 1,
    title: 42,
    size: 99,
    categories: [{ name: "A", percent: -5, items: ["ok", 3, null], active: false }],
    random: { on: true, percent: 500, min: 0, max: 1000 },
    accent: "red; background: url(x)",
    fill: "yes",
  };
  const d = parseBingo(JSON.stringify(messy));
  assert.equal(d.title, "");
  assert.equal(d.size, 7);
  assert.deepEqual(d.categories, [{ name: "A", percent: 0, items: ["ok"], active: false }]);
  assert.deepEqual(d.random, { on: true, percent: 100, min: 1, max: 99 });
  assert.equal(d.accent, undefined);
  assert.equal(d.fill, undefined);
});

test("non-bingo files are refused with a readable message", () => {
  assert.throws(() => parseBingo("not json"), /valid JSON/);
  assert.throws(() => parseBingo('{"hello":1}'), /isn't a bingo/);
});

test("files from before themes: snow becomes the winter theme", () => {
  const old = { ...def, theme: undefined, snow: true };
  const d = parseBingo(JSON.stringify(old));
  assert.equal(d.theme, "winter");
  assert.equal(d.snow, undefined);
  assert.equal(parseBingo(JSON.stringify({ ...def, theme: "lava" })).theme, undefined);
});
