"use strict";
// The legal-status answers found wrong on submitted applications (audit of 3,573 applications, 2026-12-07),
// and the last check that now stops any such answer whatever chose it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { statusConflict } = require("../lib/apply/statusGuard.cjs");
const { immigrationFacts } = require("../lib/apply/applicantNotes.cjs");
const { ashbyToQuestions, buildProfileForJob, fillsFrom } = require("../lib/apply/ashby.cjs");

// On F-1 OPT from India: authorized now, needs sponsorship later, not a U.S. person.
const USER = { firstName: "Ada", lastName: "L", city: "San Francisco", region: "California", country: "United States", workAuthorized: "Yes", requiresSponsorship: "Yes",
  visaStatus: { student: true, sponsored: false }, usPersonExportControl: "No", citizenshipCountry: "India", visaType: "H-1B", currentlyH1B: "No", optStage: "Initial OPT", willingToRelocate: "Yes", clearanceStatus: "None",
  metroAreas: ["San Francisco Bay Area", "San Jose, California"] };
const RESUME = { summary: "Engineer.", skills: ["Python"], roles: [{ title: "Software Engineer", company: "X", startDate: "Jan 2021", endDate: "Present", description: "Built services." }], education: [] };

let engine;
test.before(async () => { const [ae, fk] = await Promise.all([import("../lib/apply/answer-engine.mjs"), import("../lib/apply/fieldkind.mjs")]); engine = { ...ae, fieldKind: fk.fieldKind }; });
function answer(title, options = null, { user = USER, location = "San Francisco, CA" } = {}) {
  const p = buildProfileForJob(user, RESUME, { title: "Software Engineer", companyName: "C", locationName: location, descriptionHtml: "" }, {});
  const [q] = ashbyToQuestions([{ fieldEntries: [{ isRequired: true, field: { path: "x", title, type: options ? "ValueSelect" : "Boolean", selectableValues: options ? options.map((o) => ({ label: o, value: o })) : undefined } }] }]);
  const m = engine.mapForm([q], p, null); const a = m.answers[0];
  return a.answers.length ? fillsFrom([q], m, engine.fieldKind)[0].value : `PARKED: ${a.note}`;
}

test("the check: answers that state a status the Profile contradicts", () => {
  const bad = [
    ["I am a U.S. person", ""], ["US Citizen", ""], ["U.S. Citizen or National", ""], ["Lawful Permanent Resident", ""],
    ["I am a 'U.S. Person' (U.S. Citizen, Green Card Holder, Asylee, or Refugee) and do not require sponsorship", ""],
    ["I do not and will not require sponsorship at any point in the future in order to work in the US", ""],
    ["N/A (I do not require work authorization)", ""],
    ["I currently hold an H-1B visa and would need a transfer to Base", ""], ["Yes, H1B Transfer", ""], ["Yes (visa transfer)", ""], ["H1B Transfer", ""],
    ["TN Visa", "What type of visa will you require?"], ["H1B", "If you currently hold a visa, what type do you hold?"],
    ["Yes", "Are you a U.S. Person (U.S. Citizen, National, Lawful Permanent Resident, Refugee, or Asylee)?"],
  ];
  for (const [a, q] of bad) assert.notEqual(statusConflict(USER, a, q), "", a);
  const fine = [
    ["None of the above; I am a citizen of a different country", ""], ["I am a citizen of Cuba, Iran, North Korea, or Syria AND I am NOT a U.S. person", ""],
    ["No, I am not a US Citizen", ""], ["Not currently a U.S. Person / Other status", ""], ["Foreign person. This ITAR/EAR status includes anyone who is not a U.S. person (see above).", ""],
    ["I currently hold OPT and will require H-1B sponsorship in the future", ""], ["Yes, I will require sponsorship", ""], ["H-1B", "What type of visa will you require?"],
    ["I am authorized to work without sponsorship now but will require sponsorship in the future", ""], ["Visa transfer required (e.g. OPT, H1B transfers)", ""],
    ["Yes", "Do you hold citizenship(s) with country(ies) other than the US?"], ["Yes", "Are you authorized to work in the United States?"], ["India", "Country of citizenship"],
  ];
  for (const [a, q] of fine) assert.equal(statusConflict(USER, a, q), "", a);
  // A citizen's own answers are untouched.
  assert.equal(statusConflict({ usPersonExportControl: "Yes", requiresSponsorship: "No" }, "I am a U.S. person", ""), "");
});

test("the AI is told the status in words, never a bare visa type", () => {
  const s = immigrationFacts(USER);
  assert.match(s, /citizen of India/);
  assert.match(s, /not a "U\.S\. person"/);
  assert.match(s, /F-1 student visa, working on initial OPT \(not the STEM OPT extension\)/);
  assert.match(s, /does NOT hold an H-1B/);
  assert.match(s, /a new H-1B, not a transfer/);
});

