"use client";

import { useEffect, useRef } from "react";

// The dotted hero background, after ramp.com's (measured 2026-12-06):
//
//   A 12px grid of 2px light grey squares on a canvas behind the hero.
//   Moving the pointer pushes the dots near it outward (about a 150px reach,
//   stronger the faster the pointer moves); each dot springs back to its place
//   over a second or two. A still pointer leaves the grid still.
//   The canvas fades in from the top (clear, 35% at 18%, full from 45%) and a
//   200px white fade covers its bottom edge.
//
// The pointer is read from the window, so the map and cards above the canvas
// keep their own clicks and hovers. Nothing runs while every dot is at rest,
// and with reduced motion the grid is drawn once and never moves.

const SPACING = 12;
const DOT = 2;
const COLOR = "rgba(10, 10, 10, 0.16)";
const REACH = 150;
const PUSH = 1.8; // velocity per px of pointer movement, at the centre
const SPRING = 0.045;
const DAMPING = 0.86;
const REST = 0.02;

export default function DotField({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return undefined;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let cols = 0, rows = 0, w = 0, h = 0, dpr = 1;
    let ox = new Float32Array(0), oy = new Float32Array(0), vx = new Float32Array(0), vy = new Float32Array(0);
    let raf = 0;
    let awake = false;

    const draw = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = COLOR;
      const start = SPACING / 2 - DOT / 2;
      for (let r = 0, i = 0; r < rows; r++) {
        const y = start + r * SPACING;
        for (let c = 0; c < cols; c++, i++) ctx.fillRect(start + c * SPACING + ox[i], y + oy[i], DOT, DOT);
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = rect.width; h = rect.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      cols = Math.ceil(w / SPACING);
      rows = Math.ceil(h / SPACING);
      const n = cols * rows;
      ox = new Float32Array(n); oy = new Float32Array(n); vx = new Float32Array(n); vy = new Float32Array(n);
      draw();
    };

    const step = () => {
      let moving = false;
      for (let i = 0; i < ox.length; i++) {
        vx[i] = (vx[i] - ox[i] * SPRING) * DAMPING;
        vy[i] = (vy[i] - oy[i] * SPRING) * DAMPING;
        ox[i] += vx[i];
        oy[i] += vy[i];
        if (!moving && (Math.abs(ox[i]) > REST || Math.abs(oy[i]) > REST || Math.abs(vx[i]) > REST || Math.abs(vy[i]) > REST)) moving = true;
      }
      draw();
      if (moving) raf = requestAnimationFrame(step);
      else { awake = false; ox.fill(0); oy.fill(0); vx.fill(0); vy.fill(0); draw(); }
    };
    const wake = () => { if (!awake) { awake = true; raf = requestAnimationFrame(step); } };

    let last: { x: number; y: number } | null = null;
    const onMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const prev = last;
      last = { x, y };
      if (!prev || x < -REACH || y < -REACH || x > w + REACH || y > h + REACH) return;
      const speed = Math.min(60, Math.hypot(x - prev.x, y - prev.y));
      if (speed < 0.5) return;
      const c0 = Math.max(0, Math.floor((x - REACH) / SPACING)), c1 = Math.min(cols - 1, Math.ceil((x + REACH) / SPACING));
      const r0 = Math.max(0, Math.floor((y - REACH) / SPACING)), r1 = Math.min(rows - 1, Math.ceil((y + REACH) / SPACING));
      const start = SPACING / 2;
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const i = r * cols + c;
          const dx = start + c * SPACING + ox[i] - x, dy = start + r * SPACING + oy[i] - y;
          const d = Math.hypot(dx, dy);
          if (d >= REACH || d < 0.001) continue;
          const f = (1 - d / REACH) ** 2 * speed * PUSH * 0.1;
          vx[i] += (dx / d) * f;
          vy[i] += (dy / d) * f;
        }
      }
      wake();
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    if (!reduced) window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div aria-hidden className={`pointer-events-none absolute inset-0 ${className}`}>
      <canvas
        ref={canvasRef}
        className="block size-full [mask-image:linear-gradient(to_bottom,transparent_0%,rgba(0,0,0,0.35)_18%,#000_45%)]"
      />
      <div className="absolute inset-x-0 bottom-0 h-[200px] bg-[linear-gradient(0deg,#fff_10.91%,rgba(255,255,255,0)_45%)]" />
    </div>
  );
}
