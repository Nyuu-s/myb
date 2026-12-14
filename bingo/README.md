# Bingo

Customizable bingo with no accounts and no server.

- **Make**: write sentences grouped into categories, give each category a percentage
  (must total 100), choose grid size (3×3 to 7×7) and an optional free centre.
  Generation is blocked if a category has fewer sentences than the cells it needs.
- **Share**: the whole bingo is compressed into the link's `#fragment`, so any static host works.
- **Play**: everyone who opens the link gets their own shuffle (seeded PRNG). The seed
  and crossed boxes are saved in localStorage, so a reload keeps the same grid and marks.

## Run

```sh
npm install
npm run dev      # local dev server
npm run build    # static site in dist/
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
