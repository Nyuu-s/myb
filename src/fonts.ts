// Fonts you can pick in the editor, bundled with the app via @fontsource
// (no requests to Google, works offline). Each font is its own chunk, so only
// the fonts actually used are downloaded. Fredoka is imported in main.ts.
// Only names from this list are ever loaded, whatever a share link says.

export interface FontChoice {
  name: string;
  load: () => Promise<unknown>;
}

export const FONTS: FontChoice[] = [
  { name: "Fredoka", load: async () => {} },
  { name: "Nunito", load: () => Promise.all([import("@fontsource/nunito/400.css"), import("@fontsource/nunito/700.css")]) },
  { name: "Quicksand", load: () => Promise.all([import("@fontsource/quicksand/400.css"), import("@fontsource/quicksand/700.css")]) },
  { name: "Baloo 2", load: () => Promise.all([import("@fontsource/baloo-2/400.css"), import("@fontsource/baloo-2/700.css")]) },
  { name: "Comfortaa", load: () => Promise.all([import("@fontsource/comfortaa/400.css"), import("@fontsource/comfortaa/700.css")]) },
  { name: "Varela Round", load: () => import("@fontsource/varela-round/400.css") },
  { name: "Grandstander", load: () => Promise.all([import("@fontsource/grandstander/400.css"), import("@fontsource/grandstander/700.css")]) },
  { name: "Sniglet", load: () => Promise.all([import("@fontsource/sniglet/400.css"), import("@fontsource/sniglet/800.css")]) },
  { name: "Gluten", load: () => Promise.all([import("@fontsource/gluten/400.css"), import("@fontsource/gluten/700.css")]) },
  { name: "Chewy", load: () => import("@fontsource/chewy/400.css") },
  { name: "Patrick Hand", load: () => import("@fontsource/patrick-hand/400.css") },
  {
    name: "Mountains of Christmas",
    load: () => Promise.all([import("@fontsource/mountains-of-christmas/400.css"), import("@fontsource/mountains-of-christmas/700.css")]),
  },
  { name: "Lexend", load: () => Promise.all([import("@fontsource/lexend/400.css"), import("@fontsource/lexend/700.css")]) },
  {
    name: "Atkinson Hyperlegible",
    load: () => Promise.all([import("@fontsource/atkinson-hyperlegible/400.css"), import("@fontsource/atkinson-hyperlegible/700.css")]),
  },
];

export const DEFAULT_FONT = FONTS[0].name;

const loaded = new Map<string, Promise<unknown>>();

function find(name: string | undefined): FontChoice {
  return FONTS.find((f) => f.name === name) ?? FONTS[0];
}

/** Use `name` for everything inside `el` (unknown names fall back to the default). */
export function applyFont(el: HTMLElement, name: string | undefined): void {
  const font = find(name);
  if (!loaded.has(font.name)) loaded.set(font.name, font.load().catch(() => {}));
  el.style.setProperty("--font", `"${font.name}"`);
}
