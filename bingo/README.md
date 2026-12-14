# Bingo

Customizable bingo with no accounts and no server.

- **Make**: write sentences grouped into categories, give each category a percentage
  (must total 100), choose grid size (3×3 to 7×7) and an optional free centre.
  Generation is blocked if a category has fewer sentences than the cells it needs.
  Each category has an on/off switch: off categories stay in your draft but are left out
  of the grid. "Split % evenly" shares the 100% between the active ones; "Auto balance"
  spreads cells as evenly as possible while never asking a category for more sentences than
  it has, so it works whenever the active categories have enough sentences in total.
- **Colours**: categories are shown as an underline (default) or as a filled background
  ("Category colour" in the editor), and an accent colour picker sets the pink used for the
  banner, FREE, counters and marks. Both are part of the share link.
- **Font**: Fredoka by default; the editor's "Font" menu lets you try others from a fixed list
  (`src/fonts.ts`, bundled with @fontsource, each font loaded only when used). Part of the share link.
- **Snowy title**: optional snow caps on the title (`src/snow.ts`). Each word is rendered
  off-screen, the top edge of every letter is traced, and puffy blobs + random drips are drawn
  on a canvas over it. Works with any font and redraws on resize / font load.
- **Counters**: a box can need several taps before it's crossed. End a sentence with `x3`
  (or `×3`) to set it, and/or turn on *Random counters* to give a % of the other boxes a
  random count between min and max. The badge counts down (×4 → ×3 → ×2) and the box then
  looks like a normal one until the last tap crosses it. Right-click / long-press undoes one tap.
- **Save / Import**: "Save" downloads the whole draft (inactive categories included) as a
  `.bingo.json` file; "Import" loads one back into the editor.
- **Confetti** on every new BINGO line, and a bigger burst on a full card (`src/confetti.ts`, no sound, off with reduced motion).
- **Print cards**: from the editor or the play page, print N different random cards (one per page) or save them as PDF.
- **Share**: the whole bingo is compressed into the link's `#fragment`, so any static host works.
- **Play**: everyone who opens the link gets their own shuffle (seeded PRNG). The seed
  and crossed boxes are saved in localStorage, so a reload keeps the same grid and marks.

## Run

```sh
npm install
npm run dev      # local dev server
npm run build    # static site in dist/
npm test         # unit tests (node:test, no extra dependencies, Node >= 22.13)
```

## Deploy (GitHub Pages)

`vite.config.ts` uses `base: "./"`, so `dist/` works from any sub-path.
Push `dist/` to a `gh-pages` branch, or use the official "Deploy static content to Pages" action.

## Layout

| File | Role |
| --- | --- |
| `src/main.ts` | Entry point, routes `#d=…` → play, otherwise → editor |
| `src/generate.ts` | PRNG, percent → cell allocation, validation, grid generation, win lines |
| `src/share.ts` | Encode/decode the bingo in the URL (deflate-raw + base64url) |
| `src/storage.ts` | localStorage helpers (draft + per-bingo play state) |
| `src/editor.ts` | Editor view |
| `src/play.ts` | Play view |
| `src/grid.ts`, `src/dom.ts` | Rendering helpers |

`generate.ts` is pure logic with no DOM, so it's the part to swap for a C → WebAssembly
version later, or to keep behind a backend (option B) by replacing `share.ts`.
