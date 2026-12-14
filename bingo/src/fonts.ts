// Fonts you can pick in the editor. Only names from this list are ever loaded,
// so a share link can't make the page fetch anything else.
// `query` is the Google Fonts css2 "family=" value.

export interface FontChoice {
  name: string;
  query: string;
}

export const FONTS: FontChoice[] = [
  { name: "Fredoka", query: "Fredoka:wght@400;600;700" },
  { name: "Nunito", query: "Nunito:wght@400;700" },
  { name: "Quicksand", query: "Quicksand:wght@400;700" },
  { name: "Baloo 2", query: "Baloo+2:wght@400;700" },
  { name: "Comfortaa", query: "Comfortaa:wght@400;700" },
  { name: "Varela Round", query: "Varela+Round" },
  { name: "Grandstander", query: "Grandstander:wght@400;700" },
  { name: "Sniglet", query: "Sniglet:wght@400;800" },
  { name: "Gluten", query: "Gluten:wght@400;700" },
  { name: "Chewy", query: "Chewy" },
  { name: "Patrick Hand", query: "Patrick+Hand" },
  { name: "Mountains of Christmas", query: "Mountains+of+Christmas:wght@400;700" },
  { name: "Lexend", query: "Lexend:wght@400;700" },
  { name: "Atkinson Hyperlegible", query: "Atkinson+Hyperlegible:wght@400;700" },
];

export const DEFAULT_FONT = FONTS[0].name;

function find(name: string | undefined): FontChoice {
  return FONTS.find((f) => f.name === name) ?? FONTS[0];
}

/** Load the font's stylesheet once (Fredoka is already linked in index.html). */
function load(font: FontChoice): void {
  const id = "font-" + font.query.split(":")[0];
  if (font.name === DEFAULT_FONT || document.getElementById(id)) return;
  const link = document.createElement("link");
  link.id = id;
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${font.query}&display=swap`;
  document.head.append(link);
}

/** Use `name` for everything inside `el` (unknown names fall back to the default). */
export function applyFont(el: HTMLElement, name: string | undefined): void {
  const font = find(name);
  load(font);
  el.style.setProperty("--font", `"${font.name}"`);
}
