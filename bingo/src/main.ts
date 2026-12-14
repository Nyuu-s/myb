import "@fontsource/fredoka/400.css";
import "@fontsource/fredoka/700.css";
import "./style.css";
import { renderEditor } from "./editor.ts";
import { renderPlay } from "./play.ts";
import { payloadFromHash } from "./share.ts";

const app = document.querySelector<HTMLElement>("#app")!;

function route(): void {
  const payload = payloadFromHash();
  document.body.dataset.view = payload ? "play" : "edit";
  if (payload) void renderPlay(app, payload);
  else renderEditor(app);
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);
route();
