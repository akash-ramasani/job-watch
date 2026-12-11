"use client";

import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../firestore";
import type { ApplicationRow } from "../types/jobs";
import { usePageVisible } from "./usePageVisible";

/**
 * Every application of this person as a summary row: who, what, its status and dates, without the answers.
 *
 * Read from users/{uid}/applicationIndex (functions/lib/appIndex.cjs): one small page per day, about 2 MB in all,
 * instead of every full record (21 MB, which the Applications and Jobs pages each downloaded and kept, 2026-12-10).
 * An opened application reads its own full record.
 *
 * Rows keep their identity between updates when nothing in them changed, so a list drawn from them redraws only the
 * rows that did. null until the first read. Stops while the tab is hidden.
 */
export function useApplicationIndex(uid: string | null | undefined): ApplicationRow[] | null {
  // The rows, with whose they are: another account's rows are never shown while this one's load.
  const [state, setState] = useState<{ uid: string; rows: ApplicationRow[] } | null>(null);
  const visible = usePageVisible();
  // day -> its rows, and each row's text as last seen (to tell a changed row from an unchanged one).
  const pages = useRef(new Map<string, ApplicationRow[]>());
  const seen = useRef(new Map<string, { text: string; row: ApplicationRow }>());

  useEffect(() => {
    if (!uid || !visible) return undefined;
    pages.current = new Map();
    return onSnapshot(collection(db, "users", uid, "applicationIndex"), (snap) => {
      for (const change of snap.docChanges()) {
        const day = change.doc.id;
        if (change.type === "removed") { pages.current.delete(day); continue; }
        const data = (change.doc.data().rows || {}) as Record<string, Omit<ApplicationRow, "id">>;
        const list: ApplicationRow[] = [];
        for (const [id, r] of Object.entries(data)) {
          const text = JSON.stringify(r);
          const had = seen.current.get(id);
          if (had && had.text === text) { list.push(had.row); continue; }
          const row = { id, ...r } as ApplicationRow;
          seen.current.set(id, { text, row });
          list.push(row);
        }
        pages.current.set(day, list);
      }
      // A row that moved to another day's page is on both for a moment: the newer page wins.
      const byId = new Map<string, ApplicationRow>();
      for (const day of [...pages.current.keys()].sort()) for (const r of pages.current.get(day) || []) byId.set(r.id, r);
      setState({ uid, rows: [...byId.values()] });
    }, (err) => { console.error("applicationIndex:", err); setState((cur) => (cur && cur.uid === uid ? cur : { uid, rows: [] })); });
  }, [uid, visible]);

  return state && state.uid === uid ? state.rows : null;
}
