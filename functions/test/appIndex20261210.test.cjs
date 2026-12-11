// Application summaries (lib/appIndex.cjs): the rows the Applications page, the Jobs page and the auto-apply queue
// read instead of every full record. 2026-12-10.
const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");
const appIndex = require("../lib/appIndex.cjs");

// A small in-memory Firestore: documents by path, set (merge), update by FieldPath, delete marks, transactions.
function fakeDb(seed = {}) {
  const docs = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  const isDelete = (v) => v && typeof v === "object" && v.constructor?.name === "DeleteTransform";
  const merge = (into, from) => { for (const [k, v] of Object.entries(from)) { if (v && typeof v === "object" && !Array.isArray(v) && !isDelete(v) && into[k] && typeof into[k] === "object") merge(into[k], v); else into[k] = v; } return into; };
  const docRef = (path) => ({
    path, id: path.split("/").pop(),
    get: async () => ({ id: path.split("/").pop(), exists: docs.has(path), data: () => (docs.has(path) ? structuredClone(docs.get(path)) : undefined) }),
    set: async (data, opts) => { docs.set(path, opts?.merge && docs.has(path) ? merge(docs.get(path), structuredClone(data)) : structuredClone(data)); },
    update: async (...args) => {
      if (!docs.has(path)) throw Object.assign(new Error("NOT_FOUND"), { code: 5 });
      const d = docs.get(path);
      for (let i = 0; i < args.length; i += 2) {
        const segs = args[i] instanceof admin.firestore.FieldPath ? args[i].segments : String(args[i]).split(".");
        let o = d;
        for (const s of segs.slice(0, -1)) o = (o[s] ||= {});
        if (isDelete(args[i + 1])) delete o[segs[segs.length - 1]]; else o[segs[segs.length - 1]] = structuredClone(args[i + 1]);
      }
    },
    delete: async () => { docs.delete(path); },
    collection: (c) => colRef(`${path}/${c}`),
  });
  const colRef = (path, filter = null) => ({
    doc: (id) => docRef(`${path}/${id}`),
    select: () => colRef(path, filter),
    where: (f, op, v) => colRef(path, (d) => (!filter || filter(d)) && op === ">=" && String(d[f] || "") >= v),
    limit: () => colRef(path, filter),
    get: async () => {
      const rows = [...docs].filter(([k, v]) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/") && (!filter || filter(v)));
      return { empty: rows.length === 0, docs: rows.map(([k, v]) => ({ id: k.slice(path.length + 1), data: () => structuredClone(v), ref: docRef(k) })) };
    },
  });
  const db = { collection: (c) => colRef(c), runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o), update: (r, ...a) => r.update(...a) }), docs };
  return db;
}
const app = (over = {}) => ({ status: "submitted", jobId: "greenhouse|f1|1", formKey: "greenhouse|acme|1", companyName: "Acme", jobTitle: "Engineer", source: "greenhouse", postingId: "1",
  startedAt: "2026-12-01T10:00:00.000Z", submittedAt: "2026-12-01T10:01:00.000Z", updatedAt: "2026-12-01T10:01:00.000Z", attempts: 1,
  answersLog: { q1: { label: "Are you authorized?", answer: "Yes" } }, gateReasons: ["trace: x"], needsAttention: [], ...over });

test("a row is the list's fields only: no answers, dates as text, open questions as a count", () => {
  const row = appIndex.rowOf(app({ status: "needs_attention", needsAttention: [{ label: "SSN" }, { label: "References" }], updatedAt: { toDate: () => new Date("2026-12-02T00:00:00Z") }, lastError: "boom", dismissReason: "match score 55 is below 60" }));
  assert.equal(row.answersLog, undefined);
  assert.equal(row.gateReasons, undefined);
  assert.equal(row.lastError, undefined);
  assert.equal(row.dismissReason, "match score 55 is below 60"); // the queue reads it (a job dismissed only for its score comes back)
  assert.equal(row.needsCount, 2);
  assert.equal(row.updatedAt, "2026-12-02T00:00:00.000Z");
  assert.equal(row.companyName, "Acme");
  assert.equal(appIndex.dayOf(app()), "2026-12-01");
});

