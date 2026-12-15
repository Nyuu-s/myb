import "@fontsource/fredoka/400.css";
import "@fontsource/fredoka/700.css";
import "./style.css";
import { renderEditor } from "./editor.ts";
import { renderPlay } from "./play.ts";
import { leaveRoom, renderRoom } from "./room.ts";
import { stopAmbient } from "./themes.ts";
import { payloadFromHash } from "./share.ts";

const app = document.querySelector<HTMLElement>("#app")!;

// /<id>            live room (secrets for host / device links come as #host=… / #me=…)
// #b=<id>&…        live room, older link style
// /play#d=<payload> offline link (whole bingo in the URL; /#d= works too)
// (nothing)        editor
async function route(): Promise<void> {
  leaveRoom();
  stopAmbient(); // each page starts its own theme background

  // /play is only for offline links
  if (location.pathname === "/play" && !payloadFromHash()) return location.replace("/");

  const pathRoom = location.pathname.match(/^\/([a-z0-9]{6,12})\/?$/)?.[1];
  const hashRoom = location.hash.match(/^#b=([a-z0-9]{6,12})(?:&(.*))?$/);
  const payload = payloadFromHash();
  const room = pathRoom ?? hashRoom?.[1];
  document.body.dataset.view = payload || room ? "play" : "edit";

  if (room) {
    const params = new URLSearchParams(pathRoom ? location.hash.slice(1) : (hashRoom?.[2] ?? ""));
    void renderRoom(app, room, undefined, params);
  } else if (payload) void renderPlay(app, payload);
  else renderEditor(app);
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", () => void route());
void route();
