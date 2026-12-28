import { useEffect, useRef } from "react";

export type ParticleTextProps = {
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
  className?: string;
};

type Particle = {
  x: number; y: number; vx: number; vy: number;
  tx: number; ty: number;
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

export default function ParticleText({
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
  className,
}: ParticleTextProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<{
    particles: Particle[]; raf: number; pointer: { x: number; y: number; inside: boolean };
    started: boolean; dpr: number;
  }>({ particles: [], raf: 0, pointer: { x: -9999, y: -9999, inside: false }, started: false, dpr: 1 });

  const opts = useRef({ particleSize, density, color, highlightColor, highlightMode, shape, intro, scatter, gatherDuration, stagger, clickBurst, burstStrength, pointerRepel, repelRadius, idleDrift, glow, fontSize, fontWeight, fontFamily });
  opts.current = { particleSize, density, color, highlightColor, highlightMode, shape, intro, scatter, gatherDuration, stagger, clickBurst, burstStrength, pointerRepel, repelRadius, idleDrift, glow, fontSize, fontWeight, fontFamily };

  function buildParticles(canvas: HTMLCanvasElement, startTime: number) {
    const o = opts.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w === 0 || h === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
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
    const ox = (w - offW) / 2, oy = (h - offH) / 2;
    const step = Math.max(2, o.density);
    const list: Particle[] = [];
    const cap = 16000;
    for (let y = 0; y < offH && list.length < cap; y += step) {
      for (let x = 0; x < offW && list.length < cap; x += step) {
        if (img[(y * offW + x) * 4 + 3] > 128) {
          const tx = ox + x + rand(-0.6, 0.6), ty = oy + y + rand(-0.6, 0.6);
          const ang = Math.random() * Math.PI * 2, rad = Math.random() * o.scatter;
          list.push({
            x: tx + Math.cos(ang) * rad, y: ty + Math.sin(ang) * rad * 0.6,
            vx: rand(-1, 1), vy: rand(-1, 1),
            tx, ty,
            delay: Math.random() * o.stagger, dur: o.gatherDuration * rand(0.75, 1.15),
            t0: startTime, phase: Math.random() * Math.PI * 2,
            speed: rand(0.6, 1.4), bright: Math.random(),
          });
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
        const o = opts.current;
        const dt = clamp((now - last) / 16.667, 0.1, 3);
        last = now;
        const w = canvas.clientWidth, h = canvas.clientHeight;
        ctx.clearRect(0, 0, w, h);
        const { pointer } = st;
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
          const speed = Math.hypot(p.vx, p.vy);
          const hot = o.highlightMode === "motion" ? clamp(speed / 2.2, 0, 1) : 0;
          ctx.globalAlpha = 0.55 + p.bright * 0.45;
          ctx.fillStyle = hot > 0.25 ? o.highlightColor : o.color;
          if (o.glow) { ctx.shadowBlur = 6; ctx.shadowColor = o.color; } else { ctx.shadowBlur = 0; }
          const s = o.particleSize * (0.8 + p.bright * 0.4);
          if (o.shape === "square") ctx.fillRect(gx - s / 2, gy - s / 2, s, s);
          else { ctx.beginPath(); ctx.arc(gx, gy, s / 2, 0, Math.PI * 2); ctx.fill(); }
        }
        ctx.globalAlpha = 1; ctx.shadowBlur = 0;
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

    let io: IntersectionObserver | undefined;
    if (trigger === "inview") {
      io = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) start(); }), { threshold: 0.25 });
      io.observe(wrap);
    } else {
      start();
    }

    const ro = new ResizeObserver(() => { if (st.started) buildParticles(canvas, performance.now() - 600); });
    ro.observe(wrap);

    return () => {
      cancelAnimationFrame(st.raf);
      wrap.removeEventListener("pointermove", onPointerMove);
      wrap.removeEventListener("pointerleave", onPointerLeave);
      wrap.removeEventListener("pointerdown", onPointerDown);
      io?.disconnect(); ro?.disconnect();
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
