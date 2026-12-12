/**
 * appIndex.cjs — a small summary of every application, kept beside the full records.
 *
 * The full records (users/{uid}/applications/{id}) hold each form's whole answer log: 21 MB for 4,484 applications
 * (2026-12-10), of which the lists need under 2 MB. The Applications page downloaded all of it (285 MB of browser
 * memory), the Jobs page downloaded it again, and the auto-apply queue read every record on each call (about 75% of
 * all database reads). They read these summaries instead; the full record is read only when one application is opened.
 *
 *   users/{uid}/applicationIndex/{YYYY-MM-DD} = { day, rows: { [applicationId]: row }, at }
 *
 * One page per day an application was started (the busiest day is about 500 rows, 190 KB; the limit is 1 MiB), so a
 * change rewrites one small page. A row is a subset of the application's own fields under their own names, so code
 * that read an application reads a row unchanged. The full records stay the source of truth:
 *   - sync(): one application's row, written in a transaction that reads the record itself, so rows never go
 *     backwards when two changes arrive out of order (called by the onApplicationWritten trigger);
 *   - audit(): every night, every row compared with its record and repaired through sync().
 */
const admin = require("firebase-admin");

// The fields a list, the queue or a count needs. Not the answer log, the open questions' text, the gate reasons or
// errors (the opened application reads its record). dismissReason is here for the queue: a job dismissed only for
// its score comes back when its score meets the minimum (autoApply.cjs SCORE_DISMISS).
// retryBy is here for the queue too: with an auto-apply list, a company off it is retried only when the person asked.
const FIELDS = ["status", "dismissReason", "jobId", "formKey", "roleKey", "companyName", "org", "jobTitle", "source", "postingId",
  "startedAt", "lastStartedAt", "filledAt", "submittedAt", "firstSubmittedAt", "appliedAt", "dismissedAt", "updatedAt",
  "postedAt", "postedDayOnly", "postedUnknown", "attempts", "retryRequested", "retryPriority", "retryApplyUrl", "retryScore", "retryBy"];
const DATES = new Set(["startedAt", "lastStartedAt", "filledAt", "submittedAt", "firstSubmittedAt", "appliedAt", "dismissedAt", "updatedAt", "postedAt", "retryRequested"]);

/** A stored date as an ISO string (a Timestamp, a number of milliseconds or a string), or "". */
function iso(v) {
  if (!v) return "";
  if (typeof v === "string") return v;
  if (typeof v.toDate === "function") return v.toDate().toISOString();
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v).toISOString();
  if (typeof v._seconds === "number") return new Date(v._seconds * 1000).toISOString();
  return "";
}

/** The summary row of an application record. */
function rowOf(a) {
  const row = {};
  for (const k of FIELDS) {
    let v = a ? a[k] : undefined;
    if (DATES.has(k)) v = iso(v);
    if (v === undefined || v === null || v === "") continue;
    row[k] = v;
  }
  const open = a && Array.isArray(a.needsAttention) ? a.needsAttention.length : 0;
  if (open) row.needsCount = open;
  // A second try at a submitted form, still open (ledger.cjs `again`): its state, when it started and how many
  // things it still needs, so the lists can show it without the record.
  const again = a && a.again && typeof a.again === "object" ? a.again : null;
  if (again && again.status) {
    row.againStatus = String(again.status);
    if (iso(again.startedAt)) row.againStartedAt = iso(again.startedAt);
    if (iso(again.filledAt)) row.againFilledAt = iso(again.filledAt);
    if (Array.isArray(again.needsAttention) && again.needsAttention.length) row.againNeeds = again.needsAttention.length;
  }
  return row;
}

/** The page an application is on: the day it was started (UTC), which never changes once set. */
function dayOf(a) {
  const d = iso(a && (a.startedAt || a.submittedAt || a.appliedAt || a.updatedAt)).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "0000-00-00";
}

const same = (x, y) => JSON.stringify(Object.entries(x || {}).sort()) === JSON.stringify(Object.entries(y || {}).sort());
const pages = (db, uid) => db.collection("users").doc(uid).collection("applicationIndex");
const rowPath = (id) => new admin.firestore.FieldPath("rows", id);

/**
 * Bring one application's row up to date with its record. `wasDay`: the page it was on before, when known (a changed
 * start day moves the row). Reads the record inside the transaction: whichever call commits last wrote its latest state.
 */
