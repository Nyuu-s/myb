import { test } from "node:test";
import assert from "node:assert/strict";
import type { Cell } from "../src/types.ts";
import { score } from "../src/score.ts";
import { specialCell } from "../src/cellkinds.ts";

const s = (text: string, target = 1): Cell => ({ text, category: 0, target });
// 3×3: centre is a joker look (special), one ×3 counter at index 0, one joker at index 8
const cells: Cell[] = [s("a", 3), s("b"), s("c"), s("d"), specialCell("free"), s("f"), s("g"), s("h"), specialCell("joker")];
const none = [0, 0, 0, 0, 1, 0, 0, 0, 1];

test("taps: 10 per tap, counters give 10 per tap up to their target", () => {
  assert.equal(score(3, cells, none).total, 0);
  assert.equal(score(3, cells, [1, 0, 0, 0, 1, 0, 0, 0, 1]).total, 10);
  assert.equal(score(3, cells, [2, 1, 0, 0, 1, 0, 0, 0, 1]).total, 30);
});

test("a line gives 100 + 10 per sentence cell on it, a ×n counter counting n times", () => {
  // middle row d, centre, f: 2 sentences → 20 (taps) + 100 + 20
  const r = score(3, cells, [0, 0, 0, 1, 1, 1, 0, 0, 1]);
  assert.equal(r.lineCount, 1);
  assert.equal(r.lines, 120);
  assert.equal(r.total, 140);
  // top row with the ×3 counter: 3 taps on it + b + c = 50, line 100 + 10 × (3 + 1 + 1),
  // and the diagonal counter → centre → joker is complete too: 100 + 10 × 3
  assert.equal(score(3, cells, [3, 1, 1, 0, 1, 0, 0, 0, 1]).total, 50 + 150 + 130);
});

test("full card: lines + size × 100 + 10 per sentence cell, a ×n counter counting n times", () => {
  const all = [3, 1, 1, 1, 1, 1, 1, 1, 1];
  const r = score(3, cells, all);
  assert.equal(r.cells, 90); // 3 taps on the counter + 6 sentences
  // lines: 8 lines; each = 100 + 10 × its sentences (the diagonal centre/joker ones have fewer)
  assert.equal(r.lineCount, 8);
  // full: 300 + 10 × (3 for the ×3 counter + 6 others)
  assert.equal(r.full, 300 + 90);
  // lines (100 + 10 × weight): rows a(3)+b+c → 150, d+f → 120, g+h → 120;
  // columns a(3)+d+g → 150, b+h → 120, c+f → 120; diagonals a(3) → 130, c+g → 120
  assert.equal(r.lines, 150 + 120 + 120 + 150 + 120 + 120 + 130 + 120);
  assert.equal(r.total, r.cells + r.lines + r.full);
});

test("jokers and the centre give nothing on their own", () => {
  const onlyJokers: Cell[] = [specialCell("joker"), specialCell("joker"), specialCell("joker"), s("a"), specialCell("free"), s("b"), s("c"), s("d"), s("e")];
  const r = score(3, onlyJokers, [1, 1, 1, 0, 1, 0, 0, 0, 0]);
  assert.equal(r.total, 0); // the all-joker top row isn't a line
});
