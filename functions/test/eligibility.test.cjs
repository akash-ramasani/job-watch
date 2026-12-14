// Visa / citizenship / clearance check. Sentences are real ones from job descriptions.
// Run: npm test (in functions/)
const test = require("node:test");
const assert = require("node:assert/strict");
const { eligibilityOf, blockedReason, needsSponsorship } = require("../lib/eligibility.cjs");

const flagsOf = (sentence) => eligibilityOf(`<p>${sentence}</p>`).flags;

test("firm no-sponsorship statements are caught", () => {
  for (const s of [
    "Visa sponsorship is not available for this role.",
    "We're not able to sponsor US visas right now.",
    "US Visa Sponsorship: No",
    "Candidates must be authorized to work in the United States without the need for current or future company sponsorship.",
    "We are unable to sponsor or take over sponsorship of an employment visa for this role, at this time.",
    "This role is not eligible for visa sponsorship now or in the future.",
    "At this time, Capital One will not sponsor a new applicant for employment authorization for this position.",
    "Please note that at this time, Everlaw is not sponsoring U.S. employment visas for this role.",
    "We do not offer any type of employment-based immigration sponsorship for this position.",
    "No visa sponsorship is provided; applicants must already have the right to work in Europe.",
    "No visa sponsorship available.",
    "Permanently authorized to work in the U.S., must not require sponsorship of an employment visa (e.g., H-1B or green card) at the time of application or in the future.",
    "The company does not sponsor/support H-1B petitions, TN, or Forms I-983/STEM OPT for this role.",
    // Fiserv (the first sentence alone is plain work authorization)
    "You must currently possess valid and unrestricted U.S. work authorization to be considered for this role. Individuals with temporary visas including, but not limited to, F-1 (OPT, CPT, STEM), H-1B, H-2, or TN, or any candidate requiring sponsorship, now or in the future, will not be considered.",
    "Candidates requiring sponsorship now or in the future are not eligible for this position.",
    "Applicants on F-1 OPT or H-1B visas will not be considered for this role.",
    "We are unable to sponsor or take over sponsorship of an employment visa for this role, at this time.",
    "Penn State does not sponsor or take over sponsorship of a staff employment Visa.",
    "For this opportunity, Truist will not sponsor an applicant for work visa status or employment authorization, nor will we offer any immigration-related support for this position.",
    "Please note: This role is not eligible for Work Visa sponsorship, either currently or in the future.",
  ]) assert.deepEqual(flagsOf(s), ["no_sponsorship"], s);
});

test("citizenship requirements are caught, including US-person rules", () => {
  for (const s of [
    "Citizenship: U.S. citizenship required",
    "MUST be a US Citizen",
    "Must be a US citizen or national, US permanent resident (current Green Card holder), or lawfully admitted into the US as a refugee or granted asylum.",
    "Position Restriction: This position is restricted to US citizens or lawful permanent residents",
    "Because this role supports our Public Sector customer base, all candidates must be a US citizen.",
    "U.S. citizenship is contractually required for this role.",
    "U.S Citizenship is required.",
    "Must be a US Citizen or a US Permanent Resident due to nature of client engagements",
    "Government export regulations, applicant must be a (i) U.S. citizen or national, (ii) U.S. lawful, permanent resident (aka green card holder), (iii) Refugee, or (iv) Asylee",
    "Due to the client contract, you will be assigned, this position requires you to be a U.S. citizen",
    "US citizenship is required, as only US citizens are authorized to access certain necessary systems.",
    "Currently a US Citizen with capability to obtain and maintain a US Q clearance.",
    "Ability to obtain and maintain a DOE Q clearance.",
    "US Citizen",
    "Therefore, we will ask you as part of the application process to identify whether you are a U.S. Citizen or green card holder, or have asylum/refugee status in the U.S.",
  ]) assert.ok(flagsOf(s).includes("citizen") || flagsOf(s).includes("us_person"), s);
  // Citizenship only vs. a list that admits green-card holders too (2026-12-07).
  assert.deepEqual(flagsOf("MUST be a US Citizen"), ["citizen"]);
  assert.deepEqual(flagsOf("Position Restriction: This position is restricted to US citizens or lawful permanent residents"), ["us_person"]);
});

