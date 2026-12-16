# Bingo

Customizable bingo with no accounts and no server.

- **Make**: write sentences grouped into categories, choose grid size (3×3 to 7×7) and an
  optional joker in the centre (its own checkbox, separate from the jokers setting). "Share by" sets how categories are sized:
  - **Cells** (default): each category gets a number of cells, from 1 to its number of
    sentences (empty = all its sentences).
  - **%**: each category gets a percentage (must total 100). "Split % evenly" shares the 100%
    between the active ones; "Auto balance" spreads cells as evenly as possible while never
    asking a category for more sentences than it has.
  Switching between the two keeps the grid as close as possible to what it was.
  Each category has an on/off switch (off categories stay in your draft but are left out)
  and a colour picker (kept in links, files and rooms).
- **Jokers** (on by default): already-crossed squares with a jester hat drawn
  behind them. Two modes:
  - **Auto**: jokers fill exactly the cells the sentences don't (0 when there are enough),
    so a grid can always be made.
  - **Random number per player**: each player gets between min and max jokers. They
    first fill the cells the sentences don't (so up to min cells may be missing), the rest
    replace random sentences.
  A row made only of jokers is not a bingo.
  With jokers off it's strict: in Cells mode the numbers must add up to the grid exactly,
  in % mode a category can't ask for more cells than it has sentences.
  Bingos made before this (no "Share by" / jokers in the link) keep % mode with no jokers,
  and give exactly the same grids as before.
- **Colours**: categories are shown as an underline (default) or as a filled background
  ("Category colour" in the editor), and an accent colour picker sets the pink used for the
  banner, jokers, counters and marks. Both are part of the share link.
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
- **Confetti** on every new BINGO line, and a bigger burst on a full card (`src/confetti.ts`, no sound, off with reduced motion). Each completed row, column or diagonal gets a line drawn across it (animated when it happens, shown as is after a reload).
- **English / French** (`src/i18n.ts`): picked from the browser language, switchable from the editor and the play page. All texts live in that one file.
- **Print cards**: from the editor or the play page, print N different random cards (one per page) or save them as PDF.
- **Live rooms** (Cloudflare Worker): short links like `/x7k2p9`; players join with a name, see who is
  online and everyone's progress, and can click a name to watch that player's card update live.
  Any player can leave. The browser that created the room is its host: it can remove players and
  end the room. A private **host link** lets you manage the room from another device, and each
  player can copy a link to **continue on another device**. Rooms are deleted after 3 days
  without activity; creating rooms, joining and saving are rate limited per IP.
  - **Points and ranking**: 10 per tap on a sentence (a ×3 counter: 10 per tap, 30 in all);
    a completed line +100 and +10 per sentence cell on it; a full card +100 × grid size and
    +10 per sentence cell. In both bonuses a ×n counter counts as n cells. Jokers and the
    centre give nothing.
    Players are listed by points; the leader (all of them if tied) gets a tilting trophy
    with turning rays. Each tap shows a floating +N / −N with the points it earned or lost
    (bonuses included). Hover the points for the detail. The numbers are at the top of `src/score.ts`.
  - **Per-player categories and jokers**: the host can pick each player's categories and
    jokers (same as the room, auto, or a random min–max) with the layers button next to their
    name (their card starts over), or copy a **link with categories / jokers**
    (`/<id>#cats=0.2&jk=2-4`, `jk=auto`) so whoever joins with it gets that setup. Setups that
    can't make a grid are refused with the reason.
- **Share**: the whole bingo is compressed into the link's `#fragment`, so any static host works.
- **Play**: everyone who opens the link gets their own shuffle (seeded PRNG). The seed
  and crossed boxes are saved in localStorage, so a reload keeps the same grid and marks.

## Run

Needs Node >= 22.13.

```sh
npm install
npm run dev      # the app with hot reload (http://localhost:5173)
npm run worker   # in a 2nd terminal: the Worker locally (rooms, short links), port 8787
npm test         # unit tests + the Worker run locally (node:test)
npm start        # build, then everything on http://localhost:8787 (like production)
```

Local runs always use a single local domain (`localhost`), even when `wrangler.jsonc` has
your production domains, so testing locally never sends you to the real site.
`npm run dev` alone works for offline links; Vite forwards `/api` (including the
WebSocket) and `/b/` to the local Worker when it runs.

## Deploy to Cloudflare

Everything runs on the Workers **free plan**: the Worker serves the site (Static Assets)
and the API, each room is a Durable Object with its own SQLite database.

1. Log in once (opens your browser):
   ```sh
   npx wrangler login
   ```
