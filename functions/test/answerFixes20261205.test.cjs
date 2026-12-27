// Fixes from the 2026-12-05 review of the answer engine, ledger, verify step
// and written-answer cleanup, replayed with the question wording that showed
// each one. The candidate is on F-1 OPT and needs H-1B sponsorship later.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");
const { roleKeyOf, recordEvent } = require("../lib/apply/ledger.cjs");
const { pickOption, answerFreeText, keepTokens, complianceQuestion } = require("../lib/apply/ai-text.cjs");

const USER = {
  firstName: "Akash", lastName: "Ramasani", fullName: "Akash Ramasani", requiresSponsorship: "Yes", workAuthorized: "Yes",
  visaStatus: { student: true, sponsored: false }, visaType: "H-1B", optStage: "Initial OPT", citizenshipCountry: "India",
  hourlyRate: "75", willingToRelocate: "Yes", city: "San Francisco", region: "California", country: "United States", usPersonExportControl: "No",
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

const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const yn = (label) => sel(label, ["Yes", "No"]);
const line = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });
const num = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text", inputType: "number" }] });
let ae, st, vf;
const ans = (q, p = P) => ae.answerQuestion(q, p, null);
const val = (q, p = P) => ans(q, p).answers.map((a) => a.value)[0];
test.before(async () => {
  ae = await import("../lib/apply/answer-engine.mjs");
  st = await import("../lib/apply/style.mjs");
  vf = await import("../lib/apply/verify.mjs");
});

test("'Are you able to work in ...' questions about sponsorship, restriction, citizenship, ITAR or clearance are not location questions", () => {
  const cases = [
    ["Are you able to work in the US without requiring sponsorship now or in the future?", "No"],
    ["Are you able to work in the United States for any employer without restriction?", "No"],
    ["Are you able to work in the US on a permanent basis?", "No"],
    ["Are you willing to work in a role that does not offer visa sponsorship?", "No"],
    ["Are you open to work in a position that requires U.S. citizenship?", "No"],
    ["Are you able to work in a facility that requires ITAR US person status?", "No"],
    ["Are you able to work in a cleared environment requiring an active Secret clearance?", "No"],
  ];
  for (const [label, want] of cases) {
    const q = yn(label);
    assert.notEqual(ae.classifyQuestion(q), "locationComfortable", label);
    assert.equal(val(q), want, label);
  }
  // A real place is still a location question.
  assert.equal(ae.classifyQuestion(yn("Are you able to work in San Francisco?")), "locationComfortable");
  assert.equal(val(yn("Are you able to work in San Francisco?")), "Yes");
});

test("'race' and other substrings inside prose do not pull profile facts into one-line boxes", () => {
  for (const label of [
    "How do you embrace ambiguity in a fast-moving team?",
    "Tell us about a time you had to trace a production bug",
    "Describe a time you handled a race condition",
    "What is your approach to grace periods in API deprecation?",
    "What state management library do you prefer in React?",
    "What experience do you have with hybrid cloud deployments?",
    "Describe your experience building features for users with a disability",
    "Tell us about a website you built from scratch",
    "Which LinkedIn API integrations have you built?",
    "Name a city you'd love to visit",
  ]) assert.equal(ae.classifyQuestion(line(label)), null, label);
  // The real fields keep their keys.
  assert.equal(ae.classifyQuestion(sel("Race", ["Asian", "White"])), "eeoEthnicity");
  assert.equal(ae.classifyQuestion(sel("Race/Ethnicity", ["Asian", "White"])), "eeoEthnicity");
  assert.equal(ae.classifyQuestion(sel("Please select your race", ["Asian", "White"])), "eeoEthnicity");
  assert.equal(ae.classifyQuestion(line("State")), "region");
  assert.equal(ae.classifyQuestion(line("What state do you live in?")), "region");
  assert.equal(ae.classifyQuestion(line("City")), "city");
  assert.equal(ae.classifyQuestion(line("LinkedIn Profile")), "linkedin");
  assert.equal(ae.classifyQuestion(line("Website")), "portfolio");
  assert.equal(ae.classifyQuestion(yn("Do you have a disability?")), "eeoDisability");
  assert.equal(ae.classifyQuestion(yn("Are you open to hybrid work?")), "willingToWorkHybrid");
});

test("'Is your work authorization permanent?' is No on OPT; 'temporary?' is Yes", () => {
  assert.equal(val(yn("Is your work authorization permanent?")), "No");
  assert.equal(val(yn("Is your work authorization temporary?")), "Yes");
  // A citizen's authorization is permanent.
  const citizen = { ...P, requiresSponsorship: "No", workAuthorized: "Yes", visaStatus: {} };
  assert.equal(val(yn("Is your work authorization permanent?"), citizen), "Yes");
  assert.equal(val(yn("Is your work authorization temporary?"), citizen), "No");
});

