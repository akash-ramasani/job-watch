/**
 * appCleanup.cjs — what is kept of an application that was never submitted and is over (status "dismissed").
 *
 * The owner, 2026-12-11: only submitted applications are worth keeping; the rest "is useless". A dismissed record's
 * answers and logs are. One thing in it is not: it is what stops auto-apply from applying to that job again (the
 * queue never queues a dismissed job, lib/apply/autoApply.cjs). On the day this was written, deleting every dismissed
 * record would have sent applications to three jobs, two of them dismissed by hand. So:
 *
 *   delete   dismissed only for its score ("match score 55 is below 60"): the queue ignores those records already
 *            (the job comes back when its score meets the minimum), so nothing reads them;
 *   delete   dismissed by a rule (posting closed, not eligible…) more than 30 days ago: the posting is gone or too
 *            old to be queued, and the rule would turn it down again;
 *   marker   everything else: the record is cut down to who, what, when and why (no answers, no logs). A job
 *            dismissed by hand keeps its marker: the person said no.
 *
 * Pure part: planOf(apps, nowMs) -> { remove: [id], slim: [{ id, marker }], keep }. run(db, uid) applies it.
 */
const { APP_FIELDS, SCORE_DISMISS } = require("./apply/autoApply.cjs");

const RULE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
// What a marker holds: what the queue reads, and when and why it was dismissed.
const MARKER_FIELDS = [...new Set([...APP_FIELDS, "org", "dismissedAt", "updatedAt", "postedAt"])];
const ms = (v) => (!v ? 0 : typeof v === "string" ? Date.parse(v) || 0 : typeof v.toMillis === "function" ? v.toMillis() : typeof v === "number" ? v : 0);

/** The marker of a dismissed record: only MARKER_FIELDS that hold a value. */
function markerOf(a) {
  const out = { marker: true };
  for (const k of MARKER_FIELDS) if (a[k] !== undefined && a[k] !== null && a[k] !== "") out[k] = a[k];
  return out;
}
const isMarker = (a) => Object.keys(a).every((k) => k === "marker" || MARKER_FIELDS.includes(k));

/** apps: [{ id, ...record }]. Only dismissed records are ever touched. */
function planOf(apps, nowMs = Date.now()) {
  const remove = [], slim = [];
  let keep = 0;
  for (const a of apps || []) {
    if (!a || a.status !== "dismissed") continue;
    const reason = String(a.dismissReason || "").trim();
    const at = ms(a.dismissedAt) || ms(a.updatedAt) || ms(a.lastStartedAt) || ms(a.startedAt);
    if (SCORE_DISMISS.test(reason)) { remove.push(a.id); continue; }
    if (reason && at > 0 && nowMs - at > RULE_KEEP_MS) { remove.push(a.id); continue; }
    const { id, ...rec } = a;
    if (isMarker(rec)) { keep += 1; continue; }
    slim.push({ id, marker: markerOf(rec) });
  }
  return { remove, slim, keep };
}

/** Apply the plan to one user's applications. Returns the counts. */
async function run(db, uid, { nowMs = Date.now(), dryRun = false } = {}) {
  const col = db.collection("users").doc(uid).collection("applications");
  const snap = await col.where("status", "==", "dismissed").get();
  const plan = planOf(snap.docs.map((d) => ({ id: d.id, ...d.data() })), nowMs);
  if (!dryRun) {
    const ops = [...plan.remove.map((id) => (b) => b.delete(col.doc(id))), ...plan.slim.map((s) => (b) => b.set(col.doc(s.id), s.marker))];
    for (let i = 0; i < ops.length; i += 200) { const b = db.batch(); for (const op of ops.slice(i, i + 200)) op(b); await b.commit(); }
  }
  return { dismissed: snap.size, removed: plan.remove.length, slimmed: plan.slim.length, kept: plan.keep };
}

module.exports = { planOf, markerOf, run, MARKER_FIELDS, RULE_KEEP_MS };
