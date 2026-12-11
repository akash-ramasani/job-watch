"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { emptyIndexState, indexState, keepWarm, subscribeIndex, type IndexState } from "../lib/liveStore";
import type { ApplicationRow } from "../types/jobs";

/**
 * Every application of this person as a summary row: who, what, its status and dates, without the answers.
 *
 * Read from users/{uid}/applicationIndex (functions/lib/appIndex.cjs): one small page per day, under 3 MB in all,
 * instead of every full record (21 MB, which the Applications and Jobs pages each downloaded and kept, 2026-12-10).
 * An opened application reads its own full record.
 *
 * The rows are held once for the whole visit (lib/liveStore), so a page shown again has them at once. They arrive
 * newest first: `rows` has the newest days within a moment and `complete` turns true when every day is here. Rows
 * keep their identity between updates when nothing in them changed.
 */
export function useApplicationIndexState(uid: string | null | undefined): IndexState {
  useEffect(() => { if (uid) keepWarm(uid); }, [uid]);
  const get = useCallback(() => indexState(uid), [uid]);
  return useSyncExternalStore(subscribeIndex, get, emptyIndexState);
}

/** The rows alone (null until the first arrive). */
export function useApplicationIndex(uid: string | null | undefined): ApplicationRow[] | null {
  return useApplicationIndexState(uid).rows;
}
