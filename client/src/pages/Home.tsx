/**
 * OBITOXLEO — single-file page.
 *
 * Everything for this page lives in this file:
 *   1. GradientASCII (inlined below — animated 0/1 background)
 *   2. ParticleText  (inlined below — particle headline)
 *   3. ALL_COUNTRIES (inlined below — 248 dial codes, Nigeria default)
 *   4. Home          (phone input + console log + footer)
 *
 * To move the whole page elsewhere, copy this file as-is (plus the
 * shared UI imports at the top).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Copy,
  Eraser,
  Link2,
  LoaderCircle,
  Phone,
  Bomb,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  Timer,
} from "lucide-react";
import VaultKeypad from "../components/VaultKeypad";


type ParticleTextProps = {
  text: string;
  particleSize?: number;
  density?: number;
  color?: string;
  highlightColor?: string;
  highlightMode?: "motion" | "none";
  shape?: "circle" | "square";
  intro?: "gather" | "none";
  scatter?: number;
  gatherDuration?: number;
  stagger?: number;
  clickBurst?: boolean;
  burstStrength?: number;
  pointerRepel?: number;
  repelRadius?: number;
  idleDrift?: number;
  trigger?: "mount" | "inview";
  fontSize?: string;
  fontWeight?: number;
  fontFamily?: string;
  glow?: boolean;
  accentChar?: string;
  accentColor?: string;
  accentParticleScale?: number;
  className?: string;
};

type Particle = {
  x: number; y: number; vx: number; vy: number;
  tx: number; ty: number;
  gx: number; gy: number; hot: boolean; accent: boolean;
  delay: number; dur: number; t0: number;
  phase: number; speed: number; bright: number;
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** Resolve a CSS font-size (px / rem / clamp(min, vw, max)) to pixels. */
function resolveFontPx(fontSize: string): number {
  const m = fontSize.match(/clamp\(\s*([\d.]+)(rem|px)\s*,\s*([\d.]+)vw\s*,\s*([\d.]+)(rem|px)\s*\)/);
  if (m) {
    const toPx = (v: string, u: string) => parseFloat(v) * (u === "rem" ? 16 : 1);
    return clamp((parseFloat(m[3]) / 100) * window.innerWidth, toPx(m[1], m[2]), toPx(m[4], m[5]));
  }
  const single = fontSize.match(/([\d.]+)(rem|em|px)?/);
  if (single) return parseFloat(single[1]) * (single[2] === "px" || !single[2] ? 1 : 16);
  return 72;
}

