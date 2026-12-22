// Nightly audit 2026-12-22: answers that went out wrong in the last 24 hours, each with the real question.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { jobPlaceOf, locationFill } = require("../lib/apply/ashby.cjs");

const ROLES = [
  { title: "Senior Software Engineer", company: "Runn Technologies", startDate: "2026-06", endDate: "", description: "Fastify API, Temporal worker, GitHub Actions, Docker" },
  { title: "Senior Software Engineer", company: "Compass Group", startDate: "2024-08", endDate: "2026-05", description: "DB2 to PostgreSQL migration, Spring Boot REST APIs" },
  { title: "Software Development Engineer II", company: "Oracle", startDate: "2022-05", endDate: "2024-07", description: "Python, FastAPI and Flask on Oracle Cloud Infrastructure" },
  { title: "Software Development Engineer I", company: "Indian Council of Agricultural Research", startDate: "2021-01", endDate: "2022-05", description: "a reporting platform, optimized SQL and ETL pipelines" },
];
const P = { firstName: "Akash", lastName: "Ramasani", fullName: "Akash Ramasani", city: "San Francisco", region: "CA", country: "United States", postalCode: "94109",
  addressLine1: "1025 Sutter St", addressLine2: "Apt 20", currentCompany: "Runn Technologies",
  citizenshipCountry: "India", requiresSponsorship: "Yes", workAuthorized: "Yes", visaType: "H-1B", visaExpiration: "2027-07-16", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT", stemEligible: "Yes",
  yearsOfExperience: 5.8, willingToRelocate: "Yes", willingToWorkHybrid: "Yes", heardAboutUs: "Google search, which led me to the job board.", usPersonExportControl: "No",
  visaStatus: { student: true, stemOpt: false, type: "F-1 OPT" }, todayISO: "2026-12-22", availability: "2 weeks",
  resumeText: `${ROLES.map((r) => `${r.title} ${r.company} ${r.description}`).join(" ")} TypeScript Python SQL PostgreSQL Java`, roles: ROLES };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const txt = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });
const area = (label) => ({ label, required: true, fields: [{ name: "q", type: "textarea" }] });
const eng = () => import("../lib/apply/answer-engine.mjs");
const val = async (q, p = P, ctx = {}) => ((await eng()).answerQuestion(q, p, null, ctx).answers || []).map((a) => a.value)[0];

// Waymo (twice): "A personal contact at Google/Alphabet told me about the opportunity" was taken for Google.
test("'how did you hear' never names a person who told them", async () => {
  const q = sel("How did you hear about this opportunity?", ["A personal contact at Google/Alphabet told me about the opportunity", "A personal contact at Waymo told me about the opportunity",
    "Academic Contact (professor recommendation, classmate, etc.)", "Agency Recruiter Outreach", "Alphabet's Internal Job Board (Grow)", "Glassdoor", "Handshake", "Indeed", "LinkedIn",
    "Media (blog post, news article, etc.)", "Social Media (Facebook, Twitter, etc.)", "University Event (info session, tech talk, luncheon, etc.)", "University Job Board", "Waymo Careers Page",
    "Waymo Industry Event (conference, career fair, etc.)", "Waymo Recruiter Outreach", "Waymo Advertising", "Word of Mouth", "Other"]);
  assert.equal(await val(q), "Indeed");
  // A plain Google option is still the first pick.
  assert.equal(await val(sel("How did you hear about us?", ["Referred by a friend", "Google", "LinkedIn"])), "Google");
});

// Trove Brands: "0" went out for the whole career.
test("years 'in a related field' are the career's years", async () => {
  assert.equal(await val(txt("How many years of experience do you have in a related field?")), "5.8");
  // A named field the resume lacks is still 0.
  assert.equal(await val(txt("How many years of experience do you have in cardiac nursing?")), "0");
});

