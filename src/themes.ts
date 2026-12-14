import type { BingoDef } from "./types.ts";
import { SLIME, SNOW, type CapStyle, snowify } from "./snow.ts";

// Seasonal themes: a title effect, a suggested accent colour and a light animated
// background. The background lives on a fixed canvas behind the page; the grid
// cells are opaque, so particles only show in the margins.

export type ThemeId = "winter" | "halloween" | "valentine" | "party";
type Ambient = "snow" | "bats" | "hearts" | "confetti";

export interface Theme {
  id: ThemeId;
  accent: string;
  title?: CapStyle;
  ambient: Ambient;
}

export const THEMES: Theme[] = [
  { id: "winter", accent: "#c92a2a", title: SNOW, ambient: "snow" },
  { id: "halloween", accent: "#e8590c", title: SLIME, ambient: "bats" },
  { id: "valentine", accent: "#d6336c", ambient: "hearts" },
  { id: "party", accent: "#7048e8", ambient: "confetti" },
];

export function isThemeId(v: unknown): v is ThemeId {
  return THEMES.some((t) => t.id === v);
}

/** The bingo's theme. Older bingos only had `snow: true`, which is the winter title. */
export function themeOf(def: Pick<BingoDef, "theme" | "snow">): Theme | null {
  if (def.theme) return THEMES.find((t) => t.id === def.theme) ?? null;
  return def.snow ? { ...THEMES[0], ambient: "snow" } : null;
}

/** Apply the theme's title effect (if any) to a title element. */
export function decorateTitle(el: HTMLElement, def: BingoDef): void {
  const theme = themeOf(def);
  if (!theme) return;
  el.classList.add("themed"); // title in the accent colour
  if (theme.title) snowify(el, def.title, theme.title);
}

// ---------- ambient background ----------

let stop: (() => void) | null = null;

export function stopAmbient(): void {
  stop?.();
  stop = null;
}

/** Start (or switch) the animated background for a bingo. */
export function startAmbient(def: Pick<BingoDef, "theme" | "snow">): void {
  const kind = themeOf(def)?.ambient;
  stopAmbient();
  if (!kind || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  const canvas = document.createElement("canvas");
  canvas.className = "ambient";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d")!;
  const dark = () => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;

  let W = 0, H = 0, dpr = 1;
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);

  const count = Math.round(Math.min(70, (W * H) / 22000)) || 20;
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  const confettiColors = ["#e03131", "#2f9e44", "#1971c2", "#f08c00", "#ae3ec9", "#fcc419"];

  type P = { x: number; y: number; s: number; vx: number; vy: number; ph: number; c: string };
  const spawn = (initial: boolean): P => {
    const p: P = { x: rand(0, W), y: 0, s: 1, vx: 0, vy: 0, ph: rand(0, Math.PI * 2), c: "" };
    switch (kind) {
      case "snow":
        p.s = rand(1.5, 4);
        p.vy = rand(0.3, 0.9);
        p.y = initial ? rand(0, H) : -10;
        break;
      case "hearts":
        p.s = rand(6, 13);
        p.vy = -rand(0.25, 0.6);
        p.y = initial ? rand(0, H) : H + 20;
        break;
      case "confetti":
        p.s = rand(4, 8);
        p.vy = rand(0.35, 0.8);
        p.y = initial ? rand(0, H) : -10;
        p.c = confettiColors[Math.floor(Math.random() * confettiColors.length)];
        break;
      case "bats":
        p.s = rand(14, 26);
        p.vx = rand(0.6, 1.4) * (Math.random() < 0.5 ? -1 : 1);
        p.vy = rand(-0.15, 0.15);
        p.x = initial ? rand(0, W) : p.vx > 0 ? -30 : W + 30;
        p.y = rand(0, H * 0.8);
        break;
    }
    return p;
  };
  const ps = Array.from({ length: kind === "bats" ? Math.ceil(count / 5) : count }, () => spawn(true));

  const heart = (s: number) => {
    ctx.beginPath();
    ctx.moveTo(0, s * 0.3);
    ctx.bezierCurveTo(-s, -s * 0.4, -s * 0.4, -s, 0, -s * 0.45);
    ctx.bezierCurveTo(s * 0.4, -s, s, -s * 0.4, 0, s * 0.3);
    ctx.fill();
  };
  const bat = (s: number, flap: number) => {
    const w = s, wy = -s * 0.5 * flap;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-w * 0.5, wy - s * 0.1, -w, wy);
    ctx.quadraticCurveTo(-w * 0.7, wy * 0.2 + s * 0.15, -w * 0.45, s * 0.2);
    ctx.quadraticCurveTo(-w * 0.2, s * 0.1, 0, s * 0.35);
    ctx.quadraticCurveTo(w * 0.2, s * 0.1, w * 0.45, s * 0.2);
    ctx.quadraticCurveTo(w * 0.7, wy * 0.2 + s * 0.15, w, wy);
    ctx.quadraticCurveTo(w * 0.5, wy - s * 0.1, 0, 0);
    ctx.fill();
  };

  let raf = 0;
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(3, (now - last) / 16.67);
    last = now;
    ctx.clearRect(0, 0, W, H);
    const isDark = dark();
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.ph += 0.02 * dt;
      p.x += (p.vx + (kind === "bats" ? 0 : Math.sin(p.ph) * 0.3)) * dt;
      p.y += (p.vy + (kind === "bats" ? Math.sin(p.ph * 2) * 0.3 : 0)) * dt;
      const out = p.y > H + 30 || p.y < -40 || p.x < -60 || p.x > W + 60;
      if (out) {
        ps[i] = spawn(false);
        continue;
      }
      ctx.save();
      ctx.translate(p.x, p.y);
      switch (kind) {
        case "snow":
          ctx.fillStyle = isDark ? "rgba(255,255,255,.75)" : "rgba(150,175,205,.55)";
          ctx.beginPath();
          ctx.arc(0, 0, p.s, 0, Math.PI * 2);
          ctx.fill();
          break;
        case "hearts":
          ctx.rotate(Math.sin(p.ph) * 0.3);
          ctx.fillStyle = isDark ? "rgba(240,101,149,.45)" : "rgba(214,51,108,.28)";
          heart(p.s);
          break;
        case "confetti":
          ctx.rotate(p.ph * 2);
          ctx.scale(1, Math.cos(p.ph * 3));
          ctx.globalAlpha = 0.45;
          ctx.fillStyle = p.c;
          ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
          break;
        case "bats":
          if (p.vx < 0) ctx.scale(-1, 1);
          ctx.fillStyle = isDark ? "rgba(200,170,240,.6)" : "rgba(40,20,60,.45)";
          bat(p.s, Math.sin(p.ph * 9));
          break;
      }
      ctx.restore();
    }
    raf = requestAnimationFrame(frame);
  };
  const onVisibility = () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  raf = requestAnimationFrame(frame);

  stop = () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVisibility);
    canvas.remove();
  };
}
