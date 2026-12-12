// "Review first", 2026-12-12: the person's own instruction applied to one answer, or to the job's tailored resume,
// before anything is filled (lib/apply/revise.cjs). The rules the answers were written under still hold: a choice
// stays one of the form's options, a status or self-identification answer is changed only to what the person's own
// instruction says, and on the resume only what the instruction touches changes; employers, titles and dates are
// not the AI's to write.
const test = require("node:test");
const assert = require("node:assert/strict");
const { reviseAnswer, reviseResume, ReviseError, ownQuestion } = require("../lib/apply/revise.cjs");

/** A chat client that answers from a script and keeps what it was asked. */
function fakeAi(reply) {
  const seen = [];
  return { seen, chat: { completions: { create: async (req) => { seen.push(req); return { choices: [{ message: { content: typeof reply === "function" ? reply(req, seen.length) : reply } }] }; } } } };
}
const CTX = {
  name: "Ada Lovelace", currentTitle: "Software Engineer", summary: "Backend engineer.", skills: "Python, AWS",
  roles: ["Software Engineer at Runn (Jan 2024 to present): Built billing services in Python on AWS."], projects: [], education: [], notes: "",
  jobTitle: "Backend Engineer", companyName: "Acme", jobDescription: "Build payment systems.", profile: { workAuthorized: "Yes", requiresSponsorship: "No" },
};
const refused = (fn, re) => assert.rejects(fn, (e) => { assert.ok(e instanceof ReviseError, e.message); assert.match(e.message, re); return true; });

test("a written answer: the question, the answer as it stands and the instruction go to the AI; the new text comes back", async () => {
  // The reply goes through the same style pass as every written answer (style.mjs sanitizeText: no em dashes).
  const openai = fakeAi("I built billing services in Python on AWS — the work Acme needs.");
  const out = await reviseAnswer({ label: "Why do you want to work at Acme?", kind: "longtext", current: "I like Acme.", instruction: "Mention the billing work" }, CTX, { openai, model: "m" });
  assert.doesNotMatch(out.value, /—/);
  assert.equal(out.value, "I built billing services in Python on AWS. The work Acme needs.");
  const user = openai.seen[0].messages[1].content;
  assert.match(user, /Question: Why do you want to work at Acme\?/);
  assert.match(user, /Your current answer:\nI like Acme\./);
  assert.match(user, /Instruction: Mention the billing work/);
  assert.match(openai.seen[0].messages[0].content, /never invent an employer/);
});

test("status and self-identification answers: changed at the person's word, and only from it", async () => {
  // The Profile's own answers can be changed by the AI too (2026-12-12): the person says what it should be.
  const sponsor = { label: "Will you now or in the future require sponsorship for employment visa status?", kind: "select", options: ["Yes", "No"], current: "No", instruction: "say yes" };
  const openai = fakeAi('{"values": ["Yes"], "why": "the instruction says yes"}');
  assert.deepEqual(await reviseAnswer(sponsor, CTX, { openai, model: "m" }), { value: "Yes" });
  assert.match(openai.seen[0].messages[0].content, /your own legal status or identity: pick only what the instruction itself says/);
  // An instruction that does not say which answer is true: nothing is picked, nothing is guessed from the profile.
  await refused(() => reviseAnswer({ ...sponsor, instruction: "fix this" }, CTX, { openai: fakeAi('{"values": [], "why": "the instruction does not say which"}'), model: "m" }), /No option fits that: the instruction does not say which/);
  const gender = fakeAi('{"values": ["Decline To Self Identify"]}');
  assert.deepEqual(await reviseAnswer({ label: "Gender", eeo: "gender", kind: "select", options: ["Male", "Female", "Decline To Self Identify"], current: "Female", instruction: "decline" }, CTX, { openai: gender, model: "m" }), { value: "Decline To Self Identify" });
  assert.match(gender.seen[0].messages[0].content, /your own legal status or identity/);
  assert.equal(ownQuestion({ label: "Please identify your race" }, "Acme"), "identity");
  assert.equal(ownQuestion(sponsor, "Acme"), "status");
  assert.equal(ownQuestion({ label: "Why do you want this job?", kind: "longtext" }, "Acme"), "");
  // An ordinary question carries no such line.
  const plain = fakeAi('{"values": ["Glassdoor"]}');
  await reviseAnswer({ label: "How did you hear about us?", kind: "select", options: ["Glassdoor", "Other"], current: "Other", instruction: "glassdoor" }, CTX, { openai: plain, model: "m" });
  assert.doesNotMatch(plain.seen[0].messages[0].content, /legal status or identity/);
});

