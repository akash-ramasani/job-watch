// 2026-12-11: a second try at a form already submitted ("#jwforce") is kept beside the submission (`again`) and
// becomes the record only when it is submitted. Until then the submission's dates, answers and status are untouched.
const test = require("node:test");
const assert = require("node:assert/strict");
const ledger = require("../lib/apply/ledger.cjs");
const appIndex = require("../lib/appIndex.cjs");

const KEY = "ashby|pelico|1216eed7";
const submitted = () => ({
  formKey: KEY, source: "ashby", status: "submitted", companyName: "Pelico", jobTitle: "DevOps Engineer", attempts: 1,
  startedAt: "2026-12-07T20:59:27.987Z", lastStartedAt: "2026-12-07T20:59:27.987Z", filledAt: "2026-12-07T21:00:00.000Z",
  submittedAt: "2026-12-07T21:00:10.751Z", appliedAt: "2026-12-07T21:00:10.751Z",
  answersLog: { name: { label: "Name", answer: "First answer", type: "text" } }, needsAttention: [], flow: "engine",
});
const ev = (event, extra = {}) => ({ event, formKey: KEY, source: "ashby", org: "pelico", postingId: "1216eed7", ...extra });
const apply = (doc, e, at) => ({ ...doc, ...ledger.applyEvent(doc, e, at).patch });

test("without force, a start on a submitted form is a duplicate and writes nothing", () => {
  const r = ledger.applyEvent(submitted(), ev("start"), "2026-12-11T09:00:00.000Z");
  assert.equal(r.duplicate, true);
});

test("a forced start opens a second try and leaves the submission as it was", () => {
  const doc = apply(submitted(), ev("start", { force: true }), "2026-12-11T09:00:25.000Z");
  assert.equal(doc.status, "submitted");
  assert.deepEqual(doc.again, { status: "in_progress", startedAt: "2026-12-11T09:00:25.000Z" });
  assert.equal(doc.attempts, 2);
  for (const k of ["startedAt", "lastStartedAt", "filledAt", "submittedAt"]) assert.equal(doc[k], submitted()[k], k);
  assert.deepEqual(doc.answersLog, submitted().answersLog);
});

test("filling the second try records it in `again`: the submission's Filled time, answers and open questions do not change", () => {
  let doc = apply(submitted(), ev("start", { force: true }), "2026-12-11T09:00:25.000Z");
  doc = apply(doc, ev("filled", { answersLog: { name: { label: "Name", answer: "Second answer", type: "text" } }, needsAttention: [{ path: "_systemfield_resume", label: "Resume", note: "still empty" }], flow: "legacy" }), "2026-12-11T09:00:34.000Z");
  assert.equal(doc.status, "submitted");
  assert.equal(doc.filledAt, "2026-12-07T21:00:00.000Z");
  assert.equal(doc.answersLog.name.answer, "First answer");
  assert.deepEqual(doc.needsAttention, []);
  assert.equal(doc.again.status, "needs_attention");
  assert.equal(doc.again.filledAt, "2026-12-11T09:00:34.000Z");
  assert.equal(doc.again.answersLog.name.answer, "Second answer");
  assert.equal(doc.again.needsAttention[0].label, "Resume");
  // Filled with nothing left open: ready for the person's Submit.
  const ready = apply(doc, ev("filled", { answersLog: { name: { label: "Name", answer: "Second answer", type: "text" } }, needsAttention: [] }), "2026-12-11T09:02:00.000Z");
  assert.equal(ready.again.status, "ready");
});

