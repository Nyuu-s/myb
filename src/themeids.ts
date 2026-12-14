// Theme ids, without any drawing code, so the server can validate them too.
export const THEME_IDS = ["winter", "halloween", "valentine", "party"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export function isThemeId(v: unknown): v is ThemeId {
  return (THEME_IDS as readonly unknown[]).includes(v);
}
