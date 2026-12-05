// Seven Research (Greenhouse, 2026-12-05): questions the gate parked for the
// person that the Profile answers: the GPA box, its scale, outstanding offers,
// and the detail box under "How did you hear about Seven Research?".
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");

const USER = { firstName: "Akash", lastName: "Ramasani", requiresSponsorship: "Yes", workAuthorized: "Yes", heardAboutUs: "Job Board", gpa: "3.9", country: "United States" };
const RESUME = { roles: [], education: [{ institution: "California State University, East Bay", degree: "Master of Science", field: "Computer Science", endDate: "2026" }], skills: [] };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: label, type: "multi_value_single_select", values: opts.map((o, i) => ({ label: o, value: String(i + 1) })) }] });
const line = (label) => ({ label, required: true, fields: [{ name: label, type: "input_text" }] });
let ae, P;
test.before(async () => { ae = await import("../lib/apply/answer-engine.mjs"); P = buildProfileForJob(USER, RESUME, { companyName: "Seven Research" }); P.gpa = P.gpa || "3.9"; P.heardAboutUs = P.heardAboutUs || "Job Board"; });
const labelOf = (q, a) => (q.fields[0].values || []).find((v) => v.value === a.answers[0]?.value)?.label ?? a.answers[0]?.value;

test("GPA scale is the Profile GPA's scale", () => {
  const q = sel("Please specify the GPA scale:", ["4.0", "5.0", "0 - 100"]);
  assert.equal(labelOf(q, ae.answerQuestion(q, P, null)), "4.0");
});
test("'Please list your current or most recent GPA:' is the Profile GPA", () => {
  const q = line("Please list your current or most recent GPA:");
  assert.equal(ae.answerQuestion(q, P, null).answers[0]?.value, "3.9");
});
test("outstanding offers or deadlines: No by default, Yes from the Profile", () => {
  const q = sel("Do you have any outstanding offers or deadlines?", ["Yes", "No"]);
  assert.equal(labelOf(q, ae.answerQuestion(q, P, null)), "No");
  assert.equal(labelOf(q, ae.answerQuestion(q, { ...P, outstandingOffers: "Yes" }, null)), "Yes");
  assert.notEqual(ae.classifyQuestion(line("What benefits do other offers you are weighing include?")), "gpaScale");
  assert.notEqual(ae.classifyQuestion(line("Why do you want to join us over other options?")), "outstandingOffers");
});
test("the detail box under 'How did you hear' says where the posting was found", () => {
  const hear = sel("How did you hear about Seven Research?", ["Career Fair – Specify school", "Online - Non-SR job board (Indeed, Handshake, Wellfound, etc.) – Specify job board"]);
  const detail = line("Please share additional detail for each option you selected above");
  const { answers } = ae.mapForm([hear, detail], P, null);
  assert.match(labelOf(hear, answers[0]), /job board/i);
  assert.match(String(answers[1].answers[0]?.value || ""), /job board/i);
});
