// Snow caps on a title, drawn on canvases laid over each word.
// How it works: each word is rendered off-screen with the same font, the top edge of
// every column of ink is found, then overlapping blobs are piled along those edges
// (with random drips hanging down the letters) and painted with a rim and some shading.
// Works with any font, and redraws when fonts load or the title is resized/wrapped.

import { rng } from "./generate.ts";

/** Look of the caps. Sizes are fractions of the title's font size. */
export interface CapStyle {
  size: number; // base blob radius: the main "thickness"
  lumpMin: number; // smallest blob, × size
  lumpRange: number; // extra size on the biggest blobs (0 = perfectly even)
  sink: number; // how far blob centres sit below the letter top, × size (lower = piles higher)
  depth: number; // how far down a letter it may still settle (higher = more coverage)
  dripGap: readonly [number, number]; // distance between drips: min + random range, × size
  dripLen: readonly [number, number]; // blobs per drip: min + random extra
  rimWidth: number; // outline width in CSS px
  rim: string;
  shade: string;
  top: string;
}

// ---- Tweak the looks here ----
export const SNOW: CapStyle = {
  size: 0.055,
  lumpMin: 0.75,
  lumpRange: 0.55,
  sink: 0.3,
  depth: 0.2,
  dripGap: [3, 6],
  dripLen: [1, 2],
  rimWidth: 1.3,
  rim: "rgba(118, 142, 172, 0.9)",
  shade: "#d4e3f2",
  top: "#ffffff",
};

/** Green slime for Halloween: thinner cap, more and longer drips. */
export const SLIME: CapStyle = {
  size: 0.05,
  lumpMin: 0.7,
  lumpRange: 0.4,
  sink: 0.45,
  depth: 0.22,
  dripGap: [2, 4],
  dripLen: [2, 4],
  rimWidth: 1.2,
  rim: "rgba(30, 70, 20, 0.85)",
  shade: "#4caf2e",
  top: "#8ce06a",
};

/** Replace `el`'s content with `text`, topped with snow (or `style`). Text stays real text (selectable, readable by screen readers). */
export function snowify(el: HTMLElement, text: string, style: CapStyle = SNOW): void {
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
      spans.forEach((w, i) => drawWord(w, text + "#" + i, style));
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

function drawWord(word: HTMLSpanElement, seedText: string, st: CapStyle): void {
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
  const drop = fs * st.depth * dpr;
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
  const r = fs * st.size * dpr;
  const p1 = rand() * 6.28, p2 = rand() * 6.28;
  const f1 = 1 / (r * 1.7), f2 = 1 / (r * 0.75);
  const lump = (x: number) => 0.5 + 0.3 * Math.sin(x * f1 + p1) + 0.2 * Math.sin(x * f2 + p2);

  const blobs: [number, number, number][] = [];
  const step = Math.max(1, r * 0.35);
  let nextDrip = r * (st.dripGap[0] / 1.5 + rand() * st.dripGap[1] * 0.66);
  let along = 0;
  for (let x = 0; x < Wd; x += step) {
    const xi = Math.floor(x);
    const t = capped[xi];
    if (t < 0) {
      along = 0;
      continue;
    }
    const rr = r * (st.lumpMin + st.lumpRange * lump(x));
    blobs.push([x, t + r * st.sink, rr]);
    along += step;
    // drips only where there's letter underneath to hang on, not at the very edge of a stroke
    if (along > nextDrip && capped[Math.floor(x - r)] >= 0 && capped[Math.floor(x + r)] >= 0 && ink(x, t + r * 2.6)) {
      const len = st.dripLen[0] + Math.floor(rand() * (st.dripLen[1] + 1));
      for (let k = 1; k <= len; k++) blobs.push([x + (rand() - 0.5) * r * 0.2, t + r * (0.4 + k * 0.65), r * Math.max(0.3, 0.7 - k * 0.13)]);
      along = 0;
      nextDrip = r * (st.dripGap[0] + rand() * st.dripGap[1]);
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
  layer(st.rim, st.rimWidth * dpr, 0.6 * dpr);
  layer(st.shade, 0, 0);
  layer(st.top, 0, -r * 0.14, 0.9);
}
