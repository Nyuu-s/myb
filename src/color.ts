/** "#rrggbb" only: accent colours from share links / files are checked with this. */
export function isHexColor(v: unknown): v is string {
  return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
}
