/**
 * dailyApplied.cjs — how many applications were submitted each day, for the owner's phone widget.
 *
 *   users/{ADMIN_UID}/aggregations/appliedPerDay = { days: { "YYYY-MM-DD": count }, at }
 *
 * PUBLIC (firestore.rules): a widget cannot sign in. So it holds dates and counts only: never a company, a job, a
 * name or an id. The same count as the Applications page's "Applications submitted" chart, in Pacific days:
 *   - note(): one application changed, so its day goes up or down by one (called by onApplicationWritten);
 *   - rebuild(): counted again from the application index, every night and whenever the document does not exist yet.
 */
const admin = require("firebase-admin");
const appIndex = require("./appIndex.cjs");

const FROM = "2026-11-03"; // DAILY_FROM in src/views/applications/shared.ts
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const ref = (db, uid) => db.collection("users").doc(uid).collection("aggregations").doc("appliedPerDay");

/** The Pacific day an index row counts on (the date the page's chart uses), or null when it does not count. */
function dayKey(row) {
  if (!row || row.status !== "submitted") return null;
  for (const v of [row.firstSubmittedAt, row.submittedAt, row.appliedAt, row.updatedAt]) {
    const t = Date.parse(v || "");
    if (!Number.isFinite(t)) continue;
    const key = DAY.format(new Date(t));
    return key >= FROM ? key : null;
  }
  return null;
}

async function rebuild(db, uid) {
  const { rows } = await appIndex.readAll(db, uid);
  const days = {};
  for (const row of rows.values()) { const k = dayKey(row); if (k) days[k] = (days[k] || 0) + 1; }
  await ref(db, uid).set({ days, at: Date.now() });
  return days;
}

/** `before` and `after`: the application's records (null when there is none). Call it after appIndex.sync(). */
async function note(db, uid, before, after) {
  const was = before ? dayKey(appIndex.rowOf(before)) : null;
  const is = after ? dayKey(appIndex.rowOf(after)) : null;
  if (was === is) return false;
  const step = (key, n) => (key ? [new admin.firestore.FieldPath("days", key), admin.firestore.FieldValue.increment(n)] : []);
  try { await ref(db, uid).update("at", Date.now(), ...step(was, -1), ...step(is, 1)); }
  catch (err) {
    if (err?.code !== 5) throw err; // 5: no such document, the first time
    await rebuild(db, uid);
  }
  return true;
}

module.exports = { dayKey, rebuild, note };
