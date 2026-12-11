"use client";

import { collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, type QuerySnapshot, type Unsubscribe } from "firebase/firestore";
import { db } from "../firestore";
import { ADMIN_UID } from "./constants";
import type { ApplicationRow } from "../types/jobs";

/**
 * The signed-in person's live data, held for the whole visit instead of by each page.
 *
 * A page used to open its own listeners when it was shown and close them when it was left, so every move between
 * Dashboard, Jobs and Applications downloaded the same lists again (2.8 MB of application summaries, the jobs list,
 * the scores). Here they are opened once, as soon as the person is signed in on any page, and stay open:
 *   - the application summaries (users/{uid}/applicationIndex, functions/lib/appIndex.cjs), parsed once and shared;
 *   - the recent-jobs list and the person's scores, kept open only so the database library has them in memory: the
 *     Jobs page's own listeners on the same documents then answer at once.
 *
 * The summaries arrive newest first: the three newest days in one small read (the top of every list), then the rest.
 * `complete` is false until the rest has arrived; counts and searches are whole only then.
 *
 * Everything stops after the tab has been hidden for 20 s (the jobs list is rewritten every minute) and starts again
 * on return; the rows already read stay in memory meanwhile. Signing out stops it and forgets the rows.
 *
 * Imports the database library: use it only from signed-in pages (see src/firestore.ts).
 */
export interface IndexState { rows: ApplicationRow[] | null; complete: boolean }

const EMPTY: IndexState = { rows: null, complete: false };
const HIDDEN_GRACE_MS = 20_000;
const FIRST_DAYS = 3;

let uid = "";
let state: IndexState = EMPTY;
const listeners = new Set<() => void>();
let unsubs: Unsubscribe[] = [];
let running = false;
let run = 0; // each start has its own number, so a late answer from an earlier one is ignored
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

// day -> its rows, and each row's text as last seen (a row whose text did not change keeps its identity, so a list
// drawn from the rows redraws only the rows that changed).
let pages = new Map<string, ApplicationRow[]>();
let seen = new Map<string, { text: string; row: ApplicationRow }>();

function emit(next: IndexState) {
  state = next;
  for (const l of listeners) l();
}

function readPage(day: string, data: unknown) {
  const rows = ((data as { rows?: Record<string, Omit<ApplicationRow, "id">> } | undefined)?.rows || {});
  const list: ApplicationRow[] = [];
  for (const [id, r] of Object.entries(rows)) {
    const text = JSON.stringify(r);
    const had = seen.get(id);
    if (had && had.text === text) { list.push(had.row); continue; }
    const row = { id, ...r } as ApplicationRow;
    seen.set(id, { text, row });
    list.push(row);
  }
  pages.set(day, list);
}

function allRows(): ApplicationRow[] {
  // A row that moved to another day's page is on both for a moment: the newer page wins.
  const byId = new Map<string, ApplicationRow>();
  for (const day of [...pages.keys()].sort()) for (const r of pages.get(day) || []) byId.set(r.id, r);
  return [...byId.values()];
}

function start() {
  if (running || !uid) return;
  running = true;
  const mine = ++run;
  const forUid = uid;
  const col = collection(db, "users", forUid, "applicationIndex");
  let whole = false;

  // The newest days first, unless the whole set is already here (a return to the tab).
  if (!state.complete) {
    getDocs(query(col, orderBy("day", "desc"), limit(FIRST_DAYS))).then((snap: QuerySnapshot) => {
      if (mine !== run || whole) return;
      for (const d of snap.docs) readPage(d.id, d.data());
      emit({ rows: allRows(), complete: false });
    }).catch(() => { /* the whole set follows */ });
  }

  unsubs.push(onSnapshot(col, (snap) => {
    if (mine !== run) return;
    if (!whole) { whole = true; pages = new Map(); }
    for (const change of snap.docChanges()) {
      if (change.type === "removed") pages.delete(change.doc.id);
      else readPage(change.doc.id, change.doc.data());
    }
    emit({ rows: allRows(), complete: true });
  }, (err) => {
    console.error("applicationIndex:", err);
    if (mine === run && !state.rows) emit({ rows: [], complete: true });
  }));

  // Kept open for the Jobs page (its own listeners on these two documents then answer from memory).
  const quiet = () => { /* only to keep the document in memory */ };
  unsubs.push(onSnapshot(doc(db, "users", ADMIN_UID, "aggregations", "recentJobs"), quiet, quiet));
  unsubs.push(onSnapshot(doc(db, "users", forUid, "aggregations", "myJobScores"), quiet, quiet));
}

function pause() {
  run++;
  running = false;
  for (const u of unsubs) { try { u(); } catch { /* already closed */ } }
  unsubs = [];
}

function onVisibility() {
  if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  if (document.visibilityState === "visible") start();
  else hideTimer = setTimeout(pause, HIDDEN_GRACE_MS);
}

/** Open the person's live data (any signed-in page calls this; calling it again is free). */
export function keepWarm(forUid: string) {
  if (typeof window === "undefined" || !forUid) return;
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  if (uid && uid !== forUid) forget();
  uid = forUid;
  if (!watching) { watching = true; document.addEventListener("visibilitychange", onVisibility); }
  if (document.visibilityState === "visible") start();
}

function forget() {
  pause();
  uid = "";
  pages = new Map();
  seen = new Map();
  records.clear();
  emit(EMPTY);
}

// ── Whole application records, read ahead ────────────────────────────────────
// The person opens the first few applications of a list to read what was sent. Their whole records (the answers) are
// read ahead, a few at a time, so an opened row shows them at once; the row's own live listener then keeps it current.
const records = new Map<string, ApplicationRow>();
const RECORDS_KEPT = 80;

/** A record read ahead (or seen open before), or null. */
export const cachedRecord = (forUid: string | null | undefined, id: string | null): ApplicationRow | null =>
  (forUid && forUid === uid && id ? records.get(id) || null : null);

/** Keep a record that was just read (an opened row's live copy). */
export function rememberRecord(forUid: string, rec: ApplicationRow) {
  if (forUid !== uid) return;
  records.delete(rec.id);
  records.set(rec.id, rec);
  for (const k of records.keys()) { if (records.size <= RECORDS_KEPT) break; records.delete(k); }
}

/** Read these applications' whole records ahead (those not held yet), four at a time. `alive()` false stops it. */
export async function readAhead(forUid: string, ids: string[], alive: () => boolean) {
  const want = ids.filter((id) => !records.has(id));
  for (let i = 0; i < want.length && alive() && forUid === uid; i += 4) {
    await Promise.all(want.slice(i, i + 4).map(async (id) => {
      try {
        const snap = await getDoc(doc(db, "users", forUid, "applications", id));
        if (snap.exists()) rememberRecord(forUid, { id: snap.id, ...snap.data() } as ApplicationRow);
      } catch { /* the row reads its record when opened */ }
    }));
  }
}

/** The signed-in pages are gone (signed out, or the tab moved to a visitor page): stop shortly, unless one returns. */
export function releaseWarm() {
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = setTimeout(() => { stopTimer = null; forget(); }, 5_000);
}

export function subscribeIndex(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export const indexState = (forUid: string | null | undefined): IndexState => (forUid && forUid === uid ? state : EMPTY);
export const emptyIndexState = (): IndexState => EMPTY;
