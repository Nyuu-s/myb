import { test } from "node:test";
import assert from "node:assert/strict";
import type { BingoDef } from "../src/types.ts";
import { catsFromParam, catsToParam, cleanCats, cleanJokers, defForPlayer, jokersFromParam, jokersToParam, setupProblem } from "../src/playercats.ts";
import { generate } from "../src/generate.ts";
const defForCats = (d: BingoDef, cats: number[] | null) => defForPlayer(d, { cats, jokers: null });
const catsProblem = (d: BingoDef, cats: number[] | null) => setupProblem(d, { cats, jokers: null });

const items = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const def: BingoDef = {
  v: 1, title: "t", size: 3, free: true, mode: "count", jokers: { on: true },
  categories: [
    { name: "A", percent: 0, items: items(8, "a") },
    { name: "B", percent: 0, items: items(8, "b") },
    { name: "C", percent: 0, items: items(3, "c") },
  ],
};

test("cleaning category lists", () => {
  assert.equal(cleanCats(undefined, 3), null);
  assert.equal(cleanCats([], 3), null); // nothing = all
  assert.equal(cleanCats([2, 1, 0], 3), null); // every one = all
  assert.deepEqual(cleanCats([2, 0, 2, 7, -1, 1.5], 3), [0, 2]);
  assert.equal(cleanCats("0,1", 3), undefined); // not a list
  assert.deepEqual(catsFromParam(catsToParam([0, 2]), 3), [0, 2]);
  assert.equal(catsFromParam("x.y", 3), null);
});

test("a player's card only has their categories", () => {
  for (const seed of [1, 2, 3]) {
    const cells = generate(defForCats(def, [1]), seed);
    assert.ok(cells.every((c) => c.kind !== undefined || c.category === 1));
  }
  // with all categories nothing changes
  assert.deepEqual(generate(defForCats(def, null), 5), generate(def, 5));
});

test("choices that can't make a grid are explained", () => {
  assert.equal(catsProblem(def, [2]), null); // 3 sentences + jokers: fine
  const strict = { ...def, jokers: undefined };
  assert.match(catsProblem(strict, [2]) ?? "", /3 cells/); // 3 sentences for 8 cells, no jokers
  assert.equal(catsProblem(strict, [0]), null); // 8 sentences fill it
});

test("cleaning jokers settings and link params", () => {
  assert.equal(cleanJokers(null, 8), null);
  assert.deepEqual(cleanJokers({ on: true }, 8), { on: true });
  assert.deepEqual(cleanJokers({ on: true, min: 9, max: -2 }, 8), { on: true, min: 0, max: 8 });
  assert.equal(cleanJokers({ on: false }, 8), undefined);
  assert.equal(cleanJokers({ on: true, min: 1.5, max: 2 }, 8), undefined);
  assert.equal(jokersToParam({ on: true }), "auto");
  assert.equal(jokersToParam({ on: true, min: 2, max: 4 }), "2-4");
  assert.deepEqual(jokersFromParam("2-4", 8), { on: true, min: 2, max: 4 });
  assert.deepEqual(jokersFromParam("auto", 8), { on: true });
  assert.equal(jokersFromParam("lots", 8), null);
});

test("a player's own jokers override the room's", () => {
  const strict: BingoDef = { ...def, jokers: undefined };
  // C alone (3 sentences, 8 cells) is refused in a strict room, fine with auto jokers for that player
  assert.ok(setupProblem(strict, { cats: [2], jokers: null }));
  assert.equal(setupProblem(strict, { cats: [2], jokers: { on: true } }), null);
  // a random range for one player
  const setup = { cats: [0], jokers: { on: true, min: 1, max: 3 } };
  assert.equal(setupProblem(strict, setup), null);
  for (let seed = 0; seed < 30; seed++) {
    const n = generate(defForPlayer(strict, setup), seed).filter((c) => c.kind === "joker").length;
    assert.ok(n >= 1 && n <= 3);
  }
});