// Equinix on Workday: "N/A" after No to "Do you have the unrestricted legal authorization to work…?"
test("details of the work authorization needed, after No above, are the Profile's sentence", async () => {
  const q = area("If the answer to the above question is No, please provide details regarding your requirement for work authorization.");
  assert.equal((await eng()).classifyQuestion(q), "conditionalFollowup");
  const prevNo = { prev: { key: "unrestrictedAuth", answers: [{ value: "No" }] } };
  assert.match(await val(q, P, prevNo), /F-1 OPT.*July 16, 2027.*H-1B/);
  // After Yes above, or for someone who needs no sponsorship, it does not apply.
  assert.equal(await val(q, P, { prev: { key: "workAuthorized", answers: [{ value: "Yes" }] } }), "N/A");
  assert.equal(await val(q, { ...P, requiresSponsorship: "No" }, prevNo), "N/A");
});

// Zillow on Workday (twice): the street line stayed empty beside "Apt 20".
test("'Street and House Number' is the street line", async () => {
  assert.equal((await eng()).classifyQuestion(txt("Street and House Number")), "addressLine1");
  assert.equal(await val(txt("Street and House Number")), "1025 Sutter St");
  assert.equal((await eng()).classifyQuestion(txt("Street")), "addressLine1");
});

// Texas A&M on Workday: the AI said relocation costs "would be something I would need to talk through".
test("relocating without relocation pay is Yes in a text box too", async () => {
  const q = area("This position is not remote nor hybrid. Are you willing to work in Bryan/College Station, Texas without reimbursement of relocation costs?");
  assert.match(await val(q), /^Yes\. I am willing to relocate and do not need relocation assistance\.$/);
  assert.equal(await val(sel(q.label, ["Yes", "No"])), "Yes");
  // A plain relocation paragraph is still the AI's.
  assert.equal(await val(area("Are you willing to relocate? Tell us about your plans.")), undefined);
});

// Telnyx: "United States; Brazil; London, United Kingdom; Canada; Dublin, Ireland" gave the Location box
// "Dublin, California".
test("a city followed by another country is abroad, not the US town of that name", () => {
  const loc = "United States; Brazil; London, United Kingdom; Canada; Dublin, Ireland";
  const me = { city: "San Francisco", region: "CA", country: "United States" };
  assert.equal(jobPlaceOf(loc, "San Francisco"), null);
  assert.equal(locationFill("p", loc, me).match, "San Francisco, California");
  assert.equal(jobPlaceOf("Dublin, Ireland", "San Francisco"), null);
  // The US Dublin and a US city beside a foreign one read as before.
  assert.equal(jobPlaceOf("Dublin, CA", "San Francisco").city, "Dublin");
  assert.equal(jobPlaceOf("London, UK; New York, NY", "San Francisco").city, "New York");
});

// Amgen on Workday: a Master's was entered as "Bachelor’s / Undergraduate Degree" ("Graduate Degree" is inside it).
test("a degree list never takes another level's option", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../extension/content/universal.js"), "utf8");
  const lit = src.match(/const otherLevel = (\{[^\n]+\})\[want\] \|\| "";/);
  assert.ok(lit, "otherLevel in universal.js");
  const levels = Function(`return ${lit[1]};`)();
  const nrm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();
  // As the extension's avoided(): the option's own name, not its brackets.
  const avoided = (re, t) => re.test(nrm(t).replace(/\([^)]*\)/g, " "));
  const opts = ["High School Diploma / GED", "Associate’s Degree", "Bachelor’s / Undergraduate Degree (3-4 year degree equivalent e.g., BA, BS, LLB, etc.)",
    "Master’s / Graduate Degree (e.g., MA, MS, MBA, LLM, etc.)", "Doctorate / PhD"];
  const master = new RegExp(levels.Master.slice(1), "i"), bachelor = new RegExp(levels.Bachelor.slice(1), "i");
  const firstHolding = (re, want) => opts.filter((o) => !avoided(re, o)).find((o) => nrm(o).includes(nrm(want)));
  assert.equal(firstHolding(master, "Graduate Degree"), opts[3]);
  assert.equal(firstHolding(bachelor, "Undergraduate Degree"), opts[2]);
  assert.ok(!avoided(bachelor, "Bachelor of Science") && avoided(bachelor, "Master of Science") && avoided(master, "Bachelor of Science"));
});
