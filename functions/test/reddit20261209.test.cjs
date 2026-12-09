// 2026-12-09: Reddit's "current (or most recent) company" and Scopely's three relocation options.
const test = require("node:test");
const assert = require("node:assert/strict");
const load = () => import("../lib/apply/answer-engine.mjs");
const o = (l) => ({ label: l, value: l });
const REL = ["Yes – I would be relocating for this role. (Choose this option if you do not currently reside in the required city or country and would need relocation support.)", "No – I am already based in the required location. (Choose this option if you already live in the city or country where the role is based.)", "No - I am not willing to relocate."];
const P = (loc) => ({ currentCompany: "Runn", city: "San Francisco", state: "California", metroCities: ["San Francisco", "Oakland", "San Jose"], jobLocationName: loc });
const rel = { label: "Will you require relocation support?", required: true, fields: [{ name: "q", type: "multi_value_single_select", values: REL.map(o) }] };

test("current (or most recent) company comes from the profile", async () => {
  const E = await load();
  const q = { label: "Please provide the name of your current (or most recent) company", required: true, fields: [{ name: "q", type: "input_text", values: [] }] };
  assert.equal(E.classifyQuestion(q), "currentCompany");
  assert.equal(E.answerQuestion(q, P("New York City, NY"), null).answers[0].value, "Runn");
});
test("relocation support with two No options: near the job, 'already based'", async () => {
  const E = await load();
  assert.equal(E.answerQuestion(rel, P("San Francisco, CA"), null).answers[0].value, REL[1]);
});
test("relocation support with two No options: away from home, 'Yes, I would be relocating'", async () => {
  const E = await load();
  assert.equal(E.answerQuestion(rel, P("Culver City, CA"), null).answers[0].value, REL[0]);
});

test("the pre-Submit review never holds Submit for self-identification answers (CVS Health)", () => {
  const { cleanIssues } = require("../lib/apply/review.cjs");
  const items = [{ question: "Please select the ethnicity which most accurately describes how you identify yourself.", answer: "Asian (United States of America)" }, { question: "Salary expectation", answer: "Asian" }];
  const out = { issues: [
    { question: items[0].question, problem: "contradicts the profile's ethnicity, Asian (South Asian)", fix: "x", severity: "wrong" },
    { question: "Salary expectation", problem: "not a number", fix: "130000", severity: "wrong" },
  ] };
  assert.deepEqual(cleanIssues(out, items).map((i) => i.question), ["Salary expectation"]);
});
