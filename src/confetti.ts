// Small confetti burst, no dependencies. Draws on a temporary full-screen canvas
// that removes itself when the last piece has fallen. Skipped when the user
// prefers reduced motion.

interface Piece {
  x: number; y: number; vx: number; vy: number;
  rot: number; vr: number; w: number; h: number;
  color: string; shape: 0 | 1; // 0 = strip, 1 = dot
  tilt: number; vt: number;
}

export interface ConfettiOptions {
  /** Number of pieces. */
  count?: number;
  colors?: string[];
  /** "burst" pops from a point, "cannons" shoots from both bottom corners. */
  mode?: "burst" | "cannons";
  /** Burst origin in viewport px (default: top-centre). */
  origin?: { x: number; y: number };
}

const DEFAULT_COLORS = ["#e03131", "#2f9e44", "#1971c2", "#f08c00", "#ae3ec9", "#fcc419", "#ffffff"];

export function confetti(opts: ConfettiOptions = {}): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth, H = window.innerHeight;
  const canvas = document.createElement("canvas");
  canvas.className = "confetti";
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  document.body.append(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);

  const colors = opts.colors?.length ? opts.colors : DEFAULT_COLORS;
  const count = opts.count ?? 120;
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  const pieces: Piece[] = [];

  const add = (x: number, y: number, angle: number, spread: number, speed: number) => {
    const a = angle + rand(-spread, spread);
    const v = speed * rand(0.55, 1.1);
    pieces.push({
      x, y,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      rot: rand(0, Math.PI * 2), vr: rand(-0.25, 0.25),
      w: rand(6, 11), h: rand(3, 6),
      color: colors[Math.floor(Math.random() * colors.length)],
      shape: Math.random() < 0.8 ? 0 : 1,
      tilt: rand(0, Math.PI * 2), vt: rand(0.05, 0.15),
    });
  };

  const speed = Math.max(9, Math.min(W, H) / 45);
  if (opts.mode === "cannons") {
    for (let i = 0; i < count; i++) {
      const left = i % 2 === 0;
      add(left ? 0 : W, H, left ? -Math.PI / 3 : (-2 * Math.PI) / 3, 0.35, speed * 1.5);
    }
  } else {
    const o = opts.origin ?? { x: W / 2, y: H * 0.2 };
    for (let i = 0; i < count; i++) add(o.x, o.y, -Math.PI / 2, Math.PI * 0.55, speed);
  }

  const gravity = 0.32, drag = 0.985;
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(2.5, (now - last) / 16.67); // frames at 60fps, capped after tab switches
    last = now;
    ctx.clearRect(0, 0, W, H);
    let alive = 0;
    for (const p of pieces) {
      p.vx *= Math.pow(drag, dt);
      p.vy = p.vy * Math.pow(drag, dt) + gravity * dt;
      p.x += p.vx * dt + Math.sin(p.tilt) * 0.6;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.tilt += p.vt * dt;
      if (p.y > H + 20) continue;
      alive++;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 0) {
        ctx.scale(1, Math.cos(p.tilt)); // flutter
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.h * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    if (alive > 0) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}
