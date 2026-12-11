// 2026-12-11: "How many years have you spent writing production code professionally?" (Blank Metal, Ashby) never
// says "experience": it fell to the AI, the required select was left unrecognized and the form stopped short of Submit.
// Years questions in that wording are answered from the Profile's years, like "How many years of experience…".
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { yearsOfExperience: 5.8, resumeText: "Software Engineer TypeScript Node.js React Python AWS Firebase production services" };
const q = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((l, i) => ({ label: l, value: String(i) })) }] });
async function pick(label, opts, p = P) {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const r = eng.answerQuestion(q(label, opts), p, null);
  const v = r.answers?.[0]?.value;
  return { key: eng.classifyQuestion(q(label, opts)), got: v == null ? null : opts[Number(v)], source: r.source };
}

test("Blank Metal: years spent writing production code is the career years", async () => {
  const r = await pick("How many years have you spent writing production code professionally?", ["0-2", "3-5", "6-9", "10+"]);
  assert.equal(r.key, "yearsExperience");
  assert.equal(r.got, "3-5");
  assert.notEqual(r.source, "ai");
});

test("other wordings: coding professionally, worked as a software engineer", async () => {
  assert.equal((await pick("How many years have you been coding professionally?", ["Less than 3", "3-5", "5+"])).got, "5+");
  assert.equal((await pick("How many years have you worked as a software engineer?", ["0-2", "3-5", "6-9", "10+"])).got, "3-5");
});

test("a named technology the resume lacks is still the lowest bucket", async () => {
  assert.equal((await pick("How many years have you spent working with Rust?", ["0", "1-2", "3-5", "6+"])).got, "0");
});

test("not experience: years lived in the US stays its own question", async () => {
  assert.equal((await pick("How many years have you lived in the United States?", ["0-2", "3-5", "6+"])).key, "yearsInUS");
});

test("a Yes/No experience question is still a Yes/No", async () => {
  assert.equal((await pick("Have you worked with Python in production?", ["Yes", "No"])).key, "experienceGate");
});
