import { test } from "node:test";
import assert from "node:assert/strict";
import { L, setLang } from "../src/i18n.ts";
import { validate } from "../src/generate.ts";
import type { BingoDef } from "../src/types.ts";

test("validation messages follow the language", () => {
  const def: BingoDef = { v: 1, title: "", size: 3, free: true, categories: [{ name: "A", percent: 100, items: ["x"] }] };
  setLang("fr");
  try {
    const errors = validate(def).errors.join(" ");
    assert.match(errors, /Donnez un titre/);
    assert.match(errors, /« A » a besoin de 8 phrases mais n'en a que 1/);
    assert.equal(L().game.bingo(2), "BINGO ! ×2");
  } finally {
    setLang("en");
  }
  assert.match(validate(def).errors.join(" "), /Give your bingo a title/);
});