test("work authorization that is permanent, indefinite or without restriction: No on a student visa", () => {
  for (const q of [
    "Are you authorized to work permanently in the United States?",
    "Do you have permanent authorization to work for Warp in the U.S. or Canada?",
    "Do you have the legal authorization to work on a full-time, indefinite basis in the country where this role is located?",
    "Are you legally authorized to work in the country where this role is based without restriction?",
    "Are you currently authorized to work in the United States for any employer without restriction, and will you NOT require sponsorship (e.g., H-1B, F-1, OPT, EAD, etc.) now or in the future to maintain this authorization.",
    "You must reside in the United States and be legally authorized for permanent employment in the U.S.",
  ]) assert.equal(answer(q), "No", q);
  // Not such questions.
  assert.equal(answer("Are you eligible to work in the country for which this role is located (for example, as a citizen, permanent resident, or holder of a valid work visa)?"), "Yes");
  assert.equal(answer("Do you now, or will you in the future, require sponsorship for work authorization/permit or permanent residency?"), "Yes");
  assert.equal(answer("Are you legally authorized to work in the United States?"), "Yes");
});

test("citizenship, residence elsewhere, immigration case, acknowledgements", () => {
  assert.equal(answer("Are you a U.S. citizen currently living and authorized to work in the United States?"), "No");
  assert.equal(answer("Since obtaining your most recent citizenship, did you afterwards become a permanent resident in any other country/region? This does not include temporary statuses such as student visas or time-limited work permits."), "No");
  assert.equal(answer("Do you currently have an active immigration case (ex H-1B extension, green card)?"), "No");
  assert.equal(answer("I have read and understand the Export Control statement included in the job description above."), "Yes");
  assert.equal(answer("Have you reviewed the salary range for this position and acknowledge that any offer will be within the posted range?"), "Yes");
  assert.equal(answer("Are you comfortable with our work trial interview process?"), "Yes");
});

test("where you live: the metro counts for commuting distance, and the job's own location for 'the location of this role'", () => {
  assert.equal(answer("Do you currently reside in a commutable distance from SF, LA or NYC?"), "Yes");
  assert.equal(answer("Are you located within commuting distance of Palo Alto?"), "Yes");
  assert.equal(answer("Do you currently live within commutable distance to our Manhattan, NYC office?"), "No");
  assert.equal(answer("Do you currently reside in the location specified for this role?"), "Yes");
  // The form's Location box and the resume give the job's city (Boston): the answer agrees with them (2026-12-11).
  assert.equal(answer("Do you currently reside in the location specified for this role?", null, { location: "Boston, MA" }), "Yes");
  // With the person's own city used everywhere (locationStrategy "profile"), Boston is elsewhere.
  assert.equal(answer("Do you currently reside in the location specified for this role?", null, { location: "Boston, MA", user: { ...USER, locationStrategy: "profile" } }), "No");
  assert.equal(answer("Do you currently reside in the country where this position is located?"), "Yes");
});

test("a year of plain software work is not denied; a named language still has to be on the resume", () => {
  assert.equal(answer("Do you have at least 1 year of experience in systems analysis, application programming, software development, or relevant internship/co-op experience?"), "Yes");
  assert.equal(answer("Do you possess 1 year of experience in Ruby programming language?"), "No");
});

test("no rule's answer gets past the check", () => {
  // Options with no place for a non-U.S. person: left for the person, never "US Citizen".
  assert.match(answer("Please confirm whether you are a (1) US Citizen, (2) Lawful Permanent Resident, or (3) Qualifying Asylee. This job requires US person status.", ["US Citizen", "Lawful Permanent Resident", "Qualifying Asylee"]), /^PARKED/);
});

test("U.S. Person follows citizenship and status only: Yes for a U.S. citizen, No for others, whatever an old record saved", () => {
  const { withDerivedStatus, isUsCitizen } = require("../lib/apply/derivedStatus.cjs");
  for (const c of ["United States", "USA", "US", "U.S.", "u.s.a.", "American"]) assert.equal(isUsCitizen(c), true, c);
  for (const c of ["India", "China", "", "Australia"]) assert.equal(isUsCitizen(c), false, c);
  assert.equal(withDerivedStatus({ citizenshipCountry: "United States", usPersonExportControl: "No" }).usPersonExportControl, "Yes");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India" }).usPersonExportControl, "No");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", usPersonExportControl: "No" }).usPersonExportControl, "No");
  // A "Yes" saved by an older Profile page is not read (the owner, 2026-12-13): one F-1 account held one.
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", usPersonExportControl: "Yes" }).usPersonExportControl, "No");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "F-1 OPT", usPersonExportControl: "Yes" }).usPersonExportControl, "No");
  // A green-card holder, an asylee or a refugee is one, by the status the Profile asks.
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "Green card" }).usPersonExportControl, "Yes");
  assert.equal(withDerivedStatus({ citizenshipCountry: "Syria", currentVisaStatus: "Asylee or refugee", usPersonExportControl: "No" }).usPersonExportControl, "Yes");
});
