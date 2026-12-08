"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AsciiSphere } from "./optimus";

// The splash screen: the landing page's ASCII globe alone in the middle of a blank page, which, once the page is
// ready, slowly glides back to its place in the hero (and to its 40% there) while the blank page fades away onto
// the landing page underneath. Then the splash steps aside and the hero's own globe carries on in the same place.
//
// The blank page is in the server's HTML, so the landing page never shows before it. The globe is drawn at its final
// size and starts scaled down in the middle: a canvas would blur if it were resized while it moved.

const HOLD_MS = 900; // the globe on its own, after the page is ready
const MOVE_MS = 1600; // the glide back and the fade onto the page
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

type Phase = "hold" | "move" | "gone";
type Box = { left: number; top: number; size: number };

export default function Splash() {
  const [phase, setPhase] = useState<Phase>("hold");
  const [box, setBox] = useState<Box | null>(null);
  const [start, setStart] = useState("");
  const globeRef = useRef<HTMLDivElement>(null);

  // Where the hero's globe is, and the transform that puts a globe of that size in the middle of the window.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    const hero = document.querySelector<HTMLElement>("[data-hero-globe]");
    const r = hero?.getBoundingClientRect();
    const size = r?.width || Math.min(800, window.innerWidth);
    const left = r ? r.left : window.innerWidth - size;
    const top = r ? r.top : (window.innerHeight - size) / 2;
    const startSize = Math.min(window.innerWidth, window.innerHeight) * 0.62;
    const dx = window.innerWidth / 2 - (left + size / 2);
    const dy = window.innerHeight / 2 - (top + size / 2);
    // (Measuring the page once, as it mounts: the setState here is the point.)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBox({ left, top, size });
    setStart(`translate(${dx}px, ${dy}px) scale(${startSize / size})`);
  }, []);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The hero's own globe waits until this one has landed on it (two globes on top of each other mid-way).
    const root = document.documentElement;
    root.classList.add("jw-splash");
    let t1 = 0, t2 = 0;
    const begin = () => {
      t1 = window.setTimeout(() => setPhase("move"), reduced ? 0 : HOLD_MS);
      t2 = window.setTimeout(() => { setPhase("gone"); document.body.style.overflow = prev; root.classList.remove("jw-splash"); }, reduced ? 200 : HOLD_MS + MOVE_MS + 350);
    };
    // "After loading": the page's fonts in place (and at most two seconds of waiting for them).
    let started = false;
    const go = () => { if (!started) { started = true; begin(); } };
    document.fonts?.ready.then(go);
    const fallback = window.setTimeout(go, 2000);
    return () => { clearTimeout(t1); clearTimeout(t2); clearTimeout(fallback); document.body.style.overflow = prev; root.classList.remove("jw-splash"); };
  }, []);

  if (phase === "gone") return null;
  const moving = phase === "move";
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[100]"
    >
      {/* The blank page: fades onto the landing page as the globe moves. */}
      <div
        className="absolute inset-0 bg-background"
        style={{ opacity: moving ? 0 : 1, transition: `opacity ${MOVE_MS}ms ${EASE} 150ms` }}
      />
      {box && start && (
        <div
          ref={globeRef}
          className="absolute"
          style={{
            left: box.left,
            top: box.top,
            width: box.size,
            height: box.size,
            transformOrigin: "center",
            transform: moving ? "translate(0px, 0px) scale(1)" : start,
            opacity: moving ? 0.4 : 1,
            transition: `transform ${MOVE_MS}ms ${EASE}, opacity ${MOVE_MS}ms ${EASE}`,
          }}
        >
          <AsciiSphere />
        </div>
      )}
    </div>
  );
}
