"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AsciiSphere } from "./optimus";

// The splash screen, timed as app.runnsmart.com's boot splash (runnsmart-app BootSplash / ProtectedRoute): an opaque
// page held for 1.5s (longer if the page is not ready: its fonts), then faded out over 500ms ease-out onto the page,
// which loads underneath it the whole time; once per page load, never on navigation.
// The landing page's ASCII globe appears in the middle at its landing-page size and, through the hold, slowly glides
// (no growing or shrinking) to its place in the hero and to its 40% there, so when the splash lifts it is already
// where it belongs and the hero's globe takes over.
//
// The blank page is in the server's HTML, so the landing page never shows before it. The globe keeps one size, its
// landing-page one (600px, 800px from 1024px), the whole way.

const HOLD_MS = 1500; // runnsmart's hold: the globe glides to its place through it
const FADE_MS = 500; // runnsmart's fade (duration-500 ease-out)
const GLIDE_EASE = "cubic-bezier(0.45, 0, 0.25, 1)"; // slow off the mark, slow into place
let bootedThisPageLoad = false; // once per page load: a client-side visit back to / does not replay it

type Phase = "hold" | "leaving" | "gone";
type Box = { left: number; top: number; size: number };

export default function Splash() {
  const [phase, setPhase] = useState<Phase>(bootedThisPageLoad ? "gone" : "hold");
  const [gliding, setGliding] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [start, setStart] = useState("");
  const globeRef = useRef<HTMLDivElement>(null);

  // Where the hero's globe is, and the transform that puts a globe of that size in the middle of the window.
  useLayoutEffect(() => {
    // A reload always starts at the top (the browser would put it back where it was, mid-page).
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    window.scrollTo(0, 0);
    const hero = document.querySelector<HTMLElement>("[data-hero-globe]");
    const r = hero?.getBoundingClientRect();
    const size = r?.width || Math.min(800, window.innerWidth);
    const left = r ? r.left : window.innerWidth - size;
    const top = r ? r.top : (window.innerHeight - size) / 2;
    const dx = window.innerWidth / 2 - (left + size / 2);
    const dy = window.innerHeight / 2 - (top + size / 2);
    // (Measuring the page once, as it mounts: the setState here is the point.)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBox({ left, top, size });
    setStart(`translate(${dx}px, ${dy}px)`);
  }, []);

  useEffect(() => {
    if (bootedThisPageLoad) return undefined;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // The hero's own globe waits until this one has landed on it (two globes on top of each other mid-way).
    const root = document.documentElement;
    root.classList.add("jw-splash");
    // The glide starts on the next frame (after the start position has painted) and lasts the hold.
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setGliding(true)));
    // The hold: 1.5s, and the page ready (its fonts; at most 4s of waiting for them).
    let held = false, ready = false, t2 = 0;
    const lift = () => {
      if (!held || !ready || t2) return;
      setPhase("leaving");
      // Marked as shown once it has run its course (an effect React runs twice in development must not skip it).
      t2 = window.setTimeout(() => { bootedThisPageLoad = true; setPhase("gone"); document.body.style.overflow = prev; root.classList.remove("jw-splash"); }, reduced ? 0 : FADE_MS);
    };
    const t1 = window.setTimeout(() => { held = true; lift(); }, reduced ? 0 : HOLD_MS);
    document.fonts?.ready.then(() => { ready = true; lift(); });
    const fallback = window.setTimeout(() => { ready = true; lift(); }, 4000);
    return () => { cancelAnimationFrame(raf); clearTimeout(t1); clearTimeout(t2); clearTimeout(fallback); document.body.style.overflow = prev; root.classList.remove("jw-splash"); };
  }, []);

  if (phase === "gone") return null;
  const leaving = phase === "leaving";
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-[100]"
    >
      {/* The blank page: fades onto the landing page when the hold ends. */}
      <div
        className="absolute inset-0 bg-background"
        style={{ opacity: leaving ? 0 : 1, transition: `opacity ${FADE_MS}ms ease-out` }}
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
            transform: gliding ? "translate(0px, 0px)" : start,
            opacity: gliding ? 0.4 : 1,
            transition: `transform ${HOLD_MS}ms ${GLIDE_EASE}, opacity ${HOLD_MS}ms ${GLIDE_EASE}`,
          }}
        >
          <AsciiSphere />
        </div>
      )}
    </div>
  );
}