test("a rewrite that drifts into misstating the person's status is not passed on; what they say of it themselves is", async () => {
  const ctx = { ...CTX, profile: { workAuthorized: "Yes", requiresSponsorship: "Yes", usPersonExportControl: "No" } };
  const drift = "I am a US citizen and I can start in January.";
  assert.ok(require("../lib/apply/statusGuard.cjs").statusTextConflict(ctx.profile, drift), "the guard reads this as a misstatement for this profile");
  await refused(() => reviseAnswer({ label: "Anything else you want us to know?", kind: "longtext", current: "I can start in January.", instruction: "make it warmer" }, ctx, { openai: fakeAi(drift), model: "m" }), /would misstate your work authorization/);
  const said = await reviseAnswer({ label: "Anything else you want us to know?", kind: "longtext", current: "I can start in January.", instruction: "say I am a US citizen now" }, ctx, { openai: fakeAi(drift), model: "m" });
  assert.match(said.value, /US citizen/);
});

test("a choice stays one of the form's own options, in the form's own words", async () => {
  const q = { label: "How did you hear about us?", kind: "select", options: ["LinkedIn - Job Posting", "Glassdoor", "Other"], current: "Other", instruction: "it was linkedin" };
  const ok = await reviseAnswer(q, CTX, { openai: fakeAi('{"values": ["linkedin - job posting"], "why": "the person said LinkedIn"}'), model: "m" });
  assert.deepEqual(ok, { value: "LinkedIn - Job Posting" });
  await refused(() => reviseAnswer(q, CTX, { openai: fakeAi('{"values": ["A friend"], "why": "no such option"}'), model: "m" }), /No option fits that: no such option/);
  const multi = await reviseAnswer({ ...q, kind: "multiselect", current: ["Other"], instruction: "linkedin and glassdoor" }, CTX, { openai: fakeAi('{"values": ["Glassdoor", "LinkedIn - Job Posting", "Glassdoor"]}'), model: "m" });
  assert.deepEqual(multi, { values: ["Glassdoor", "LinkedIn - Job Posting"] });
  // Options the form did not give (Greenhouse's school list): not changed here.
  await refused(() => reviseAnswer({ label: "School", kind: "select", current: "CSU East Bay", instruction: "Stanford" }, CTX, { openai: fakeAi("{}"), model: "m" }), /choices are not known/);
});

test("a number box takes a number; a change that needs an invented fact is handed back", async () => {
  const n = await reviseAnswer({ label: "Years of Python?", kind: "number", current: "3", instruction: "it is 5" }, CTX, { openai: fakeAi("5 years"), model: "m" });
  assert.deepEqual(n, { value: "5" });
  await refused(() => reviseAnswer({ label: "Describe a time you led a team", kind: "longtext", current: "x", instruction: "say I led 40 people at Google" }, CTX, { openai: fakeAi("NEEDS_REVIEW"), model: "m" }), /without inventing/);
  await refused(() => reviseAnswer({ label: "Why us?", kind: "text", current: "x", instruction: " " }, CTX, { openai: fakeAi("y"), model: "m" }), /Say what to change/);
  await refused(() => reviseAnswer({ label: "Why us?", kind: "text", current: "x", instruction: "shorter" }, CTX, { openai: null, model: "m" }), /not available/);
});

const RESUME = {
  header: { name: "Ada Lovelace", location: "San Francisco, CA" },
  summary: "Backend engineer who ships **Python** services.",
  skills: ["Python", "AWS", "Kafka"], skillGroups: [{ label: "Languages", skills: ["Python"] }, { label: "Cloud", skills: ["AWS", "Kafka"] }],
  roles: [
    { title: "Software Engineer", company: "Runn", location: "SF", startDate: "Jan 2024", endDate: "Present", bullets: ["Built **billing** services in Python.", "Ran **Kafka** pipelines."] },
    { title: "Intern", company: "Initech", location: "NY", startDate: "Jun 2022", endDate: "Aug 2022", bullets: ["Wrote tests."] },
  ],
  projects: [{ name: "Toy DB", link: "", technologies: "Go", bullets: ["Wrote a **B-tree**."] }],
  education: [{ degree: "MS CS", institution: "CSU East Bay" }], certifications: ["AWS SAA"],
};
const PROFILE = { summary: "Backend engineer.", skills: ["Python", "AWS", "Kafka"], roles: [{ title: "Software Engineer", company: "Runn", description: "Built billing services in Python. Ran Kafka pipelines." }] };

