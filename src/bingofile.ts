import type { BingoDef } from "./types.ts";

// Save / import a bingo as a .json file. The file is the full editor draft
// (inactive categories included), so importing gives back exactly what was saved.

export function downloadBingo(def: BingoDef): void {
  const json = JSON.stringify(def, null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug(def.title) || "bingo"}.bingo.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slug(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
}

/** Let the user pick a .json file and return its text (null if cancelled). */
export function pickFile(): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      resolve(file ? await file.text() : null);
    });
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

export { parseBingo } from "./bingoparse.ts";
