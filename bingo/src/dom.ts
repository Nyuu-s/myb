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

export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
}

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

/** Distinct, readable colour per category index. */
export function categoryColor(i: number): string {
  const hue = (i * 137.508 + 200) % 360; // golden-angle spacing
  return `hsl(${hue.toFixed(0)} 65% 50%)`;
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
