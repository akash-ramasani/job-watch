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

// Found the same day, on Greenhouse: a degree list that names fields. Latitude AI's is below; a Master of Science
// went out as "Master of Arts (M.A)" twice on 2026-11-13 (the first entry that began with "master").
const { bestDegree, degreeLevel } = require("../lib/apply/prepare.cjs");
const pick = (list, degree) => bestDegree(list.map((text) => ({ text })), degreeLevel(degree), degree)?.text ?? null;
const LATITUDE = ["Associates", "Associates of Arts (A.A)", "Associates of Science (A.S)", "Bachelor of Arts (B.A)", "Bachelor of Science (B.S)", "Doctor of Philosophy (Ph.D)", "GED", "High School", "Juris Doctor (J.D)", "Master of Arts (M.A)", "Master of Business Administration (MBA)", "Master of Science (M.S)"];
const KAIROS = ["Associate's Degree", "Bachelor's Degree", "Doctor of Medicine (M.D.)", "Doctor of Philosophy (Ph.D.)", "High School", "Juris Doctor (J.D.)", "Master of Business Administration (M.B.A.)", "Master's Degree", "Other"];

test("a degree list that names fields gets the person's own, never another field's", () => {
  assert.equal(pick(LATITUDE, "Master of Science"), "Master of Science (M.S)");
  assert.equal(pick(LATITUDE, "Master of Science, Computer Science"), "Master of Science (M.S)");
  assert.equal(pick(LATITUDE, "M.S."), "Master of Science (M.S)");
  // A B.Tech where the list has only Arts and Science: the Science one.
  assert.equal(pick(LATITUDE, "Bachelor of Technology"), "Bachelor of Science (B.S)");
  // A person whose degree is the other one keeps it.
  assert.equal(pick(LATITUDE, "Master of Arts"), "Master of Arts (M.A)");
  assert.equal(pick(LATITUDE, "MBA"), "Master of Business Administration (MBA)");
  // Nothing of theirs in the list: left for the person, not the first "Master of…".
  assert.equal(pick(["Bachelor of Arts", "Master of Arts (M.A)", "Master of Business Administration (MBA)"], "Master of Science"), null);
});

test("a list of plain levels is chosen as before", () => {
  assert.equal(pick(KAIROS, "Master of Science"), "Master's Degree");
  assert.equal(pick(KAIROS, "Bachelor of Technology"), "Bachelor's Degree");
  assert.equal(pick(KAIROS, "Master of Business Administration"), "Master of Business Administration (M.B.A.)");
  assert.equal(pick(["Accelerated Master's", "Non-Master's International Diploma", "Master's Degree", "Bachelor's Degree"], "Master of Science"), "Master's Degree");
  assert.equal(pick(["Non-Master's International Diploma", "Master", "Bachelor"], "Master of Science"), "Master");
  assert.equal(pick(["Masters", "Bachelors"], "M.S."), "Masters");
});