test("clearance requirements are caught", () => {
  for (const s of [
    "Must have an active TS/SCI with Polygraph clearance.",
    "Clearance: Active Top Secret/SCI required",
    "Clearance Required: Secret",
    "Top Secret Security Clearance required",
    "An interim and/or final US Secret Clearance Post-Start is required.",
    "This position requires an active Secret US Security Clearance.",
  ]) assert.ok(flagsOf(s).includes("clearance"), s);
});

test("legitimate jobs are never flagged", () => {
  for (const s of [
    "WSU employs only U.S. citizens and lawfully authorized non-U.S. citizens.",
    "If you don't currently hold one, Bluestaq will sponsor eligible candidates through the clearance process based on program needs.",
    "The University at Buffalo does not guarantee that it will sponsor, support, or otherwise assist with obtaining work authorization.",
    "This position is not eligible for employment-based permanent residency sponsorship.",
    "Certain assignments require an active US Government Secret security clearance.",
    "This position requires the ability to obtain and maintain a US government security clearance, if required for assigned programs, for which US citizenship is needed.",
    "Off campus work study positions are available only to US citizens on financial aid with a federal work study commitment.",
    // EEO boilerplate and plain work authorization
    "We are an equal opportunity employer and do not discriminate on the basis of race, national origin, citizenship status, or any other protected characteristic.",
    "Candidates must be authorized to work in the United States.",
    "Employment is contingent upon verification of identity and eligibility to work in the United States.",
    // soft / optional
    "U.S. citizen preferred.",
    "An active Secret clearance is a plus.",
    "Ability to obtain a Secret clearance.",
    "Must be able to obtain a Public Trust clearance.",
    "This position does not require a Security Clearance.",
    "Clearance Required: None; Must be able to obtain a Public Trust clearance",
    // hedged / partial
    "It may also support work with Federal customers, requiring U.S. citizenship.",
    "T-Mobile requires U.S. citizenship for certain roles within the organization.",
    "US Citizenship is required for all positions with a government clearance and certain other restricted positions.",
    "However, we aren't able to successfully sponsor visas for every role and every candidate.",
    "Remote roles are not eligible for U.S. visa sponsorship.",
    "While many of our featured local roles require an active clearance with polygraph, uncleared professionals interested in our broader nationwide opportunities are welcome to attend!",
    // accepts visa holders
    "Must be a US Citizen, permanent resident or be an MS student with work authorization (F1 Visa on CPT accepted only for masters-level students).",
    "US citizenship or a valid work authorization is required.",
    // sponsorship offered, or unrelated uses of "sponsor"
    "We do offer visa sponsorship for this role.",
    "Visa sponsorship is available for this position.",
    "Demonstrated delivery against external milestones with industrial partners or sponsored programs",
    "You will work with an executive sponsor to define the roadmap.",
    // application-form questions
    "Will you now or in the future require sponsorship for employment visa status?",
    // visa holders welcome, or "not considered" about something else
    "We sponsor and take over sponsorship of employment visas for this role.",
    "Allstate generally does not sponsor individuals for employment-based visas for this position.",
    "Candidates on F-1 OPT, CPT or H-1B visas will be considered for this role.",
    "We welcome H-1B transfers; applicants requiring sponsorship will be considered.",
    "Applicants who do not meet the minimum qualifications will not be considered.",
    "H-1B holders may not be considered for certain government programs.",
    "You must currently possess valid and unrestricted U.S. work authorization to be considered for this role.",
  ]) assert.deepEqual(flagsOf(s), [], s);
});

