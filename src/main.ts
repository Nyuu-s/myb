import "@fontsource/fredoka/400.css";
import "@fontsource/fredoka/700.css";
import "./style.css";
import { renderEditor } from "./editor.ts";
import { renderPlay } from "./play.ts";
import { leaveRoom, renderRoom } from "./room.ts";
import { stopAmbient } from "./themes.ts";
import { payloadFromHash } from "./share.ts";

const app = document.querySelector<HTMLElement>("#app")!;

// #d=<payload>  offline link (whole bingo in the URL)
// #b=<id>       live room on the server (short link /b/<id> redirects here)
// (nothing)     editor
function route(): void {
  leaveRoom();
  stopAmbient(); // each page starts its own theme background
  const payload = payloadFromHash();
  const room = location.hash.match(/^#b=([a-z0-9]{6,12})$/)?.[1];
  document.body.dataset.view = payload || room ? "play" : "edit";
  if (room) void renderRoom(app, room);
  else if (payload) void renderPlay(app, payload);
  else renderEditor(app);
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", route);
route();
