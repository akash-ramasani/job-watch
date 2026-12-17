// Nightly audit 2026-12-17: answers that went out wrong in the last 24 hours, each with the real question.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RESUME = "Senior Software Engineer Runn Technologies TypeScript Fastify Temporal Next.js React Python SQL PostgreSQL Docker "
  + "Kubernetes Terraform Jenkins AWS GitHub Actions CI/CD Git Java Spring Boot ETL pipelines OpenAI Anthropic";
const P = { firstName: "Akash", lastName: "Ramasani", city: "San Francisco", region: "CA", country: "United States", currentCompany: "Runn Technologies",
  citizenshipCountry: "India", requiresSponsorship: "Yes", workAuthorized: "Yes", yearsOfExperience: 5.8, willingToRelocate: "Yes",
  usPersonExportControl: "No", visaStatus: { student: true, stemOpt: false },
  resumeText: RESUME, roles: [{ title: "Senior Software Engineer", company: "Runn Technologies", startDate: "2026-06", endDate: "" },
    { title: "Senior Software Engineer", company: "Compass Group", startDate: "2024-08", endDate: "2026-05" },
    { title: "Software Development Engineer II", company: "Oracle", startDate: "2022-05", endDate: "2024-07" },
    { title: "Software Development Engineer I", company: "Indian Council of Agricultural Research", startDate: "2021-01", endDate: "2022-05" }] };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const txt = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });
const yn = (label) => sel(label, ["Yes", "No"]);
const eng = () => import("../lib/apply/answer-engine.mjs");
const val = async (q, p = P) => ((await eng()).answerQuestion(q, p, null, {}).answers || []).map((a) => a.value)[0];

// Agave: "1-6 years … If 6+, please apply to the Sr. SWE role" went out No with 5.8 years ("6+" read as at least 6).
test("a range of years holds the years; more than the top is Yes unless the question sends more elsewhere", async () => {
  assert.equal(await val(yn("Do you have 1-6 years of post grad experience? If 6+, please apply to the Sr. SWE role")), "Yes");
  assert.equal(await val(yn("Do you have 1-6 years of post grad experience? If 6+, please apply to the Sr. SWE role"), { ...P, yearsOfExperience: 6.4, roles: [] }), "No");
  assert.equal(await val(yn("Do you have 3-5 years of experience?")), "Yes");
  assert.equal(await val(yn("Do you have 8-10 years of experience?")), "No");
});

// Akuna: "Do you have Kubernetes experience in a professional production environment?" went out No with Kubernetes on
// the resume: only "professional production environment" was read, which names no skill.
test("a skill named before 'experience' is the thing looked for", async () => {
  assert.equal(await val(yn("Do you have Kubernetes experience in a professional production environment?")), "Yes");
  assert.equal(await val(yn("Do you have Rust experience in a professional production environment?")), "No");
  const { experienceTerms } = await eng();
  assert.deepEqual(experienceTerms("Do you have Kubernetes experience in a professional production environment?"), ["kubernetes"]);
});

// Next Insurance: "Do you currently live within a commutable distance to Waltham, MA?" went out No with Location Boston.
test("commuting distance to a town of the metro the form's Location box gives is Yes", async () => {
  const q = yn("Do you currently live within a commutable distance to Waltham, MA?");
  assert.equal(await val(q, { ...P, presentedCity: "Boston", presentedMetroCities: ["boston", "cambridge", "waltham"], jobLocationName: "Waltham, MA" }), "Yes");
  assert.equal(await val(q, { ...P, presentedCity: "", presentedMetroCities: [], jobLocationName: "Waltham, MA" }), "No");
  const { buildProfileForJob } = require("../lib/apply/ashby.cjs");
  const p = buildProfileForJob({ city: "San Francisco", region: "California", country: "United States" }, {}, { locationName: "Waltham, MA", companyName: "Next Insurance", title: "Software Engineer" });
  assert.ok(p.presentedMetroCities.includes("waltham"), JSON.stringify(p.presentedCity));
});

// Re:Build: "…building software for the manufacturing industry or a closely related field (CAD/CAM, robotics, industrial
// automation, MES)?" went out "5 to 7 years" on career years.
test("years in a named industry are the years the resume shows in it", async () => {
  const opts = ["0 years", "Less than 1 year", "1 to 2 years", "3 to 4 years", "5 to 7 years", "8+ years"];
  assert.equal(await val(sel("How many years of professional experience do you have building software for the manufacturing industry or a closely related field (CAD/CAM, robotics, industrial automation, MES)?", opts)), "0 years");
  assert.equal(await val(txt("How many years of experience do you have in the healthcare industry?")), "0");
  assert.equal(await val(sel("How many years of experience do you have in the software industry?", ["0-2", "3-5", "5-7", "8+"])), "5-7");
  assert.equal(await val(sel("How many years of experience do you have in the tech industry?", ["0-2", "3-5", "5-7", "8+"])), "5-7");
});