test("citizenship and clearance bar any non-citizen; a U.S.-person rule anyone who is not one; no sponsorship those who need it", () => {
  const { standingOf } = require("../lib/eligibility.cjs");
  const f1 = standingOf({ citizenshipCountry: "India", requiresSponsorship: "Yes", currentVisaStatus: "F-1 OPT" });
  const gc = standingOf({ citizenshipCountry: "India", requiresSponsorship: "No", currentVisaStatus: "Green card" });
  const us = standingOf({ citizenshipCountry: "United States" });
  assert.equal(blockedReason(["us_person"], f1), "Requires U.S. person status (ITAR / export control)");
  assert.equal(blockedReason(["clearance"], f1), "Requires a security clearance");
  assert.equal(blockedReason(["us_person"], gc), null);
  assert.equal(blockedReason(["clearance"], gc), "Requires a security clearance");
  assert.equal(blockedReason(["citizen"], gc), "Requires US citizenship");
  assert.equal(blockedReason(["no_sponsorship"], gc), null);
  for (const f of ["citizen", "clearance", "us_person", "no_sponsorship"]) assert.equal(blockedReason([f], us), null, f);
  // Not a U.S. citizen and needs no sponsorship, without a status: still barred from a clearance.
  assert.equal(blockedReason(["clearance"], standingOf({ citizenshipCountry: "Canada", requiresSponsorship: "No" })), "Requires a security clearance");
});

test("only users who need sponsorship are affected (older callers pass a boolean)", () => {
  assert.equal(blockedReason(["citizen"], true), "Requires US citizenship");
  assert.equal(blockedReason(["no_sponsorship", "clearance"], true), "Requires a security clearance");
  assert.equal(blockedReason(["citizen"], false), null);
  assert.equal(blockedReason([], true), null);
  assert.equal(needsSponsorship({ requiresSponsorship: "Yes" }), true);
  assert.equal(needsSponsorship({ requiresSponsorship: "No" }), false);
  assert.equal(needsSponsorship({}), false);
});

test("clearance stated as a bare requirement line or 'on day one' is caught", () => {
  for (const s of [
    "TS/SCI clearance on day one",
    "Active TS/SCI with CI polygraph",
    "Secret clearance at time of hire",
    "Must have TS/SCI",
    "Top Secret clearance required prior to start",
  ]) assert.deepEqual(flagsOf(s), ["clearance"], s);
  for (const s of [
    "Ability to obtain a TS/SCI clearance",
    "TS/SCI clearance preferred",
    "Candidates must be eligible to obtain a Secret clearance",
  ]) assert.deepEqual(flagsOf(s), [], s);
});

test("a citizenship tag in a title is a requirement", () => {
  assert.deepEqual(flagsOf("Software Engineer - Reliability (US Citizen)"), ["citizen"]);
  assert.deepEqual(flagsOf("Systems Administrator (U.S. Citizenship Required)"), ["citizen"]);
  assert.deepEqual(flagsOf("Software Engineer (US)"), []);
});

test("export rules naming the only citizenships allowed are a bar (Rocket Lab ITAR)", () => {
  assert.deepEqual(flagsOf("Under these Regulations, you may be ineligible for this role if you do not hold citizenship of Australia, Japan, New Zealand, Switzerland, the European Union, or a country that is part of NATO, or if you hold ineligible dual citizenship or nationality."), ["citizen"]);
  assert.deepEqual(flagsOf("We welcome applicants regardless of citizenship of any country."), []);
});

test("clearance: 'Security Clearance: Active U.S. TS/SCI' and a '(TS/SCI)' title tag (Okta)", () => {
  const { eligibilityOf } = require("../lib/eligibility.cjs");
  assert.deepEqual(eligibilityOf("Security Clearance: Active U.S. TS/SCI clearance with Full Scope Poly").flags, ["clearance"]);
  assert.deepEqual(eligibilityOf("Senior Software Engineer (TS/SCI). We build identity products.").flags, ["clearance"]);
  assert.deepEqual(eligibilityOf("Software Engineer (Remote). TS/SCI clearance is a plus.").flags, []);
});

