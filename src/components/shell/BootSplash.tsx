"use client";

import { useEffect, useState } from "react";
import { AsciiSphere } from "../landing/optimus";
import { bootPendingCount, isBooted, markBooted, subscribeBoot } from "../../lib/bootGate";

// The signed-in boot splash, as app.runnsmart.com's (runnsmart-app BootSplash / ProtectedRoute): an opaque page with
// the globe turning in the middle, the app loading underneath it, then a 500ms ease-out fade onto a page that is
// already complete. It lifts only when everything the first page loads is in (lib/bootGate: the account, the
// route's code, each part's data), and never before 1.5s; a 12s cap keeps a stuck request from holding it for good.
// Once per page load: signing in starts one, navigating between pages never does.

const MIN_MS = 1500;
const MAX_MS = 12000;
const FADE_MS = 500;

export default function BootSplash({ ready }: { ready: boolean }) {
  const [phase, setPhase] = useState<"up" | "leaving" | "gone">(() => (isBooted() ? "gone" : "up"));

  useEffect(() => {
    if (phase !== "up") return undefined;
    const started = performance.now();
    let held = false;
    const tryLift = () => {
      if (!held || !ready || bootPendingCount() > 0) return;
      // One more frame: a part that mounts with this render registers in its effect.
      requestAnimationFrame(() => {
        if (bootPendingCount() > 0) return;
        setPhase("leaving");
      });
    };
    const hold = window.setTimeout(() => { held = true; tryLift(); }, Math.max(0, MIN_MS - (performance.now() - started)));
    const cap = window.setTimeout(() => setPhase("leaving"), MAX_MS);
    const unsub = subscribeBoot(tryLift);
    tryLift();
    return () => { clearTimeout(hold); clearTimeout(cap); unsub(); };
  }, [phase, ready]);

  useEffect(() => {
    if (phase !== "leaving") return undefined;
    const t = window.setTimeout(() => { markBooted(); setPhase("gone"); }, FADE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === "gone") return null;
  return (
    <div
      role="status"
      aria-label="Loading JobWatch"
      className={`fixed inset-0 z-[9999] flex items-center justify-center bg-background transition-opacity duration-500 ease-out ${phase === "leaving" ? "pointer-events-none opacity-0" : ""}`}
    >
      <div aria-hidden className="size-[min(62vmin,520px)]"><AsciiSphere /></div>
    </div>
  );
}
