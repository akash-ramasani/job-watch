// Nightly audit 2026-12-18: answers that went out wrong in the last 24 hours, each with the real question.
const test = require("node:test");
const assert = require("node:assert/strict");

const ROLES = [
  { title: "Senior Software Engineer", company: "Runn Technologies", startDate: "2026-06", endDate: "", description: "Fastify API, Temporal worker, GitHub Actions, Docker" },
  { title: "Senior Software Engineer", company: "Compass Group", startDate: "2024-08", endDate: "2026-05", description: "DB2 to PostgreSQL migration; owned production support, resolving critical incidents" },
  { title: "Software Development Engineer II", company: "Oracle", startDate: "2022-05", endDate: "2024-07", description: "Docker, Kubernetes, Terraform and Jenkins" },
  { title: "Software Development Engineer I", company: "Indian Council of Agricultural Research", startDate: "2021-01", endDate: "2022-05", description: "a reporting platform, optimized SQL and ETL pipelines" },
];
const P = { firstName: "Akash", lastName: "Ramasani", fullName: "Akash Ramasani", city: "San Francisco", region: "CA", country: "United States", currentCompany: "Runn Technologies",
  citizenshipCountry: "India", requiresSponsorship: "Yes", workAuthorized: "Yes", visaType: "H-1B", visaExpiration: "2027-07-16", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT", stemEligible: "Yes",
  yearsOfExperience: 5.8, willingToRelocate: "Yes", willingToWorkHybrid: "Yes", usPersonExportControl: "No", visaStatus: { student: true, stemOpt: false, type: "F-1 OPT" }, todayISO: "2026-12-17", availability: "2 weeks",
  resumeText: `${ROLES.map((r) => `${r.title} ${r.company} ${r.description}`).join(" ")} TypeScript Python SQL PostgreSQL Java reporting data AWS`, roles: ROLES };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const txt = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });
const yn = (label) => sel(label, ["Yes", "No"]);
const eng = () => import("../lib/apply/answer-engine.mjs");
const val = async (q, p = P, ctx = {}) => ((await eng()).answerQuestion(q, p, null, ctx).answers || []).map((a) => a.value)[0];

// LiveView Technologies: the question after "How did you hear" got "Google search, which led me to the job board."
test("a relatives question after 'how did you hear' is not its detail", async () => {
  const { mapForm } = await eng();
  const rel = txt("Are you related to or do you have a close personal relationship with any current employees of LVT?  If yes, please specify name and relationship");
  const form = (second) => mapForm([sel("How did you hear about this opportunity?", ["Job Board", "Employee referral"]), second], P, null).answers[1].answers[0]?.value;
  assert.equal(form(rel), "None");
  assert.match(form(txt("Please share additional detail for the option you selected above")), /Google search/);
});

// GEICO (three times): "I have not read the above information".
test("a notice with 'I have read' and 'I have not read' was read", async () => {
  const label = "Any offer of employment made by GEICO Companies (the Companies) is contingent upon the outcome of a consumer report about your criminal history, your credit history, as well as your education, previous employment information, professional licenses, credentials and OFAC.";
  assert.equal(await val(sel(label, ["I have not read the above information", "I have read the above information"])), "I have read the above information");
  assert.equal(await val(yn("Have you ever been convicted of a felony?")), "No");
});

// UT Health San Antonio on Oracle: "N/A" beside Yes to needing sponsorship.
test("'If yes, list your current/future sponsorship requirements' gets the Profile's sentence, N/A after No", async () => {
  const q = txt("If yes, list your current/future sponsorship requirements and any applicable expiration dates.");
  assert.match(await val(q), /F-1 OPT.*July 16, 2027.*H-1B/);
  assert.equal(await val(q, P, { prev: { key: "requiresSponsorship", answers: [{ value: "No" }] } }), "N/A");
  assert.equal(await val(q, { ...P, requiresSponsorship: "No" }), "N/A");
});

// Hudson River Trading: the applicant's own name as the friend who referred them.
test("the friend or family member who told you is N/A", async () => {
  assert.equal(await val(txt("If you heard about us from a friend or family member at HRT, please enter their full name below.")), "N/A");
  assert.equal(await val(txt("Please enter your full name")), "Akash Ramasani");
});

// Geotab: "San Francisco" for city and country, and a Thursday the AI chose for the start date.
test("city and country together; the date to onboard is the start date", async () => {
  assert.equal(await val(txt("City & Country in which you are currently located")), "San Francisco, United States");
  assert.equal(await val(txt("What date would you be available to onboard with Geotab?")), "January 4, 2027");
});

// Lantern: No to its location, 5 years of data engineering, 5 years of HL7 / FHIR.
test("Lantern: location requirements Yes, years in the named position, none of the health data standards", async () => {
  const years = ["0", "1", "2", "3", "4", "5", "6", "7+"];
  assert.equal(await val(yn("Are you comfortable with the location requirements for this role?")), "Yes");
  assert.equal(await val(sel("How many years of hands-on coding experience do you have, in a Data Engineering position, using Python?", years)), "1");
  assert.equal(await val(sel("OPTIONAL: If you've worked in Healthcare / HealthTech and you have specific experience with the Healthcare Data Standards (EDI / HIE - X12, 83x, 27x, HL7, and/or FHIR), please indicate how many years experience:", years)), "0");
  assert.equal(await val(sel("How many years of software engineering experience do you have?", years)), "5");
});