test("form questions: a required US-citizen confirmation or a US-person-only pick rules a visa holder out (General Matter)", () => {
  const { formEligibility } = require("../lib/eligibility.cjs");
  const sel = (label, opts, required = true) => ({ label, required, fields: [{ type: "multi_value_single_select", values: opts.map((label) => ({ label })) }] });
  assert.deepStrictEqual(formEligibility([sel("This job requires a US Q security clearance—a minimum requirement of which is to be a US Citizen. Can you confirm that you are currently a US Citizen? ", ["Yes, I am currently a US Citizen", "No, I am not a US Citizen"])]), ["citizen"]);
  assert.deepStrictEqual(formEligibility([sel("This job requires access to export-controlled information… Please confirm whether you are a (1) US Citizen, (2) Lawful Permanent Resident, or (3) Qualifying Asylee.", ["US Citizen", "Lawful Permanent Resident", "Qualifying Asylee"])]), ["citizen"]);
  // A list with a true answer for a visa holder, or an optional question, does not.
  assert.deepStrictEqual(formEligibility([sel("What is your citizenship status?", ["US Citizen", "Non-US Citizen"])]), []);
  assert.deepStrictEqual(formEligibility([sel("Citizenship", ["U.S. Citizen", "Permanent Resident", "Other (please explain)"])]), []);
  assert.deepStrictEqual(formEligibility([sel("Please confirm", ["US Citizen", "Lawful Permanent Resident", "Qualifying Asylee"], false)]), []);
  assert.deepStrictEqual(formEligibility([sel("Are you legally authorized to work in the United States?", ["Yes", "No"])]), []);
});

test("a badge required in the title is a clearance (Element 84, 2026-11-19)", () => {
  assert.deepEqual(require("../lib/eligibility.cjs").eligibilityOf("Senior DevOps Engineer, Cloud & HPC (NOAA badge required). Build things.").flags, ["clearance"]);
});

test("citizen, green card or protected person, and U.S. Person rules, are a bar (Momentus, Anduril, 2026-12-01)", () => {
  for (const s of [
    "U.S. citizenship, U.S. legal permanent resident status, or protected person status under 8 U.S.C. § 1324b(a)(3) is required.&nbsp;",
    "U.S. citizenship, U.S. legal permanent resident status, or protected person status under 8 U.S.C. Â§ 1324b(a)(3) is required.",
    "Must be a U.S. Person due to required access to U.S. export controlled information or facilities",
    "Must be a U.S. Person due to required access to U.S. export-controlled information or facilities; U.S. clearance eligibility may be required depending on program.",
    "U.S. Person status is required as this position needs to access export controlled data.",
    "US Person status (citizenship or lawful permanent residency) required for ITAR and export controlled work",
    "U.S. person status, as required for access to CUI and export-controlled data (ITAR/EAR).",
    "US Citizen and/or Permanent Resident (future security clearance may be required)",
    "US citizen or lawful permanent resident of the US",
    "US Person status, since this role requires access to export-controlled data.",
    "Are a US person.",
    "To conform to export regulations you must be a U.S. citizen, lawful permanent resident of the U.S., protected individual as defined by 8 U.S.C. 1324b(a)(3), or eligible to obtain the required authorizations from the U.S. Department of State.",
  ]) assert.deepEqual(flagsOf(s), ["us_person"], s);
  assert.deepEqual(flagsOf("U.S. citizenship required; eligibility for security clearance preferred."), ["citizen"]);
  // An export licence is no way in (2026-12-07: SpaceX's 3,373 postings, "or be eligible to obtain the required
  // authorizations from the U.S. Department of State").
  for (const s of [
    "To conform to US Government export regulations, applicant must be a (i) US citizen or national, (ii) US lawful, permanent resident (aka green card holder), (iii) Refugee under 8 U.S.C. § 1157, or (iv) Asylee under 8 U.S.C. § 1158, or be eligible to obtain the required authorizations from the U.S. Department of State.",
    "The person hired for this role must therefore either be a “U.S. person” as defined by 22 C.F.R. § 120.15 or otherwise eligible for a federally issued export control license.",
    "Must be a U.S. person or able to obtain an export authorization.",
    "All applicants must be U.S. Persons within the meaning of the ITAR and EAR, or eligible to obtain all required authorizations from the U.S. Department of State.",
  ]) assert.deepEqual(flagsOf(s), ["us_person"], s);
  for (const s of [
    "A U.S. citizen; A permanent resident who does not work for a foreign company, a foreign government, or a foreign governmental agency/organization; A political asylee; A part of the US government",
    "US citizenship or lawful permanent residence status is required for tenure.",
    "Being a U.S. person is not required.",
    "U.S. Person status may be required for certain roles.",
    "Please consult an advisor if you are unsure whether you are a “US Person.”",
    "We do not discriminate on citizenship, permanent resident status, or protected person status.",
  ]) assert.deepEqual(flagsOf(s), [], s);
});

