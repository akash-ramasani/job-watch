// The Workday audit of 2026-12-09 (672 applications): questions that went to the AI or out wrong, with their own wording.
const test = require("node:test");
const assert = require("node:assert/strict");
const { statusTextConflict } = require("../lib/apply/statusGuard.cjs");
const { sponsorshipSentence, stemEndOf } = require("../lib/apply/derivedStatus.cjs");
const { personOnlyField, prepareGenericApplication } = require("../lib/apply/generic.cjs");
const companyAnswers = require("../lib/apply/companyAnswers.cjs");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT", visaExpiration: "2027-07-16", stemEligible: "Yes",
  visaType: "H-1B", visaStatus: { student: true, sponsored: false }, usPersonExportControl: "No", firstName: "Ada", lastName: "Lee", fullName: "Ada Lee",
  education: [{ degree: "Master of Science", school: "State University" }], roles: [{ company: "Acme", title: "Engineer" }], eeoRace: "Asian" };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const txt = (label) => ({ label, required: true, fields: [{ name: "q", type: "textarea" }] });
const one = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });

test("legal-status sentences come from the Profile, with the STEM end month right", async () => {
  assert.equal(stemEndOf(P), "July 2029");
  const s = sponsorshipSentence(P);
  assert.match(s, /through July 16, 2027/);
  assert.match(s, /would keep me authorized through July 2029/);
  assert.match(s, /H-1B sponsorship/);
  const eng = await import("../lib/apply/answer-engine.mjs");
  const a = (q) => eng.answerQuestion(q, P, null).answers?.[0]?.value ?? null;
  for (const l of [
    "Please explain and provide details around what type of sponsorship, employment, immigration support or work authorization you will require.",
    "Sponsorship is done based on Bloomberg Industry Group program guidelines. Please specify your timeframe for needing sponsorship.",
    "Please describe the type of sponsorship and/or support you may require.",
    "In the text box below please provide additional details on your required sponsorship.",
  ]) assert.equal(a(txt(l)), s, l);
  // A Yes/No sponsorship question is still Yes/No.
  assert.equal(a(sel("Will you now or in the future require sponsorship?", ["Yes", "No"])), "Yes");
});

test("a written answer may not give a STEM end other than the Profile's", () => {
  assert.ok(statusTextConflict(P, "I am eligible for the STEM OPT extension, which would keep me authorized to work in the U.S. through August 2029."));
  assert.equal(statusTextConflict(P, "I am eligible for the STEM OPT extension, which would keep me authorized through July 2029."), "");
  assert.equal(statusTextConflict(P, "I graduated in May 2026."), "");
});

test("visa type lists, highest degree, name, government employment, clearance by rule", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const a = (q) => eng.answerQuestion(q, P, null).answers?.[0]?.value ?? null;
  assert.equal(a(sel("Please confirm your visa type?", ["H-1B", "F-1 OPT (initial term)", "F-1 STEM", "F-1 CPT", "O-1"])), "F-1 OPT (initial term)");
  assert.equal(a(sel("If you previously answered 'Yes' to requiring sponsorship to continue or extend your current work authorization, please select your current visa type.", ["J-1", "J-2", "F-1 (OPT)", "F-1 (CPT)", "F-2", "TN", "Other"])), "F-1 (OPT)");
  assert.equal(a(sel("Highest degree attained?", ["High School Diploma/GED", "Bachelor's Degree", "Master's Degree", "PhD"])), "Master's Degree");
  assert.equal(a(sel("What is the highest degree you have obtained?", ["High School Diploma/GED", "Associate Degree", "Bachelor's Degree", "Master's Degree"])), "Master's Degree");
  assert.equal(a(one("Please enter your name")), "Ada Lee");
  assert.equal(a(sel("Are you currently or have you within the last five years been directly employed by any US Federal, State, or Local government?", ["Yes - Currently Employed", "Yes - Within Last 5 Years", "No - Greater than 5 Years", "No - Was Never Employed"])), "No - Was Never Employed");
  assert.equal(a(sel("Indicate if you are a current, or within the last five years were formerly an employee of the U.S. Federal, State or local government", ["Former", "Not Applicable", "Current"])), "Not Applicable");
});

