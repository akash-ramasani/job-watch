// appRecords.cjs — every part of every application attempt, kept for later.
//
// The extension journals what each application tab asked and got back (the
// computed answers, each field fill and its result, the check before Submit,
// the security code steps, Workday's steps, the result) and a snapshot of the
// page at the end (its text, its form's HTML, every field and its value). The
// record is gzipped into the person's own Storage folder:
//   applicationRecords/{uid}/{YYYY-MM-DD}/{company}-{time}.json.gz
// and the application document gets a pointer in `records` so a problem can be
// traced later from the application itself (scripts/app-record.mjs reads them).

const zlib = require("zlib");
const { docIdOf, formKeyFromUrl } = require("./ledger.cjs");

const MAX_RECORD_BYTES = 12 * 1024 * 1024;

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "application";

/** Where a record goes in Storage. */
function recordPath(uid, record, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 19).replace(/:/g, "");
  const m = record?.meta || {};
  return `applicationRecords/${uid}/${day}/${slug(m.companyName || m.org || m.source)}-${time}-${Math.random().toString(36).slice(2, 6)}.json.gz`;
}

/** The application document this record belongs to, or null. */
async function findApplicationRef(db, uid, meta = {}) {
  const col = db.collection("users").doc(uid).collection("applications");
  const formKey = meta.formKey || formKeyFromUrl(meta.applyUrl || meta.url || "")?.formKey || "";
  if (formKey) {
    const byId = col.doc(docIdOf(formKey));
    if ((await byId.get()).exists) return byId;
    const q = await col.where("formKey", "==", formKey).limit(1).get();
    if (!q.empty) return q.docs[0].ref;
  }
  if (meta.jobId) {
    const q = await col.where("jobId", "==", String(meta.jobId)).limit(1).get();
    if (!q.empty) return q.docs[0].ref;
  }
  return null;
}

/** deps = { db, bucket, FieldValue }. Returns { path, linked, bytes }. */
async function saveRecord(deps, uid, record, now = new Date()) {
  if (!record || typeof record !== "object" || !Array.isArray(record.entries)) throw new Error("record with entries is required");
  const json = JSON.stringify({ ...record, uid, savedAt: now.toISOString() });
  if (json.length > MAX_RECORD_BYTES) throw new Error(`record too large (${json.length} bytes)`);
  const gz = zlib.gzipSync(json);
  const path = recordPath(uid, record, now);
  await deps.bucket.file(path).save(gz, { contentType: "application/json", metadata: { contentEncoding: "gzip", metadata: { uid, company: String(record.meta?.companyName || ""), status: String(record.outcome?.status || "") } }, resumable: false });
  let linked = false;
  try {
    const ref = await findApplicationRef(deps.db, uid, record.meta || {});
    if (ref) {
      await ref.set({ records: deps.FieldValue.arrayUnion({ path, at: now.toISOString(), reason: String(record.reason || ""), status: String(record.outcome?.status || ""), entries: record.entries.length }) }, { merge: true });
      linked = true;
    }
  } catch (_) { /* the file is saved; the pointer is a convenience */ }
  return { path, linked, bytes: gz.length };
}

module.exports = { saveRecord, recordPath, findApplicationRef };
