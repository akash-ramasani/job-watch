const test = require("node:test");
const assert = require("node:assert/strict");
const { eeoKind, eeoPick } = require("../lib/apply/eeo.cjs");

const me = { eeoGender: "Male", eeoEthnicity: "Asian (South Asian)", eeoVeteran: "I am not a veteran", eeoDisability: "No, I don't have a disability" };
const pick = (label, opts, p = me) => eeoPick(eeoKind(label), opts, p);

test("self-ID answers match each form's wording (Greenhouse surveys, 2026-11-20 to 12-07)", () => {
  const race = ["Black or of African descent", "East Asian", "Hispanic, Latinx or of Spanish Origin", "South Asian", "Southeast Asian", "White or European", "I don't wish to answer"];
  assert.equal(pick("How would you describe your racial/ethnic background? (mark all that apply)", race), "South Asian");
  assert.equal(pick("What is your race?", ["Asian (Not Hispanic or Latino)", "White (Not Hispanic or Latino)", "Decline"], me), "Asian (Not Hispanic or Latino)");
  // Plain "Asian" in the Profile: a form with only the sub-groups is not guessed.
  assert.equal(pick("How would you describe your racial/ethnic background?", race, { ...me, eeoEthnicity: "Asian" }), null);
  assert.equal(pick("Are you a veteran or active member of the United States Armed Forces?", ["Yes, I am a veteran or active member", "No, I am not a veteran or active member", "I prefer to self-describe", "I don't wish to answer"]), "No, I am not a veteran or active member");
  assert.equal(pick("Are you a protected veteran?", ["I identify as one or more of the above categories of “protected veteran”", "I do not fall into one of the above categories of “protected veteran”", "I previously served in the military (US), but none of the above apply to me.", "I don't wish to answer"]), "I do not fall into one of the above categories of “protected veteran”");
  // Never served: never "a veteran, just not a protected one".
  assert.equal(pick("Please identify your veteran status.", ["I identify as one or more of the classifications of protected veteran", "I am a veteran and I do NOT belong to a classification of protected veterans", "I am not a veteran (I did not serve in the military)", "I don't wish to answer"]), "I am not a veteran (I did not serve in the military)");
  assert.equal(pick("Are you Hispanic/Latinx?", ["Yes", "No", "I don't wish to answer"]), "No");
  assert.equal(pick("Indicate Ethnic group:", ["Hispanic or Latino", "Not Hispanic or Latino", "I don't wish to answer"]), "Not Hispanic or Latino");
  assert.equal(pick("Which of the following best describes your gender?", ["Male", "Female", "Non-Binary", "Prefer not to say", "Self-Describe"]), "Male");
  assert.equal(pick("I identify my gender as:", ["Man", "Woman", "Non-binary/third gender", "Prefer not to indicate"]), "Man");
  assert.equal(pick("Disability status", ["Yes, I have a disability", "No, I do not have a disability and have not had one in the past", "I do not want to answer"]), "No, I do not have a disability and have not had one in the past");
});

test("questions about someone else or about records are not the person's self-ID", () => {
  for (const l of ["Has your spouse or domestic partner ever served in the U.S. Military?", "I am a spouse or partner of someone who serves/served in the U.S. Military", "Are you willing to voluntarily authorize the release of your military records?", "What are your gender pronouns?"])
    assert.equal(eeoKind(l), null, l);
});

test("a veteran who is not a protected veteran served; someone who never served did not", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = { label: "Have you ever served in the U.S. military?", required: true, fields: [{ name: "q", type: "multi_value_single_select", values: [{ label: "Yes", value: "Yes" }, { label: "No", value: "No" }] }] };
  const ans = (v) => eng.answerQuestion(q, { eeoVeteran: v }, null).answers.map((a) => a.value)[0];
  assert.equal(ans("I am not a veteran"), "No");
  assert.equal(ans("I am a veteran, but not a protected veteran"), "Yes");
  assert.equal(ans("I am a protected veteran"), "Yes");
});

// The Profile no longer asks how the name is pronounced (the owner, 2026-12-12: not needed).
test("a name-pronunciation question is left empty, never answered with pronouns or an older saved pronunciation", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const p = { pronouns: "He/Him", namePronunciation: "AH-kaash ruh-MAA-suh-nee" };
  for (const label of ["How do you pronounce your name?  (e.g., 'An-na' or 'Ah-na')", "What is the phonetic spelling of your name?", "Name Pronunciation"]) {
    const q = { label, required: false, fields: [{ name: "q", type: "input_text" }] };
    assert.equal(eng.classifyQuestion(q), "namePronunciation", label);
    const r = eng.answerQuestion(q, p, null);
    assert.deepEqual(r.answers, [], label);
  }
  assert.equal(eng.classifyQuestion({ label: "What are your pronouns?", fields: [{ name: "q", type: "input_text" }] }), "pronouns");
});

test("a required name pronunciation gets N/A; asked with the preferred name, the name the person goes by", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const p = { firstName: "Akash", namePronunciation: "Ah-kash Rah-mah-sah-nee" };
  const a = (label, required = true) => eng.answerQuestion({ label, required, fields: [{ name: "q", type: "input_text" }] }, p, null).answers[0]?.value;
  assert.equal(a("How do you pronounce your name?"), "N/A");
  assert.equal(a("Please share a phonetic spelling or pronunciation of your first name"), "N/A");
  assert.equal(a("Name Pronunciation / Preferred Name"), "Akash");
  assert.equal(a("Name Pronunciation / Preferred Name", false), undefined);
});

test("the Profile sent to the engine carries no pronunciation and no other names, whatever was saved", () => {
  const { withDerivedStatus } = require("../lib/apply/derivedStatus.cjs");
  const p = withDerivedStatus({ namePronunciation: "Ah-kash", otherNames: "Akash R" });
  assert.equal(p.namePronunciation, "");
  assert.equal(p.otherNames, "No");
});

test("a non-veteran is never 'a veteran, but I am not a protected veteran' (Travelers on Workday, 2026-12-08)", () => {
  const opts = ["a veteran, but I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I am not a veteran", "I do not wish to self-identify"];
  assert.equal(pick("Veteran Status:", opts), "I am not a veteran");
  assert.equal(pick("Veteran Status:", opts.filter((o) => o !== "I am not a veteran")), null);
  assert.equal(pick("Veteran Status:", ["I am a veteran, but I am not a protected veteran", "I am not a protected veteran", "I decline"]), "I am not a protected veteran");
});
