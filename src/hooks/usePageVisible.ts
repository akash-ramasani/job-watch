"use client";

import { useEffect, useState } from "react";

/**
 * Is this tab being looked at? False once it has been hidden for `graceMs` (another tab, a minimised window).
 *
 * Live database listeners use it to stop while nobody is looking and start again on return: an open tab left in the
 * background kept downloading every change (the 1 MB jobs list is rewritten each minute, 2026-12-10). The grace
 * period keeps a quick look at another tab from stopping and restarting everything.
 */
export function usePageVisible(graceMs = 20_000): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (document.visibilityState === "visible") setVisible(true);
      else timer = setTimeout(() => setVisible(false), graceMs);
    };
    document.addEventListener("visibilitychange", onChange);
    onChange();
    return () => { document.removeEventListener("visibilitychange", onChange); if (timer) clearTimeout(timer); };
  }, [graceMs]);
  return visible;
}
