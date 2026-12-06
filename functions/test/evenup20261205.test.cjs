// EvenUp (Ashby, 2026-12-05): a Yes/No question whose options repeat the
// answer per country or per office. "Yes" matched two options, so the field
// was left empty and Submit was pressed without it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");

const USER = { firstName: "Akash", lastName: "Ramasani", requiresSponsorship: "Yes", workAuthorized: "Yes", country: "United States", city: "San Francisco", state: "California" };
const RESUME = { roles: [], education: [], skills: [] };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: label, type: "multi_value_single_select", values: opts.map((o, i) => ({ label: o, value: String(i + 1) })) }] });
let ae, P;
test.before(async () => { ae = await import("../lib/apply/answer-engine.mjs"); P = buildProfileForJob(USER, RESUME, { companyName: "EvenUp" }); });
const labelOf = (q, a) => (q.fields[0].values || []).find((v) => v.value === a.answers[0]?.value)?.label ?? a.answers[0]?.value;

const SPONSOR = "For the country in which you will be based, do you now, or will you at any time in the future, require visa/work permit sponsorship to work in the United States or Canada?";
const SPONSOR_OPTS = [
  "No, I do not require visa sponsorship to work in the United States",
  "Yes, I require visa sponsorship to work in the United States",
  "No, I do not require work permit sponsorship to work in Canada",
  "Yes, I require work permit sponsorship to work in Canada",
];

test("sponsorship split by country: the United States option for someone based there", () => {
  const q = sel(SPONSOR, SPONSOR_OPTS);
  assert.equal(labelOf(q, ae.answerQuestion(q, P, null)), "Yes, I require visa sponsorship to work in the United States");
});
test("no sponsorship needed: the United States 'No' option", () => {
  const q = sel(SPONSOR, SPONSOR_OPTS);
  const p2 = buildProfileForJob({ ...USER, requiresSponsorship: "No" }, RESUME, { companyName: "EvenUp" });
  assert.equal(labelOf(q, ae.answerQuestion(q, p2, null)), "No, I do not require visa sponsorship to work in the United States");
});
test("two options for the same country are not guessed", () => {
  const q = sel(SPONSOR, ["Yes, I require H-1B sponsorship to work in the United States", "Yes, I require a TN visa to work in the United States", "No"]);
  const a = ae.answerQuestion(q, { ...P, visaStatus: null }, null);
  assert.ok(!a.answers?.length || !/TN visa/.test(labelOf(q, a)));
});