async function sync(db, uid, id, { wasDay = null } = {}) {
  const appRef = db.collection("users").doc(uid).collection("applications").doc(id);
  const col = pages(db, uid);
  const at = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(appRef);
    const day = snap.exists ? dayOf(snap.data()) : null;
    for (const old of new Set([wasDay].filter((d) => d && d !== day))) {
      tx.set(col.doc(old), { day: old, at }, { merge: true });
      tx.update(col.doc(old), rowPath(id), admin.firestore.FieldValue.delete());
    }
    if (!day) return { day: null, removed: true };
    // The page exists (merge), then its row is replaced whole: a merge alone would keep fields the record dropped.
    tx.set(col.doc(day), { day, at }, { merge: true });
    tx.update(col.doc(day), rowPath(id), rowOf(snap.data()));
    return { day, removed: false };
  });
}

/** Every row of the index: Map(id -> row), with each row's page. */
async function readAll(db, uid) {
  const snap = await pages(db, uid).get();
  const rows = new Map();
  const dayOfRow = new Map();
  for (const d of snap.docs) {
    for (const [id, r] of Object.entries(d.data()?.rows || {})) {
      // A row left on an older page after its start day changed: the newer page wins.
      if (rows.has(id) && dayOfRow.get(id) > d.id) continue;
      rows.set(id, r);
      dayOfRow.set(id, d.id);
    }
  }
  return { rows, dayOfRow, pages: snap.docs.length, empty: snap.empty };
}

/**
 * Compare every row with its record and repair what differs. With no index yet, the pages are written whole.
 * Returns { applications, pages, missing, stale, extra }: the three counts are 0 when the index was exact.
 */
async function audit(db, uid) {
  const apps = db.collection("users").doc(uid).collection("applications");
  const [appSnap, idx] = await Promise.all([apps.select(...FIELDS, "needsAttention", "again").get(), readAll(db, uid)]);
  const want = new Map(appSnap.docs.map((d) => [d.id, { row: rowOf(d.data()), day: dayOf(d.data()) }]));
  if (idx.empty && want.size) {
    const byDay = new Map();
    for (const [id, w] of want) { if (!byDay.has(w.day)) byDay.set(w.day, {}); byDay.get(w.day)[id] = w.row; }
    const at = Date.now();
    for (const [day, rows] of byDay) await pages(db, uid).doc(day).set({ day, rows, at });
    return { applications: want.size, pages: byDay.size, missing: want.size, stale: 0, extra: 0, built: true };
  }
  const fix = [];
  let missing = 0, stale = 0, extra = 0;
  for (const [id, w] of want) {
    const have = idx.rows.get(id);
    if (!have) { missing += 1; fix.push([id, null]); }
    else if (idx.dayOfRow.get(id) !== w.day || !same(have, w.row)) { stale += 1; fix.push([id, idx.dayOfRow.get(id)]); }
  }
  for (const [id] of idx.rows) if (!want.has(id)) { extra += 1; fix.push([id, idx.dayOfRow.get(id)]); }
  for (let i = 0; i < fix.length; i += 20) await Promise.all(fix.slice(i, i + 20).map(([id, wasDay]) => sync(db, uid, id, { wasDay })));
  return { applications: want.size, pages: idx.pages, missing, stale, extra, built: false };
}

/**
 * The applications as the queue reads them: [{ id, data() }], from the index plus the records changed in the last
 * `tailMs` (so a change the trigger has not written yet is still seen). null when there is no index (the caller reads
 * the records).
 */
async function appRows(db, uid, { fields, nowMs = Date.now(), tailMs = 15 * 60 * 1000 } = {}) {
  const col = pages(db, uid);
  if (typeof col.get !== "function") return null;
  let idx;
  try { idx = await readAll(db, uid); } catch { return null; }
  if (idx.empty) return null;
  const apps = db.collection("users").doc(uid).collection("applications");
  if (typeof apps.where === "function") {
    let q = apps.where("updatedAt", ">=", new Date(nowMs - tailMs).toISOString());
    if (fields && typeof q.select === "function") q = q.select(...fields);
    const tail = await q.get();
    for (const d of tail.docs) idx.rows.set(d.id, d.data() || {});
  }
  return [...idx.rows].map(([id, r]) => ({ id, data: () => r }));
}

module.exports = { rowOf, dayOf, sync, audit, appRows, readAll, FIELDS };
