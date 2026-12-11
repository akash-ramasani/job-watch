// 2026-12-10: the pipeline made faster. The resume head start asks for every job of a scored batch that qualifies
// for the apply signal (syncPipeline.signalHits); signalFor still names the same single job it always did.
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../lib/syncPipeline.cjs");

const r = [
  { jobId: "greenhouse|acme|1_a", score: 72, fit: {} },
  { jobId: "ashbyhq|beta|2_x", score: 81, fit: {} },
  { jobId: "greenhouse|acme|3_c", score: 81, fit: {} },          // a tie with the one before: the earlier stays first
  { jobId: "greenhouse|acme|4_d", score: 95, fit: { aiPending: true } }, // not final
  { jobId: "greenhouse|acme|5_e", score: 90, fit: { screened: true } },  // screened out
  { jobId: "greenhouse|acme|6_f", score: 88, fit: { blocked: true } },   // blocked
  { jobId: "greenhouse|acme|7_g", score: 30, fit: {} },          // below the minimum
  { jobId: "greenhouse|acme|1_a", score: 75, fit: {} },          // the same job twice: once, at its best score
  null,
];

test("signalHits: every final score at or above the minimum, best first, one entry per job", () => {
  assert.deepEqual(p.signalHits(r, 60), [
    { jobId: "ashbyhq|beta|2_x", score: 81 },
    { jobId: "greenhouse|acme|3_c", score: 81 },
    { jobId: "greenhouse|acme|1_a", score: 75 },
  ]);
  assert.deepEqual(p.signalHits(r, 80).map((h) => h.jobId), ["ashbyhq|beta|2_x", "greenhouse|acme|3_c"]);
  assert.deepEqual(p.signalHits(r, 96), []);
  assert.deepEqual(p.signalHits([], 60), []);
  assert.deepEqual(p.signalHits(null, 60), []);
});

test("signalFor is the first of signalHits (the job it named before)", () => {
  assert.deepEqual(p.signalFor(r, 60), { jobId: "ashbyhq|beta|2_x", score: 81 });
  assert.equal(p.signalFor(r, 96), null);
  for (const min of [0, 40, 60, 75, 81, 82]) assert.deepEqual(p.signalFor(r, min), p.signalHits(r, min)[0] || null);
});

test("a board auto-apply does not handle gets no signal and no head start", () => {
  const other = [{ jobId: "oracle|corp|3_x", score: 99, fit: {} }];
  assert.ok(!p.signalBoard("oracle|corp|3_x"));
  assert.deepEqual(p.signalHits(other, 60), []);
});
