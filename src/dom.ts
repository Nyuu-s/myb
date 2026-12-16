type Attrs = Record<string, string | number | boolean | EventListener | undefined>;
type Child = Node | string | null | undefined | false;

/** Minimal element builder: h("button", { class: "x", onclick: fn }, "Label") */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "value" && "value" in el) (el as HTMLInputElement).value = String(v);
    else if (k === "checked" && "checked" in el) (el as HTMLInputElement).checked = Boolean(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export const DEFAULT_ACCENT = "#d6336c";

import { isHexColor } from "./color.ts";
import type { Category } from "./types.ts";
export { isHexColor };

/** Set (or clear, to fall back to the theme pink) the accent colour on an element. */
export function applyAccent(el: HTMLElement, color: string | undefined): void {
  if (!isHexColor(color)) {
    el.style.removeProperty("--accent");
    el.style.removeProperty("--on-accent");
    return;
  }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  el.style.setProperty("--accent", color);
  el.style.setProperty("--on-accent", lum > 0.4 ? "#1d1b18" : "#fff"); // readable text on accent buttons
}

/** Default colour of the i-th category: distinct, readable hues (golden-angle spacing), as #rrggbb. */
export function defaultCategoryColor(i: number): string {
  const h = (Math.round((i * 137.508 + 200) % 360)) / 360;
  const [s, l] = [0.65, 0.5];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = (t: number) => {
    t = (t + 1) % 1;
    const v = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${ch(h + 1 / 3)}${ch(h)}${ch(h - 1 / 3)}`;
}

/** Colour of a category: the one picked in the editor, or the default for its position. */
export function categoryColor(i: number, cat?: Category): string {
  return cat?.color && isHexColor(cat.color) ? cat.color : defaultCategoryColor(i);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Briefly swap a button's label (e.g. "Copied!"). */
export function flash(btn: HTMLButtonElement, label: string): void {
  const old = btn.textContent;
  btn.textContent = label;
  setTimeout(() => (btn.textContent = old), 1400);
}
