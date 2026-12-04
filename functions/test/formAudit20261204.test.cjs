// Answers the Workday, Greenhouse and Ashby checks flagged from 2026-11-27 to
// 2026-12-04, replayed with the real question wording and options. Each test
// names the company whose form showed it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");

const USER = {
  firstName: "Akash", lastName: "Ramasani", fullName: "Akash Ramasani", requiresSponsorship: "Yes", workAuthorized: "Yes",
  visaStatus: { student: true, sponsored: false }, visaType: "H-1B", optStage: "Initial OPT", citizenshipCountry: "India",
  hourlyRate: "75", willingToRelocate: "Yes", city: "San Francisco", region: "California", country: "United States",
};
const RESUME = {
  roles: [
    { company: "Runn Technologies", title: "Senior Software Engineer", startDate: "Jun 2026", endDate: "Present", description: "Built Next.js and React apps and Python APIs on AWS App Runner, ECS and S3. GitHub Actions CI/CD. LLM pipeline on the Anthropic and OpenAI APIs." },
    { company: "Compass Group", title: "Senior Software Engineer", startDate: "Aug 2024", endDate: "May 2026", description: "Owned production support and incident response. ETL pipelines in Python and SQL." },
    { company: "Oracle", title: "Software Development Engineer II", startDate: "May 2022", endDate: "Jul 2024", description: "Containerized microservices with Docker and Kubernetes on Oracle Cloud Infrastructure. Terraform." },
  ],
  education: [
    { institution: "California State University, East Bay", degree: "Master of Science", field: "Computer Science", endDate: "2026" },
    { institution: "KL University", degree: "Bachelor of Technology", field: "Computer Science and Artificial Intelligence", endDate: "2021" },
  ],
  skills: ["Python", "React", "Docker", "Kubernetes", "AWS", "Git"],
};
const P = buildProfileForJob(USER, RESUME, { companyName: "Acme" });

