"use client";

import { useEffect, useId } from "react";

// What the signed-in boot splash (components/shell/BootSplash.tsx) waits for: every part of the first page that
// loads data registers here while it loads and reports when it is done, and the splash lifts only when nothing is
// still loading. After the splash has gone, registering is a no-op: later pages show their own skeletons.
//
// Module state, not React state: "is this page load still booting" is a fact about the document (as runnsmart-app's
// splashGate), and a full reload resets it exactly when it should.

let booted = false;
const pending = new Map<string, string>(); // id -> what it is (for debugging)
const listeners = new Set<() => void>();
const notify = () => { for (const l of [...listeners]) l(); };

export function bootPendingCount(): number { return pending.size; }
export function bootPendingNames(): string[] { return [...pending.values()]; }
export function subscribeBoot(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function isBooted(): boolean { return booted; }
export function markBooted(): void { booted = true; pending.clear(); notify(); }

/** Hold the boot splash while `loading` is true (a page's data, a route's code). */
export function useBootTask(name: string, loading: boolean): void {
  const id = useId();
  useEffect(() => {
    if (booted) return undefined;
    if (loading) pending.set(id, name);
    else pending.delete(id);
    notify();
    return () => { if (pending.delete(id)) notify(); };
  }, [id, name, loading]);
}