// Trimble on Workday: the work-authorization statements were left empty and the job stopped.
test("'Yes, with restrictions and/or for a fixed time period' is the answer on OPT", async () => {
  const q = sel("Are you legally eligible to work in the country in which this job is located?", ["Yes, on an unrestricted and indefinite basis (regardless of extensions/renewals)",
    "Yes, with restrictions and/or for a fixed time period (requiring extensions/renewals for right-to-work maintenance)", "No"]);
  assert.match(await val(q), /^Yes, with restrictions/);
  // Someone needing no sponsorship never gets the time-limited one.
  assert.doesNotMatch(String(await val(q, { ...P, requiresSponsorship: "No", visaStatus: null })), /with restrictions/);
});

// Re:Build: the export-control list went to the AI ("export-controlled", "export-control purposes": the hyphen).
test("an export-control list with a hyphen is the Profile's U.S.-person answer", async () => {
  const q = sel("This position requires access to export-controlled information. For export-control purposes, please select among the following options:", [
    "I am a US Person and can provide a valid, unexpired US Passport or US birth certificate or certificate of naturalization upon request.",
    "I am a US Person and can provide a valid, unexpired Green Card upon request.",
    "I am a US Person and can provide evidence of protected status under 8 U.S.C. Sec. 1324b(a)(3) upon request.", "None of the above."]);
  assert.equal((await eng()).classifyQuestion(q), "usPersonExportControl");
  assert.equal(await val(q), "None of the above.");
});

// Akuna: "If you heard about Akuna through an Akuna employee, please list their name:" got "I heard about this job
// through a job board."; Goldman Sachs on Oracle: "Latest Employer" kept the page's "Name of Latest Employer".
test("a referring employee's name is N/A; 'Latest Employer' is the current company", async () => {
  assert.equal(await val(txt("If you heard about Akuna through an Akuna employee, please list their name:")), "N/A");
  assert.equal((await eng()).classifyQuestion(txt("Latest Employer")), "currentCompany");
  assert.equal(await val(txt("Latest Employer")), "Runn Technologies");
});

// Partly: "Software Engineering Lead, UK", posted at its Austin headquarters ("📍 Location / London, UK."), was applied to.
test("a title naming a place abroad and a description that puts the job there is abroad, whatever the board's address", () => {
  const I = require("../index.js").__internals;
  const desc = "<p>We’re hiring a hands-on Software Engineering Lead in London.</p><p>📍 Location</p><p>London, UK. This is an in-office role based in our London office.</p>";
  const at = (title, d = desc) => I.placeOfJob({ title, locationName: "Austin, Texas", locationTokens: I.extractLocationTokens("Austin, Texas"), countries: ["US"], fullDescription: d });
  assert.equal(at("Software Engineering Lead, UK").inUS, false);
  assert.equal(at("Software Engineering Lead").inUS, true);
  assert.equal(at("Software Engineering Lead, UK", "<p>📍 Location</p><p>Austin, TX.</p>").inUS, true);
  const { abroadFromDescription } = require("../lib/eligibility.cjs");
  assert.ok(abroadFromDescription(desc));
  assert.equal(abroadFromDescription("<p>Location</p><p>London, UK or Austin, TX.</p>"), "");
});

// NVIDIA on Workday: searching "Google" in "How Did You Hear About Us?" picked "Google Cloud Next 2026" by itself.
test("an event that carries the searched name is not a 'how did you hear' answer", () => {
  const w = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../extension/lib/generic-dom.js"), "utf8"), { window: w, document: {}, console });
  const g = w.__jwGeneric;
  assert.equal(g.heardEventPick("Google", "Google Cloud Next 2026"), true);
  assert.equal(g.heardEventPick("Google", "Google Search"), false);
  assert.equal(g.heardEventPick("Event/Conference", "Event/Conference"), false);
});

// Clemson on Workday: "…experience in computer system development and modification or a bachelor's degree in a related
// area may be substituted…": today's rules counted words and said No (the review had set Yes).
test("a degree in the field is the other way to qualify", async () => {
  const q = yn("Do you have a high school diploma and experience in computer system development and modification or a bachelor's degree in a related area may be substituted for the required work experience?");
  assert.equal(await val(q, { ...P, education: [{ degree: "Master of Science, Computer Science" }] }), "Yes");
});
