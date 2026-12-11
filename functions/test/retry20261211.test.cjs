// 2026-12-11: the person's Retry (sweep.retryNow), the sweep reading summaries (sweep.readApps), and the 10-minute wait.
const test = require("node:test");
const assert = require("node:assert/strict");
const sweep = require("../lib/apply/sweep.cjs");

/** A small stand-in for Firestore: users/{uid}/applications and users/{uid}/applicationIndex. */
function fakeDb({ apps = {}, pages = null } = {}) {
  const reads = { whole: 0, one: 0 };
  const docOf = (id) => ({
    id, exists: id in apps, data: () => apps[id], ref: null,
  });
  const appsCol = {
    doc: (id) => { const ref = { id, get: async () => { reads.one += 1; const d = docOf(id); d.ref = ref; return d; }, update: async (patch) => { apps[id] = { ...apps[id], ...patch }; } }; return ref; },
    get: async () => { reads.whole += 1; return { docs: Object.keys(apps).map((id) => { const d = docOf(id); d.ref = appsCol.doc(id); return d; }) }; },
  };
  const indexCol = { get: async () => { if (!pages) return { docs: [], empty: true }; return { empty: false, docs: Object.entries(pages).map(([id, rows]) => ({ id, data: () => ({ rows }) })) }; } };
  return { reads, apps, collection: () => ({ doc: () => ({ collection: (name) => (name === "applications" ? appsCol : indexCol) }) }) };
}

test("Retry marks the application to be tried now, ahead of new jobs, and starts the automatic count again", async () => {
  const db = fakeDb({ apps: { "greenhouse|acme|123": { status: "needs_attention", formKey: "greenhouse|acme|123", retrySweeps: 3, retryScore: 71 } } });
  const now = Date.parse("2026-12-11T09:00:00Z");
  const r = await sweep.retryNow({ db, uid: "u", id: "greenhouse|acme|123", now });
  assert.deepEqual(r, { ok: true, url: "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=123" });
  const a = db.apps["greenhouse|acme|123"];
  assert.equal(a.retryRequested, "2026-12-11T09:00:00.000Z");
  assert.equal(a.retryPriority, true);
  assert.equal(a.retryApplyUrl, r.url);
  assert.equal(a.retrySweeps, 0);
  assert.equal(a.retryBy, "person");
  assert.equal(a.retryScore, 71);
  assert.equal(a.status, "needs_attention");
  // It now counts as waiting on its retry (the Retrying tab), so the sweep leaves it alone meanwhile.
  assert.equal(sweep.awaitingRetry(a, now + 1000), true);
});

test("Retry refuses what cannot be retried, and says why", async () => {
  const db = fakeDb({ apps: {
    s: { status: "submitted", formKey: "greenhouse|acme|1" }, d: { status: "dismissed", formKey: "greenhouse|acme|2" },
    o: { status: "needs_attention", formKey: "oracle|acme|3" }, w: { status: "ready", formKey: "workday|acme|R1", jobUrl: "https://acme.wd5.myworkdayjobs.com/en-US/Ext/job/Austin/Engineer_R1/apply" },
  } });
  assert.deepEqual(await sweep.retryNow({ db, uid: "u", id: "missing" }), { ok: false, why: "not found" });
  assert.deepEqual(await sweep.retryNow({ db, uid: "u", id: "s" }), { ok: false, why: "already submitted" });
  assert.deepEqual(await sweep.retryNow({ db, uid: "u", id: "d" }), { ok: false, why: "dismissed" });
  assert.deepEqual(await sweep.retryNow({ db, uid: "u", id: "o" }), { ok: false, why: "auto-apply does not take oracle forms" });
  assert.equal((await sweep.retryNow({ db, uid: "u", id: "w" })).url, "https://acme.wd5.myworkdayjobs.com/en-US/Ext/job/Austin/Engineer_R1/apply/applyManually");
});

test("the sweep reads the summaries and only the whole records it may act on", async () => {
  const apps = {
    a: { status: "submitted", formKey: "greenhouse|acme|1", answersLog: { q: 1 } },
    b: { status: "needs_attention", formKey: "greenhouse|acme|2", lastError: "boom" },
    c: { status: "dismissed", formKey: "greenhouse|acme|3" },
    d: { status: "ready", formKey: "greenhouse|acme|4" },
  };
  const db = fakeDb({ apps, pages: { "2026-12-10": { a: { status: "submitted", formKey: "greenhouse|acme|1" }, b: { status: "needs_attention" }, c: { status: "dismissed" } }, "2026-12-11": { d: { status: "ready" } } } });
  const rows = await sweep.readApps(db, "u");
  assert.equal(db.reads.whole, 0);
  assert.equal(db.reads.one, 2); // b and d
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.equal(by.a.formKey, "greenhouse|acme|1");
  assert.equal(by.a.answersLog, undefined);       // a summary row
  assert.equal(by.b.lastError, "boom");           // the whole record
  assert.equal(typeof by.b.ref.update, "function");
  assert.equal(by.d.status, "ready");
});

test("with no summaries yet, the sweep reads the records as before", async () => {
  const db = fakeDb({ apps: { a: { status: "ready" } } });
  const rows = await sweep.readApps(db, "u");
  assert.equal(db.reads.whole, 1);
  assert.equal(rows[0].status, "ready");
});

test("a stopped application is tried again once it has been still for 10 minutes", () => {
  const now = Date.parse("2026-12-11T09:00:00Z");
  const at = (min) => new Date(now - min * 60000).toISOString();
  const rows = sweep.stoppedRecords([
    { id: "new", status: "needs_attention", lastStartedAt: at(9), filledAt: at(8) },
    { id: "due", status: "needs_attention", lastStartedAt: at(12), filledAt: at(11) },
    { id: "err", status: "error", lastStartedAt: at(30) },
    { id: "waiting", status: "needs_attention", lastStartedAt: at(40), retryRequested: at(5) },
  ], now);
  assert.deepEqual(rows.map((r) => r.id), ["due", "err"]);
});