function ParticleText({
  text,
  particleSize = 2.2,
  density = 4,
  color = "#3b82f6",
  highlightColor = "#d6d9e9",
  highlightMode = "motion",
  shape = "circle",
  intro = "gather",
  scatter = 190,
  gatherDuration = 1600,
  stagger = 420,
  clickBurst = false,
  burstStrength = 1,
  pointerRepel = 42,
  repelRadius = 120,
  idleDrift = 0.8,
  trigger = "mount",
  fontSize = "clamp(3.5rem, 13vw, 9rem)",
  fontWeight = 800,
  fontFamily = "inherit",
  glow = false,
  accentChar,
  accentColor = "#000000",
  accentParticleScale = 1,
  className,
}: ParticleTextProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    particles: Particle[]; raf: number; pointer: { x: number; y: number; inside: boolean };
    started: boolean; dpr: number; inView: boolean;
    accentGlow: { x: number; y: number; r: number } | null;
  }>({ particles: [], raf: 0, pointer: { x: -9999, y: -9999, inside: false }, started: false, dpr: 1, inView: true, accentGlow: null });

  const opts = useRef({ particleSize, density, color, highlightColor, highlightMode, shape, intro, scatter, gatherDuration, stagger, clickBurst, burstStrength, pointerRepel, repelRadius, idleDrift, glow, fontSize, fontWeight, fontFamily, accentChar, accentColor, accentParticleScale });
  opts.current = { particleSize, density, color, highlightColor, highlightMode, shape, intro, scatter, gatherDuration, stagger, clickBurst, burstStrength, pointerRepel, repelRadius, idleDrift, glow, fontSize, fontWeight, fontFamily, accentChar, accentColor, accentParticleScale };

  function buildParticles(canvas: HTMLCanvasElement, startTime: number) {
    const o = opts.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    stateRef.current.dpr = dpr;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const lines = text.split("\n").filter((l) => l.trim().length > 0);
    const safeLines = lines.length ? lines : [text];
    const cs = getComputedStyle(canvas);
    const family = o.fontFamily === "inherit" ? cs.fontFamily || "Inter, sans-serif" : o.fontFamily;
    const basePx = resolveFontPx(o.fontSize);
    const lineHeight = 0.98;

    // Auto-fit: largest size (≤ requested) where every line fits the box,
    // so the COMPLETE text always shows — never clipped.
    let lo = 8, hi = basePx, fitPx = basePx;
    const probe = document.createElement("canvas").getContext("2d");
    if (!probe) return;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      probe.font = `${o.fontWeight} ${mid}px ${family}`;
      const widest = Math.max(...safeLines.map((l) => probe.measureText(l).width));
      const totalH = safeLines.length * mid * lineHeight;
      if (widest <= w * 0.98 && totalH <= h * 0.98) {
        fitPx = mid;
        lo = mid;
      } else {
        hi = mid;
      }
    }

    probe.font = `${o.fontWeight} ${fitPx}px ${family}`;
    const widest = Math.max(...safeLines.map((l) => probe.measureText(l).width));
    const offW = Math.ceil(widest) + 8;
    const offH = Math.ceil(safeLines.length * fitPx * lineHeight) + 8;
    const off = document.createElement("canvas");
    off.width = offW; off.height = offH;
    const octx = off.getContext("2d", { willReadFrequently: true });
    if (!octx) return;
    octx.font = probe.font;
    octx.textAlign = "center"; octx.textBaseline = "middle";
    octx.fillStyle = "#fff";
    safeLines.forEach((line, i) => {
      octx.fillText(line, offW / 2, (i + 0.5) * fitPx * lineHeight + 4);
    });
    const img = octx.getImageData(0, 0, offW, offH).data;
    // Accent bands: the horizontal span of each accent character measured
    // on the FULL line (proportional widths + kerning included). A sample
    // inside a band is accent, so the WHOLE glyph gets the accent colour.
    // (A masked-string overlay misaligns in proportional fonts — spaces
    // are narrower than letters — which left part of the X uncoloured.)
    const accentRanges: { x0: number; x1: number; y0: number; y1: number }[] = [];
    if (o.accentChar) {
      safeLines.forEach((line, i) => {
        const lineW = probe.measureText(line).width;
        const lineStart = offW / 2 - lineW / 2;
        const cy = (i + 0.5) * fitPx * lineHeight + 4;
        let cursor = 0;
        line.split("").forEach((ch, ci) => {
          const wch =
            probe.measureText(line.slice(0, ci + 1)).width -
            probe.measureText(line.slice(0, ci)).width;
          if (ch === o.accentChar) {
            accentRanges.push({
              x0: lineStart + cursor,
              x1: lineStart + cursor + wch,
              y0: cy - fitPx * 0.62,
              y1: cy + fitPx * 0.62,
            });
          }
          cursor += wch;
        });
      });
    }
    const ox = (w - offW) / 2, oy = (h - offH) / 2;
    // Pale halo behind the accent glyph: pure black on dark navy is
    // invisible, so the (still pure-black) X sits on a soft light glow.
    stateRef.current.accentGlow = accentRanges.length
      ? {
          x: ox + (accentRanges[0].x0 + accentRanges[0].x1) / 2,
          y: oy + (accentRanges[0].y0 + accentRanges[0].y1) / 2,
          r: Math.max(accentRanges[0].x1 - accentRanges[0].x0, accentRanges[0].y1 - accentRanges[0].y0) * 0.92,
        }
      : null;
    const step = Math.max(3, o.density);
    const list: Particle[] = [];
    const cap = 6000;
    for (let y = 0; y < offH && list.length < cap; y += step) {
      for (let x = 0; x < offW && list.length < cap; x += step) {
        if (img[(y * offW + x) * 4 + 3] > 128) {
          const tx = ox + x + rand(-0.6, 0.6), ty = oy + y + rand(-0.6, 0.6);
          const ang = Math.random() * Math.PI * 2, rad = Math.random() * o.scatter;
          const onAccent = accentRanges.some((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1);
          const pushParticle = (px: number, py: number) => {
            list.push({
              x: px + Math.cos(ang) * rad, y: py + Math.sin(ang) * rad * 0.6,
              vx: rand(-1, 1), vy: rand(-1, 1),
              tx: px, ty: py,
              delay: Math.random() * o.stagger, dur: o.gatherDuration * rand(0.75, 1.15),
              t0: startTime, phase: Math.random() * Math.PI * 2,
              speed: rand(0.6, 1.4), bright: Math.random(),
              gx: px, gy: py, hot: false, accent: onAccent,
            });
          };
          pushParticle(tx, ty);
          if (onAccent) {
            // Overlapping copies make the accent strokes thick and solid.
            pushParticle(tx + rand(-1.6, 1.6), ty + rand(-1.6, 1.6));
            pushParticle(tx + rand(-1.6, 1.6), ty + rand(-1.6, 1.6));
          }
        }
      }
    }
    stateRef.current.particles = list;
  }

  useEffect(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const st = stateRef.current;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const start = () => {
      if (st.started) return;
      st.started = true;
      buildParticles(canvas, performance.now());
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      let last = performance.now();
      const tick = (now: number) => {
        // Pause when off-screen or tab hidden — no wasted frames.
        if (!st.inView || document.hidden) {
          last = now;
          st.raf = requestAnimationFrame(tick);
          return;
        }
        const o = opts.current;
        const dt = clamp((now - last) / 16.667, 0.1, 3);
        last = now;
        const w = canvas.clientWidth, h = canvas.clientHeight;
        ctx.clearRect(0, 0, w, h);
        const { pointer } = st;
        // Physics once per frame (stored on the particle)…
        for (const p of st.particles) {
          const elapsed = now - p.t0 - p.delay;
          const gatherT = o.intro === "gather" && !reduceMotion ? clamp(elapsed / p.dur, 0, 1) : 1;
          const e = easeOutCubic(gatherT);
          let gx: number, gy: number;
          if (gatherT < 1) {
            gx = lerp(p.x, p.tx, e); gy = lerp(p.y, p.ty, e);
            p.vx *= 0.9; p.vy *= 0.9;
          } else {
            const dx = p.tx - p.x, dy = p.ty - p.y;
            p.vx += dx * 0.012 * dt; p.vy += dy * 0.012 * dt;
            p.vx *= 0.86; p.vy *= 0.86;
            const drift = o.idleDrift * 0.12;
            p.x += p.vx * dt + Math.sin(now * 0.001 * p.speed + p.phase) * drift;
            p.y += p.vy * dt + Math.cos(now * 0.0011 * p.speed + p.phase) * drift;
            gx = p.x; gy = p.y;
          }
          if (pointer.inside) {
            const dx = gx - pointer.x, dy = gy - pointer.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < o.repelRadius * o.repelRadius && d2 > 0.01) {
              const d = Math.sqrt(d2);
              const f = ((o.repelRadius - d) / o.repelRadius) * o.pointerRepel * 0.12 * dt;
              gx += (dx / d) * f; gy += (dy / d) * f;
              if (gatherT >= 1) { p.x = gx; p.y = gy; }
            }
          }
          p.gx = gx; p.gy = gy;
          const speed = Math.hypot(p.vx, p.vy);
          p.hot = o.highlightMode === "motion" ? clamp(speed / 2.2, 0, 1) > 0.25 : false;
        }
        // …then draw in two batched passes. No per-particle shadowBlur:
        // it is by far the most expensive canvas operation.
        ctx.shadowBlur = 0;
        if (st.accentGlow) {
          const g = st.accentGlow;
          const grad = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, g.r);
          grad.addColorStop(0, "rgba(191,219,254,0.42)");
          grad.addColorStop(0.55, "rgba(147,197,253,0.20)");
          grad.addColorStop(1, "rgba(147,197,253,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let pass = 0; pass < 3; pass++) {
          ctx.fillStyle = pass === 0 ? o.color : pass === 1 ? o.accentColor : o.highlightColor;
          ctx.beginPath();
          for (const p of st.particles) {
            const inPass = pass === 2 ? p.hot && !p.accent : pass === 1 ? p.accent : !p.accent && !p.hot;
            if (!inPass) continue;
            const r = o.particleSize * (0.8 + p.bright * 0.4) * 0.5 * (p.accent ? o.accentParticleScale : 1);
            ctx.moveTo(p.gx + r, p.gy);
            ctx.arc(p.gx, p.gy, r, 0, Math.PI * 2);
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        st.raf = requestAnimationFrame(tick);
      };
      st.raf = requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      st.pointer.x = e.clientX - r.left; st.pointer.y = e.clientY - r.top; st.pointer.inside = true;
    };
    const onPointerLeave = () => { st.pointer.inside = false; st.pointer.x = -9999; st.pointer.y = -9999; };
    const onPointerDown = (e: PointerEvent) => {
      const o = opts.current;
      if (!o.clickBurst) return;
      const r = canvas.getBoundingClientRect();
      const cx = e.clientX - r.left, cy = e.clientY - r.top;
      for (const p of st.particles) {
        const dx = p.x - cx, dy = p.y - cy;
        const d = Math.hypot(dx, dy) || 1;
        const fall = Math.max(0, 1 - d / 340);
        const force = fall * 9 * o.burstStrength;
        p.vx += (dx / d) * force + rand(-1.5, 1.5) * o.burstStrength;
        p.vy += (dy / d) * force + rand(-1.5, 1.5) * o.burstStrength;
      }
    };

    wrap.addEventListener("pointermove", onPointerMove);
    wrap.addEventListener("pointerleave", onPointerLeave);
    wrap.addEventListener("pointerdown", onPointerDown);

    const io = new IntersectionObserver(
      (es) => es.forEach((en) => {
        st.inView = en.isIntersecting;
        if (en.isIntersecting && trigger === "inview") start();
      }),
      { threshold: 0.05 },
    );
    io.observe(wrap);
    if (trigger !== "inview") start();

    const ro = new ResizeObserver(() => { if (st.started) buildParticles(canvas, performance.now() - 600); });
    ro.observe(wrap);

    return () => {
      cancelAnimationFrame(st.raf);
      wrap.removeEventListener("pointermove", onPointerMove);
      wrap.removeEventListener("pointerleave", onPointerLeave);
      wrap.removeEventListener("pointerdown", onPointerDown);
      io.disconnect(); ro?.disconnect();
      st.started = false; st.particles = [];
    };
    // Rebuild only when the text itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, trigger]);

  return (
    <div ref={wrapRef} className={className} style={{ width: "100%", height: "100%", position: "relative" }} aria-label={text.replace("\n", " ")} role="img">
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
    </div>
  );
}


type GradientASCIIProps = {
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

function GradientASCII({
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
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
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
      if (!force && now - lastDraw < 66) return; // ~15fps: glyphs read as texture, not video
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
          ctx.fillText(ch, px, py);
        }
      }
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

    let inView = true;
    const loop = (now: number) => {
      if (inView && !document.hidden) draw(now);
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

    const io = new IntersectionObserver(
      (es) => es.forEach((en) => { inView = en.isIntersecting; }),
      { threshold: 0.02 },
    );
    io.observe(canvas);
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
      io.disconnect();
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

/**
 * Country dial codes for every country (ISO 3166-1 alpha-2).
 * Generated from the mledoze/countries dataset (MIT). Dial is the
 * standard international prefix (e.g. NANP countries use +1).
 */
type Country = { code: string; dial: string; name: string; example: string };

const ALL_COUNTRIES: Country[] = [
  { code: 'AF', dial: '+93', name: 'Afghanistan', example: '123 456 789' },
  { code: 'AL', dial: '+355', name: 'Albania', example: '123 456 789' },
  { code: 'DZ', dial: '+213', name: 'Algeria', example: '5 50 12 34 56' },
  { code: 'AS', dial: '+1684', name: 'American Samoa', example: '123 456 789' },
  { code: 'AD', dial: '+376', name: 'Andorra', example: '123 456 789' },
  { code: 'AO', dial: '+244', name: 'Angola', example: '123 456 789' },
  { code: 'AI', dial: '+1264', name: 'Anguilla', example: '123 456 789' },
  { code: 'AG', dial: '+1268', name: 'Antigua and Barbuda', example: '123 456 789' },
  { code: 'AR', dial: '+54', name: 'Argentina', example: '9 11 1234 5678' },
  { code: 'AM', dial: '+374', name: 'Armenia', example: '123 456 789' },
  { code: 'AW', dial: '+297', name: 'Aruba', example: '123 456 789' },
  { code: 'AU', dial: '+61', name: 'Australia', example: '0412 345 678' },
  { code: 'AT', dial: '+43', name: 'Austria', example: '664 1234567' },
  { code: 'AZ', dial: '+994', name: 'Azerbaijan', example: '123 456 789' },
  { code: 'BS', dial: '+1242', name: 'Bahamas', example: '242 123 4567' },
  { code: 'BH', dial: '+973', name: 'Bahrain', example: '123 456 789' },
  { code: 'BD', dial: '+880', name: 'Bangladesh', example: '01712-345678' },
  { code: 'BB', dial: '+1246', name: 'Barbados', example: '246 123 4567' },
  { code: 'BY', dial: '+375', name: 'Belarus', example: '123 456 789' },
  { code: 'BE', dial: '+32', name: 'Belgium', example: '470 12 34 56' },
  { code: 'BZ', dial: '+501', name: 'Belize', example: '123 456 789' },
  { code: 'BJ', dial: '+229', name: 'Benin', example: '123 456 789' },
  { code: 'BM', dial: '+1441', name: 'Bermuda', example: '123 456 789' },
  { code: 'BT', dial: '+975', name: 'Bhutan', example: '123 456 789' },
  { code: 'BO', dial: '+591', name: 'Bolivia', example: '700 12345' },
  { code: 'BA', dial: '+387', name: 'Bosnia and Herzegovina', example: '123 456 789' },
  { code: 'BW', dial: '+267', name: 'Botswana', example: '123 456 789' },
  { code: 'BV', dial: '+47', name: 'Bouvet Island', example: '123 456 789' },
  { code: 'BR', dial: '+55', name: 'Brazil', example: '(11) 91234-5678' },
  { code: 'IO', dial: '+246', name: 'British Indian Ocean Territory', example: '123 456 789' },
  { code: 'VG', dial: '+1284', name: 'British Virgin Islands', example: '123 456 789' },
  { code: 'BN', dial: '+673', name: 'Brunei', example: '123 456 789' },
  { code: 'BG', dial: '+359', name: 'Bulgaria', example: '123 456 789' },
  { code: 'BF', dial: '+226', name: 'Burkina Faso', example: '123 456 789' },
  { code: 'BI', dial: '+257', name: 'Burundi', example: '123 456 789' },
  { code: 'KH', dial: '+855', name: 'Cambodia', example: '12 345 678' },
  { code: 'CM', dial: '+237', name: 'Cameroon', example: '123 456 789' },
  { code: 'CA', dial: '+1', name: 'Canada', example: '(416) 555-0132' },
  { code: 'CV', dial: '+238', name: 'Cape Verde', example: '123 456 789' },
  { code: 'BQ', dial: '+599', name: 'Caribbean Netherlands', example: '123 456 789' },
  { code: 'KY', dial: '+1345', name: 'Cayman Islands', example: '123 456 789' },
  { code: 'CF', dial: '+236', name: 'Central African Republic', example: '123 456 789' },
  { code: 'TD', dial: '+235', name: 'Chad', example: '123 456 789' },
  { code: 'CL', dial: '+56', name: 'Chile', example: '9 1234 5678' },
  { code: 'CN', dial: '+86', name: 'China', example: '138 1234 5678' },
  { code: 'CX', dial: '+61', name: 'Christmas Island', example: '123 456 789' },
  { code: 'CC', dial: '+61', name: 'Cocos (Keeling) Islands', example: '123 456 789' },
  { code: 'CO', dial: '+57', name: 'Colombia', example: '300 123 4567' },
  { code: 'KM', dial: '+269', name: 'Comoros', example: '123 456 789' },
  { code: 'CG', dial: '+242', name: 'Congo', example: '123 456 789' },
  { code: 'CK', dial: '+682', name: 'Cook Islands', example: '123 456 789' },
  { code: 'CR', dial: '+506', name: 'Costa Rica', example: '123 456 789' },
  { code: 'HR', dial: '+385', name: 'Croatia', example: '123 456 789' },
  { code: 'CU', dial: '+53', name: 'Cuba', example: '5 123 4567' },
  { code: 'CW', dial: '+599', name: 'Curaçao', example: '123 456 789' },
  { code: 'CY', dial: '+357', name: 'Cyprus', example: '123 456 789' },
  { code: 'CZ', dial: '+420', name: 'Czechia', example: '601 123 456' },
  { code: 'CD', dial: '+243', name: 'DR Congo', example: '123 456 789' },
  { code: 'DK', dial: '+45', name: 'Denmark', example: '12 34 56 78' },
  { code: 'DJ', dial: '+253', name: 'Djibouti', example: '123 456 789' },
  { code: 'DM', dial: '+1767', name: 'Dominica', example: '123 456 789' },
  { code: 'DO', dial: '+1809', name: 'Dominican Republic', example: '809 123 4567' },
  { code: 'EC', dial: '+593', name: 'Ecuador', example: '99 123 4567' },
  { code: 'EG', dial: '+20', name: 'Egypt', example: '0100 123 4567' },
  { code: 'SV', dial: '+503', name: 'El Salvador', example: '123 456 789' },
  { code: 'GQ', dial: '+240', name: 'Equatorial Guinea', example: '123 456 789' },
  { code: 'ER', dial: '+291', name: 'Eritrea', example: '123 456 789' },
  { code: 'EE', dial: '+372', name: 'Estonia', example: '123 456 789' },
  { code: 'SZ', dial: '+268', name: 'Eswatini', example: '123 456 789' },
  { code: 'ET', dial: '+251', name: 'Ethiopia', example: '0911 234567' },
  { code: 'FK', dial: '+500', name: 'Falkland Islands', example: '123 456 789' },
  { code: 'FO', dial: '+298', name: 'Faroe Islands', example: '123 456 789' },
  { code: 'FJ', dial: '+679', name: 'Fiji', example: '701 2345' },
  { code: 'FI', dial: '+358', name: 'Finland', example: '40 1234567' },
  { code: 'FR', dial: '+33', name: 'France', example: '06 12 34 56 78' },
  { code: 'GF', dial: '+594', name: 'French Guiana', example: '123 456 789' },
  { code: 'PF', dial: '+689', name: 'French Polynesia', example: '123 456 789' },
  { code: 'TF', dial: '+262', name: 'French Southern and Antarctic Lands', example: '123 456 789' },
  { code: 'GA', dial: '+241', name: 'Gabon', example: '123 456 789' },
  { code: 'GM', dial: '+220', name: 'Gambia', example: '123 456 789' },
  { code: 'GE', dial: '+995', name: 'Georgia', example: '123 456 789' },
  { code: 'DE', dial: '+49', name: 'Germany', example: '0151 23456789' },
  { code: 'GH', dial: '+233', name: 'Ghana', example: '024 123 4567' },
  { code: 'GI', dial: '+350', name: 'Gibraltar', example: '123 456 789' },
  { code: 'GR', dial: '+30', name: 'Greece', example: '691 234 5678' },
  { code: 'GL', dial: '+299', name: 'Greenland', example: '123 456 789' },
  { code: 'GD', dial: '+1473', name: 'Grenada', example: '123 456 789' },
  { code: 'GP', dial: '+590', name: 'Guadeloupe', example: '123 456 789' },
  { code: 'GU', dial: '+1671', name: 'Guam', example: '123 456 789' },
  { code: 'GT', dial: '+502', name: 'Guatemala', example: '123 456 789' },
  { code: 'GG', dial: '+44', name: 'Guernsey', example: '123 456 789' },
  { code: 'GN', dial: '+224', name: 'Guinea', example: '123 456 789' },
  { code: 'GW', dial: '+245', name: 'Guinea-Bissau', example: '123 456 789' },
  { code: 'GY', dial: '+592', name: 'Guyana', example: '600 1234' },
  { code: 'HT', dial: '+509', name: 'Haiti', example: '123 456 789' },
  { code: 'HN', dial: '+504', name: 'Honduras', example: '123 456 789' },
  { code: 'HK', dial: '+852', name: 'Hong Kong', example: '123 456 789' },
  { code: 'HU', dial: '+36', name: 'Hungary', example: '30 123 4567' },
  { code: 'IS', dial: '+354', name: 'Iceland', example: '123 456 789' },
  { code: 'IN', dial: '+91', name: 'India', example: '98765 43210' },
  { code: 'ID', dial: '+62', name: 'Indonesia', example: '812-3456-7890' },
  { code: 'IR', dial: '+98', name: 'Iran', example: '0912 345 6789' },
  { code: 'IQ', dial: '+964', name: 'Iraq', example: '0770 123 4567' },
  { code: 'IE', dial: '+353', name: 'Ireland', example: '85 123 4567' },
  { code: 'IM', dial: '+44', name: 'Isle of Man', example: '123 456 789' },
  { code: 'IL', dial: '+972', name: 'Israel', example: '50-123-4567' },
  { code: 'IT', dial: '+39', name: 'Italy', example: '312 345 6789' },
  { code: 'CI', dial: '+225', name: 'Ivory Coast', example: '123 456 789' },
  { code: 'JM', dial: '+1876', name: 'Jamaica', example: '876 123 4567' },
  { code: 'JP', dial: '+81', name: 'Japan', example: '090-1234-5678' },
  { code: 'JE', dial: '+44', name: 'Jersey', example: '123 456 789' },
  { code: 'JO', dial: '+962', name: 'Jordan', example: '7 9000 1234' },
  { code: 'KZ', dial: '+7', name: 'Kazakhstan', example: '701 123 4567' },
  { code: 'KE', dial: '+254', name: 'Kenya', example: '0712 345678' },
  { code: 'KI', dial: '+686', name: 'Kiribati', example: '123 456 789' },
  { code: 'XK', dial: '+383', name: 'Kosovo', example: '123 456 789' },
  { code: 'KW', dial: '+965', name: 'Kuwait', example: '5000 1234' },
  { code: 'KG', dial: '+996', name: 'Kyrgyzstan', example: '123 456 789' },
  { code: 'LA', dial: '+856', name: 'Laos', example: '20 12 345 678' },
  { code: 'LV', dial: '+371', name: 'Latvia', example: '123 456 789' },
  { code: 'LB', dial: '+961', name: 'Lebanon', example: '70 123456' },
  { code: 'LS', dial: '+266', name: 'Lesotho', example: '123 456 789' },
  { code: 'LR', dial: '+231', name: 'Liberia', example: '123 456 789' },
  { code: 'LY', dial: '+218', name: 'Libya', example: '123 456 789' },
  { code: 'LI', dial: '+423', name: 'Liechtenstein', example: '123 456 789' },
  { code: 'LT', dial: '+370', name: 'Lithuania', example: '123 456 789' },
  { code: 'LU', dial: '+352', name: 'Luxembourg', example: '123 456 789' },
  { code: 'MO', dial: '+853', name: 'Macau', example: '123 456 789' },
  { code: 'MG', dial: '+261', name: 'Madagascar', example: '123 456 789' },
  { code: 'MW', dial: '+265', name: 'Malawi', example: '123 456 789' },
  { code: 'MY', dial: '+60', name: 'Malaysia', example: '12-345 6789' },
  { code: 'MV', dial: '+960', name: 'Maldives', example: '123 456 789' },
  { code: 'ML', dial: '+223', name: 'Mali', example: '123 456 789' },
  { code: 'MT', dial: '+356', name: 'Malta', example: '123 456 789' },
  { code: 'MH', dial: '+692', name: 'Marshall Islands', example: '123 456 789' },
  { code: 'MQ', dial: '+596', name: 'Martinique', example: '123 456 789' },
  { code: 'MR', dial: '+222', name: 'Mauritania', example: '123 456 789' },
  { code: 'MU', dial: '+230', name: 'Mauritius', example: '123 456 789' },
  { code: 'YT', dial: '+262', name: 'Mayotte', example: '123 456 789' },
  { code: 'MX', dial: '+52', name: 'Mexico', example: '55 1234 5678' },
  { code: 'FM', dial: '+691', name: 'Micronesia', example: '123 456 789' },
  { code: 'MD', dial: '+373', name: 'Moldova', example: '123 456 789' },
  { code: 'MC', dial: '+377', name: 'Monaco', example: '123 456 789' },
  { code: 'MN', dial: '+976', name: 'Mongolia', example: '123 456 789' },
  { code: 'ME', dial: '+382', name: 'Montenegro', example: '123 456 789' },
  { code: 'MS', dial: '+1664', name: 'Montserrat', example: '123 456 789' },
  { code: 'MA', dial: '+212', name: 'Morocco', example: '6 12 34 56 78' },
  { code: 'MZ', dial: '+258', name: 'Mozambique', example: '123 456 789' },
  { code: 'MM', dial: '+95', name: 'Myanmar', example: '9 123 456789' },
  { code: 'NA', dial: '+264', name: 'Namibia', example: '123 456 789' },
  { code: 'NR', dial: '+674', name: 'Nauru', example: '123 456 789' },
  { code: 'NP', dial: '+977', name: 'Nepal', example: '981-2345678' },
  { code: 'NL', dial: '+31', name: 'Netherlands', example: '6 12345678' },
  { code: 'NC', dial: '+687', name: 'New Caledonia', example: '123 456 789' },
  { code: 'NZ', dial: '+64', name: 'New Zealand', example: '21 123 4567' },
  { code: 'NI', dial: '+505', name: 'Nicaragua', example: '123 456 789' },
  { code: 'NE', dial: '+227', name: 'Niger', example: '123 456 789' },
  { code: 'NG', dial: '+234', name: 'Nigeria', example: '0803 123 4567' },
  { code: 'NU', dial: '+683', name: 'Niue', example: '123 456 789' },
  { code: 'NF', dial: '+672', name: 'Norfolk Island', example: '123 456 789' },
  { code: 'KP', dial: '+850', name: 'North Korea', example: '123 456 789' },
  { code: 'MK', dial: '+389', name: 'North Macedonia', example: '123 456 789' },
  { code: 'MP', dial: '+1670', name: 'Northern Mariana Islands', example: '123 456 789' },
  { code: 'NO', dial: '+47', name: 'Norway', example: '412 34 567' },
  { code: 'OM', dial: '+968', name: 'Oman', example: '9000 1234' },
  { code: 'PK', dial: '+92', name: 'Pakistan', example: '0300 1234567' },
  { code: 'PW', dial: '+680', name: 'Palau', example: '123 456 789' },
  { code: 'PS', dial: '+970', name: 'Palestine', example: '123 456 789' },
  { code: 'PA', dial: '+507', name: 'Panama', example: '6000 1234' },
  { code: 'PG', dial: '+675', name: 'Papua New Guinea', example: '7000 1234' },
  { code: 'PY', dial: '+595', name: 'Paraguay', example: '981 123456' },
  { code: 'PE', dial: '+51', name: 'Peru', example: '912 345 678' },
  { code: 'PH', dial: '+63', name: 'Philippines', example: '912 345 6789' },
  { code: 'PN', dial: '+64', name: 'Pitcairn Islands', example: '123 456 789' },
  { code: 'PL', dial: '+48', name: 'Poland', example: '512 345 678' },
  { code: 'PT', dial: '+351', name: 'Portugal', example: '912 345 678' },
  { code: 'PR', dial: '+1787', name: 'Puerto Rico', example: '787 123 4567' },
  { code: 'QA', dial: '+974', name: 'Qatar', example: '5000 1234' },
  { code: 'RO', dial: '+40', name: 'Romania', example: '712 345 678' },
  { code: 'RU', dial: '+7', name: 'Russia', example: '912 345-67-89' },
  { code: 'RW', dial: '+250', name: 'Rwanda', example: '123 456 789' },
  { code: 'RE', dial: '+262', name: 'Réunion', example: '123 456 789' },
  { code: 'BL', dial: '+590', name: 'Saint Barthélemy', example: '123 456 789' },
  { code: 'SH', dial: '+290', name: 'Saint Helena, Ascension and Tristan da Cunha', example: '123 456 789' },
  { code: 'KN', dial: '+1869', name: 'Saint Kitts and Nevis', example: '123 456 789' },
  { code: 'LC', dial: '+1758', name: 'Saint Lucia', example: '123 456 789' },
  { code: 'MF', dial: '+590', name: 'Saint Martin', example: '123 456 789' },
  { code: 'PM', dial: '+508', name: 'Saint Pierre and Miquelon', example: '123 456 789' },
  { code: 'VC', dial: '+1784', name: 'Saint Vincent and the Grenadines', example: '123 456 789' },
  { code: 'WS', dial: '+685', name: 'Samoa', example: '123 456 789' },
  { code: 'SM', dial: '+378', name: 'San Marino', example: '123 456 789' },
  { code: 'SA', dial: '+966', name: 'Saudi Arabia', example: '050 123 4567' },
  { code: 'SN', dial: '+221', name: 'Senegal', example: '123 456 789' },
  { code: 'RS', dial: '+381', name: 'Serbia', example: '123 456 789' },
  { code: 'SC', dial: '+248', name: 'Seychelles', example: '123 456 789' },
  { code: 'SL', dial: '+232', name: 'Sierra Leone', example: '123 456 789' },
  { code: 'SG', dial: '+65', name: 'Singapore', example: '8123 4567' },
  { code: 'SX', dial: '+1721', name: 'Sint Maarten', example: '123 456 789' },
  { code: 'SK', dial: '+421', name: 'Slovakia', example: '123 456 789' },
  { code: 'SI', dial: '+386', name: 'Slovenia', example: '123 456 789' },
  { code: 'SB', dial: '+677', name: 'Solomon Islands', example: '70123' },
  { code: 'SO', dial: '+252', name: 'Somalia', example: '123 456 789' },
  { code: 'ZA', dial: '+27', name: 'South Africa', example: '082 123 4567' },
  { code: 'GS', dial: '+500', name: 'South Georgia', example: '123 456 789' },
  { code: 'KR', dial: '+82', name: 'South Korea', example: '010-1234-5678' },
  { code: 'SS', dial: '+211', name: 'South Sudan', example: '123 456 789' },
  { code: 'ES', dial: '+34', name: 'Spain', example: '612 34 56 78' },
  { code: 'LK', dial: '+94', name: 'Sri Lanka', example: '71 234 5678' },
  { code: 'SD', dial: '+249', name: 'Sudan', example: '123 456 789' },
  { code: 'SR', dial: '+597', name: 'Suriname', example: '123 456 789' },
  { code: 'SJ', dial: '+4779', name: 'Svalbard and Jan Mayen', example: '123 456 789' },
  { code: 'SE', dial: '+46', name: 'Sweden', example: '70 123 45 67' },
  { code: 'CH', dial: '+41', name: 'Switzerland', example: '78 123 45 67' },
  { code: 'SY', dial: '+963', name: 'Syria', example: '123 456 789' },
  { code: 'ST', dial: '+239', name: 'São Tomé and Príncipe', example: '123 456 789' },
  { code: 'TW', dial: '+886', name: 'Taiwan', example: '123 456 789' },
  { code: 'TJ', dial: '+992', name: 'Tajikistan', example: '123 456 789' },
  { code: 'TZ', dial: '+255', name: 'Tanzania', example: '0712 345 678' },
  { code: 'TH', dial: '+66', name: 'Thailand', example: '81 234 5678' },
  { code: 'TL', dial: '+670', name: 'Timor-Leste', example: '123 456 789' },
  { code: 'TG', dial: '+228', name: 'Togo', example: '123 456 789' },
  { code: 'TK', dial: '+690', name: 'Tokelau', example: '123 456 789' },
  { code: 'TO', dial: '+676', name: 'Tonga', example: '123 456 789' },
  { code: 'TT', dial: '+1868', name: 'Trinidad and Tobago', example: '868 123 4567' },
  { code: 'TN', dial: '+216', name: 'Tunisia', example: '123 456 789' },
  { code: 'TM', dial: '+993', name: 'Turkmenistan', example: '123 456 789' },
  { code: 'TC', dial: '+1649', name: 'Turks and Caicos Islands', example: '123 456 789' },
  { code: 'TV', dial: '+688', name: 'Tuvalu', example: '123 456 789' },
  { code: 'TR', dial: '+90', name: 'Türkiye', example: '0505 123 45 67' },
  { code: 'UG', dial: '+256', name: 'Uganda', example: '0701 234567' },
  { code: 'UA', dial: '+380', name: 'Ukraine', example: '67 123 4567' },
  { code: 'AE', dial: '+971', name: 'United Arab Emirates', example: '050 123 4567' },
  { code: 'GB', dial: '+44', name: 'United Kingdom', example: '07123 456789' },
  { code: 'US', dial: '+1', name: 'United States', example: '(415) 555-0132' },
  { code: 'UM', dial: '+268', name: 'United States Minor Outlying Islands', example: '123 456 789' },
  { code: 'VI', dial: '+1340', name: 'United States Virgin Islands', example: '123 456 789' },
  { code: 'UY', dial: '+598', name: 'Uruguay', example: '99 123 456' },
  { code: 'UZ', dial: '+998', name: 'Uzbekistan', example: '123 456 789' },
  { code: 'VU', dial: '+678', name: 'Vanuatu', example: '50123' },
  { code: 'VA', dial: '+379', name: 'Vatican City', example: '123 456 789' },
  { code: 'VE', dial: '+58', name: 'Venezuela', example: '412 123 4567' },
  { code: 'VN', dial: '+84', name: 'Vietnam', example: '912 345 678' },
  { code: 'WF', dial: '+681', name: 'Wallis and Futuna', example: '123 456 789' },
  { code: 'EH', dial: '+2125288', name: 'Western Sahara', example: '123 456 789' },
  { code: 'YE', dial: '+967', name: 'Yemen', example: '123 456 789' },
  { code: 'ZM', dial: '+260', name: 'Zambia', example: '123 456 789' },
  { code: 'ZW', dial: '+263', name: 'Zimbabwe', example: '123 456 789' },
  { code: 'AX', dial: '+35818', name: 'Åland Islands', example: '123 456 789' },
];

const NIGERIA: Country = ALL_COUNTRIES.find((c) => c.code === 'NG') ?? ALL_COUNTRIES[0];

/* ── Types ─────────────────────────────────────────────────────────────── */
type LogLevel = "info" | "success" | "warn" | "error" | "muted";
type LogLine = { id: number; level: LogLevel; text: string; time: string };

/* ── Helpers ───────────────────────────────────────────────────────────── */
let counter = 0;
const stamp = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Keep digits only; strip a leading trunk 0 or a duplicated dial code. */
function normalize(raw: string, dial: string): string {
  let d = raw.replace(/\D/g, "");
  const dialDigits = dial.replace(/\D/g, "");
  if (dialDigits && d.startsWith(dialDigits) && d.length > dialDigits.length + 4) {
    d = d.slice(dialDigits.length);
  }
  if (d.startsWith("0")) d = d.slice(1);
  return d;
}

/** Light-touch grouping for display only — never alters the stored value. */
function formatDisplay(digits: string): string {
  if (digits.length <= 4) return digits;
  const parts: string[] = [];
  let rest = digits;
  while (rest.length > 4) {
    parts.push(rest.slice(0, 3));
    rest = rest.slice(3);
  }
  parts.push(rest);
  return parts.join(" ");
}

/* ── Pairing helpers (mirrors pairinglogic.txt) ──────────────────────────
   formatCode: the bot's display formatter — groups a code in 4s. */
function formatCode(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return clean.replace(/(.{4})/g, "$1-").replace(/-$/, "");
}

/** PAIR_CUSTOM rule: "off/none/0/false" disables; otherwise uppercase
    alphanumerics, max 8 chars, falling back to "BOT". */
function normalizeCustomCode(raw: string): string | undefined {
  const env = raw.trim();
  if (/^(off|none|0|false)$/i.test(env)) return undefined;
  return env.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8) || "BOT";
}

const levelStyles: Record<LogLevel, { tag: string; text: string; icon: typeof CircleCheck | null }> = {
  info: { tag: "text-sky-300", text: "text-slate-200", icon: null },
  success: { tag: "text-emerald-400", text: "text-emerald-100", icon: CircleCheck },
  warn: { tag: "text-amber-300", text: "text-amber-100", icon: CircleAlert },
  error: { tag: "text-rose-400", text: "text-rose-100", icon: CircleAlert },
  muted: { tag: "text-slate-500", text: "text-slate-400", icon: null },
};

/* ── CountryPicker ─────────────────────────────────────────────────────
   Searchable country-code picker (all countries, ↑↓ + Enter). Used by
   both the destruction target input and the Pair input — each keeps its
   own selected country, both defaulting to Nigeria. */
function CountryPicker({
  country,
  onSelect,
  label,
}: {
  country: Country;
  onSelect: (c: Country) => void;
  label: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_COUNTRIES;
    const qd = q.replace(/\D/g, "");
    return ALL_COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase() === q ||
        (qd && c.dial.replace(/\D/g, "").startsWith(qd)),
    );
  }, [query]);

  useEffect(() => setHighlight(0), [query, menuOpen]);

  function selectCountry(c: Country) {
    onSelect(c);
    setMenuOpen(false);
    setQuery("");
  }

  function onSearchKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const c = filtered[highlight];
      if (c) selectCountry(c);
    } else if (e.key === "Escape") {
      setMenuOpen(false);
    }
  }

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={menuOpen}
        aria-label={label}
        className="flex h-12 items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur transition hover:border-white/25 hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60"
      >
        <span className="text-slate-300">{country.code}</span>
        <span>{country.dial}</span>
        <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${menuOpen ? "rotate-180" : ""}`} />
      </button>

      {menuOpen && (
        <div className="absolute left-0 top-[calc(100%+8px)] z-30 w-[320px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-3xl border border-white/15 bg-[#0a1328]/85 shadow-[0_28px_70px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-2xl">
          <div className="border-b border-white/[0.08] p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="Search country or code — e.g. Nigeria, +234"
                aria-label="Search countries"
                className="h-10 w-full rounded-full border border-white/10 bg-black/40 pl-10 pr-9 text-sm text-white outline-none placeholder:text-slate-500 focus:border-sky-300/50 focus:ring-4 focus:ring-sky-400/15"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                  className="absolute right-2.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/[0.08] text-slate-300 transition hover:bg-white/[0.16]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <p className="px-2 pt-2 text-[11px] text-slate-500">
              {filtered.length} of {ALL_COUNTRIES.length} countries · ↑↓ to move, Enter to select
            </p>
          </div>

          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-slate-400">
              No countries match “{query}”.
            </p>
          ) : (
            <ul
              ref={listRef}
              role="listbox"
              aria-label={label}
              className="max-h-64 overflow-y-auto p-1.5 [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/15"
            >
              {filtered.map((c, i) => {
                const selected = c.code === country.code;
                return (
                  <li key={c.code}>
                    <button
                      type="button"
                      role="option"
                      data-idx={i}
                      aria-selected={selected}
                      onMouseEnter={() => setHighlight(i)}
                      onClick={() => selectCountry(c)}
                      className={`flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left text-sm transition ${
                        i === highlight ? "bg-white/[0.09]" : ""
                      } ${selected ? "text-sky-200" : "text-slate-200"}`}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 font-medium">
                          <span className="truncate">{c.name}</span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0 text-sky-300" />}
                        </span>
                        <span className="block truncate text-xs text-slate-500">
                          {c.code} · e.g. {c.example}
                        </span>
                      </span>
                      <span className="ml-3 shrink-0 font-mono text-xs text-slate-400">{c.dial}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Page ──────────────────────────────────────────────────────────────── */
export default function Home() {
  // Vault lock (integrated VaultKeypad, OBITO X LEO branded): the site
  // stays behind the PIN pad until the correct 4-digit PIN is entered.
  const [vaultOpen, setVaultOpen] = useState(false);
  const [country, setCountry] = useState<Country>(NIGERIA);
  const [pairCountry, setPairCountry] = useState<Country>(NIGERIA);
  const [digits, setDigits] = useState("");
  const [touched, setTouched] = useState(false);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [lines, setLines] = useState<LogLine[]>([
    { id: ++counter, level: "muted", text: "OBITOXLEO — console initialised.", time: stamp() },
    { id: ++counter, level: "info", text: "Enter a target above, then press Initiate Destruction.", time: stamp() },
  ]);

  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pairInputRef = useRef<HTMLInputElement>(null);
  // Current background Amaterasu job (server-side run) — set while polling.
  const runJobRef = useRef<string | null>(null);
  const sleepMs = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [lines]);

  const log = (level: LogLevel, text: string) =>
    setLines((prev) => [...prev.slice(-240), { id: ++counter, level, text, time: stamp() }]);

  const e164 = useMemo(() => `${country.dial}${digits}`, [country, digits]);
  const display = useMemo(() => formatDisplay(digits), [digits]);

  const error = useMemo(() => {
    if (!touched && digits.length === 0) return null;
    if (digits.length === 0) return "Enter a phone number to continue.";
    if (digits.length < 7) return "That looks too short — most numbers are 9–15 digits.";
    if (digits.length > 15) return "That exceeds the maximum length for a phone number (15 digits).";
    return null;
  }, [digits, touched]);

  function onPhoneChange(raw: string) {
    setTouched(true);
    setDigits(normalize(raw, country.dial).slice(0, 15));
  }

  function selectCountry(c: Country) {
    setCountry(c);
    setDigits((d) => normalize(d, c.dial));
    inputRef.current?.focus();
  }

  function selectPairCountry(c: Country) {
    setPairCountry(c);
    setPairDigits((d) => normalize(d, c.dial));
    setPairCode(null);
    setPairExpiry(null);
    setPairError(null);
    setPairStep((prev) => (prev === "done" || prev === "error" ? "idle" : prev));
    pairInputRef.current?.focus();
  }


  /* ── Amaterasu run ────────────────────────────────────────────────────
     LOADING PATTERN (this is the "loading stuff"):
       setRunning(true)          -> button disables + spinner ("Running…")
       try { await fetch(...) }  -> calls YOUR backend function
       finally { setRunning(false) } -> loading always stops, even on error
     Your main function lives server-side in runAmaterasu()
     (server/pairing.ts). The browser only sends { target, amount } and
     logs whatever JSON comes back. It cannot show live per-step progress
     because the server replies once, at the end — for live progress you
     would need polling / SSE / WebSocket from your function. */
  async function runOperation() {
    // Second tap while running = stop the server job.
    if (running) {
      const jobId = runJobRef.current;
      if (jobId) {
        try {
          await fetch(`/api/run/${jobId}/cancel`, { method: "POST" });
          log("warn", "Stop requested — the server will halt after the current step.");
        } catch {
          log("warn", "Stop request sent.");
        }
      }
      return;
    }
    setTouched(true);

    if (digits.length < 7 || digits.length > 15) {
      log("error", `Detonation aborted — invalid target "${digits || "—"}". Expected 7–15 digits.`);
      inputRef.current?.focus();
      return;
    }
    if (!sendCountValid) {
      log("error", "Pick how many first — 1 or more, beside Amaterasu.");
      return;
    }

    setRunning(true); // loading ON
    log("info", "———————————————————————————————");
    log("info", `Destruction initiated · ${country.code} ${country.dial} · target ${e164} · ×${sendCount}`);
    try {
      // Start the job on the server, then poll. The run itself takes
      // 2-10s per step, so holding one fetch open gets killed by the
      // browser/proxy as "Failed to fetch" — polling never times out.
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: e164.replace(/\D/g, ""), amount: sendCount }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        throw new Error(typeof data.error === "string" ? data.error : `Server error (${res.status})`);
      }
      const jobId = typeof data.jobId === "string" ? data.jobId : null;
      if (!jobId) {
        // Older server replied with the final result directly.
        log("success", `Done — success ${String(data.success ?? 0)} · failed ${String(data.failed ?? 0)}`);
        if (typeof data.note === "string") log("warn", data.note);
        log("info", "Destruction finished. Enter another target to run again.");
        return;
      }
      runJobRef.current = jobId;
      log("muted", `Run started on server (job ${jobId}) — polling for progress. Tap Amaterasu again to stop.`);
      // Poll every 2s until done (hard cap ~30 min for very large counts).
      const deadline = Date.now() + 30 * 60 * 1000;
      let lastCount = -1;
      for (;;) {
        await sleepMs(2000);
        let poll: Record<string, unknown>;
        try {
          const pr = await fetch(`/api/run/${jobId}`);
          poll = (await pr.json().catch(() => ({}))) as Record<string, unknown>;
          if (!pr.ok || poll.ok === false) {
            throw new Error(typeof poll.error === "string" ? poll.error : `Poll failed (${pr.status})`);
          }
        } catch (pollError) {
          // One dropped poll (phone network blip / server wake) must not
          // kill a run that is still going on the server — retry a few times.
          if (Date.now() > deadline) throw pollError;
          continue;
        }
        const count = Number(poll.count ?? 0);
        const success = Number(poll.success ?? 0);
        const failed = Number(poll.failed ?? 0);
        const amount = Number(poll.amount ?? sendCount);
        if (count !== lastCount) {
          lastCount = count;
          log("info", `Progress ${count}/${amount} — success ${success} · failed ${failed}`);
        }
        if (poll.done === true) {
          if (typeof poll.error === "string") log("error", poll.error);
          else if (poll.cancelled === true) log("warn", `Stopped — success ${success} · failed ${failed} (${count}/${amount} done)`);
          else log("success", `Done — success ${success} · failed ${failed}`);
          if (typeof poll.note === "string") log("warn", poll.note);
          break;
        }
        if (Date.now() > deadline) {
          log("warn", "Still running on the server — the page stopped waiting after 30 minutes. Your counts above are the last seen.");
          break;
        }
      }
      log("info", "Destruction finished. Enter another target to run again.");
    } catch (error) {
      log("error", error instanceof Error ? error.message : "Run failed — is the server running?");
    } finally {
      runJobRef.current = null;
      setRunning(false); // loading OFF (always runs, success or error)
    }
  }
  function clearLog() {
    if (running) return;
    setLines([{ id: ++counter, level: "muted", text: "Log cleared. Awaiting input…", time: stamp() }]);
  }

  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(e164);
      setCopied(true);
      log("success", `Copied to clipboard: ${e164}`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      log("error", "Clipboard unavailable in this browser — copy the number manually.");
    }
  }

  const hasValidNumber = digits.length >= 7 && digits.length <= 15;

  /* ── Pairing (real, via server/pairing.ts — from pairinglogic.txt) ────
     requestPairingWithCustomCode(phoneNumber):
       1. strip non-digits, require 10–15 digits
       2. clear abandoned sessions for the number (live ones block)
       3. create a real WhatsApp socket, wait for the handshake (20s race)
       4. requestPairingCode with custom code OBITOLEO (3 attempts)
       5. 3-minute expiry timer for uncompleted pairings
     The browser calls POST /api/pair; the server runs the exact bot flow
     with Baileys and returns the code WhatsApp actually issues. The Pair
     section UI is a country picker + number input + code output, all
     empty by default. */
  type PairStep = "idle" | "validating" | "handshake" | "code" | "done" | "error";
  const [pairDigits, setPairDigits] = useState("");
  const [pairStep, setPairStep] = useState<PairStep>("idle");
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [pairSession, setPairSession] = useState<string | null>(null);
  const [pairExpiry, setPairExpiry] = useState<number | null>(null);
  const [pairCopied, setPairCopied] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  const pairPhone = useMemo(() => `${pairCountry.dial.replace(/\D/g, "")}${normalize(pairDigits, pairCountry.dial)}`.replace(/\D/g, ""), [pairCountry, pairDigits]);
  const pairDisplay = useMemo(() => formatDisplay(pairDigits), [pairDigits]);
  const pairPhoneValid = /^\d{10,15}$/.test(pairPhone);
  const customCode = normalizeCustomCode("OBITOLEO");
  const pairBusy = pairStep === "validating" || pairStep === "handshake" || pairStep === "code";

  async function requestPair() {
    if (pairBusy) return;
    setPairCode(null);
    setPairExpiry(null);
    setPairError(null);

    // 1) Validate — exactly as the bot does.
    const phoneNumber = pairPhone;
    if (!/^\d{10,15}$/.test(phoneNumber)) {
      setPairStep("error");
      setPairError("Invalid number — country code + number, 10–15 digits.");
      setPairSession(null);
      log("error", `Invalid phone number "${phoneNumber || "—"}" — use country code, digits only (10–15).`);
      pairInputRef.current?.focus();
      return;
    }

    setPairStep("validating");
    log("info", `========== PAIRING ${phoneNumber} ==========`);
    log("muted", "Scanning for abandoned sessions for this number…");
    if (customCode) log("muted", `Custom code requested: ${customCode} (PAIR_CUSTOM)`);
    else log("muted", "Custom code off — WhatsApp will generate its normal code.");

    // 2) Real handshake + code request on the server. This can take a
    //    few seconds while WhatsApp completes the handshake.
    setPairStep("handshake");
    log("info", "Contacting WhatsApp — waiting for handshake…");
    try {
      const res = await fetch("/api/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        displayCode?: string;
        sessionName?: string;
        isCustom?: boolean;
        expiresInSeconds?: number;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.code) {
        throw new Error(
          data?.error || `Pairing server returned ${res.status} — the live pairing server isn't running here yet.`,
        );
      }

      setPairStep("code");
      if (customCode && data.code !== customCode) {
        log("warn", `[PAIR] WhatsApp returned ${data.code} instead of ${customCode} — showing the REAL code`);
      } else if (customCode) {
        log("success", `[PAIR] Custom code accepted: ${data.code}`);
      } else {
        log("success", `[PAIR] WhatsApp-generated code: ${data.code}`);
      }
      log("success", `========== CODE READY: ${data.code} -> ${data.displayCode ?? formatCode(data.code)} ==========`);
      setPairSession(data.sessionName ?? null);
      setPairCode(data.code);
      setPairStep("done");
      setPairExpiry(data.expiresInSeconds ?? 180);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Pairing failed";
      setPairStep("error");
      setPairError(message);
      log("error", `Pairing failed: ${message}`);
    }
  }

  // 3-minute expiry countdown + real status polling. The countdown alone
  // used to declare "expired" even after the phone approved — so while a
  // code is showing we also ask the server every 5s. If it says paired,
  // we stop the countdown and keep the session. "Expired" is only shown
  // when the server confirms the session is gone/unpaired.
  useEffect(() => {
    if (pairExpiry === null || pairExpiry <= 0) return;
    const t = setTimeout(() => {
      setPairExpiry((v) => {
        if (v === null) return null;
        if (v <= 1) {
          return null;
        }
        return v - 1;
      });
    }, 1000);
    return () => clearTimeout(t);
  }, [pairExpiry, pairSession]);

  useEffect(() => {
    if (!pairSession || pairStep !== "done") return;
    let stopped = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await fetch(`/api/pair/status?session=${encodeURIComponent(pairSession)}`);
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!stopped && data.paired === true) {
          setPairExpiry(null); // linked — stop the countdown for good
          log("success", `${pairSession} is LINKED — Amaterasu can use this session.`);
          return; // stop polling
        }
      } catch {
        /* transient — keep polling */
      }
      if (!stopped) pollTimer = setTimeout(poll, 5000);
    };
    pollTimer = setTimeout(poll, 3000);
    return () => {
      stopped = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [pairSession, pairStep]);

  // Countdown reached zero: ask the server before claiming expiry.
  useEffect(() => {
    if (pairExpiry !== null || !pairSession || pairStep !== "done") return;
    let stopped = false;
    (async () => {
      try {
        const res = await fetch(`/api/pair/status?session=${encodeURIComponent(pairSession)}`);
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (stopped) return;
        if (data.paired === true) {
          log("success", `${pairSession} is LINKED — the code window ended but your session stayed paired.`);
        } else if (data.inMemory === false && data.saved === false) {
          setPairStep("idle");
          setPairCode(null);
          log("warn", `${pairSession} pairing expired — cleaned up. Request a new code to pair again.`);
        } else {
          log("warn", `${pairSession} code window ended and it is not linked yet. If you approved on your phone, wait a few seconds and check Amaterasu — otherwise request a new code.`);
        }
      } catch {
        /* network blip — leave the code display as-is */
      }
    })();
    return () => {
      stopped = true;
    };
  }, [pairExpiry, pairSession, pairStep]);

  async function copyPair() {
    if (!pairCode) return;
    try {
      await navigator.clipboard.writeText(formatCode(pairCode));
      setPairCopied(true);
      log("success", `Pairing code copied: ${formatCode(pairCode)}`);
      setTimeout(() => setPairCopied(false), 1800);
    } catch {
      log("error", "Clipboard unavailable in this browser — copy the code manually.");
    }
  }

  /* ── How many (picked beside Amaterasu) ──────────────────────────────
     No upper limit — any positive count. Presets are quick picks; the
     custom box accepts any number. */
  const COUNT_PRESETS = [1, 3, 5, 10, 20, 50, 100] as const;
  const [sendCount, setSendCount] = useState(1);
  const sendCountValid = Number.isInteger(sendCount) && sendCount >= 1;

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-[#020617] text-white antialiased selection:bg-sky-400/30">
      {!vaultOpen && <VaultKeypad onUnlock={() => setVaultOpen(true)} />}
      {/* Background: live 0/1 gradient field, with soft glows above it.
          The glass cards sit on top (z-10) so the field shows through. */}
      <div aria-hidden className="absolute inset-0 opacity-[0.32] blur-[1.5px] saturate-[0.85]">
        <GradientASCII
          colors={["#1e3fd8", "#f6f8ff", "#a5d8ff", "#38bdf8"]}
          shape="horizon"
          characters=" 01"
          cellSize={22}
          density={0.55}
          glyphOpacity={0.5}
          glow={0}
          depthOfField={0}
          flicker={0.05}
          softness={0.5}
          scale={1.45}
          flow={0.25}
          speed={0.45}
          gradientOpacity={0.55}
          grain={0.05}
          variation={0}
          mouseInteraction
          scrambleRadius={0.14}
          clickEffect="burst"
          intro
          lightMode
        />
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-x-0 top-0 h-[480px] bg-[radial-gradient(ellipse_65%_100%_at_50%_0%,rgba(37,99,235,0.20),transparent)]" />
        <div className="absolute -left-32 top-1/3 h-96 w-96 rounded-full bg-blue-600/[0.10] blur-[110px]" />
        <div className="absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-cyan-400/[0.07] blur-[110px]" />
      </div>

      <main className="relative z-10 mx-auto flex w-full max-w-[680px] flex-1 flex-col px-5 pt-14 sm:pt-20">
        {/* ── Header ── */}
        <header className="text-center">
          <div style={{ width: "100%", height: 300 }} className="mt-2">
            <ParticleText
              text="OBITO X LEO"
              particleSize={2}
              density={5}
              color="#3b82f6"
              highlightColor="#d6d9e9"
              highlightMode="motion"
              shape="circle"
              intro="gather"
              scatter={120}
              gatherDuration={1200}
              stagger={260}
              clickBurst
              burstStrength={0.6}
              pointerRepel={26}
              repelRadius={90}
              idleDrift={0.35}
              trigger="mount"
              fontSize="clamp(3.5rem, 13vw, 9rem)"
              fontWeight={800}
              fontFamily="inherit"
              accentChar="X"
              accentColor="#000000"
              accentParticleScale={2.4}
            />
          </div>

          <p className="mx-auto -mt-4 max-w-sm text-[15px] leading-relaxed text-slate-400">
            Drop a number in the chamber, pick how many, and fire —
            the run happens on the server and the result lands in the log.
          </p>
        </header>

        {/* ── Phone input card (glass) ── */}
        <section
          aria-label="Phone number"
          className="mt-10 rounded-[28px] border border-white/15 bg-white/[0.07] p-5 shadow-[0_24px_70px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-2xl sm:p-6"
        >
          <label htmlFor="phone" className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100">
            <span aria-hidden="true" className="text-base leading-none">🥷</span>
            Amaterasu
          </label>
          <p className="mt-1 text-[13px] text-slate-400">
            We normalise it to international format (E.164) — then we take it apart.
          </p>

          {/* How many — compact picker right by Amaterasu (no limit) */}
          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="How many messages to send">
            <span className="text-[13px] font-medium text-slate-300">How many?</span>
            {COUNT_PRESETS.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={sendCount === n}
                disabled={running}
                onClick={() => {
                  setSendCount(n);
                }}
                className={`inline-flex h-8 min-w-10 items-center justify-center rounded-full px-3 text-[13px] font-semibold transition active:scale-[0.97] disabled:opacity-50 ${
                  sendCount === n
                    ? "bg-gradient-to-r from-blue-500 to-sky-400 text-white shadow-[0_6px_18px_rgba(37,99,235,0.4)]"
                    : "border border-white/15 bg-white/[0.07] text-slate-200 hover:bg-white/[0.12]"
                }`}
              >
                {n}
              </button>
            ))}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              aria-label="Custom number of messages"
              placeholder="Custom"
              disabled={running}
              value={COUNT_PRESETS.includes(sendCount as (typeof COUNT_PRESETS)[number]) ? "" : sendCount}
              onChange={(e) => {
                const v = Number(e.target.value);
                setSendCount(Number.isFinite(v) ? Math.trunc(v) : 0);
              }}
              className="h-8 w-20 rounded-full border border-white/15 bg-black/30 px-3 text-center text-[13px] font-medium text-white shadow-[inset_0_2px_10px_rgba(0,0,0,0.35)] outline-none transition placeholder:text-slate-500 focus:border-sky-300/50 focus:ring-4 focus:ring-sky-400/15 disabled:opacity-50"
            />
            <span className="text-[12px] text-slate-500">
              {sendCountValid ? `×${sendCount}` : "pick 1+"}
            </span>
          </div>

          <div className="mt-4 flex gap-2.5">
            <CountryPicker country={country} onSelect={selectCountry} label="Target country code" />

            {/* Number field */}
            <div className="relative flex-1">
              <Phone className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-slate-500" />
              <input
                ref={inputRef}
                id="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                placeholder={country.example}
                value={display}
                disabled={running}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "phone-error" : "phone-hint"}
                onChange={(e) => onPhoneChange(e.target.value)}
                onBlur={() => setTouched(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runOperation();
                  }
                }}
                className={`h-12 w-full rounded-full border bg-black/30 pl-11 pr-11 text-[15px] font-medium text-white shadow-[inset_0_2px_10px_rgba(0,0,0,0.35)] outline-none transition placeholder:text-slate-500 focus:ring-4 disabled:opacity-50 ${
                  error
                    ? "border-rose-400/60 focus:border-rose-300 focus:ring-rose-400/15"
                    : "border-white/15 focus:border-sky-300/50 focus:ring-sky-400/15"
                }`}
              />
              {digits.length > 0 && !running && (
                <button
                  type="button"
                  aria-label="Clear number"
                  onClick={() => {
                    setDigits("");
                    inputRef.current?.focus();
                  }}
                  className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/[0.08] text-slate-300 transition hover:bg-white/[0.16] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {error ? (
            <p id="phone-error" role="alert" className="mt-3 flex items-center gap-1.5 px-1 text-[13px] font-medium text-rose-300">
              <CircleAlert className="h-4 w-4 shrink-0" /> {error}
            </p>
          ) : (
            <p id="phone-hint" className="mt-3 flex items-center gap-1.5 px-1 text-[13px] text-slate-400">
              <ShieldCheck className="h-4 w-4 shrink-0 text-slate-500" />
              {hasValidNumber ? `Formatted: ${e164}` : `${country.name} · e.g. ${country.example}`}
            </p>
          )}

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={runOperation}
              className={`inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-white shadow-[0_10px_30px_rgba(37,99,235,0.4),inset_0_1px_0_rgba(255,255,255,0.3)] transition hover:brightness-110 active:scale-[0.99] ${running ? "cursor-pointer bg-gradient-to-r from-red-500 to-rose-400" : "bg-gradient-to-r from-blue-500 to-sky-400"}`}
            >
              {running ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Bomb className="h-4 w-4" />}
              {running ? "Running… tap to stop" : "Initiate Destruction"}
            </button>
            <button
              type="button"
              onClick={copyNumber}
              disabled={!hasValidNumber || running}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-5 text-[15px] font-semibold text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur transition hover:bg-white/[0.12] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy number"}
            </button>
          </div>
        </section>

        {/* ── Pair (glass): heading + country picker + number input + code output ── */}
        <section
          aria-label="Pair"
          className="mt-5 rounded-[28px] border border-white/15 bg-white/[0.07] p-5 shadow-[0_24px_70px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-2xl sm:p-6"
        >
          <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-white">
            <Link2 className="h-4 w-4 text-sky-300" />
            Pair
          </h2>
          <p className="mt-1 text-[13px] leading-relaxed text-slate-400">
            Link a WhatsApp number — request its code, then enter it on the
            phone under Linked devices.
          </p>

          <div className="mt-4 flex gap-2.5">
            <CountryPicker country={pairCountry} onSelect={selectPairCountry} label="Pairing country code" />
            <div className="relative min-w-0 flex-1">
              <Phone className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-slate-500" />
              <input
                ref={pairInputRef}
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                aria-label="Phone number for pairing"
                placeholder={pairCountry.example}
                value={pairDisplay}
                disabled={pairBusy}
                onChange={(e) => {
                  setPairDigits(normalize(e.target.value, pairCountry.dial).slice(0, 15));
                  setPairCode(null);
                  setPairExpiry(null);
                  setPairError(null);
                  setPairStep((prev) => (prev === "done" || prev === "error" ? "idle" : prev));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    requestPair();
                  }
                }}
                className="h-12 w-full rounded-full border border-white/15 bg-black/30 pl-11 pr-11 text-[15px] font-medium text-white shadow-[inset_0_2px_10px_rgba(0,0,0,0.35)] outline-none transition placeholder:text-slate-500 focus:border-sky-300/50 focus:ring-4 focus:ring-sky-400/15 disabled:opacity-50"
              />
              {pairDigits.length > 0 && !pairBusy && (
                <button
                  type="button"
                  aria-label="Clear pairing number"
                  onClick={() => {
                    setPairDigits("");
                    setPairCode(null);
                    setPairExpiry(null);
                    setPairError(null);
                    setPairStep("idle");
                    pairInputRef.current?.focus();
                  }}
                  className="absolute right-3 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white/[0.08] text-slate-300 transition hover:bg-white/[0.16] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={requestPair}
            disabled={pairBusy}
            className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-blue-500 to-sky-400 text-[15px] font-semibold text-white shadow-[0_10px_30px_rgba(37,99,235,0.4),inset_0_1px_0_rgba(255,255,255,0.3)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-wait disabled:opacity-60"
          >
            <Link2 className="h-4 w-4" />
            {pairBusy ? "Pairing…" : pairCode ? "Request a new code" : "Pair"}
          </button>

          <div
            aria-live="polite"
            className={`mt-4 rounded-2xl border px-4 py-5 text-center shadow-[inset_0_2px_10px_rgba(0,0,0,0.35)] transition ${
              pairCode
                ? "border-emerald-300/20 bg-emerald-400/[0.06]"
                : pairStep === "error"
                  ? "border-rose-300/25 bg-rose-400/[0.08]"
                  : "border-white/10 bg-black/30"
            }`}
          >
            {pairCode ? (
              <>
                <p className="font-mono text-2xl font-bold tracking-[0.18em] text-white">{formatCode(pairCode)}</p>
                <div className="mt-3 flex items-center justify-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 font-mono text-[12px] text-slate-200">
                    <Timer className="h-3.5 w-3.5 text-sky-300" />
                    {pairExpiry !== null ? `${Math.floor(pairExpiry / 60)}:${String(pairExpiry % 60).padStart(2, "0")}` : "—"}
                  </span>
                  <button
                    type="button"
                    onClick={copyPair}
                    className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-4 py-2 text-[13px] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur transition hover:bg-white/[0.12] active:scale-[0.98]"
                  >
                    {pairCopied ? <Check className="h-4 w-4 text-emerald-300" /> : <Copy className="h-4 w-4" />}
                    {pairCopied ? "Copied" : "Copy code"}
                  </button>
                </div>
                <p className="mt-3 text-[12px] leading-relaxed text-slate-400">
                  Enter this code on WhatsApp → Linked devices → Link with phone number.
                </p>
              </>
            ) : pairStep === "error" ? (
              <p role="alert" className="flex items-center justify-center gap-2 text-[13px] font-medium text-rose-200">
                <CircleAlert className="h-4 w-4 shrink-0" />
                {pairError ?? "Invalid number — country code + number, 10–15 digits."}
              </p>
            ) : pairBusy ? (
              <p className="animate-pulse font-mono text-sm tracking-[0.2em] text-sky-200">PAIRING…</p>
            ) : (
              <p className="font-mono text-lg tracking-[0.35em] text-slate-600" aria-label="No pairing code yet">— — — —</p>
            )}
          </div>
        </section>

        {/* ── Console log (glass) ── */}
        <section
          aria-label="Console log"
          className="mt-5 overflow-hidden rounded-[28px] border border-white/15 bg-[#04070f]/70 shadow-[0_24px_70px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-2xl"
        >
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-white/[0.05] px-5 py-3 backdrop-blur">
            <h2 className="inline-flex items-center gap-2 font-mono text-[13px] font-medium text-slate-200">
              <Terminal className="h-4 w-4 text-sky-300" />
              console.log
              <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] text-slate-400">
                {lines.length} lines
              </span>
            </h2>
            <button
              type="button"
              onClick={clearLog}
              disabled={running}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
            >
              <Eraser className="h-3.5 w-3.5" /> Clear
            </button>
          </div>

          <div
            ref={logRef}
            aria-live="polite"
            className="h-[340px] space-y-2 overflow-y-auto px-5 py-5 font-mono text-[13px] leading-relaxed [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/15"
          >
            {lines.map((l) => {
              const Icon = levelStyles[l.level].icon;
              return (
                <p key={l.id} className="flex items-start gap-2.5 animate-[fadeSlide_0.25s_ease_both]">
                  <span className="w-[68px] shrink-0 text-slate-600">{l.time}</span>
                  {Icon ? (
                    <Icon className={`mt-[3px] h-3.5 w-3.5 shrink-0 ${levelStyles[l.level].tag}`} />
                  ) : (
                    <span className={`mt-px w-3.5 shrink-0 text-center text-[10px] font-bold ${levelStyles[l.level].tag}`}>
                      {l.level === "info" ? "›" : "·"}
                    </span>
                  )}
                  <span className={`break-words ${levelStyles[l.level].text}`}>{l.text}</span>
                </p>
              );
            })}
            <p className="flex items-center gap-2.5 text-slate-600" aria-hidden>
              <span className="w-[68px] shrink-0">›</span>
              <span className="inline-block h-3.5 w-[7px] animate-pulse bg-sky-300/70" />
            </p>
          </div>
        </section>

        <p className="mt-4 flex items-start gap-2 px-1 text-xs leading-relaxed text-slate-500">
          <Trash2 className="mt-px h-3.5 w-3.5 shrink-0" />
          Amaterasu sends the number and count to this site's server to run. Pairing sends the number to this site's server, which requests the code from WhatsApp.
          Move your pointer over the title, or tap it, to disturb the particles.
        </p>
      </main>

      {/* ── Footer ── */}
      <footer className="relative z-10 mt-10 border-t border-white/[0.06] py-6">
        <p className="text-center text-[13px] font-medium tracking-wide text-slate-500">
          @OBITO X LEO <span className="text-slate-600">2026</span>
        </p>
      </footer>

      <style>{`@keyframes fadeSlide{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}`}</style>
    </div>
  );
}