const sel = (label, opts, path = "q") => ({ label, required: true, path, fields: [{ name: path, type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const yn = (label, path) => sel(label, ["Yes", "No"], path);
const txt = (label, path = "q") => ({ label, required: true, path, fields: [{ name: path, type: "textarea" }] });
let ae, st;
const val = (q, p = P) => ae.answerQuestion(q, p, null).answers.map((a) => a.value)[0];
test.before(async () => { ae = await import("../lib/apply/answer-engine.mjs"); st = await import("../lib/apply/style.mjs"); });

test("'N/A' stays N/A in written answers (U.S. Bank, DXC, Graham Capital: 'N or A')", () => {
  assert.equal(st.sanitizeText("N/A"), "N/A.");
  assert.equal(st.sanitizeText("n/a"), "N/A.");
  assert.equal(st.sanitizeText("I have none. N/A"), "I have none. N/A.");
  assert.equal(st.sanitizeText("I set up CI/CD and 24/7 on-call."), "I set up CI/CD and 24/7 on-call.");
  // Other slashes still go.
  assert.ok(!st.sanitizeText("Python / Go").includes("/"));
  assert.equal(st.sanitizeText(st.sanitizeText("N/A")), "N/A.");
});

test("'Are you currently employed?' is Yes with a present role (The Hartford, SHI)", () => {
  assert.equal(val(yn("Are you currently employed?")), "Yes");
});

test("highest education is Master's, never MBA (Chewy)", () => {
  assert.equal(val(sel("What is your highest level of education obtained?", ["GED/High School", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Master of Business Administration (M.B.A.)", "Juris Doctor (J.D.)", "Doctorate"])), "Master's Degree");
  assert.equal(val(sel("Highest level of education", ["High School", "Bachelors", "MBA", "Masters", "PhD"])), "Masters");
});

test("permanent or unrestricted authorization is No on OPT (BlueCross BlueShield of Tennessee, FICO, Freddie Mac)", () => {
  assert.equal(val(yn("Do you have authorization to work permanently in the United States?")), "No");
  assert.equal(val(yn("Are you legally authorized to work in the U.S. for any employer without restrictions?")), "No");
  assert.equal(val(yn("Do you currently possess unrestricted lawful authorization to work in the U.S.? (If you are on a visa, answer No)")), "No");
});

test("authorized now without sponsorship stays Yes (the person's rule, 2026-11-12); with an EAD named it is No", () => {
  assert.equal(val(yn("Are you legally authorized to work in the United States without employer support or sponsorship?")), "Yes");
  assert.equal(val(yn("Are you authorized to work in the United States without Visa Sponsorship or EAD?")), "No");
});

test("a valid work permit is Yes on OPT (HPE)", () => {
  assert.equal(val(yn("Do you possess a valid work permit in the country for which the position resides?")), "Yes");
});

test("citizenship of another country is Yes for a citizen of India (Zebra)", () => {
  assert.equal(val(yn("Do you currently hold permanent residence or citizenship in another country?")), "Yes");
});

test("an hourly-rate box gets the hourly rate (DICK'S Sporting Goods)", () => {
  assert.equal(val(txt("What is your expected compensation/hourly rate (please indicate dollar amount only)?")), "75");
});

test("'In what countries do you have the unrestricted right to work?' names the country", () => {
  assert.match(val(txt("In what countries do you have the unrestricted right to work?")), /United States/);
});

test("follow-ups follow the answer above them (Humana)", () => {
  const r = ae.mapForm([
    yn("Will you now or in the future require immigration sponsorship by our company to attain or maintain your employment eligibility?", "a"), txt("If yes, please explain.", "b"),
    yn("In the past five years, have you been employed by a state or local government entity, either as an employee or contractor?", "c"), txt("If yes, please explain.", "d"),
    yn("Do you reside in the location for this job posting or within commutable distance?", "e"), txt("If no, would you be open to relocation?  Please explain.", "f"),
  ], P, null);
  const v = Object.fromEntries(r.answers.map((a, i) => [String.fromCharCode(97 + i), a.answers[0]?.value]));
  assert.match(v.b, /OPT/);
  assert.equal(v.d, "N/A");
  assert.match(v.f, /^Yes/);
  assert.doesNotMatch(v.f, /N\/A/);
});

test("a follow-up whose question is already answered on the page reads that answer (Workday shows the box only after Yes)", () => {
  const given = new Map([["a", "Yes"], ["c", "No"]]);
  const r = ae.mapForm([
    yn("Will you now or in the future require immigration sponsorship by our company to attain or maintain your employment eligibility?", "a"), txt("If yes, please explain.", "b"),
    yn("In the past five years, have you been employed by a state or local government entity?", "c"), txt("If yes, please explain.", "d"),
  ], P, null, { given });
  assert.equal(r.answers[0].answers[0].value, "Yes");
  assert.match(r.answers[1].answers[0].value, /OPT/);
  assert.equal(r.answers[3].answers[0].value, "N/A");
  // Given answers are not filled again.
  assert.equal(r.answers[0].given, true);
});

test("experience gates read the examples the question names (Humana)", () => {
  assert.equal(val(yn("Do you have hands-on experience with containerization and orchestration technologies, including Docker and Kubernetes?")), "Yes");
  assert.equal(val(yn("Do you have 3 or more years of hands-on full-stack software engineering experience designing, building, testing, deploying, and supporting applications across front-end, back-end, cloud, and DevOps environments?")), "Yes");
  assert.equal(val(yn("Do you have experience using version-control tools and participating in peer code reviews?")), "Yes");
  // Not on the resume: still No.
  assert.equal(val(yn("Do you have hands-on experience with containerization technologies, including OpenShift and Nomad?")), "No");
});

test("'reason for leaving your current or last position' is never the job title (Humana)", () => {
  const a = val(txt("Please explain your reason for leaving your current or last position."));
  assert.notEqual(a, "Senior Software Engineer");
});

test("Greenhouse and Ashby questions the first pass missed", () => {
  // Never applied to Anthropic: never interviewed there. Applied before: left to the AI or the person.
  assert.equal(val(yn("Have you ever interviewed at Anthropic before?"), { ...P, appliedToCompanyBefore: false }), "No");
  assert.equal(ae.answerQuestion(yn("Have you interviewed with Jane Street before?"), { ...P, appliedToCompanyBefore: true }, null).answers.length, 0);
  assert.equal(val(sel("Home Address Country", ["Canada", "United States", "Mexico"])), "United States");
  assert.equal(val(yn("Do you currently hold permanent residence or citizenship in another country?")), "Yes");
  assert.notEqual(ae.classifyQuestion(sel("If you have dual citizenship, please select your second citizenship.", ["Not Applicable", "India"])), "otherCitizenship");
  assert.notEqual(ae.classifyQuestion(sel("Please select the country where you hold citizenship / permanent residence.", ["India", "United States"])), "otherCitizenship");
  assert.equal(val(yn("Do you now or in the future require immigration support or visa sponsorship to continue working in the United States?")), "Yes");
});
