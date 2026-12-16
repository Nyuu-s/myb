import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A small-screen override only works if it comes AFTER the general rule it overrides
// (same specificity: the later one wins). This bit us twice (toasts, private page),
// so: no selector inside a max-width @media block may have a general rule further down.
test("phone overrides come after the rules they override", () => {
  const css = readFileSync("src/style.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const problems: string[] = [];
  for (const m of css.matchAll(/@media[^{]*max-width[^{]*\{/g)) {
    let depth = 1;
    let j = m.index! + m[0].length;
    while (depth) {
      if (css[j] === "{") depth++;
      else if (css[j] === "}") depth--;
      j++;
    }
    const body = css.slice(m.index! + m[0].length, j - 1);
    const selectors = new Set([...body.matchAll(/([^{}]+)\{/g)].flatMap((r) => r[1].split(",").map((s) => s.trim())).filter(Boolean));
    const after = css.slice(j);
    for (const sel of selectors) {
      const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      // a later general rule = one not nested in another @media block
      const later = [...after.matchAll(new RegExp(`(^|\\})\\s*${esc}\\s*[,{]`, "g"))].some((hit) => {
        const before = after.slice(0, hit.index);
        const opened = (before.match(/@media[^{]*\{/g) ?? []).length;
        const depthAt = [...before].reduce((d, ch) => d + (ch === "{" ? 1 : ch === "}" ? -1 : 0), 0);
        return opened === 0 || depthAt === 0;
      });
      if (later) problems.push(`${sel} (in "${m[0].trim()}")`);
    }
  }
  assert.deepEqual(problems, [], "move these overrides below their general rules");
});
