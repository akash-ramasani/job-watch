// FleetWorks (Ashby, 2026-12-05): "If yes, which one?" after "Are you able to
// work 5 days a week at our San Francisco or Chicago office?" was left to the
// AI, which filled it on one run and skipped it on the next.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");

const USER = { firstName: "Akash", lastName: "Ramasani", country: "United States", willingToRelocate: "Yes" };
const RESUME = { roles: [], education: [], skills: [] };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: label, type: "multi_value_single_select", values: opts.map((o, i) => ({ label: o, value: String(i + 1) })) }] });
let ae;
test.before(async () => { ae = await import("../lib/apply/answer-engine.mjs"); });
const P = (loc) => ({ ...buildProfileForJob(USER, RESUME, { companyName: "FleetWorks", locationName: loc }), willingToWorkHybrid: "Yes" });
const labelOf = (q, a) => (q.fields[0].values || []).find((v) => v.value === a.answers[0]?.value)?.label ?? a.answers[0]?.value;
const gate = sel("Are you able to work 5 days a week at our San Francisco or Chicago office?", ["Yes", "No"]);
const which = sel("If yes, which one?", ["San Francisco", "Chicago"]);

test("the office the job is in", () => {
  const { answers } = ae.mapForm([gate, which], P("San Francisco"), null);
  assert.equal(labelOf(gate, answers[0]), "Yes");
  assert.equal(labelOf(which, answers[1]), "San Francisco");
  assert.equal(labelOf(which, ae.mapForm([gate, which], P("Chicago"), null).answers[1]), "Chicago");
});
test("a job in both offices is not guessed", () => {
  const { answers } = ae.mapForm([gate, which], P("San Francisco; Chicago"), null);
  assert.equal(answers[1].answers.length, 0);
});
test("options the question before did not name are left alone", () => {
  const other = sel("If yes, which one?", ["Python", "Go"]);
  assert.equal(ae.mapForm([gate, other], P("San Francisco"), null).answers[1].answers.length, 0);
});
