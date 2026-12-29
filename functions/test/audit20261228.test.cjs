// 2026-12-28: every submitted application was read again (4,847). Six kinds of answer today's rules still got wrong.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { city: "San Francisco", region: "CA", country: "United States", postalCode: "94109", addressLine1: "1 Main St", linkedin: "https://linkedin.com/in/someone",
  university: "State University", workAuthorized: "Yes", requiresSponsorship: "Yes", eeoDisability: "No, I don't have a disability", eeoVeteran: "I am not a veteran", yearsOfExperience: 5.8, resumeText: "software engineer" };
const opt = (o) => ({ label: o, value: o });
const q = (label, options) => ({ label, required: true, fields: [{ name: "q", type: options ? "multi_value_single_select" : "input_text", values: (options || []).map(opt) }] });
const ans = async (label, options, p = P) => { const r = (await import("../lib/apply/answer-engine.mjs")).answerQuestion(q(label, options), p, null); return r.answers?.[0]?.value ?? null; };
const YN = ["Yes", "No"];

test("the address of a LinkedIn profile is the link, not the street (Spektrum)", async () => {
  assert.equal(await ans("Please provide your LinkedIn Profile address?"), P.linkedin);
  // A street address box is still the street.
  assert.match(await ans("Address Line 1"), /^1 Main St/);
  assert.match(await ans("Street address"), /^1 Main St/);
});

test("a postal code asked 'if you are based in the U.S.' is the postal code (Wikimedia), and 00000 is for people abroad (Gusto)", async () => {
  assert.equal(await ans("If you are based in the U.S. please provide your zipcode:"), "94109");
  assert.equal(await ans('Zip Code / Postal Code (Non-U.S. based candidates, please enter "00000")'), "94109");
  // A word everyone is asked to type is still typed; a plain "are you based in the US" is still Yes.
  assert.equal(await ans('To confirm you read this, please type "pineapple" below'), "pineapple");
  assert.equal(await ans("Are you currently based in the United States?", YN), "Yes");
});

test("essential functions: answered by what is asked", async () => {
  assert.equal(await ans("Are you able to perform the essential functions of this job with or without reasonable accommodation?", YN), "Yes");
  assert.equal(await ans("Is there any reason why you could not perform the essential functions of the job for which you have applied?", YN), "No");
  const need = "Do you require any reasonable accommodations to participate in the application process or to perform the essential functions of this job, as outlined in the job description, due to a disability?";
  assert.equal(await ans(need, YN), "No");
  // No disability answer on the Profile: the person's to answer.
  assert.equal(await ans(need, YN, { ...P, eeoDisability: "" }), null);
  assert.equal(await ans(need, YN, { ...P, eeoDisability: "Yes, I have a disability" }), null);
});

test("a question that only names a university does not get the applicant's school", async () => {
  assert.notEqual(await ans("What % mark or GPA did you get at university?"), "State University");
  assert.notEqual(await ans("Do you have any relatives employed at the University of Chicago?"), "State University");
  assert.notEqual(await ans("Are you a first generation college student?"), "State University");
  assert.equal(await ans("Which university did you attend?"), "State University");
  assert.equal(await ans("University"), "State University");
});

test("sponsorship options written as sentences take the Profile's answer (Washington State University)", async () => {
  const L = "Do you now or in the future require visa sponsorship through Washington State University to continue working in the United States? (NOTE: some positions may not be eligible for sponsorship)";
  const O = ["I need a visa sponsorship through Washington State University to continue working in the United States", "I do not need a visa sponsorship through Washington State University to continue working in the United States"];
  assert.equal(await ans(L, O), O[0]);
  assert.equal(await ans(L, O, { ...P, requiresSponsorship: "No" }), O[1]);
  // No answer on the Profile: left for the person, never guessed.
  assert.equal(await ans(L, O, { ...P, requiresSponsorship: "" }), null);
});

test("an accommodation question asked without 'essential functions' follows the Profile (Herald)", async () => {
  const L = "Do you require any reasonable accommodations for your interviews? We want to make sure the interviewing experience is as comfortable for you as possible.";
  assert.equal(await ans(L, YN), "No");
  assert.equal(await ans("Will you need accommodations to interview with us?"), "No");
  assert.equal(await ans(L, YN, { ...P, eeoDisability: "" }), null);
  assert.equal(await ans(L, YN, { ...P, eeoDisability: "Yes, I have a disability" }), null);
  // A place to stay is not this question.
  assert.notEqual(await ans("Will you need hotel accommodations for the onsite interview?", YN), "No");
});