test("'will you in the future require an H-1B' is the future-sponsorship answer: Yes", () => {
  assert.equal(ae.classifyQuestion(yn("Do you currently have, or will you in the future require, an H-1B?")), "requiresSponsorship");
  assert.equal(val(yn("Do you currently have, or will you in the future require, an H-1B?")), "Yes");
  assert.equal(val(yn("Will you need an H-1B visa to work for us?")), "Yes");
  // A plain status question stays a status question.
  assert.equal(ae.classifyQuestion(yn("Are you currently on an H-1B visa?")), "currentVisaStatus");
});

test("years with a tool the resume never names is 0, not the total career years", () => {
  assert.equal(val(line("How many years of experience do you have with Rust?")), "0");
  assert.equal(val(num("Years of experience with Scala")), "0");
  // On the resume: the total stays.
  assert.equal(val(line("How many years of experience do you have with Python?")), String(P.yearsOfExperience));
  assert.equal(val(line("How many years of experience do you have?")), String(P.yearsOfExperience));
});

test("citizenship, green card and visa wordings the rules know are answered from the Profile", () => {
  assert.equal(val(yn("Are you a permanent resident?")), "No");
  assert.equal(val(yn("Do you hold a green card?")), "No");
  assert.equal(val(sel("Please select your citizenship status", ["US Citizen", "Permanent Resident", "Visa holder", "Other"])), "Visa holder");
  assert.equal(val(yn("Can you work in the US without an employer's visa sponsorship?")), "Yes");
  assert.equal(val(yn("Can you work in the US without visa sponsorship now and in the future?")), "No");
});

test("compliance questions never reach the AI option picker or the AI writer", async () => {
  const aiClient = { chat: { completions: { create: async () => { throw new Error("AI must not be called"); } } } };
  const ctx = { jobTitle: "SWE", companyName: "Acme", roles: [], projects: [], education: [] };
  for (const [label, opts] of [
    ["Please select your citizenship status", ["US Citizen", "Permanent Resident", "Visa holder", "Other"]],
    ["Are you a lawful permanent resident?", ["Yes", "No"]],
    ["What is your current visa status?", ["F-1 OPT", "H-1B", "Other"]],
    ["Do you hold an active security clearance?", ["Yes", "No"]],
    ["Are you subject to ITAR restrictions?", ["Yes", "No"]],
  ]) {
    const r = await pickOption(sel(label, opts), ctx, P, { aiClient, model: "x" });
    assert.deepEqual(r.values, [], label);
    assert.match(r.reason, /^Only you can answer/, label);
  }
  const deps = { aiClient, sanitizeText: st.sanitizeText, STYLE_PROMPT: "", aiTrapIn: ae.aiTrapIn, readability: st.readability };
  const r = await answerFreeText({ label: "Please describe your current immigration status" }, ctx, deps);
  assert.equal(r.answer, null);
  assert.match(r.reason, /^Only you can answer/);
  // An ordinary choice still goes to the AI.
  const ok = { chat: { completions: { create: async () => ({ choices: [{ message: { content: JSON.stringify({ picks: ["Yes"], why: "ok" }) } }] }) } } };
  assert.deepEqual((await pickOption(yn("Do you have consistent internet access?"), ctx, P, { aiClient: ok, model: "x" })).values, ["Yes"]);
});

test("'authorized to work in the US and Canada' is not a blanket Yes; 'US or Canada' is", () => {
  assert.equal(val(yn("Are you authorized to work in the US and Canada?")), "No");
  assert.equal(val(yn("Are you legally authorized to work in the United States and Mexico?")), "No");
  assert.equal(val(yn("Are you authorized to work in the US or Canada?")), "Yes");
  assert.equal(val(yn("Are you authorized to work in the United States?")), "Yes");
});

// The owner, 2026-12-14: veteran questions are never left for the person, and a blank Profile box means none.
test("military service with a blank Profile box is No, whatever the veteran answer", () => {
  const declined = { ...P, militaryService: "", eeoVeteran: "I don't wish to answer" };
  assert.equal(val(yn("Have you served in the military?"), declined), "No");
  const notVet = { ...P, militaryService: "", eeoVeteran: "I am not a protected veteran" };
  assert.equal(val(yn("Have you served in the military?"), notVet), "No");
});

