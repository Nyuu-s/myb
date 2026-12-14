import { h } from "./dom.ts";
import { L, LANGS, type Lang, lang, setLang } from "./i18n.ts";

/** Small language picker. Changing it re-renders the current page (via the router). */
export function langSwitch(): HTMLSelectElement {
  const select = h(
    "select",
    { class: "lang", "aria-label": L().common.language, title: L().common.language },
    ...LANGS.map((l) => h("option", { value: l.id, selected: l.id === lang() }, l.label)),
  );
  select.addEventListener("change", () => {
    setLang(select.value as Lang);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  return select;
}
