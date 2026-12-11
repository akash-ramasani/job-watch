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
  const other = [{ jobId: "smartrecruiters|corp|3_x", score: 99, fit: {} }];
  assert.ok(!p.signalBoard("smartrecruiters|corp|3_x"));
  assert.deepEqual(p.signalHits(other, 60), []);
});

// The queue brings back a job dismissed only for its score. The rule read `dismissReason`, which neither the queue's
// field list nor the application summaries carried, so in production it never fired.
test("the dismiss reason reaches the queue: in its field list and in the summaries", () => {
  const { APP_FIELDS } = require("../lib/apply/autoApply.cjs");
  const appIndex = require("../lib/appIndex.cjs");
  assert.ok(APP_FIELDS.includes("dismissReason"));
  assert.ok(appIndex.FIELDS.includes("dismissReason"));
  // Every field the queue reads from an application is in its summary row.
  for (const f of APP_FIELDS) assert.ok(appIndex.FIELDS.includes(f), `${f} is missing from the summaries`);
  const row = appIndex.rowOf({ status: "dismissed", dismissReason: "match score 55 is below 60", jobId: "greenhouse|a|1", answersLog: { q: 1 } });
  assert.equal(row.dismissReason, "match score 55 is below 60");
  assert.equal(row.answersLog, undefined);
});

// ── 2026-12-11 ───────────────────────────────────────────────────────────────
test("EAR the export rules, not ear the body part: a dress-code question is not a legal-status question", () => {
  const { complianceQuestion } = require("../lib/apply/ai-text.cjs");
  const dress = "In an effort to promote professionalism, infection control, and safety, visible body piercings are limited to ears and nose only. No ear tissue dilators, expanders or stretchers are permitted. In patient care areas, earrings can be no more than 2 inches long and no more than 3 earrings per ear. Are you able to abide by these policies if employed by Nationwide Children's Hospital?";
  assert.equal(complianceQuestion({ label: dress }), false);
  assert.equal(complianceQuestion({ label: "Do you wear ear protection on the floor?" }), false);
  // The export rules, as forms write them, are still never answered by the AI.
  for (const q of ["Are you a U.S. person under ITAR/EAR?", "This role is subject to the EAR. Can you access controlled technology?", "Are you subject to the Export Administration Regulations?", "Do you require an export license?", "Do you have a security clearance?", "Will you now or in the future require sponsorship?", "Are you legally permitted to work in the US?"])
    assert.equal(complianceQuestion({ label: q }), true, q);
});

test("a long needs-you label keeps its question, not only its preamble", () => {
  const ledger = require("../lib/apply/ledger.cjs");
  const long = `${"Policy text about piercings and tattoos. ".repeat(20)}Are you able to abide by these policies if employed here?`;
  const [a, b] = ledger.cleanAttention([{ path: "p", label: long, note: "n" }, { path: "q", label: "Short question?", note: "n" }]);
  assert.ok(a.label.length <= 300, String(a.label.length));
  assert.ok(a.label.startsWith("Policy text about piercings"));
  assert.ok(a.label.endsWith("Are you able to abide by these policies if employed here?"));
  assert.equal(b.label, "Short question?");
});

test("a Workday site address with its language first is the same form, and the old host key still matches", () => {
  const ledger = require("../lib/apply/ledger.cjs");
  const plain = ledger.formKeyFromUrl("https://wd5.myworkdaysite.com/recruiting/chewy/External/job/Software-Engineer-II_R31754/apply");
  const local = ledger.formKeyFromUrl("https://wd5.myworkdaysite.com/en-US/recruiting/chewy/External/job/Software-Engineer-II_R31754/apply");
  assert.equal(plain.formKey, "workday|chewy|R31754");
  assert.equal(local.formKey, plain.formKey);
  assert.equal(local.org, "chewy");
  assert.equal(local.altKey, "workday|wd5.myworkdaysite.com|R31754");
  const { workdayPostingApi } = require("../lib/apply/generic.cjs");
  assert.equal(workdayPostingApi("https://wd5.myworkdaysite.com/en-US/recruiting/chewy/External/job/Software-Engineer-II_R31754/apply")?.url, workdayPostingApi("https://wd5.myworkdaysite.com/recruiting/chewy/External/job/Software-Engineer-II_R31754")?.url);
  assert.equal(workdayPostingApi("https://wd5.myworkdaysite.com/en-US/recruiting/chewy/External/job/Software-Engineer-II_R31754/apply")?.tenant, "chewy");
});