test("'United States of America' or 'USA' in the Profile still works from the US", () => {
  for (const country of ["United States of America", "USA", "U.S."]) {
    const p = { ...P, country };
    assert.equal(val(yn("Will you perform this work from the United States?"), p), "Yes", country);
    assert.equal(val(yn("Are you physically located in the United States?"), p), "Yes", country);
    assert.equal(val(yn("Do you reside in the country this role is listed in?"), { ...p, jobLocationName: "San Francisco, CA" }), "Yes", country);
  }
});

test("written-answer cleanup keeps C++, C#, F#, .NET, URLs and emails", () => {
  const clean = (x) => keepTokens(st.sanitizeText, x);
  assert.equal(clean("I write C++ and C# daily."), "I write C++ and C# daily.");
  assert.equal(clean("I built it with .NET and F#."), "I built it with .NET and F#.");
  assert.equal(clean("See https://github.com/akash/proj"), "See https://github.com/akash/proj.");
  assert.equal(clean("Email me at a@b.com, thanks"), "Email me at a@b.com, thanks.");
  // Idempotent, and the rest is still cleaned.
  const once = clean("I use C++; see https://x.io/a!");
  assert.equal(clean(once), once);
  assert.ok(!once.includes(";") && !once.includes("!"));
  // A lone + or # is still dropped.
  assert.ok(!clean("a + b # c").includes("+"));
  assert.ok(!clean("a + b # c").includes("#"));
  // The AI writer and the cover letter go through it.
  const said = (text) => ({ chat: { completions: { create: async () => ({ choices: [{ message: { content: text } }] }) } } });
  const deps = (text) => ({ aiClient: said(text), sanitizeText: st.sanitizeText, sanitizeBlock: st.sanitizeBlock, STYLE_PROMPT: "", aiTrapIn: ae.aiTrapIn, readability: null });
  const ctx = { jobTitle: "SWE", companyName: "Acme", roles: [], projects: [], education: [] };
  return answerFreeText({ label: "Which languages do you use most?" }, ctx, deps("I use C++ and C# at work.")).then((r) => assert.equal(r.answer, "I use C++ and C# at work."));
});

test("a company named Visa is not a visa question", async () => {
  const ok = { chat: { completions: { create: async () => ({ choices: [{ message: { content: JSON.stringify({ picks: ["Yes"], why: "ok" }) } }] }) } } };
  const ctx = { jobTitle: "SWE", companyName: "Visa", roles: [], projects: [], education: [] };
  assert.deepEqual((await pickOption(yn("Have you worked at Visa before?"), ctx, P, { aiClient: ok, model: "x" })).values, ["Yes"]);
  assert.equal(complianceQuestion({ label: "Why do you want to join Visa?" }, { companyName: "Visa" }), false);
  assert.equal(complianceQuestion({ label: "Do you need a visa to work at Visa?" }, { companyName: "Visa" }), true);
});

test("role key keeps the team in parentheses, drops location, work-mode and req-id tags", () => {
  assert.notEqual(roleKeyOf("Stripe", "Software Engineer (Backend)"), roleKeyOf("Stripe", "Software Engineer (Frontend)"));
  assert.notEqual(roleKeyOf("Stripe", "Software Engineer (Backend)"), roleKeyOf("Stripe", "Software Engineer"));
  assert.equal(roleKeyOf("Stripe", "Software Engineer (Backend)"), "role|stripe|software engineer backend");
  assert.equal(roleKeyOf("Acme, Inc.", "Software Engineer II (Remote)"), "role|acme inc|software engineer ii");
  assert.equal(roleKeyOf("Acme", "Software Engineer (New York, NY)"), "role|acme|software engineer");
  assert.equal(roleKeyOf("Acme", "Software Engineer (R12345)"), "role|acme|software engineer");
  assert.equal(roleKeyOf("Acme", "Software Engineer (Hybrid - SF)"), "role|acme|software engineer");
  assert.equal(roleKeyOf("Acme", "Software Engineer (US)"), "role|acme|software engineer");
  assert.equal(roleKeyOf("Acme", "Software Engineer (San Francisco)"), "role|acme|software engineer");
});

