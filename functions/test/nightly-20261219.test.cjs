// Nightly audit 2026-12-19: answers that went out wrong in the last 24 hours, each with the real question.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { jobPlaceOf, locationFill } = require("../lib/apply/ashby.cjs");
const { cleanIssues } = require("../lib/apply/review.cjs");
const { tidyCoverLetter } = require("../lib/apply/ai-text.cjs");

const ROLES = [
  { title: "Senior Software Engineer", company: "Runn Technologies", startDate: "2026-06", endDate: "", description: "Fastify API" },
  { title: "Senior Software Engineer", company: "Compass Group", startDate: "2024-08", endDate: "2026-05", description: "Spring Boot" },
  { title: "Software Development Engineer II", company: "Oracle", startDate: "2022-05", endDate: "2024-07", description: "Docker, Kubernetes" },
];
const P = { firstName: "Akash", lastName: "Ramasani", city: "San Francisco", region: "CA", country: "United States", requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT",
  yearsOfExperience: 5.8, willingToRelocate: "Yes", willingToWorkHybrid: "Yes", visaStatus: { student: true, stemOpt: false, type: "F-1 OPT" }, todayISO: "2026-12-18", availability: "2 weeks", resumeText: "Software Engineer TypeScript Python", roles: ROLES };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const yn = (label) => sel(label, ["Yes", "No"]);
const val = async (q, p = P) => ((await import("../lib/apply/answer-engine.mjs")).answerQuestion(q, p, null, {}).answers || []).map((a) => a.value)[0];
const NY = { ...P, presentedCity: "New York", jobLocationName: "New York City, NY" };

// BambooHR "Utah | Hybrid" -> "Utaha, Uttar Pradesh, India"; Flatiron Health "NY office" -> "Nyala, Janub Darfor, Sudan".
test("a posting that names only a state puts the state's main city in the Location box", () => {
  const at = (l) => { const p = jobPlaceOf(l, "San Francisco"); return p && `${p.city}, ${p.state}`; };
  assert.equal(at("Utah | Hybrid"), "Salt Lake City, Utah");
  assert.equal(at("NY office"), "New York, New York");
  assert.equal(at("Texas"), "Austin, Texas");
  assert.equal(at("New York"), "New York, New York");
  assert.equal(at("Redlands, CA"), "Redlands, California");
  assert.equal(locationFill("p", "Utah | Hybrid", P).match, "Salt Lake City, Utah");
});

// The picker in the page, with the lists Greenhouse showed.
test("the Greenhouse picker never takes a longer name that only begins with the place", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../extension/background.js"), "utf8");
  const body = src.slice(src.indexOf("// No state to go by"), src.indexOf("};", src.indexOf("// No state to go by")));
  const nrm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const pick = (want, list) => new Function("opts", "t", "want", body)(list.map((x) => ({ textContent: x })), (o) => nrm(o.textContent), nrm(want))?.textContent ?? null;
  assert.equal(pick("NY", ["Nyala, Janub Darfor, Sudan", "Nyack, New York, United States"]), null);
  assert.equal(pick("Utah", ["Utaha, Uttar Pradesh, India"]), null);
  assert.equal(pick("Boston", ["Boston, Lincolnshire, United Kingdom", "Boston, Massachusetts, United States"]), "Boston, Massachusetts, United States");
});

// SimSpace: Yes went out.
test("work authorization through a spouse is No on the person's own F-1 OPT, and theirs to say otherwise", async () => {
  const q = yn("Is your current work authorization dependent upon your spouse’s immigration related sponsorship status?");
  assert.equal(await val(q), "No");
  assert.equal(await val(q, { ...P, currentVisaStatus: "H-4 EAD", visaStatus: {} }), undefined);
  assert.equal(await val(q, { ...P, currentVisaStatus: "", visaStatus: {} }), undefined);
  // Salesforce names a spouse in a note: still the sponsorship question.
  assert.equal(await val(yn("Will you now or could you in the future require sponsorship to obtain work authorization or to transfer or extend your current visa? (You must answer “Yes” if your current visa is tied to your spouse or partner’s visa.)")), "Yes");
});

// Mattermost: No went out from a software engineer.
test("code other people depended on is Yes for an engineer; a named language still has to be on the resume", async () => {
  const q = yn("In your role, have you written and deployed code that other people or systems depended on, beyond formulas or scripts inside a SaaS tool such as Salesforce or Clay?");
  assert.equal(await val(q), "Yes");
  assert.notEqual(await val(q, { ...P, currentTitle: "Nurse", resumeText: "nursing", roles: [{ title: "Nurse", company: "X" }] }), "Yes");
  assert.notEqual(await val(yn("Have you written Rust code used in production systems?")), "Yes");
});

// Lyra Technology Group and Flatiron Health, both with New York in the Location box.
test("NYC is New York: the city the Location box gives", async () => {
  assert.equal(await val(yn("Are you based in the NYC area and open to being onsite 3 days a week?"), NY), "Yes");
  const f = sel("Where are you currently located? ", ["I am currently located in the NYC metro area", "I am not currently located in the NYC metro area, but I am open to relocation", "I am not currently located in the NYC metro area, and I am not open to relocation"]);
  assert.equal(await val(f, NY), "I am currently located in the NYC metro area");
});

// Recorded Future, Esri, Clockwork.io.
test("the AI's own instructions are dropped, and Oracle is not 'my last job'", async () => {
  const { sanitizeText } = await import("../lib/apply/style.mjs");
  assert.equal(sanitizeText("The closest tools I have used are AWS and Docker. I have also used Kafka-style queues only if listed, so I will stick to the tools I have used."), "The closest tools I have used are AWS and Docker.");
  const t = tidyCoverLetter("In my last role at Oracle, I automated deployment.\n\nIn my last job at Compass Group I led a migration.", P);
  assert.match(t, /^At Oracle, I automated deployment\./);
  assert.match(t, /In my last job at Compass Group/);
});

// Mednet and Ncontracts: the review changed two right answers.
test("the review may not turn down on-site work or move a start date of the next weeks", () => {
  const soon = new Date(Date.now() + 17 * 864e5).toISOString().slice(0, 10);
  const items = [
    { question: "Are you located in NYC and prepared to come into the office 5X a week?", answer: "Yes. I can work on-site as the role requires." },
    { question: "Earliest Start Date?", answer: soon },
    { question: "What is your GPA?", answer: "94109" },
  ];
  const all = items.map((x) => ({ question: x.question, problem: "p", fix: "f", severity: "check" }));
  assert.deepEqual(cleanIssues({ issues: all }, items).map((i) => i.question), ["What is your GPA?"]);
  const late = [{ question: "Earliest Start Date?", answer: "2019-01-01" }];
  assert.equal(cleanIssues({ issues: [all[1]] }, late).length, 1);
});

// CME Group stopped on it, with Yes and No to choose from.
test("the list of citizens, permanent residents, refugees and asylees is the U.S. person question", async () => {
  const q = yn("Are you one of the following: · Citizen or National of the United States · Lawful Permanent Resident/Green Card Holder · Refugee · Asylee · Temporary Resident (does not include non-immigrant visas such as F, J, H, L, TN, etc.)");
  assert.equal(await val(q, { ...P, usPersonExportControl: "No" }), "No");
  assert.equal(await val(q, { ...P, usPersonExportControl: "Yes" }), "Yes");
  assert.equal(await val(q, { ...P, usPersonExportControl: "", currentVisaStatus: "", visaStatus: {}, citizenshipCountry: "" }), undefined);
});