2. Pick the address, e.g. `bingo.yourdomain.com`, and uncomment the `routes` line at the bottom
   of `wrangler.jsonc`:
   ```jsonc
   "routes": [{ "pattern": "bingo.yourdomain.com", "custom_domain": true }]
   ```
   Your domain must be a zone in the same Cloudflare account. Cloudflare creates the DNS
   record and the HTTPS certificate itself; the hostname must **not** already have a CNAME
   record (delete it first if it does).
3. Deploy:
   ```sh
   npm run deploy
   ```
   The first deploy also creates the `Room` Durable Object class (migration `v1`).
4. Open `https://bingo.yourdomain.com`. Without step 2 the app is still reachable at the
   `*.workers.dev` address that `wrangler deploy` prints.

Updating later: `npm run deploy` again. Rooms keep working across deploys.

### Two domains (editor on one, rooms on another)

For example the editor on `myb.yourdomain.com` and rooms on `bingo.yourdomain.com/<id>`.
In `wrangler.jsonc`, list both domains and tell the Worker which is which:

```jsonc
"vars": {
  "ROOM_TTL_SECONDS": "259200",
  "APP_ORIGIN": "https://myb.yourdomain.com",
  "ROOM_ORIGIN": "https://bingo.yourdomain.com"
},
"routes": [
  { "pattern": "myb.yourdomain.com", "custom_domain": true },
  { "pattern": "bingo.yourdomain.com", "custom_domain": true }
]
```

then `npm run deploy`. Room links become `https://bingo.yourdomain.com/<id>`;
`bingo.yourdomain.com/` sends visitors to the editor, and a room opened on the editor's
domain is sent to the room domain. Leave both values empty for a single domain (rooms are
then at `<your domain>/<id>`). Older `/b/<id>` and `#b=<id>` links keep working.

Browsers keep saved data per domain, so the editor's **Play** button opens your private
host link (that's how the room domain learns you're the host).

Settings in `wrangler.jsonc`:

| Setting | Default | |
| --- | --- | --- |
| `vars.ROOM_TTL_SECONDS` | `259200` (3 days) | rooms are deleted after this long without any change |
| `ratelimits` `CREATE_LIMIT` | 10 / 60 s per IP | creating rooms |
| `ratelimits` `JOIN_LIMIT` | 30 / 60 s per IP | joining rooms |
| `ratelimits` `WRITE_LIMIT` | 300 / 60 s per IP | saving cards, leaving, removing, ending |
| `ratelimits` `INVITE_LIMIT` | 10 / 60 s per IP | typing invite codes |

Logs: `npx wrangler tail`, or Workers & Pages > myb > Logs in the dashboard (observability is on).

Without Cloudflare (e.g. GitHub Pages), the static `dist/` still works with offline links;
the editor simply doesn't offer short links. `vite.config.ts` uses `base: "./"` for sub-paths.

## Private editor (invite codes)

To keep the editor for invited people only, set in `wrangler.jsonc`:

```jsonc
"PRIVATE_EDITOR": "true"
```

and `npm run deploy`. Then create invite codes (needs the admin setup below):

```sh
npm run admin -- invite add Friends                            # a short code like k7q2-m9xd (+ a link)
npm run admin -- invite add Family --code "noel 2026 family"   # or choose your own (8+ characters)
npm run admin -- invite add Party --uses 10 --expires 7d       # 10 browsers at most, for a week
npm run admin -- invite list                                   # uses, expiry, last use
npm run admin -- invite revoke Friends                         # by name or id: stops working at once
npm run admin -- invite revoke --all                           # every invite (asks to confirm)
```

- `--expires`: `30m`, `12h`, `7d`, `2w`, `2026-12-31` (until the end of that day) or
  `"2026-12-31 18:00"`, in your computer's local time. When it passes, the code stops working
  **and** everyone who got in with it loses access.
- `--uses N`: the code works for N browsers. After that, new people are told it's used up;
  the N who got in keep their access.
- Revoking ends the code and all the access it gave.

The CLI checks that the site runs the same version before changing invites: if you forgot
to `npm run deploy`, it says so and changes nothing.