function fakeDb() {
  const store = new Map();
  const docRef = (path) => ({
    id: path.split("/").pop(), path,
    get: async () => ({ exists: store.has(path), id: path.split("/").pop(), data: () => (store.has(path) ? { ...store.get(path) } : undefined), ref: docRef(path) }),
    set: (data, opts) => { store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...data } : data); },
  });
  const runQuery = (q) => {
    const depth = q.path.split("/").length + 1;
    const docs = [...store.entries()].filter(([k, d]) => k.startsWith(q.path + "/") && k.split("/").length === depth && d[q.f] === q.v)
      .map(([k, d]) => ({ id: k.split("/").pop(), data: () => ({ ...d }), ref: docRef(k), exists: true }));
    return { empty: docs.length === 0, docs };
  };
  const colRef = (path) => ({
    doc: (id) => Object.assign(docRef(`${path}/${id}`), { collection: (sub) => colRef(`${path}/${id}/${sub}`) }),
    where: (f, op, v) => ({ limit: () => ({ _q: { path, f, v }, get: async () => runQuery({ path, f, v }) }) }),
  });
  return { collection: (name) => colRef(name), runTransaction: async (fn) => fn({ get: async (x) => (x._q ? runQuery(x._q) : x.get()), set: (ref, data, opts) => ref.set(data, opts) }), _store: store };
}

test("role key: records stored under the old key still match their own role, not their siblings", async () => {
  const db = fakeDb();
  // Stored before the fix: "(Backend)" was dropped from the key.
  db._store.set("users/u1/applications/old1", { formKey: "ashby|stripe|p1", roleKey: "role|stripe|software engineer", status: "submitted", appliedAt: "2026-11-01T00:00:00.000Z", companyName: "Stripe", jobTitle: "Software Engineer (Backend)" });
  const ev = { event: "start", source: "ashby", org: "stripe", companyName: "Stripe" };
  // The same role re-posted: a new application since 2026-12-27 (only the same form is a duplicate).
  let r = await recordEvent(db, "u1", { ...ev, formKey: "ashby|stripe|p2", postingId: "p2", jobTitle: "Software Engineer (Backend)" }, new Date("2026-12-05T00:00:00Z"));
  assert.equal(r.duplicate, false);
  // A sibling role is a new application.
  r = await recordEvent(db, "u1", { ...ev, formKey: "ashby|stripe|p3", postingId: "p3", jobTitle: "Software Engineer (Frontend)" }, new Date("2026-12-05T00:00:00Z"));
  assert.equal(r.duplicate, false);
  r = await recordEvent(db, "u1", { ...ev, formKey: "ashby|stripe|p4", postingId: "p4", jobTitle: "Software Engineer" }, new Date("2026-12-05T00:00:00Z"));
  assert.equal(r.duplicate, false);
});

test("verify: a deliberate 'N/A' from a rule is an answer, not a placeholder; from the AI it is", () => {
  const questions = [line("Middle name"), line("Anything else?")];
  const mapped = { answers: [
    { label: "Middle name", required: true, source: "rule", answers: [{ name: "q", value: "N/A" }] },
    { label: "Anything else?", required: true, source: "profile", answers: [{ name: "q", value: "n/a" }] },
  ] };
  const v = vf.verifyFourTimes(mapped, questions, P);
  assert.ok(!v.failures.some((f) => /placeholder/.test(f)), v.failures.join("; "));
  const ai = { answers: [{ label: "Middle name", required: true, source: "ai", answers: [{ name: "q", value: "N/A" }] }] };
  assert.ok(vf.verifyFourTimes(ai, questions, P).failures.some((f) => /placeholder/.test(f)));
  // Still a failure for empty or TBD from anywhere.
  const tbd = { answers: [{ label: "Middle name", required: true, source: "rule", answers: [{ name: "q", value: "TBD" }] }] };
  assert.ok(vf.verifyFourTimes(tbd, questions, P).failures.some((f) => /placeholder/.test(f)));
});

test("verify: citizenship, green card and clearance answers from the AI fail the compliance pass", () => {
  const questions = [yn("Are you a lawful permanent resident?")];
  const mapped = { answers: [{ label: "Are you a lawful permanent resident?", required: true, source: "ai", answers: [{ name: "q", value: "No" }] }] };
  assert.ok(vf.verifyFourTimes(mapped, questions, P).failures.some((f) => /compliance/.test(f)));
});

test("'5 or greater years' is a minimum of 5 (Appian, 2026-12-08: 5.8 years answered No)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.equal(eng.minYearsIn("Do you have 5 or greater years of experience?"), 5);
  assert.equal(eng.minYearsIn("Do you have five or more years of experience?"), 5);
  const q = { label: "Do you have 5 or greater years of experience?", required: true, fields: [{ name: "q", type: "multi_value_single_select", values: [{ label: "Yes", value: 1 }, { label: "No", value: 2 }] }] };
  assert.equal(eng.answerQuestion(q, { yearsOfExperience: 5.8, resumeText: "Senior Software Engineer" }, null).answers[0].value, 1);
  assert.equal(eng.answerQuestion(q, { yearsOfExperience: 4, resumeText: "Senior Software Engineer" }, null).answers[0].value, 2);
});
