// Snow caps on a title, drawn on canvases laid over each word.
// How it works: each word is rendered off-screen with the same font, the top edge of
// every column of ink is found, then overlapping blobs are piled along those edges
// (with random drips hanging down the letters) and painted with a rim and some shading.
// Works with any font, and redraws when fonts load or the title is resized/wrapped.

import { rng } from "./generate.ts";

// ---- Tweak the look here. Sizes are fractions of the title's font size. ----
const SNOW_SIZE = 0.055; // base blob radius: the main "thickness" of the snow
const SNOW_LUMP_MIN = 0.75; // smallest blob, × SNOW_SIZE
const SNOW_LUMP_RANGE = 0.55; // extra size on the biggest blobs (0 = perfectly even snow)
const SNOW_SINK = 0.3; // how far blob centres sit below the letter top, × SNOW_SIZE (lower = snow piles higher)
const SNOW_DEPTH = 0.2; // how far down a letter snow may still settle (higher = more coverage)
const DRIP_GAP = [3, 6] as const; // distance between drips: min + random range, × SNOW_SIZE
const RIM_WIDTH = 1.3; // outline width in CSS px
const RIM = "rgba(118, 142, 172, 0.9)";
const SHADE = "#d4e3f2";
const SNOW = "#ffffff";

/** Replace `el`'s content with `text`, topped with snow. Text stays real text (selectable, readable by screen readers). */
export function snowify(el: HTMLElement, text: string): void {
  el.classList.add("snowy");
  el.replaceChildren();
  const words = text.split(/(\s+)/);
  const spans: HTMLSpanElement[] = [];
  for (const part of words) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      el.append(part);
      continue;
    }
    const word = document.createElement("span");
    word.className = "snow-word";
    word.dataset.text = part;
    const baseline = document.createElement("span");
    baseline.className = "snow-baseline";
    word.append(baseline, part);
    el.append(word);
    spans.push(word);
  }

  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!el.isConnected) return;
      spans.forEach((w, i) => drawWord(w, text + "#" + i));
    });
  };

  new ResizeObserver(redraw).observe(el);
  document.fonts?.ready.then(redraw);
  document.fonts?.addEventListener?.("loadingdone", redraw);
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function drawWord(word: HTMLSpanElement, seedText: string): void {
  const wordText = word.dataset.text ?? "";
  const cs = getComputedStyle(word);
  const fs = parseFloat(cs.fontSize);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const rect = word.getBoundingClientRect();
  if (rect.width === 0) return;
  const baselineY = word.querySelector(".snow-baseline")!.getBoundingClientRect().bottom - rect.top;

  const padX = fs * 0.25;
  const padTop = fs * 0.3;
  const W = rect.width + padX * 2;
  const H = rect.height + padTop;
  const Wd = Math.ceil(W * dpr);
  const Hd = Math.ceil(H * dpr);

  // 1. glyph mask, rendered exactly where the real text is
  const mask = document.createElement("canvas");
  mask.width = Wd;
  mask.height = Hd;
  const m = mask.getContext("2d", { willReadFrequently: true })!;
  m.scale(dpr, dpr);
  m.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  if (cs.letterSpacing !== "normal" && "letterSpacing" in m) {
    (m as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = cs.letterSpacing;
  }
  m.textBaseline = "alphabetic";
  m.fillText(wordText, padX, padTop + baselineY);
  const alpha = m.getImageData(0, 0, Wd, Hd).data;
  const ink = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < Wd && y < Hd && alpha[(Math.round(y) * Wd + Math.round(x)) * 4 + 3] > 128;

  // 2. top edge of each column
  const top = new Int32Array(Wd).fill(-1);
  for (let x = 0; x < Wd; x++) {
    for (let y = 0; y < Hd; y++) {
      if (alpha[(y * Wd + x) * 4 + 3] > 128) {
        top[x] = y;
        break;
      }
    }
  }

  // Keep only surfaces near the local top of their letter, so snow sits on tops
  // instead of filling valleys (inside of an M, between the humps of an m, …).
  const run = new Int32Array(Wd).fill(-1);
  for (let x = 0, id = 0; x < Wd; x++) {
    if (top[x] < 0) continue;
    run[x] = x > 0 && run[x - 1] >= 0 ? run[x - 1] : ++id;
  }
  const win = Math.round(fs * 0.22 * dpr);
  const drop = fs * SNOW_DEPTH * dpr;
  const capped = new Int32Array(Wd).fill(-1);
  for (let x = 0; x < Wd; x++) {
    if (top[x] < 0) continue;
    let highest = top[x];
    for (let k = Math.max(0, x - win); k <= Math.min(Wd - 1, x + win); k++) {
      if (run[k] === run[x] && top[k] < highest) highest = top[k];
    }
    if (top[x] - highest <= drop) capped[x] = top[x];
  }

  // 3. blobs along the edges + drips
  const rand = rng(hash(seedText));
  const r = fs * SNOW_SIZE * dpr;
  const p1 = rand() * 6.28, p2 = rand() * 6.28;
  const f1 = 1 / (r * 1.7), f2 = 1 / (r * 0.75);
  const lump = (x: number) => 0.5 + 0.3 * Math.sin(x * f1 + p1) + 0.2 * Math.sin(x * f2 + p2);

  const blobs: [number, number, number][] = [];
  const step = Math.max(1, r * 0.35);
  let nextDrip = r * (DRIP_GAP[0] / 1.5 + rand() * DRIP_GAP[1] * 0.66);
  let along = 0;
  for (let x = 0; x < Wd; x += step) {
    const xi = Math.floor(x);
    const t = capped[xi];
    if (t < 0) {
      along = 0;
      continue;
    }
    const rr = r * (SNOW_LUMP_MIN + SNOW_LUMP_RANGE * lump(x));
    blobs.push([x, t + r * SNOW_SINK, rr]);
    along += step;
    // drips only where there's letter underneath to hang on, not at the very edge of a stroke
    if (along > nextDrip && capped[Math.floor(x - r)] >= 0 && capped[Math.floor(x + r)] >= 0 && ink(x, t + r * 2.6)) {
      const len = 1 + Math.floor(rand() * 3);
      for (let k = 1; k <= len; k++) blobs.push([x + (rand() - 0.5) * r * 0.2, t + r * (0.4 + k * 0.65), r * (0.7 - k * 0.13)]);
      along = 0;
      nextDrip = r * (DRIP_GAP[0] + rand() * DRIP_GAP[1]);
    }
  }

  // 4. paint: rim, shade, then snow slightly higher so the bottom of each blob looks shaded
  let canvas = word.querySelector<HTMLCanvasElement>("canvas.snow");
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.className = "snow";
    canvas.setAttribute("aria-hidden", "true");
    word.append(canvas);
  }
  canvas.width = Wd;
  canvas.height = Hd;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  canvas.style.left = `${-padX}px`;
  canvas.style.top = `${-padTop}px`;
  const c = canvas.getContext("2d")!;
  const layer = (color: string, grow: number, dy: number, scale = 1) => {
    c.fillStyle = color;
    c.beginPath();
    for (const [x, y, rr] of blobs) {
      c.moveTo(x + rr * scale + grow, y + dy);
      c.arc(x, y + dy, rr * scale + grow, 0, Math.PI * 2);
    }
    c.fill();
  };
  c.clearRect(0, 0, Wd, Hd);
  layer(RIM, RIM_WIDTH * dpr, 0.6 * dpr);
  layer(SHADE, 0, 0);
  layer(SNOW, 0, -r * 0.14, 0.9);
}
