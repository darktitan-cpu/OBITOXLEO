import { useEffect, useRef } from "react";

export type GradientASCIIProps = {
  colors?: string[];
  shape?: "horizon" | "radial" | "wave";
  characters?: string;
  cellSize?: number;
  density?: number;
  glyphOpacity?: number;
  glow?: number;
  depthOfField?: number;
  flicker?: number;
  softness?: number;
  scale?: number;
  flow?: number;
  speed?: number;
  gradientOpacity?: number;
  grain?: number;
  variation?: number;
  mouseInteraction?: boolean;
  scrambleRadius?: number;
  clickEffect?: "burst" | "none";
  intro?: boolean;
  lightMode?: boolean;
  className?: string;
  style?: React.CSSProperties;
};

const gClamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const gLerp = (a: number, b: number, t: number) => a + (b - a) * t;

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Deterministic pseudo-random per (seed, frame bucket) — stable flicker. */
function hashRand(seed: number, bucket: number): number {
  const x = Math.sin(seed * 127.1 + bucket * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export default function GradientASCII({
  colors = ["#1e3fd8", "#f6f8ff", "#a5d8ff", "#38bdf8"],
  shape = "horizon",
  characters = " 01",
  cellSize = 18,
  density = 0.8,
  glyphOpacity = 0.85,
  glow = 0.4,
  depthOfField = 0,
  flicker = 0.2,
  softness = 0.5,
  scale = 1.45,
  flow = 0.5,
  speed = 1,
  gradientOpacity = 0.9,
  grain = 0.13,
  variation = 0,
  mouseInteraction = true,
  scrambleRadius = 0.32,
  clickEffect = "burst",
  intro = true,
  lightMode = true,
  className,
  style,
}: GradientASCIIProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const optsRef = useRef({ colors, shape, characters, cellSize, density, glyphOpacity, glow, depthOfField, flicker, softness, scale, flow, speed, gradientOpacity, grain, variation, mouseInteraction, scrambleRadius, clickEffect, intro, lightMode });
  optsRef.current = { colors, shape, characters, cellSize, density, glyphOpacity, glow, depthOfField, flicker, softness, scale, flow, speed, gradientOpacity, grain, variation, mouseInteraction, scrambleRadius, clickEffect, intro, lightMode };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const o = optsRef.current;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const rgbStops = o.colors.map(hexToRgb);
    const colorCache = new Map<string, string>();
    const sampleColor = (v: number): string => {
      const key = String(Math.round(gClamp(v, 0, 1) * 40));
      const hit = colorCache.get(key);
      if (hit) return hit;
      const t = gClamp(v, 0, 1) * (rgbStops.length - 1);
      const i = Math.min(Math.floor(t), rgbStops.length - 2);
      const f = t - i;
      const a = rgbStops[i], b = rgbStops[i + 1];
      const out = `rgb(${Math.round(gLerp(a[0], b[0], f))},${Math.round(gLerp(a[1], b[1], f))},${Math.round(gLerp(a[2], b[2], f))})`;
      colorCache.set(key, out);
      return out;
    };

    let w = 0, h = 0, cols = 0, rows = 0;
    const seeds: number[] = [];
    const pointer = { x: -9999, y: -9999, inside: false };
    const burst = { x: 0, y: 0, t: -9999 };
    const startTime = performance.now();
    let raf = 0;
    let lastDraw = 0;
    let destroyed = false;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = rect.width; h = rect.height;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(w / o.cellSize);
      rows = Math.ceil(h / o.cellSize);
      seeds.length = 0;
      for (let i = 0; i < cols * rows; i++) seeds.push(Math.random() * 1000);
      colorCache.clear();
      if (reduceMotion) draw(performance.now(), true);
    };

    const fieldValue = (nx: number, ny: number, time: number): number => {
      if (o.shape === "radial") {
        const d = Math.hypot(nx - 0.5, ny - 0.45);
        return gClamp(1 - d * 1.5 + Math.sin(d * 22 * o.scale - time * 1.4) * 0.08 * o.flow, 0, 1);
      }
      if (o.shape === "wave") {
        const v = 0.55 + Math.sin(nx * 9 * o.scale + time * 1.1 + ny * 5 * o.flow) * 0.28;
        return gClamp(v + (ny - 0.5) * -0.3, 0, 1);
      }
      // horizon: bright band that undulates across the frame
      const horizonY = 0.62 + Math.sin(nx * Math.PI * 2 * 0.5 * o.scale + time * 0.6) * 0.035 + Math.sin(nx * 11 * o.scale + time * 0.35) * 0.014;
      const d = Math.abs(ny - horizonY);
      const wave = Math.sin(nx * 10 * o.scale + time * 1.2 + ny * 4 * o.flow) * 0.5 + 0.5;
      return gClamp(1 - d * 1.7 + (wave - 0.5) * 0.4 * o.flow + Math.sin(ny * 13 * o.scale - time * 0.8) * 0.05, 0, 1);
    };

    const draw = (now: number, force = false) => {
      if (destroyed || w === 0 || h === 0) return;
      if (!force && now - lastDraw < 33) return; // ~30fps is plenty for glyphs
      lastDraw = now;
      const time = now * 0.001 * o.speed;
      const bucket = Math.floor(now / 90);
      const introT = o.intro ? gClamp((now - startTime) / 1400, 0, 1) : 1;
      const baseAlpha = o.gradientOpacity * introT;
      ctx.clearRect(0, 0, w, h);
      if (!o.lightMode) {
        ctx.fillStyle = "rgba(2,6,23,0.35)";
        ctx.fillRect(0, 0, w, h);
      }
      ctx.font = `${o.cellSize}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const chars = o.characters.length ? o.characters : " 01";
      const glyphs = chars.replace(/\s/g, "").split("");
      const spaceChar = chars.includes(" ") ? " " : "";
      const radiusPx = o.scrambleRadius * Math.min(w, h) * 0.55;
      const burstAge = now - burst.t;
      const burstActive = o.clickEffect === "burst" && burstAge >= 0 && burstAge < 950;
      const burstRadius = burstAge * 0.55;

      for (let gy = 0; gy < rows; gy++) {
        const ny = (gy + 0.5) / rows;
        const py = gy * o.cellSize + o.cellSize / 2;
        // soft edge fade
        const edge = gClamp(Math.min(ny, 1 - ny) * 6, 0, 1);
        const soft = 1 - o.softness * 0.55 * (1 - edge);
        for (let gx = 0; gx < cols; gx++) {
          const idx = gy * cols + gx;
          const seed = seeds[idx] ?? idx;
          const nx = (gx + 0.5) / cols;
          const px = gx * o.cellSize + o.cellSize / 2;
          let v = fieldValue(nx, ny, time);
          if (o.variation > 0) v = gClamp(v + (hashRand(seed, bucket) - 0.5) * o.variation * 0.2, 0, 1);

          let ch = v > 0.68 ? (glyphs[1] ?? "1") : v > 0.3 ? (glyphs[0] ?? "0") : spaceChar;
          const r = hashRand(seed, bucket);
          if (r > o.density && v < 0.85) ch = spaceChar;
          if (o.flicker > 0 && hashRand(seed + 7, bucket) < o.flicker * 0.35 && glyphs.length) {
            ch = glyphs[Math.floor(hashRand(seed + 13, bucket) * glyphs.length)];
          }
          if (!ch || ch === " ") continue;

          let boost = 0;
          if (o.mouseInteraction && pointer.inside) {
            const d = Math.hypot(px - pointer.x, py - pointer.y);
            if (d < radiusPx) {
              ch = glyphs.length ? glyphs[Math.floor(hashRand(seed + bucket, bucket * 3 + gx) * glyphs.length)] : ch;
              boost = 1 - d / radiusPx;
              v = gClamp(v + boost * 0.45, 0, 1);
            }
          }
          if (burstActive) {
            const d = Math.hypot(px - burst.x, py - burst.y);
            if (Math.abs(d - burstRadius) < 56 && d < 520) {
              ch = glyphs.length ? glyphs[Math.floor(hashRand(seed + Math.floor(burstAge / 40), gx + gy) * glyphs.length)] : ch;
              boost = Math.max(boost, 0.8);
            }
          }

          const dofFade = o.depthOfField > 0 ? 1 - o.depthOfField * Math.abs(ny - 0.5) * 0.6 : 1;
          ctx.globalAlpha = gClamp(baseAlpha * o.glyphOpacity * (0.3 + v * 0.7) * soft * dofFade + boost * 0.25, 0, 1);
          ctx.fillStyle = sampleColor(v);
          if (o.glow > 0 && v > 0.55) {
            ctx.shadowBlur = o.glow * 16 * v;
            ctx.shadowColor = o.colors[0];
          } else {
            ctx.shadowBlur = 0;
          }
          ctx.fillText(ch, px, py);
        }
      }
      ctx.shadowBlur = 0;

      if (o.grain > 0) {
        const n = Math.min(900, Math.floor((w * h) / 2600));
        ctx.globalAlpha = o.grain * 0.16 * introT;
        for (let i = 0; i < n; i++) {
          ctx.fillStyle = hashRand(i, bucket) > 0.5 ? "#ffffff" : "#000000";
          ctx.fillRect(hashRand(i + 1, bucket) * w, hashRand(i + 2, bucket) * h, 1.4, 1.4);
        }
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      draw(now);
      raf = requestAnimationFrame(loop);
    };

    const toLocal = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onMove = (e: PointerEvent) => {
      const p = toLocal(e);
      pointer.x = p.x; pointer.y = p.y; pointer.inside = true;
    };
    const onDown = (e: PointerEvent) => {
      if (o.clickEffect !== "burst") return;
      const p = toLocal(e);
      burst.x = p.x; burst.y = p.y; burst.t = performance.now();
    };
    const onLeave = () => { pointer.inside = false; pointer.x = -9999; pointer.y = -9999; };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    if (!reduceMotion) raf = requestAnimationFrame(loop);

    return () => {
      destroyed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerleave", onLeave);
    };
    // Rebuilds on resize; visual props are read live via optsRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{ width: "100%", height: "100%", display: "block", ...style }}
      aria-hidden="true"
    />
  );
}