test("sync writes a row, replaces it whole, moves it when its day changes, and removes it with its record", async () => {
  const db = fakeDb({ "users/U/applications/a1": app({ retryRequested: "2026-12-01T11:00:00.000Z", status: "needs_attention" }) });
  await appIndex.sync(db, "U", "a1");
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-01").rows.a1.retryRequested, "2026-12-01T11:00:00.000Z");
  // The record drops a field: the row drops it too (a merge alone would keep it).
  db.docs.set("users/U/applications/a1", app());
  await appIndex.sync(db, "U", "a1", { wasDay: "2026-12-01" });
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-01").rows.a1.retryRequested, undefined);
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-01").rows.a1.status, "submitted");
  // Its start day changes: the row moves.
  db.docs.set("users/U/applications/a1", app({ startedAt: "2026-12-03T00:00:00.000Z" }));
  await appIndex.sync(db, "U", "a1", { wasDay: "2026-12-01" });
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-01").rows.a1, undefined);
  assert.ok(db.docs.get("users/U/applicationIndex/2026-12-03").rows.a1);
  // The record is deleted: so is the row.
  db.docs.delete("users/U/applications/a1");
  await appIndex.sync(db, "U", "a1", { wasDay: "2026-12-03" });
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-03").rows.a1, undefined);
});

test("the nightly audit builds the index, finds nothing on an exact one, and repairs what drifted", async () => {
  const db = fakeDb({
    "users/U/applications/a1": app(),
    "users/U/applications/a2": app({ jobId: "greenhouse|f1|2", formKey: "greenhouse|acme|2", startedAt: "2026-12-02T09:00:00.000Z" }),
  });
  const built = await appIndex.audit(db, "U");
  assert.deepEqual([built.built, built.applications, built.pages], [true, 2, 2]);
  assert.deepEqual(await appIndex.audit(db, "U").then((r) => [r.missing, r.stale, r.extra]), [0, 0, 0]);
  // Drift: a row left stale, a row whose record is gone, a record with no row.
  db.docs.get("users/U/applicationIndex/2026-12-01").rows.a1.status = "ready";
  db.docs.get("users/U/applicationIndex/2026-12-02").rows.ghost = { status: "submitted" };
  db.docs.set("users/U/applications/a3", app({ formKey: "greenhouse|acme|3", startedAt: "2026-12-02T12:00:00.000Z" }));
  const r = await appIndex.audit(db, "U");
  assert.deepEqual([r.missing, r.stale, r.extra], [1, 1, 1]);
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-01").rows.a1.status, "submitted");
  assert.equal(db.docs.get("users/U/applicationIndex/2026-12-02").rows.ghost, undefined);
  assert.ok(db.docs.get("users/U/applicationIndex/2026-12-02").rows.a3);
  assert.deepEqual(await appIndex.audit(db, "U").then((x) => [x.missing, x.stale, x.extra]), [0, 0, 0]);
});

test("the queue's rows: the index, with records changed in the last 15 minutes read fresh", async () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  const db = fakeDb({
    "users/U/applications/a1": app(),
    // Submitted a minute ago; the trigger has not written its row yet (the index still says in progress).
    "users/U/applications/a2": app({ formKey: "greenhouse|acme|2", startedAt: "2026-12-10T11:58:00.000Z", submittedAt: "2026-12-10T11:59:00.000Z", updatedAt: "2026-12-10T11:59:00.000Z" }),
    "users/U/applicationIndex/2026-12-01": { day: "2026-12-01", rows: { a1: appIndex.rowOf(app()) } },
    "users/U/applicationIndex/2026-12-10": { day: "2026-12-10", rows: { a2: { status: "in_progress", formKey: "greenhouse|acme|2" } } },
  });
  const rows = await appIndex.appRows(db, "U", { nowMs: now });
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.id === "a2").data().status, "submitted");
  assert.equal(rows.find((r) => r.id === "a1").data().status, "submitted");
  // No index yet: the caller reads the records.
  assert.equal(await appIndex.appRows(fakeDb({ "users/U/applications/a1": app() }), "U", { nowMs: now }), null);
});
