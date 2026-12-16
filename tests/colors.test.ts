import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBingo } from "../src/bingoparse.ts";
import { categoryColor, defaultCategoryColor } from "../src/dom.ts";

test("category colours: picked colour, else the default for its position", () => {
  assert.equal(defaultCategoryColor(0), "#2d9bd2"); // same as the old hsl(200 65% 50%)
  assert.equal(categoryColor(0, { name: "a", percent: 100, items: [] }), "#2d9bd2");
  assert.equal(categoryColor(0, { name: "a", percent: 100, items: [], color: "#112233" }), "#112233");
});

test("links and files keep valid category colours only", () => {
  const def = parseBingo(JSON.stringify({
    v: 1, title: "t", size: 3, free: true,
    categories: [
      { name: "a", percent: 50, items: ["x"], color: "#AABBCC" },
      { name: "b", percent: 50, items: ["y"], color: "red; background:url(x)" },
    ],
  }));
  assert.equal(def.categories[0].color, "#aabbcc");
  assert.equal(def.categories[1].color, undefined);
});