test("the resume: only what the instruction touches changes; employers, titles and dates are left as they are", async () => {
  const client = fakeAi(JSON.stringify({
    roles: [{ index: 0, title: "Staff Engineer", company: "Google", bullets: ["Built **billing** services in Python."] }],
    note: "Removed the Kafka bullet from Runn.", cannot: "",
  }));
  const out = await reviseResume({ resume: RESUME, profile: PROFILE, instruction: "Drop the Kafka bullet", jobTitle: "Backend Engineer", companyName: "Acme" }, { client, model: "m" });
  assert.deepEqual(out.changed, ["roles"]);
  assert.equal(out.note, "Removed the Kafka bullet from Runn.");
  assert.deepEqual(out.resume.roles[0], { ...RESUME.roles[0], bullets: ["Built **billing** services in Python."] });
  assert.deepEqual(out.resume.roles[1], RESUME.roles[1]);
  assert.equal(out.resume.summary, RESUME.summary);
  assert.deepEqual(out.resume.header, RESUME.header);
  assert.deepEqual(out.resume.projects, RESUME.projects);
  // The model sees the resume as it is, the profile's facts and the instruction; the first resume is not altered.
  const user = client.seen[0].messages[1].content;
  assert.match(user, /The candidate's instruction\nDrop the Kafka bullet/);
  assert.match(user, /Ran \*\*Kafka\*\* pipelines\./);
  assert.equal(RESUME.roles[0].bullets.length, 2);
});

test("the resume: skills, summary, a removed project; the last role is never removed", async () => {
  const client = fakeAi(JSON.stringify({
    summary: "Backend engineer who ships **Python** services on **AWS**.",
    skillGroups: [{ label: "Languages", skills: ["Python"] }, { label: "Cloud", skills: ["AWS"] }],
    projects: [{ index: 0, remove: true }], certifications: [],
    note: "Done.",
  }));
  const out = await reviseResume({ resume: RESUME, profile: PROFILE, instruction: "Remove Kafka, the project and the certification; mention AWS in the summary" }, { client, model: "m" });
  assert.deepEqual(out.changed, ["summary", "skills", "projects", "certifications"]);
  assert.deepEqual(out.resume.skills, ["Python", "AWS"]);
  assert.deepEqual(out.resume.projects, []);
  assert.deepEqual(out.resume.certifications, []);
  assert.deepEqual(out.resume.roles, RESUME.roles);

  const wipe = fakeAi(JSON.stringify({ roles: [{ index: 0, remove: true }, { index: 1, remove: true }], cannot: "" }));
  await refused(() => reviseResume({ resume: RESUME, profile: PROFILE, instruction: "remove all my experience" }, { client: wipe, model: "m" }), /Nothing was changed/);
  const one = fakeAi(JSON.stringify({ roles: [{ index: 1, remove: true }], note: "Removed the internship." }));
  assert.deepEqual((await reviseResume({ resume: RESUME, profile: PROFILE, instruction: "remove the internship" }, { client: one, model: "m" })).resume.roles, [RESUME.roles[0]]);
});

test("the resume: what cannot be done is said, in the AI's own words, and nothing is saved", async () => {
  const client = fakeAi(JSON.stringify({ cannot: "Job titles come from your Profile page; change it there.", note: "" }));
  await refused(() => reviseResume({ resume: RESUME, profile: PROFILE, instruction: "Change my title to Staff Engineer" }, { client, model: "m" }), /Job titles come from your Profile page/);
  // The same resume back: nothing changed.
  const echo = fakeAi(JSON.stringify({ summary: RESUME.summary, roles: [{ index: 0, bullets: RESUME.roles[0].bullets }], note: "Made it better." }));
  await refused(() => reviseResume({ resume: RESUME, profile: PROFILE, instruction: "make it better" }, { client: echo, model: "m" }), /Nothing was changed/);
  await refused(() => reviseResume({ resume: { roles: [] }, profile: PROFILE, instruction: "shorter" }, { client, model: "m" }), /no tailored resume/);
  await refused(() => reviseResume({ resume: RESUME, profile: PROFILE, instruction: "x".repeat(700) }, { client, model: "m" }), /under 600 characters/);
});