test("form questions: DACA among the US statuses still leaves no answer for a visa holder (Momentus)", () => {
  const { formEligibility } = require("../lib/eligibility.cjs");
  const q = (opts) => [{ label: "ITAR Requirements ", required: true, fields: [{ values: opts.map((label) => ({ label })) }] }];
  const list = ["U.S Citizen or national of the United States", "U.S lawful permanent resident", "Refugee under 8 U.S.C 1157", "Asylee under 8 U.S.C 1158", "Authorized to work in the U.S under the Deferred Action for Childhood Arrivals (DACA) program"];
  assert.deepEqual(formEligibility(q(list)), ["citizen"]);
  assert.deepEqual(formEligibility(q([...list, "None of the above"])), []);
});

test("a clearance held now with SCI or upgrade eligibility on top is still a clearance (Onebrief, 2026-12-14)", () => {
  for (const s of [
    " - Top Secret clearance with SCI eligibility. ",
    "- Active Top Secret clearance with SCI eligibility.",
    "Required: Top Secret clearance with eligibility for SCI",
    "Required: Secret clearance with eligibility for TS upgrade",
    "- You hold a current Top Secret clearance with eligibility for SCI and have the ability to access DOD facilities and installations.",
    "- Current Top Secret clearance with eligibility for SCI, ability to access DoD facilities, and readiness to travel.",
    "- You hold a current Secret clearance with eligibility for upgrade to Top Secret and have the ability to access DOD facilities.",
    "An active Top Secret clearance is required, with the ability to obtain SCI eligibility.",
    "- Active Top Secret clearance, with the ability to obtain SCI eligibility.",
    "- Active Secret security clearance.",
  ]) assert.deepEqual(flagsOf(s), ["clearance"], s);
  for (const s of [
    "- Ability to obtain a SECRET clearance",
    "Ability to obtain a TS clearance with SCI eligibility.",
    "Candidates must be eligible for a Top Secret clearance.",
    "Current Top Secret clearance with SCI eligibility is a plus.",
    "An active Secret clearance is preferred.",
    "We support customers who hold a current Top Secret clearance.",
    "Current TS/SCI clearance, or willingness to acquire one.",
    "Active TS/SCI clearance, or ability to be fast-tracked for one",
  ]) assert.deepEqual(flagsOf(s), [], s);
  assert.deepEqual(flagsOf("Active TS/SCI clearance; willingness to take a polygraph exam"), ["clearance"]);
});

test("GRVTY: 'not be eligible for consideration' is a refusal, and TS/SCI with a polygraph is a clearance (2026-12-14)", () => {
  for (const s of [
    "This position requires an active U.S. Government security clearance, applicants who do not currently hold the required clearance will not be eligible for consideration.",
    "Active TS/SCI with Polygraph Clearance",
    "GRVTY is seeking a Web Developer with a TS/SCI + Poly clearance (applicable to this customer) to join one of our top projects in McLean, VA.",
  ]) assert.deepEqual(flagsOf(s), ["clearance"], s);
  for (const s of [
    "Ability to obtain a TS/SCI with polygraph.",
    "TS/SCI with Polygraph is a plus.",
    "Candidates must be eligible for a Top Secret clearance.",
  ]) assert.deepEqual(flagsOf(s), [], s);
});