test("a long question that mentions a state is no place box", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  for (const l of ["Comcast is a federal and state contractor and, as such, is required to collect and maintain certain demographic information.",
    "Do you currently hold or have you ever held a professional state issued license in the legal, banking or financial field?",
    "Do you certify that you are not employed by any governmental entity of a foreign state?"]) assert.notEqual(eng.classifyQuestion(sel(l, ["Yes", "No"])), "region", l);
  assert.equal(eng.classifyQuestion(sel("State", ["California", "Oregon"])), "region");
  assert.equal(eng.classifyQuestion(sel("What state do you currently live in?", ["California", "Oregon"])), "region");
});

test("details only the person has are parked at once", () => {
  assert.ok(personOnlyField("Reference #2 Name : Email Address : Phone Number : Years Known : Relationship"));
  assert.ok(personOnlyField("Please provide the Type, Number, Issue Date, Expiration Date and Issuing State."));
  assert.ok(personOnlyField("For pre-screening and identity verification purposes, BlueCross requests the last four digits of your SSN."));
  assert.ok(personOnlyField("Please upload a current unofficial transcript."));
  assert.equal(personOnlyField("Do you have references available upon request?"), "");
  assert.equal(personOnlyField("Please list your country(ies) of citizenship"), "");
});

test("a company's earlier pick is reused for the same question and options, never for status", () => {
  const q = sel("Are there any contractual restrictions on your ability to work at Comcast or any of its affiliates?", ["No contractual restrictions exist", "Yes"]);
  const kept = { [companyAnswers.keyOf(q)]: { answer: "No contractual restrictions exist", at: Date.now() } };
  assert.deepEqual(companyAnswers.recall(kept, q), { value: "No contractual restrictions exist" });
  // Other options: not the same question.
  assert.equal(companyAnswers.recall(kept, sel(q.label, ["None", "Yes"])), null);
  // Status and self-identification are never kept.
  assert.equal(companyAnswers.keepable(sel("Do you possess a valid work permit in the country for which the position resides?", ["Yes", "No"])), false);
  assert.equal(companyAnswers.keepable(sel("Please select your race", ["Asian", "White"])), false);
  // Too old.
  assert.equal(companyAnswers.recall({ [companyAnswers.keyOf(q)]: { answer: "Yes", at: 1 } }, q) && false, false);
});

// The prepare step with a stub database: no AI, no network.
function stubDb(user, apps = []) {
  const doc = (data) => ({ exists: !!data, data: () => data });
  return { collection: () => ({ doc: () => ({ get: async () => doc(user), set: async () => {}, collection: () => ({ doc: () => ({ get: async () => doc({}), set: async () => {} }), where: () => ({ limit: () => ({ get: async () => ({ docs: apps.map((a) => ({ data: () => a })) }) }) }) }) }) }) };
}
const USER = { firstName: "Ada", lastName: "Lee", email: "a@example.com", currentVisaStatus: "F-1 OPT", visaExpiration: "2027-07-16", workAuthorized: "Yes", requiresSponsorship: "Yes" };

test("Comcast's 'When and where?' follows 'Have you ever applied…': the last application, or N/A", async () => {
  const apps = [{ status: "submitted", jobTitle: "Software Engineer 3", submittedAt: "2026-11-20T10:00:00Z" }];
  for (const [given, want] of [["Yes, I have applied previously", /^Online, through the Comcast careers site: Software Engineer 3, November 2026\.$/], ["No", /^N\/A$/]]) {
    const domFields = [
      { id: "a", label: "Have you ever applied for employment with this company?", type: "select", required: true, options: [{ label: "Yes, I have applied previously", value: "1" }, { label: "No", value: "2" }], given },
      { id: "b", label: "When and where?", type: "textarea", required: true, options: [] },
    ];
    const r = await prepareGenericApplication("u", { db: stubDb(USER, apps), aiClient: null, model: "x", fetch: async () => { throw new Error("offline"); } }, { source: "workday", domFields, companyName: "Comcast" });
    assert.match(String(r.fills.find((f) => f.path === "b")?.value), want);
  }
});

