// Tenon (2026-11-12): "Will you now or in the future require sponsorship…" with four statements went out as
// "I do not and will not require sponsorship at any point in the future". The Profile says authorized now on OPT,
// sponsorship needed later: the "not right now, but will in the future" statement.
const test = require("node:test");
const assert = require("node:assert/strict");

const OPTS = [
  "I do not and will not require sponsorship at any point in the future in order to work in the US",
  "I am in the process of obtaining permanent work authorization but the process is not complete",
  "I do not require sponsorship right now, but will at some point in the future",
  "I require sponsorship to work in the US at this time",
];
const profile = (extra = {}) => ({ firstName: "A", lastName: "B", requiresSponsorship: "Yes", workAuthorized: "Yes", visaStatus: { student: true }, ...extra });
const q = (type) => ({ label: "Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?", required: true, fields: [{ name: "question_1[]", type, values: OPTS.map((label, i) => ({ label, value: 100 + i })) }] });

test("Tenon: authorized now, sponsorship later -> the not-now-but-future statement", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  for (const type of ["multi_value_multi_select", "multi_value_single_select"]) {
    const r = answerQuestion(q(type), profile(), null);
    assert.equal(r.answers?.[0]?.value, 102, `${type}: ${r.note}`);
  }
});

test("Tenon: no sponsorship needed -> the never-needs statement", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  const r = answerQuestion(q("multi_value_single_select"), profile({ requiresSponsorship: "No", visaStatus: {} }), null);
  assert.equal(r.answers?.[0]?.value, 100, r.note);
});
