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
- **Themes** (`src/themes.ts`): Winter (snow caps on the title + falling snow), Halloween (slime
  title + bats), Valentine (rising hearts), Party (slow confetti). A theme sets the title effect,
  a starting accent colour and a light animated background (off with reduced motion).
  The title caps (`src/snow.ts`) trace the top edge of every letter and pile blobs + drips on a
  canvas over it; the `SNOW` and `SLIME` styles at the top of that file control the look.
- **Counters**: a box can need several taps before it's crossed. End a sentence with `x3`
  (or `×3`) to set it, and/or turn on *Random counters* to give a % of the other boxes a
  random count between min and max. The badge counts down (×4 → ×3 → ×2) and the box then
  looks like a normal one until the last tap crosses it. Right-click / long-press undoes one tap.
- **Save / Import**: "Save" downloads the whole draft (inactive categories included) as a
  `.bingo.json` file; "Import" loads one back into the editor.
- **Confetti** on every new BINGO line, and a bigger burst on a full card (`src/confetti.ts`, no sound, off with reduced motion).
- **English / French** (`src/i18n.ts`): picked from the browser language, switchable from the editor and the play page. All texts live in that one file.
- **Print cards**: from the editor or the play page, print N different random cards (one per page) or save them as PDF.
- **Live rooms** (needs the server): short links like `/b/x7k2p9`; players join with a name, see who is online and everyone's progress, and can click a name to watch that player's card update live.
  Any player can leave the room. The browser that created the room is its host (the host key is
  saved there): it can remove players and end the room, which deletes it for everyone.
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

## Server (short links + live rooms)

`server/index.ts` uses only Node built-ins (Node >= 22.13): `node:http`, `node:sqlite`
and Server-Sent Events. It serves the built site and the API from one port.

```sh
npm run build
npm run server            # http://localhost:8787
# or both at once:
npm start
```

Environment: `PORT` (8787), `HOST` (0.0.0.0), `DB_PATH` (./data/bingo.db), `STATIC_DIR` (./dist).

During development run `npm run server` and `npm run dev` side by side: Vite proxies
`/api` and `/b/` to the server.

Without the server (e.g. GitHub Pages) everything still works with offline links;
the editor simply doesn't offer a short link.

Deploying: any host that runs a long-lived Node process (a VPS, Fly.io, Railway, Render…).
Keep `DB_PATH` on persistent storage. Behind nginx, SSE needs buffering off
(the server already sends `X-Accel-Buffering: no`).

| API | |
| --- | --- |
| `POST /api/bingos` `{def}` | store a bingo → `{id, hostToken}` |
| `GET /api/bingos/:id` | `{def, players}` |
| `DELETE /api/bingos/:id` `{hostToken}` | end the room for everyone |
| `POST /api/bingos/:id/players` `{name}` | join → `{playerId, token, name}` |
| `PUT /api/bingos/:id/players/:pid` `{token, seed, hits}` | save a player's card |
| `DELETE /api/bingos/:id/players/:pid` `{token}` or `{hostToken}` | leave, or (host) remove a player |
| `GET /api/bingos/:id/events?player=:pid` | live updates (SSE) |
| `GET /b/:id` | redirect to `/#b=:id` |

Players' grids aren't stored: only their seed and taps. Every client regenerates any
card from the bingo + seed, which is what makes watching other players cheap.
