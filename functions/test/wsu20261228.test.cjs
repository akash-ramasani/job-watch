// 2026-12-28, Washington State University (Workday): "For the posting required qualifications that identify specific
// years of experience, please list all relevant position titles you have held with the average weekly hours worked."
// went out "5.8": the years rule took a paragraph question that asks for the jobs held and their hours.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { city: "San Francisco", region: "CA", country: "United States", yearsOfExperience: 5.8, resumeText: "senior software engineer at runn technologies" };
const q = (label, type = "LongText") => ({ label, required: true, fields: [{ name: "q", type }] });
const ans = async (label, type) => (await import("../lib/apply/answer-engine.mjs")).answerQuestion(q(label, type), P, null);

test("a list of position titles and weekly hours is not a number of years", async () => {
  const L = "For the posting required qualifications that identify specific years of experience, please list all relevant position titles you have held with the average weekly hours worked.";
  for (const type of ["LongText", "String"]) {
    const r = await ans(L, type);
    assert.deepEqual(r.answers, [], type);
    assert.notEqual(r.source, "profile", type);
  }
  assert.deepEqual((await ans("Years of experience in this field, and the hours per week you worked in each role")).answers, []);
});

test("a plain years question is still the Profile's number", async () => {
  assert.equal((await ans("Please list your years of professional software engineering experience", "String")).answers[0].value, "5.8");
  assert.equal((await ans("How many years of professional experience do you have?", "String")).answers[0].value, "5.8");
});