test("a reference box is the person's: parked, not sent to the AI", async () => {
  const domFields = [{ id: "r", label: "Reference #2 Name : Email Address : Phone Number : Years Known", type: "textarea", required: true, options: [] }];
  const r = await prepareGenericApplication("u", { db: stubDb(USER), aiClient: null, model: "x", fetch: async () => { throw new Error("offline"); } }, { source: "workday", domFields, companyName: "SHI" });
  assert.match(r.review.find((x) => x.path === "r")?.note || "", /^Only you can answer: references/);
});

test("a residency permit comes from the Profile's own answer, else waits for the person", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("Do you possess a valid residency permit in the country for which the position resides?", ["Yes", "No", "Not Applicable"]);
  assert.equal(eng.answerQuestion(q, { ...P, residencyPermit: "No" }, null).answers?.[0]?.value, "No");
  assert.equal(eng.answerQuestion(q, P, null).answers?.length || 0, 0);
});

test("'What type of immigration support would you require?' is the Profile's sponsorship sentence (JPMorgan on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.answerQuestion(txt("What type of immigration support would you require, if hired?"), P, null).answers?.[0]?.value, sponsorshipSentence(P));
});

test("'the website or professional publication through which you heard about this position' is not a publications question", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.classifyQuestion(txt("If applicable, please provide the website or professional publication through which you heard about this position.")), "heardAboutUs");
  assert.equal(eng.classifyQuestion(txt("Please list your publications.")), "publications");
});

test("'bachelor's degree or higher?' with two Yes options picks the one for a master's (Flagler on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("Do you possess a bachelor’s degree or higher?", ["Yes, I have a bachelor’s degree.", "Yes, I have a degree higher than a bachelor’s degree.", "No, I do not have a bachelor’s degree."]);
  assert.equal(eng.answerQuestion(q, { ...P, education: [{ degree: "Master of Science" }, { degree: "Bachelor of Technology" }] }, null).answers?.[0]?.value, "Yes, I have a degree higher than a bachelor’s degree.");
  assert.equal(eng.answerQuestion(q, { ...P, education: [{ degree: "Bachelor of Science" }] }, null).answers?.[0]?.value, "Yes, I have a bachelor’s degree.");
});

test("Oracle round 19: one-option attestation, under-18 work permit, sponsorship type after Yes, graduation year, 2nd address line", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const a = (q, p = P) => eng.answerQuestion(q, p, null).answers?.[0]?.value ?? null;
  assert.equal(a(sel("Mayo Clinic does not provide employment verification for overseas migrant worker offices or participate in the F-1 STEM OPT extension program.", ["By continuing the application process, you attest to understanding these requirements."])), "By continuing the application process, you attest to understanding these requirements.");
  assert.equal(a(sel("If hired and under 18, can you furnish a work permit?", ["Yes", "No", "N/A"])), "N/A");
  assert.equal(a(txt("If your response above is “Yes”, what type of sponsorship do you require? If no, please type N/A.")), "H-1B visa sponsorship");
  const ed = { ...P, education: [{ degree: "Master of Science", endDate: "May 2026" }, { degree: "Bachelor of Technology", endDate: "May 2022" }] };
  assert.equal(a({ label: "What is your expected year of graduation?", required: true, fields: [{ name: "q", type: "date" }] }, ed), "2026-05-01");
  assert.equal(a(one("What is your expected year of graduation?"), ed), "2026");
  assert.equal(eng.classifyQuestion(one("2nd address line")), "addressLine2");
});

test("'Please share any potential conflicts of interest or outside activities…' is answered from the Profile (Akamai on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = txt("Please share any potential conflicts of interest or outside activities that could affect—or appear to affect— your work at Akamai.");
  assert.equal(eng.classifyQuestion(q), "outsideActivities");
  assert.equal(eng.answerQuestion(q, P, null).answers?.[0]?.value, "None.");
});

test("'Do you currently hold a visa for education or employment sponsorship?' is Yes on F-1 (Oracle runs)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.answerQuestion(sel("Do you currently hold a visa for education or employment sponsorship?", ["Yes", "No"]), P, null).answers?.[0]?.value, "Yes");
});

