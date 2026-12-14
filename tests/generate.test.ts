import { test } from "node:test";
import assert from "node:assert/strict";
import type { BingoDef } from "../src/types.ts";
import {
  allocate,
  autoBalance,
  completedLines,
  generate,
  lines,
  parseItem,
  parseItems,
  playableCells,
  rng,
  validate,
} from "../src/generate.ts";

const items = (n: number, prefix = "s") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

function makeDef(over: Partial<BingoDef> = {}): BingoDef {
  return {
    v: 1,
    title: "Test",
    size: 5,
    free: true,
    categories: [
      { name: "A", percent: 50, items: items(20, "a") },
      { name: "B", percent: 50, items: items(20, "b") },
    ],
    ...over,
  };
}

test("rng is deterministic per seed and in [0, 1)", () => {
  const a = rng(42), b = rng(42), c = rng(43);
  const xs = Array.from({ length: 100 }, () => a());
  assert.deepEqual(xs, Array.from({ length: 100 }, () => b()));
  assert.notDeepEqual(xs.slice(0, 5), Array.from({ length: 5 }, () => c()));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test("allocate always sums to the total and follows the percentages", () => {
  assert.deepEqual(allocate([50, 30, 20], 24), [12, 7, 5]);
  assert.deepEqual(allocate([100], 9), [9]);
  assert.deepEqual(allocate([0, 100], 16), [0, 16]);
  for (let t = 0; t < 2000; t++) {
    const n = 1 + Math.floor(Math.random() * 6);
    const raw = Array.from({ length: n }, () => Math.random());
    const sum = raw.reduce((a, b) => a + b, 0);
    const total = 8 + Math.floor(Math.random() * 42);
    const counts = allocate(raw.map((x) => (x / sum) * 100), total);
    assert.equal(counts.reduce((a, b) => a + b, 0), total);
  }
});

test("playable cells account for the free centre on odd sizes only", () => {
  assert.equal(playableCells({ size: 5, free: true }), 24);
  assert.equal(playableCells({ size: 5, free: false }), 25);
  assert.equal(playableCells({ size: 4, free: true }), 16);
});

test("parseItem reads the xN / ×N suffix", () => {
  assert.deepEqual(parseItem("Someone sneezes x3"), { text: "Someone sneezes", count: 3 });
  assert.deepEqual(parseItem("Someone sneezes ×4"), { text: "Someone sneezes", count: 4 });
  assert.deepEqual(parseItem("  Plain sentence  "), { text: "Plain sentence", count: 1 });
  assert.deepEqual(parseItem("Box x0"), { text: "Box", count: 1 });
  assert.deepEqual(parseItem("Big x500"), { text: "Big", count: 99 });
  assert.deepEqual(parseItem("x3"), { text: "x3", count: 1 }); // no text before the suffix
});

test("parseItems drops blanks and duplicates (by text)", () => {
  assert.deepEqual(parseItems(["a", "", "  ", "b x2", "a", "b"]), [
    { text: "a", count: 1 },
    { text: "b", count: 2 },
  ]);
});

test("validate: percentages must total 100", () => {
  const v = validate(makeDef({ categories: [{ name: "A", percent: 60, items: items(30) }] }));
  assert.equal(v.ok, false);
  assert.match(v.errors.join(), /60%/);
});

test("validate: blocks generation when a category is short of sentences", () => {
  const def = makeDef({
    categories: [
      { name: "A", percent: 50, items: items(20) },
      { name: "Tiny", percent: 50, items: ["only one"] },
    ],
  });
  const v = validate(def);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(), /Tiny.*needs 12.*has 1/);
  assert.throws(() => generate(def, 1));
});

test("validate: inactive categories are ignored", () => {
  const def = makeDef({
    categories: [
      { name: "A", percent: 100, items: items(30) },
      { name: "Off", percent: 80, items: [], active: false },
    ],
  });
  assert.equal(validate(def).ok, true);
  assert.equal(validate({ ...def, categories: [{ ...def.categories[0], active: false }] }).ok, false);
});

test("generate: same seed gives the same grid, different seeds differ", () => {
  const def = makeDef();
  assert.deepEqual(generate(def, 7), generate(def, 7));
  assert.notDeepEqual(generate(def, 7), generate(def, 8));
});

test("generate: respects counts per category, free centre, no duplicates", () => {
  const def = makeDef({
    categories: [
      { name: "A", percent: 75, items: items(30, "a") },
      { name: "B", percent: 25, items: items(30, "b") },
    ],
  });
  for (let seed = 0; seed < 50; seed++) {
    const cells = generate(def, seed);
    assert.equal(cells.length, 25);
    assert.equal(cells[12].text, null);
    const texts = cells.filter((c) => c.text !== null).map((c) => c.text);
    assert.equal(new Set(texts).size, 24);
    assert.equal(cells.filter((c) => c.category === 0).length, 18);
    assert.equal(cells.filter((c) => c.category === 1).length, 6);
  }
});

test("generate: per-sentence counters become cell targets", () => {
  const def = makeDef({
    size: 3,
    free: false,
    categories: [{ name: "A", percent: 100, items: ["one x3", ...items(8)] }],
  });
  const cells = generate(def, 1);
  assert.equal(cells.find((c) => c.text === "one")?.target, 3);
  assert.ok(cells.filter((c) => c.text !== "one").every((c) => c.target === 1));
});

test("generate: random counters hit the requested share, within range, without changing the layout", () => {
  const base = makeDef();
  const on = { ...base, random: { on: true, percent: 50, min: 2, max: 4 } };
  for (let seed = 0; seed < 30; seed++) {
    const plain = generate(base, seed);
    const counted = generate(on, seed);
    assert.deepEqual(counted.map((c) => c.text), plain.map((c) => c.text));
    const withCounter = counted.filter((c) => c.target > 1);
    assert.equal(withCounter.length, 12); // 50% of 24
    assert.ok(withCounter.every((c) => c.target >= 2 && c.target <= 4));
    assert.equal(counted[12].target, 1); // free square never gets a counter
  }
});

test("autoBalance makes any setup with enough sentences valid", () => {
  const def = makeDef({
    categories: [
      { name: "A", percent: 0, items: items(15, "a") },
      { name: "B", percent: 0, items: items(15, "b") },
      { name: "C", percent: 0, items: ["only"] },
    ],
  });
  const p = autoBalance(def)!;
  assert.deepEqual(p, [50, 46, 4]);
  def.categories.forEach((c, i) => (c.percent = p[i]));
  assert.deepEqual(validate(def).counts, [12, 11, 1]);

  for (let t = 0; t < 3000; t++) {
    const size = 3 + Math.floor(Math.random() * 5);
    const cats = Array.from({ length: 1 + Math.floor(Math.random() * 5) }, (_, i) => ({
      name: `c${i}`,
      percent: 0,
      items: items(Math.floor(Math.random() * 25), `c${i}-`),
      active: Math.random() < 0.85,
    }));
    const d = makeDef({ size, free: Math.random() < 0.5, categories: cats });
    const enough = cats.filter((c) => c.active).reduce((a, c) => a + c.items.length, 0) >= playableCells(d);
    const res = autoBalance(d);
    if (!enough || !cats.some((c) => c.active)) {
      assert.equal(res, null);
      continue;
    }
    d.categories.forEach((c, i) => (c.percent = res![i]));
    assert.equal(validate(d).ok, true, JSON.stringify(validate(d).errors));
  }
});

test("lines and completedLines", () => {
  assert.equal(lines(5).length, 12);
  const crossed = Array(25).fill(false);
  [0, 6, 12, 18, 24].forEach((i) => (crossed[i] = true));
  assert.deepEqual(completedLines(5, crossed), [[0, 6, 12, 18, 24]]);
  assert.equal(completedLines(5, Array(25).fill(true)).length, 12);
});
