// Crunchyroll (2026-11-04..19): a person living in San Francisco answered "I am NOT in San Francisco but open to
// relocating" (the option "I am in San Francisco and can work a hybrid schedule…" was not read as already there), and
// "Please describe your Total Rewards expectations…" went to the AI, which wrote "I would rather not name a number".
const test = require("node:test");
const assert = require("node:assert/strict");

const SF_OPTS = ["I am in San Francisco and can work a hybrid schedule from the Crunchyroll office", "I am NOT in San Francisco but open to relocating", "I am NOT in San Francisco and NOT open to relocation."];
const relo = { label: "Are you currently located in, or able to relocate to, San Francisco and work a hybrid schedule from the Crunchyroll office?", required: true, fields: [{ name: "q1", type: "multi_value_single_select", values: SF_OPTS.map((label, i) => ({ label, value: i })) }] };
const base = { firstName: "A", lastName: "B", city: "San Francisco", state: "CA", country: "United States", willingToRelocate: "Yes", salaryExpectation: "130000", presentedCity: "San Francisco", jobLocationName: "San Francisco, CA, United States" };

test("Crunchyroll: living in San Francisco -> 'I am in San Francisco…'", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  assert.equal(answerQuestion(relo, base, null).answers?.[0]?.value, 0);
});

test("Crunchyroll: the city on the form and resume elsewhere -> never the 'I am in San Francisco' option", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  const r = answerQuestion(relo, { ...base, presentedCity: "Austin", city: "Austin", state: "TX", jobLocationName: "San Francisco, CA" }, null);
  assert.notEqual(r.answers?.[0]?.value, 0);
});

test("Crunchyroll: Total Rewards expectations -> the Profile's salary, as a sentence", async () => {
  const { answerQuestion, classifyQuestion } = await import("../lib/apply/answer-engine.mjs");
  const q = { label: "Please describe your Total Rewards expectations in order to consider a new role with Crunchyroll.", required: false, fields: [{ name: "q2", type: "textarea" }] };
  assert.equal(classifyQuestion(q), "salaryExpectation");
  assert.match(String(answerQuestion(q, base, null).answers?.[0]?.value), /\$130,000/);
});

test("a person in San Francisco asked 'based or open to relocating to the Bay Area?' -> 'I am based in the Bay Area'", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  const opts = ["I am based in the Bay Area", "I am not based in the Bay Area, but open to relocating", "I am not based in the Bay Area and not open to relocating"];
  const q = { label: "Are you currently based or open to relocating to the Bay Area?", required: true, fields: [{ name: "q3", type: "multi_value_single_select", values: opts.map((label, i) => ({ label, value: i })) }] };
  assert.equal(answerQuestion(q, { ...base, presentedCity: "San Jose", metroArea: "San Francisco Bay Area", metroAreas: ["bay area"] }, null).answers?.[0]?.value, 0);
});