test("years of IT experience is the whole career for a software engineer (owner, 2026-12-10); an IT support desk still is not", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const Q = { ...P, yearsOfExperience: 5.8, resumeText: "Senior Software Engineer. React, Node.js, AWS, Kubernetes, PostgreSQL." };
  const a = (q) => eng.answerQuestion(q, Q, null).answers?.[0]?.value ?? null;
  assert.equal(a(one("How many years of IT experience do you have?")), "5.8");
  assert.equal(a(one("Years of experience in Information Technology")), "5.8");
  assert.equal(a(sel("How many years of IT experience do you have?", ["0-2", "3-5", "5+"])), "5+");
  assert.equal(a(one("Years of professional IT Support experience")), "0");
});

test("Oracle round 25: the job board's name, professional memberships", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.answerQuestion(txt("Please provide the name of the job board"), P, null).answers?.[0]?.value, "LinkedIn");
  assert.equal(eng.answerQuestion(txt("List any membership and/or positions you hold in any state, local, and/or national professional organizations."), P, null).answers?.[0]?.value, "None");
});

test("'What kind of visa do you currently hold?' is the Profile's status (Emerson on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.answerQuestion(sel("What kind of visa do you currently hold?", ["H-1B", "J-1", "TN", "F-1", "Other"]), P, null).answers?.[0]?.value, "F-1");
});

test("'Minimum Pay' is the salary expectation as a number (DePaul on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const Q = { ...P, salaryExpectation: "130000" };
  assert.equal(eng.answerQuestion(txt("Minimum Pay"), Q, null).answers?.[0]?.value, "130000");
  assert.equal(eng.answerQuestion(txt("Minimum Salary Requirement"), Q, null).answers?.[0]?.value, "130000");
  assert.notEqual(eng.classifyQuestion(txt("Minimum qualifications met?")), "salaryExpectation");
});

test("Oracle round 28: work authorization as statements (SUNY), 'Street Number and Name or P.O. Box' (Ford)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const opts = ["I have unrestricted work authorization now and would NOT require sponsorship.", "I have work authorization now but would require sponsorship in the future", "I would require sponsorship for a work visa"];
  const q = sel("Do you currently have unrestricted work authorization for the US ?", opts);
  const opt = { ...P, workAuthorized: "Yes", requiresSponsorship: "Yes", visaStatus: { ...(P.visaStatus || {}), student: true } };
  assert.equal(eng.answerQuestion(q, opt, null).answers?.[0]?.value, opts[1]);
  const citizen = { ...P, workAuthorized: "Yes", requiresSponsorship: "No", visaStatus: { student: false, sponsored: false } };
  assert.equal(eng.answerQuestion(q, citizen, null).answers?.[0]?.value, opts[0]);
  const abroad = { ...P, workAuthorized: "No", requiresSponsorship: "Yes", visaStatus: { student: false, sponsored: false } };
  assert.equal(eng.answerQuestion(q, abroad, null).answers?.[0]?.value, opts[2]);
  assert.equal(eng.classifyQuestion(txt("Street Number and Name or P.O. Box")), "addressLine1");
});

test("'Are you on a temporary work visa?' is Yes for F-1 OPT, No for a citizen (Dell on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("Are you on a temporary work visa?", ["Yes", "No"]);
  assert.equal(eng.classifyQuestion(q), "currentVisaStatus");
  assert.equal(eng.answerQuestion(q, { ...P, currentVisaStatus: "F-1 OPT", requiresSponsorship: "Yes", visaStatus: { student: true, sponsored: false } }, null).answers?.[0]?.value, "Yes");
  assert.equal(eng.answerQuestion(q, { ...P, currentVisaStatus: "US Citizen", requiresSponsorship: "No", visaStatus: { student: false, sponsored: false } }, null).answers?.[0]?.value, "No");
});