// StubHub and Lumin Digital: No to SQL, reports and Terraform that are on the resume.
test("a tool on the resume is that experience, whatever words surround it", async () => {
  assert.equal(await val(yn("Have you personally written SQL that joins multiple datasets, aggregates the results, and checks that the joins didn’t inflate counts or amounts?")), "Yes");
  assert.equal(await val(yn("Have you built or maintained a recurring report, data model, or pipeline that other people depended on?")), "Yes");
  assert.equal(await val(yn("Do you have hands-on experience implementing infrastructure-as-code using Terraform or similar technologies?")), "Yes");
  assert.equal(await val(yn("Do you have hands-on experience implementing infrastructure-as-code using Pulumi or similar technologies?")), "No");
  assert.equal(await val(yn("Have you personally written Rust that runs in production?")), "No");
});

// Black Duck: Yes to 3 years of application support beside a cover letter that said not yet.
test("application support years come from support work", async () => {
  assert.equal(await val(yn("Do you have minimum 3 years of technical Application support experience?")), "No");
  assert.equal(await val(yn("Do you have minimum 1 year of technical Application support experience?")), "Yes");
});

// Black Duck's form: "this position requires U.S. citizenship"; its posting does not say so, and it was applied to.
test("a form that says the position requires U.S. citizenship rules out a visa holder", () => {
  const { formEligibility } = require("../lib/eligibility.cjs");
  assert.deepEqual(formEligibility([yn("Due to specific client and contractual requirements, this position requires U.S. citizenship. Can you confirm that you meet this requirement?")]), ["citizen"]);
  assert.deepEqual(formEligibility([yn("Do you hold U.S. citizenship?")]), []);
});

// Cape: held four times on the one true option.
test("'No, I do not have unrestricted work authorization (I require sponsorship to work)' is given on OPT", async () => {
  const yes = "Yes, I have unrestricted work authorization (I am a US citizen, greencard holder, or a citizen of Mexico or Canada)";
  const no = "No, I do not have unrestricted work authorization (I require sponsorship to work)";
  assert.equal(await val(sel("Do you have unrestricted work authorization for the United States?", [yes, no])), no);
  const { statusConflict } = require("../lib/apply/statusGuard.cjs");
  assert.ok(statusConflict(P, "I do not require visa sponsorship to work in the US"));
  assert.ok(statusConflict(P, "I do not and will not require sponsorship"));
});

// Dimensional on Workday: "Campus Job Board" from the list that had no such check.
test("campus, alumni and internal boards never fit 'how did you hear'", () => {
  const { heardOptionFits } = require("../lib/apply/derivedStatus.cjs");
  assert.deepEqual(["Campus Job Board", "Internal Job Board", "Alumni", "Handshake", "State Job Board", "Global Job Board (Mexico, Chennai, etc)"].filter(heardOptionFits), []);
  assert.deepEqual(["Job Board", "Indeed", "LinkedIn", "Online job board (Indeed, Handshake)"].filter((x) => !heardOptionFits(x)), []);
});

// WorkWhile: "Toronto", also New York and San Francisco, got Location Toronto beside a San Francisco resume.
test("an Ashby posting with several places: the one the resume's header uses", () => {
  const { postedPlace } = require("../lib/apply/ashby.cjs");
  assert.equal(postedPlace("Toronto", ["New York", "San Francisco"]), "San Francisco");
  assert.equal(postedPlace("Pittsburgh, PA", ["Dallas, TX"]), "Dallas, TX");
  assert.equal(postedPlace("New York", []), "New York");
  assert.equal(postedPlace("New York", undefined), "New York");
  assert.equal(postedPlace("London", ["Paris"]), "London");
});

// A São Paulo or San Francisco job was kept out of the feed as abroad.
test("a place abroad or a US city is not a job abroad", () => {
  const { abroadFromDescription } = require("../lib/eligibility.cjs");
  assert.equal(abroadFromDescription("<p>Location: São Paulo or remote in Brazil, OR based in SF Bay Area with experience in the LatAm market</p>"), "");
  assert.ok(abroadFromDescription("<p>Location: São Paulo or remote in Brazil</p>"));
});

// DTCC on Oracle: "If yes, when?" got "N/A", the form wants at least 5 characters, and it stopped six times.
test("'If yes, when?' after 'Have you ever applied here before?' is the month of the last application", async () => {
  const { prepareGenericApplication } = require("../lib/apply/generic.cjs");
  const doc = (data) => ({ exists: !!data, data: () => data });
  const apps = [{ status: "submitted", jobTitle: "Software Engineer", submittedAt: "2026-12-11T23:20:00Z" }];
  const db = { collection: () => ({ doc: () => ({ get: async () => doc(P), set: async () => {}, collection: () => ({ doc: () => ({ get: async () => doc({}), set: async () => {} }), where: () => ({ limit: () => ({ get: async () => ({ docs: apps.map((a) => ({ data: () => a })) }) }) }) }) }) }) };
  for (const [given, want] of [["Yes", "December 2026"], ["No", "N/A"]]) {
    const domFields = [
      { id: "a", label: "Have you ever applied here before?", type: "select", required: true, options: [{ label: "Yes", value: "Yes" }, { label: "No", value: "No" }], given },
      { id: "b", label: "If yes, when?", type: "text", required: true, options: [] },
    ];
    const r = await prepareGenericApplication("u", { db, aiClient: null, model: "x", fetch: async () => { throw new Error("offline"); } }, { source: "oracle", domFields, companyName: "DTCC" });
    assert.equal(r.fills.find((f) => f.path === "b")?.value, want);
  }
});
