"use client";

import { useEffect } from "react";
import { loadFirestore } from "../lib/lazyFirestore";

// "Online" on the Users page (the owner, 2026-12-12: as on RunnSmart's admin). While a JobWatch page is open and in
// view, the person's own record gets lastSeenAt every BEAT_MS; the Users page calls someone online when that is
// within ONLINE_WINDOW_MS and they are still signed in (components/Presence.tsx). The window is wider than the
// beat, so a late beat does not flicker the dot. One beat for all open tabs (the time of the last one is shared in
// localStorage), none while the tab is hidden.
export const BEAT_MS = 4 * 60 * 1000;
const KEY = "jw:lastBeat";

export function usePresence(uid: string | null | undefined, ready: boolean): void {
  useEffect(() => {
    if (!uid || !ready) return undefined;
    let stopped = false;
    const beat = () => {
      if (stopped || document.visibilityState !== "visible") return;
      const now = Date.now();
      let last = 0;
      try { const [who, at] = String(localStorage.getItem(KEY) || "").split("|"); if (who === uid) last = Number(at) || 0; } catch { /* private mode */ }
      if (now - last < BEAT_MS - 10_000) return;
      try { localStorage.setItem(KEY, `${uid}|${now}`); } catch { /* private mode */ }
      loadFirestore()
        .then(({ db, doc, updateDoc, serverTimestamp }) => (stopped ? undefined : updateDoc(doc(db, "users", uid), { lastSeenAt: serverTimestamp() })))
        .catch(() => { /* offline, or signed out meanwhile: the next beat tries again */ });
    };
    beat();
    const timer = setInterval(beat, 60_000); // checked each minute; written only once the beat is due
    document.addEventListener("visibilitychange", beat);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener("visibilitychange", beat); };
  }, [uid, ready]);
}
