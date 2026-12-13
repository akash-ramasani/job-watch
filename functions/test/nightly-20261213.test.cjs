// Nightly auto-apply audit of 2026-12-13: answers of the last 24 hours that a rule should have given, with their own
// wording.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", visaExpiration: "2027-07-16", citizenshipCountry: "India",
  firstName: "Ada", lastName: "Lee", fullName: "Ada Lee", salaryExpectation: "130000", eeoVeteran: "I am not a veteran" };
const list = (label, opts, type = "multi_value_multi_select") => ({ label, required: true, fields: [{ name: "q", type, values: opts.map((o) => ({ label: o, value: o })) }] });
const ans = (eng, q, p = P) => eng.answerQuestion(q, p, null, {});
const vals = (eng, q, p = P) => (ans(eng, q, p).answers || []).map((a) => a.value);

// Comcast on Workday, a required list of boxes. The AI picked "None of the above" on three applications (Dec 9, 11
// and 12); the Profile's veteran answer already says it.
const COMCAST = "At Comcast, we honor all who have served our country and the families who have supported them. You may voluntarily share any military affiliation to help us connect you with military community-focused event, programs, and opportunities. Providing this information is optional and will not affect your application. Please select any military affiliations that apply to you. Select all that apply.";
const AFFILIATIONS = ["Served in the U.S. Armed Forces, NOAA, or USPHS", "Currently serving in the U.S. Armed Forces, National Guard, or Reserves", "Military spouse", "None of the above", "Prefer not to answer"];

test("a list of military affiliations: 'None of the above' for someone who is not a veteran, by rule (Comcast)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = list(COMCAST, AFFILIATIONS);
  assert.equal(eng.classifyQuestion(q), "militaryAffiliation");
  const a = ans(eng, q);
  assert.deepEqual(a.answers.map((x) => x.value), ["None of the above"]);
  assert.equal(a.source, "profile");
  // As a single-choice list too.
  assert.deepEqual(vals(eng, list(COMCAST, AFFILIATIONS, "multi_value_single_select")), ["None of the above"]);
  assert.deepEqual(vals(eng, list("Military affiliation", ["Veteran", "Active duty", "Military spouse", "No military affiliation"], "multi_value_single_select")), ["No military affiliation"]);
});

test("a military affiliation is never guessed: a veteran's is theirs to pick, a declined answer stays declined, no Profile answer leaves it", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = list(COMCAST, AFFILIATIONS);
  assert.deepEqual(vals(eng, q, { ...P, eeoVeteran: "I identify as one or more of the classifications of protected veteran" }), []);
  assert.deepEqual(vals(eng, q, { ...P, eeoVeteran: "I don't wish to answer" }), ["Prefer not to answer"]);
  assert.deepEqual(vals(eng, q, { ...P, eeoVeteran: "" }), []);
  // No option that says "none": left, not the nearest one.
  assert.deepEqual(vals(eng, list(COMCAST, AFFILIATIONS.filter((o) => o !== "None of the above"))), []);
});

test("the protected-veteran question beside it is still the veteran answer (Comcast)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = list("If you believe you belong to any of the categories of protected veterans described in the prior section, please indicate by selecting the appropriate option below.",
    ["I identify as one or more of the classifications of protected veterans listed above", "I identify as a veteran, just not a protected veteran", "I am not a veteran", "I do not wish to self-identify"], "multi_value_single_select");
  assert.equal(eng.classifyQuestion(q), "eeoVeteran");
  assert.deepEqual(vals(eng, q), ["I am not a veteran"]);
});
