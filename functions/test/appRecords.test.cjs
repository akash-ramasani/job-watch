// Application records: gzipped into the person's Storage folder, linked from the application.
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");
const { saveRecord, recordPath } = require("../lib/apply/appRecords.cjs");

function fakes(existing = {}) {
  const files = {}; const sets = [];
  const bucket = { file: (p) => ({ save: async (buf, opts) => { files[p] = { buf, opts }; } }) };
  const docRef = (id) => ({ id, get: async () => ({ exists: !!existing[id] }), set: async (v, o) => sets.push([id, v, o]) });
  const db = { collection: () => ({ doc: () => ({ collection: () => ({
    doc: (id) => docRef(id),
    where: (f, op, v) => ({ limit: () => ({ get: async () => { const hit = Object.entries(existing).find(([, d]) => d[f] === v); return hit ? { empty: false, docs: [{ ref: docRef(hit[0]) }] } : { empty: true, docs: [] }; } }) }),
  }) }) }) };
  const FieldValue = { arrayUnion: (...x) => ({ arrayUnion: x }) };
  return { files, sets, deps: { db, bucket, FieldValue } };
}

test("a record is gzipped under the person's folder and linked to its application by job id", async () => {
  const { files, sets, deps } = fakes({ app1: { jobId: "J1" } });
  const record = { reason: "result", outcome: { status: "submitted" }, meta: { companyName: "Neuralink", jobId: "J1" }, entries: [{ t: 1, dir: "in", type: "AUTO_JOB", data: {} }], snapshot: { text: "Thank you" } };
  const r = await saveRecord(deps, "U1", record, new Date("2026-12-04T23:10:05Z"));
  assert.match(r.path, /^applicationRecords\/U1\/2026-12-04\/neuralink-231005-[a-z0-9]{4}\.json\.gz$/);
  const saved = JSON.parse(zlib.gunzipSync(files[r.path].buf));
  assert.equal(saved.snapshot.text, "Thank you");
  assert.equal(saved.uid, "U1");
  assert.equal(r.linked, true);
  assert.equal(sets[0][0], "app1");
  assert.equal(sets[0][1].records.arrayUnion[0].status, "submitted");
});

test("a record without entries is refused; one with no application is still saved", async () => {
  const { deps, files } = fakes();
  await assert.rejects(() => saveRecord(deps, "U1", { meta: {} }), /entries/);
  const r = await saveRecord(deps, "U1", { meta: { companyName: "X" }, entries: [] });
  assert.equal(r.linked, false);
  assert.ok(files[r.path]);
  assert.match(recordPath("U1", {}), /application-/);
});
