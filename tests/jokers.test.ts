import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { BingoDef, Cell } from "../src/types.ts";
import { completedLines, generate, playableCells, validate } from "../src/generate.ts";
import { parseBingo } from "../src/bingoparse.ts";

const items = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const jokers = (cells: Cell[]) => cells.filter((c) => c.category === -2);
const perCategory = (cells: Cell[], ci: number) => cells.filter((c) => c.category === ci).length;

const countDef = (counts: (number | undefined)[], sizes: number[], extra: Partial<BingoDef> = {}): BingoDef => ({
  v: 1,
  title: "t",
  size: 5,
  free: true,
  mode: "count",
  categories: sizes.map((n, i) => ({ name: `c${i}`, percent: 0, items: items(n, `c${i}-`), count: counts[i] })),
  ...extra,
});

test("bingos made before counts and jokers get exactly the same grids as before", () => {
  // Same setups as the snapshot taken before jokers existed: percent mode, no jokers.
  const its = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i}${i % 7 === 3 ? " x2" : ""}`);
  const defs: BingoDef[] = [];
  for (const size of [3, 4, 5, 6, 7]) for (const free of [true, false]) for (const random of [undefined, { on: true, percent: 30, min: 2, max: 4 }]) {
    defs.push({ v: 1, title: "t", size, free, random, categories: [
      { name: "A", percent: 50, items: its(30, "a") },
      { name: "B", percent: 30, items: its(30, "b") },
      { name: "C", percent: 20, items: its(30, "c") },
      { name: "Off", percent: 40, items: its(3, "z"), active: false },
    ] });
  }
  // only what a cell shows and needs (special cells gained a `kind` since)
  const out = defs.map((d) => [0, 1, 42, 123456, 4294967295].map((s) => generate(d, s).map(({ text, category, target }) => ({ text, category, target }))));
  const hash = createHash("sha256").update(JSON.stringify({ defs, out })).digest("hex");
  assert.equal(hash, "8fc81cbf99addb0a8abf40e5a2a02419ecb3fe8df42093af16a344606caf557d");
});

test("count mode: each category gets its number of cells", () => {
  const def = countDef([12, 7, 5], [14, 9, 6]);
  assert.ok(validate(def).ok);
  const cells = generate(def, 7);
  assert.deepEqual([0, 1, 2].map((i) => perCategory(cells, i)), [12, 7, 5]);
  assert.equal(jokers(cells).length, 0);
});

test("count mode without jokers is strict: counts must fill the grid exactly", () => {
  const under = validate(countDef([10, 7, 5], [14, 9, 6]));
  assert.equal(under.ok, false);
  assert.match(under.errors.join(), /22/);
  assert.equal(validate(countDef([13, 7, 5], [14, 9, 6])).ok, false); // 25 > 24
  const short = validate(countDef([15, 9], [14, 10]));
  assert.equal(short.ok, false);
  assert.match(short.errors[0], /c0/);
  // no count = all its sentences: 14 + 10 = 24
  assert.ok(validate(countDef([undefined, undefined], [14, 10])).ok);
});

test("jokers (auto) fill exactly the missing cells, never the centre", () => {
  const def = countDef([undefined, undefined], [8, 6], { jokers: { on: true } });
  const v = validate(def);
  assert.ok(v.ok, v.errors.join());
  assert.deepEqual(v.jokers, { min: 10, max: 10 });
  for (const seed of [1, 2, 3, 99]) {
    const cells = generate(def, seed);
    assert.equal(cells.length, 25);
    assert.equal(jokers(cells).length, 10);
    assert.ok(jokers(cells).every((c) => c.text === null && c.target === 1));
    assert.equal(cells[12].category, -1); // centre square stays the centre square
  }
  // enough sentences: no jokers at all
  assert.deepEqual(validate(countDef([12, 12], [20, 20], { jokers: { on: true } })).jokers, { min: 0, max: 0 });
});

test("jokers in percent mode: short categories don't block, the rest becomes jokers", () => {
  const def: BingoDef = {
    v: 1, title: "t", size: 5, free: true, jokers: { on: true },
    categories: [
      { name: "a", percent: 50, items: items(3, "a") },
      { name: "b", percent: 50, items: items(30, "b") },
    ],
  };
  assert.ok(validate(def).ok);
  const cells = generate(def, 5);
  assert.equal(perCategory(cells, 0), 3);
  assert.equal(perCategory(cells, 1), 12);
  assert.equal(jokers(cells).length, 9);
  assert.equal(validate({ ...def, jokers: undefined }).ok, false); // strict mode still blocks
});

test("random jokers replace min–max sentences of a full grid, same seed same grid", () => {
  const def = countDef([12, 12], [20, 20], { jokers: { on: true, min: 2, max: 8 } });
  const v = validate(def);
  assert.ok(v.ok, v.errors.join());
  assert.deepEqual(v.jokers, { min: 2, max: 8 });
  const seen = new Set<number>();
  for (let seed = 0; seed < 200; seed++) {
    const cells = generate(def, seed);
    const n = jokers(cells).length;
    assert.ok(n >= 2 && n <= 8, `${n}`);
    seen.add(n);
    assert.equal(perCategory(cells, 0) + perCategory(cells, 1) + n, 24);
    assert.equal(cells[12].kind, "free");
  }
  assert.equal(seen.size, 7);
  assert.deepEqual(generate(def, 31), generate(def, 31));
});

test("random jokers: up to min cells may be missing, they become jokers", () => {
  // 8 sentences + at least 3 jokers = 11 < 24: refused, with the numbers
  const v = validate(countDef([undefined], [8], { jokers: { on: true, min: 3, max: 4 } }));
  assert.equal(v.ok, false);
  assert.equal(v.errors.length, 1);
  assert.match(v.errors[0], /8 sentences \+ at least 3 jokers = 11.*24/);
  // 20 sentences + at least 4 jokers = 24: fine; every player gets 4–6 jokers
  const def = countDef([undefined], [20], { jokers: { on: true, min: 4, max: 6 } });
  assert.ok(validate(def).ok);
  const seen = new Set<number>();
  for (let seed = 0; seed < 100; seed++) {
    const cells = generate(def, seed);
    const n = jokers(cells).length;
    assert.ok(n >= 4 && n <= 6, `${n}`);
    assert.equal(perCategory(cells, 0), 24 - n);
    seen.add(n);
  }
  assert.equal(seen.size, 3);
  // percent mode, short category: same rule
  const p: BingoDef = {
    v: 1, title: "t", size: 5, free: true, jokers: { on: true, min: 5, max: 6 },
    categories: [{ name: "a", percent: 50, items: items(7, "a") }, { name: "b", percent: 50, items: items(20, "b") }],
  };
  assert.ok(validate(p).ok); // a gives 7 of its 12: 5 missing ≤ min
  assert.equal(validate({ ...p, jokers: { on: true, min: 4, max: 6 } }).ok, false);
  // too many sentences is fine: the categories are scaled down, then sentences are replaced
  const over = countDef([undefined, undefined], [30, 30], { jokers: { on: true, min: 3, max: 4 } });
  assert.ok(validate(over).ok);
  assert.ok([3, 4].includes(jokers(generate(over, 9)).length));
  // auto with few sentences is fine
  assert.ok(validate(countDef([undefined], [8], { jokers: { on: true } })).ok);
});

test("special cells come from the kinds table", () => {
  const cells = generate(countDef([undefined], [10], { jokers: { on: true } }), 3);
  assert.ok(cells.filter((c) => c.text === null).every((c) => c.kind === "free" || c.kind === "joker"));
  assert.ok(cells.filter((c) => c.kind === undefined).every((c) => typeof c.text === "string" && c.category >= 0));
  assert.equal(cells.filter((c) => c.kind === "joker").length, 14);
});

test("bad jokers ranges are refused", () => {
  const cells = playableCells(countDef([], []));
  for (const [min, max] of [[5, 2], [-1, 3], [0, cells + 1], [1.5, 3]]) {
    assert.equal(validate(countDef([24], [30], { jokers: { on: true, min, max } })).ok, false, `${min}-${max}`);
  }
});

test("a line of jokers and the centre only is not a bingo", () => {
  const def = countDef([undefined], [3], { size: 3, jokers: { on: true } });
  for (let seed = 0; seed < 20; seed++) {
    const cells = generate(def, seed);
    const crossed = cells.map((c) => c.text === null);
    // nothing tapped yet: no bingo, even if a whole line is jokers
    assert.deepEqual(completedLines(3, crossed, cells), []);
    // tap everything: every line holding at least one sentence counts
    const withSentence = [0, 1, 2].map((r) => [3 * r, 3 * r + 1, 3 * r + 2]).filter((l) => l.some((i) => cells[i].text !== null)).length;
    const all = completedLines(3, cells.map(() => true), cells);
    assert.ok(all.length >= withSentence && all.every((l) => l.some((i) => cells[i].text !== null)));
  }
});

test("random counters never land on jokers", () => {
  const def = countDef([undefined], [10], { jokers: { on: true }, random: { on: true, percent: 100, min: 3, max: 3 } });
  for (let seed = 0; seed < 20; seed++) {
    const cells = generate(def, seed);
    assert.ok(jokers(cells).every((c) => c.target === 1));
    assert.ok(cells.filter((c) => c.text !== null).every((c) => c.target === 3));
  }
});

test("links and files keep count mode and jokers, and clean them", () => {
  const def = countDef([12, 7], [14, 9], { jokers: { on: true, min: 1, max: 3 } });
  assert.deepEqual(parseBingo(JSON.stringify(def)), def);
  const messy = parseBingo(JSON.stringify({ ...def, mode: "weird", jokers: { on: true, min: 40, max: -3 } }));
  assert.equal(messy.mode, undefined);
  assert.deepEqual(messy.jokers, { on: true, min: 0, max: 25 });
  assert.equal(parseBingo(JSON.stringify({ ...def, jokers: { on: false } })).jokers, undefined);
});