test("submitting the second try makes it the record: Started, Filled and Submitted are its own, the first submission's time is kept", () => {
  let doc = apply(submitted(), ev("start", { force: true }), "2026-12-11T09:00:25.000Z");
  doc = apply(doc, ev("filled", { answersLog: { name: { label: "Name", answer: "Second answer", type: "text" } }, needsAttention: [] }), "2026-12-11T09:00:34.000Z");
  doc = apply(doc, ev("submitted"), "2026-12-11T09:01:10.000Z");
  assert.equal(doc.status, "submitted");
  assert.equal(doc.again, null);
  assert.equal(doc.firstSubmittedAt, "2026-12-07T21:00:10.751Z");
  assert.equal(doc.lastStartedAt, "2026-12-11T09:00:25.000Z");
  assert.equal(doc.filledAt, "2026-12-11T09:00:34.000Z");
  assert.equal(doc.submittedAt, "2026-12-11T09:01:10.000Z");
  assert.equal(doc.startedAt, "2026-12-07T20:59:27.987Z"); // when the application was first opened: its place in the lists
  assert.equal(doc.answersLog.name.answer, "Second answer");
  assert.deepEqual(doc.needsAttention, []);
  // A third submission keeps the very first time.
  let third = apply(doc, ev("start", { force: true }), "2026-12-12T10:00:00.000Z");
  third = apply(third, ev("submitted"), "2026-12-12T10:01:00.000Z");
  assert.equal(third.firstSubmittedAt, "2026-12-07T21:00:10.751Z");
  assert.equal(third.submittedAt, "2026-12-12T10:01:00.000Z");
});

test("an error or a dismissal of the second try never touches the submission", () => {
  const open = apply(submitted(), ev("start", { force: true }), "2026-12-11T09:00:25.000Z");
  const err = apply(open, ev("error", { error: "boom" }), "2026-12-11T09:00:40.000Z");
  assert.equal(err.status, "submitted");
  assert.equal(err.again.status, "error");
  assert.equal(err.lastError, undefined);
  const gone = apply(open, ev("dismiss", { reason: "changed my mind" }), "2026-12-11T09:00:40.000Z");
  assert.equal(gone.status, "submitted");
  assert.equal(gone.again, null);
  assert.equal(gone.dismissReason, undefined);
});

test("a first application is recorded as before", () => {
  let doc = apply(null, ev("start", { jobTitle: "DevOps Engineer", companyName: "Pelico" }), "2026-12-07T20:59:27.000Z");
  assert.equal(doc.status, "in_progress");
  assert.equal(doc.again, undefined);
  doc = apply(doc, ev("filled", { answersLog: { a: { label: "A", answer: "x" } }, needsAttention: [] }), "2026-12-07T21:00:00.000Z");
  assert.equal(doc.status, "ready");
  assert.equal(doc.filledAt, "2026-12-07T21:00:00.000Z");
  doc = apply(doc, ev("submitted"), "2026-12-07T21:00:10.000Z");
  assert.equal(doc.status, "submitted");
  assert.equal(doc.submittedAt, "2026-12-07T21:00:10.000Z");
  assert.equal(doc.firstSubmittedAt, undefined);
});

test("the summary row says a second try is open, when it started and what it still needs", () => {
  let doc = apply(submitted(), ev("start", { force: true }), "2026-12-11T09:00:25.000Z");
  assert.deepEqual([appIndex.rowOf(doc).againStatus, appIndex.rowOf(doc).againStartedAt], ["in_progress", "2026-12-11T09:00:25.000Z"]);
  doc = apply(doc, ev("filled", { answersLog: {}, needsAttention: [{ path: "p", label: "Resume", note: "empty" }] }), "2026-12-11T09:00:34.000Z");
  const row = appIndex.rowOf(doc);
  assert.equal(row.status, "submitted");
  assert.equal(row.againStatus, "needs_attention");
  assert.equal(row.againNeeds, 1);
  assert.equal(row.againFilledAt, "2026-12-11T09:00:34.000Z");
  assert.equal(row.again, undefined);
  const done = appIndex.rowOf(apply(doc, ev("submitted"), "2026-12-11T09:01:10.000Z"));
  assert.equal(done.againStatus, undefined);
  assert.equal(done.firstSubmittedAt, "2026-12-07T21:00:10.751Z");
  assert.equal(appIndex.rowOf(submitted()).againStatus, undefined);
});
