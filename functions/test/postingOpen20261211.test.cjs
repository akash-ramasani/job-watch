// Closed postings out of the auto-apply queue (2026-12-11: the Queue tab listed Robinhood, Allstate, Centene and
// LinkedIn Job Wrapping postings that had closed): out at once, asked again an hour later, out for good when still
// closed, back when the board shows the posting updated (or open again).
const test = require("node:test");
const assert = require("node:assert/strict");
const { isOpen, withoutClosed, HOUR } = require("../lib/apply/postingOpen.cjs");

function fakeDb() {
  const store = {};
  const ref = { get: async () => ({ exists: !!store.doc, data: () => store.doc }), set: async (v) => { store.doc = JSON.parse(JSON.stringify(v)); } };
  return { store, collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ref }) }) }) };
}
const reply = (status, body = "") => ({ status, ok: status >= 200 && status < 300, text: async () => body });
const GH = { jobId: "greenhouse|robinhood|1", source: "greenhouse", applyUrl: "https://job-boards.greenhouse.io/embed/job_app?for=robinhood&token=7001", updatedAt: 100 };
const WD = { jobId: "workday|centene|2", source: "workday", applyUrl: "https://centene.wd5.myworkdayjobs.com/Centene_External/job/Remote-MO/Machine-Learning-Engineer-II_1679007-2/apply/applyManually", updatedAt: 100 };
const OPEN = { jobId: "greenhouse|acme|3", source: "greenhouse", applyUrl: "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=7003", updatedAt: 100 };

test("each board's closed answer", async () => {
  assert.equal(await isOpen(GH, { fetch: async () => reply(404, '{"status":404}') }), false);
  assert.equal(await isOpen(GH, { fetch: async () => reply(200, "{}") }), true);
  let asked = "";
  assert.equal(await isOpen(WD, { fetch: async (u) => { asked = u; return reply(403, '{"errorCode":"S22","httpStatus":403}'); } }), false);
  assert.equal(asked, "https://centene.wd5.myworkdayjobs.com/wday/cxs/centene/Centene_External/job/Remote-MO/Machine-Learning-Engineer-II_1679007-2");
  assert.equal(await isOpen(WD, { fetch: async () => reply(403, '{"errorCode":"OTHER"}') }), null);
  assert.equal(await isOpen(GH, { fetch: async () => reply(500) }), null);
  assert.equal(await isOpen({ jobId: "oracle|x|1", source: "oracle", applyUrl: "https://x.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX/job/1/apply/email" }, { fetch: async () => { throw new Error("not asked"); } }), null);
});

test("closed: out now, out for good when still closed an hour later, back when updated", async () => {
  const db = fakeDb();
  const closed = async (u) => (/acme/.test(u) ? reply(200, "{}") : /greenhouse/.test(u) ? reply(404) : reply(403, '{"errorCode":"S22"}'));
  let t = 1_000_000_000_000;
  let q = await withoutClosed(db, "u", [GH, WD, OPEN], { nowMs: t, fetch: closed });
  assert.deepEqual(q.map((j) => j.jobId), [OPEN.jobId]);
  assert.equal(q.stats.closed.waiting, 2);
  // Within the hour: not asked again, still out.
  q = await withoutClosed(db, "u", [GH, WD, OPEN], { nowMs: t + 10 * 60 * 1000, fetch: async () => { throw new Error("asked too soon"); } });
  assert.deepEqual(q.map((j) => j.jobId), [OPEN.jobId]);
  // An hour later, still closed: gone for good.
  t += HOUR + 1;
  q = await withoutClosed(db, "u", [GH, WD, OPEN], { nowMs: t, fetch: closed });
  assert.deepEqual(q.map((j) => j.jobId), [OPEN.jobId]);
  assert.equal(db.store.doc.items[GH.jobId].gone, true);
  // Gone stays gone without asking...
  q = await withoutClosed(db, "u", [GH, WD], { nowMs: t + 5 * HOUR, fetch: async (u) => { if (/robinhood|centene/.test(u)) throw new Error("asked a gone posting"); return reply(200); } });
  assert.deepEqual(q.map((j) => j.jobId), []);
  // ...until the board shows it updated and open again.
  q = await withoutClosed(db, "u", [{ ...GH, updatedAt: 200 }], { nowMs: t + 6 * HOUR, fetch: async () => reply(200, "{}") });
  assert.deepEqual(q.map((j) => j.jobId), [GH.jobId]);
});

test("closed once, open an hour later: back in the queue", async () => {
  const db = fakeDb();
  const t = 1_000_000_000_000;
  await withoutClosed(db, "u", [GH], { nowMs: t, fetch: async () => reply(404) });
  const q = await withoutClosed(db, "u", [GH], { nowMs: t + HOUR + 1, fetch: async () => reply(200, "{}") });
  assert.deepEqual(q.map((j) => j.jobId), [GH.jobId]);
});

test("Oracle: the job-details API's items say open (one) or closed (none); an outage page says nothing", async () => {
  const { isOpen } = require("../lib/apply/postingOpen.cjs");
  const seen = [];
  const answer = (body, status = 200) => async (url) => { seen.push(url); return { status, ok: status === 200, text: async () => body }; };
  const item = { source: "oracle", applyUrl: "https://ecsr.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/10008923/apply/email" };
  assert.equal(await isOpen(item, { fetch: answer('{"items":[]}') }), false);
  assert.match(seen[0], /ecsr\.fa\.us2\.oraclecloud\.com\/hcmRestApi\/resources\/latest\/recruitingCEJobRequisitionDetails\?.*Id=%2210008923%22,siteNumber=CX_1/);
  assert.equal(await isOpen(item, { fetch: answer('{"items":[{"Title":"Research Engineer"}]}') }), true);
  assert.equal(await isOpen(item, { fetch: answer("<html><title>Unplanned Outage</title></html>") }), null);
  assert.equal(await isOpen(item, { fetch: answer("", 503) }), null);
});
