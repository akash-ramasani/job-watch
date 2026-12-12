// "Are you eligible to work in the US (or know exactly how to get an O1)?" (Sauna on Ashby, 2026-12-11) went out as
// No: the "O1" in the brackets sent it to the current-visa question. It asks whether the person can work in the US.
const test = require("node:test");
const assert = require("node:assert/strict");

const yn = (label, description) => ({ label, description, required: true, fields: [{ name: "x", type: "multi_value_single_select", values: [{ label: "Yes", value: "Yes" }, { label: "No", value: "No" }] }] });
const profile = { workAuthorized: "Yes", requiresSponsorship: "Yes", currentVisaStatus: "F-1 OPT" };

test("a visa named only as a bracketed alternative is work authorization", async () => {
  const { classifyQuestion, answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  const q = yn("Are you eligible to work in the US (or know exactly how to get an O1)?", "if you don't know what an O1 is, click no");
  assert.equal(classifyQuestion(q), "workAuthorized");
  assert.deepEqual(answerQuestion(q, profile, null).answers, [{ name: "x", value: "Yes" }]);
  assert.deepEqual(answerQuestion(q, { ...profile, workAuthorized: "No" }, null).answers, [{ name: "x", value: "No" }]);
});

test("questions about holding a visa stay visa-status questions", async () => {
  const { classifyQuestion } = await import("../lib/apply/answer-engine.mjs");
  assert.equal(classifyQuestion(yn("Are you currently on an O-1 visa?")), "currentVisaStatus");
  assert.equal(classifyQuestion(yn("Are you authorized to work in the US on an H-1B visa?")), "currentVisaStatus");
  assert.notEqual(classifyQuestion(yn("Are you eligible to work in the US (or will you require H-1B sponsorship)?")), "workAuthorized");
});