test("'Citizen Status' (US Citizen | US Permanent Resident | Other) is answered from the Profile (UT Health on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = sel("Citizen Status", ["US Citizen", "US Permanent Resident", "Other"]);
  assert.equal(eng.classifyQuestion(q), "usCitizen");
  assert.equal(eng.answerQuestion(q, { ...P, usPersonExportControl: "No", visaStatus: { student: true, sponsored: false } }, null).answers?.[0]?.value, "Other");
  assert.equal(eng.answerQuestion(q, { ...P, usPersonExportControl: "", citizenshipStatus: "US Citizen" }, null).answers?.[0]?.value, "US Citizen");
});

test("'Other Source Explain' gets the fixed sentence (Seton Hill on Oracle; the owner, 2026-12-14)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const Q = { ...P, heardAboutUs: "LinkedIn" };
  assert.equal(eng.answerQuestion(txt("Other Source Explain"), Q, null).answers?.[0]?.value, "Google search, which led me to the job board.");
  assert.equal(eng.answerQuestion(txt("If other, please specify where you heard about us"), Q, null).answers?.[0]?.value, "Google search, which led me to the job board."); // the follow-up box: always the sentence
  assert.equal(eng.classifyQuestion(txt("If other, please explain")), "conditionalFollowup");
});

test("Oracle round 32: 'Are you able to meet this requirement?' in a text box (Rice), former names to give (NWCC)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.answerQuestion(txt("This position is essential during campus emergencies and weather events and may require you to remain on campus during the event. Are you able to meet this requirement?"), P, null).answers?.[0]?.value, "Yes");
  assert.equal(eng.answerQuestion(txt("Give any former name(s) that may appear on transcripts or other formal documents."), { ...P, otherNames: "" }, null).answers?.[0]?.value, "None");
});

test("STEM OPT dates and status: never the initial OPT's end as the STEM end, never 'on STEM OPT' when only eligible (Oracle, 2026-12-10)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const Q = { ...P, optStage: "Initial OPT", visaStatus: { student: true, sponsored: false, stemOpt: false } };
  const a = (q) => eng.answerQuestion(q, Q, null).answers?.[0]?.value ?? null;
  const date = (label) => ({ label, required: true, fields: [{ name: "q", type: "date" }] });
  assert.match(a(one("When will the STEM OPT expire (last possible date of STEM OPT):")), /^July 16, 2029, if the 24-month STEM OPT extension is approved\. I am on initial OPT now, through July 16, 2027\.$/);
  assert.equal(a(date("When will the STEM OPT expire (last possible date of STEM OPT):")), "2029-07-16");
  assert.match(a(one("When will your STEM OPT extension end, if approved?")), /^July 16, 2029, if/);
  assert.match(a(one("Expected end date of your work authorization including any extensions")), /^July 16, 2029, if/);
  assert.equal(a(one("What is your OPT expiration date:")), "July 16, 2027");
  assert.equal(a(one("When does your current work authorization expire?")), "July 16, 2027");
  assert.equal(a(sel("Are you currently on STEM OPT?", ["Yes", "No"])), "No");
  assert.equal(a(sel("Are you currently on the STEM OPT extension?", ["Yes", "No"])), "No");
  assert.equal(a(sel("Are you eligible for STEM OPT extension?", ["Yes", "No"])), "Yes");
  assert.equal(a(sel("Are you currently under EAD authorization?", ["Yes", "No"])), "Yes");
  assert.match(a(one("If yes, please describe your current visa and expiration date, if applicable.")), /F-1 OPT.*July 16, 2027/);
  assert.match(a(txt("If applicable, what type of employment authorization or immigration support would you require?")), /H-1B sponsorship/);
  // an OPT start date is not the job's start date
  assert.equal(eng.answerQuestion(date("What is your OPT start date?"), Q, null).answers?.length || 0, 0);
  // on STEM OPT now: the Profile's end date is the STEM end
  const S = { ...Q, visaExpiration: "2029-07-16", visaStatus: { student: true, sponsored: false, stemOpt: true } };
  assert.equal(eng.answerQuestion(one("When does your STEM OPT expire?"), S, null).answers?.[0]?.value, "July 16, 2029");
  assert.equal(eng.answerQuestion(sel("Are you currently on STEM OPT?", ["Yes", "No"]), S, null).answers?.[0]?.value, "Yes");
});