Without an invite, the editor shows "This page is private" with an **Invite code** box.
Typing the code there (capitals, spaces and dashes don't matter) or opening the printed link
is enough: the browser then gets its own access key in a secure cookie. One code can be shared with
several people, so you only need your computer to create or revoke codes.

The server refuses to create rooms without a valid invite, and wrong codes are rate limited
per IP (10 tries a minute). **Rooms and offline links stay public**: anyone with a bingo link
can still play (offline links live at `/play#d=…`; older `/#d=…` links are forwarded there).
Only a hash of each code is stored.

## Admin: list and delete rooms

One-time setup, from this folder (uses your `wrangler login`):

```sh
npm run admin -- setup https://bingo.yourdomain.com
npm run deploy        # once, to ship the admin API + room registry
```

`setup` creates a random token, stores it as the Worker secret `ADMIN_TOKEN`, and saves
it with the URL in `.admin.env` (git-ignored, keep it private). Then:

```sh
npm run admin -- list                 # rooms, most recently active first
npm run admin -- delete <id> [<id>…]  # end + delete rooms (players see "room ended")
npm run admin -- prune 1              # delete rooms inactive for more than 1 day (asks first)
npm run admin -- wipe                 # delete every room (type "wipe" to confirm)
npm run admin -- invite add <name>    # invite codes for the private editor (see above)
```

For the local Worker (`npm start`): `npm run admin -- setup --local`, then restart it.

**In the dashboard:** Workers & Pages → Durable Objects → `Registry` → Data Studio, name
`registry`: the `rooms` table is the list. To look inside one room: `Room` → Data Studio,
with the room id as name. Data Studio edits rows directly; to delete a whole room,
use `npm run admin -- delete`.

Rooms created before the registry existed appear in the list the next time someone opens them
(they'd expire after 3 days anyway).

## Layout

| File | Role |
| --- | --- |
| `src/main.ts` | Entry point, routes `/<id>` → live room, `#d=…` → offline play, otherwise → editor |
| `src/generate.ts` | PRNG, cells/percent → cell allocation, jokers, validation, grid generation, win lines |
| `src/cellkinds.ts` | Special cells (centre square, joker): label, picture, pre-crossed. Add a new kind here |
| `src/editor.ts` | Editor view |
| `src/play.ts` | The game (grid, banner, buttons), shared by offline links and rooms |
| `src/room.ts`, `src/api.ts` | Live room: join screen, players panel, host controls, private links |
| `src/score.ts` | Room points (all values in one place) |
| `src/playercats.ts` | Per-player categories (shared with the Worker) |
| `src/i18n.ts` | Every text, in English and French |
| `src/themes.ts`, `src/snow.ts` | Themes, title caps (snow / slime), animated backgrounds |
| `src/share.ts` | Offline links: the bingo in the URL (deflate-raw + base64url) |
| `src/bingoparse.ts` | Cleans a bingo from outside (file, server request); used by the Worker too |
| `src/print.ts`, `src/confetti.ts`, `src/fonts.ts` | Print view, confetti, bundled fonts |
| `worker/index.ts`, `worker/room.ts`, `worker/registry.ts` | Cloudflare Worker, the Room Durable Object, the room list |
| `scripts/admin.ts` | `npm run admin`: list / delete / prune / wipe rooms |
| `tests/` | `npm test`: logic, sharing, translations, and the Worker run locally |

`generate.ts` is pure logic with no DOM: it's the part to swap for a C → WebAssembly version
later, and the tests will tell you if it behaves the same.

## API (worker/index.ts, worker/room.ts)

| | |
| --- | --- |
| `POST /api/bingos` `{def}` | store a bingo → `{id, hostToken, url}` |
| `GET /api/bingos/:id` | `{def, players}` |
| `DELETE /api/bingos/:id` `{hostToken}` | end the room for everyone |
| `POST /api/bingos/:id/players` `{name}` | join → `{playerId, token, name}` |
| `PUT /api/bingos/:id/players/:pid` `{token, seed, hits}` | save a player's card |
| `DELETE /api/bingos/:id/players/:pid` `{token}` or `{hostToken}` | leave, or (host) remove a player |
| `GET /api/bingos/:id/events?player=:pid` | WebSocket: `snapshot`, `player`, `presence`, `left`, `ended` |
| `GET /:id` | the room page (redirected to `ROOM_ORIGIN` if set) |
| `GET /b/:id` | older short links: redirect to `/:id` |
| `GET /api/admin/rooms` | admin: list rooms (`Authorization: Bearer <ADMIN_TOKEN>`) |
| `DELETE /api/admin/rooms/:id` | admin: end + delete a room |
| `GET/POST/DELETE /api/admin/invites`, `DELETE /api/admin/invites/:name` | admin: invites for the private editor |
| `GET /api/admin/version` | admin: API version (the CLI checks it) |
| `GET /play` | offline links (`#d=…`), public even when the editor is private |

Players' grids aren't stored: only their seed and taps. Every client regenerates any
card from the bingo + seed, which is what makes watching other players cheap.
Live updates use the Durable Objects WebSocket Hibernation API, so open but idle
connections don't keep the room awake.
