"use strict";
// The job field (lib/jdExtract.cjs). Fixture: 12 Redwood Materials postings as Greenhouse served them on 2026-12-07.
const test = require("node:test");
const assert = require("node:assert/strict");
const jd = require("../lib/jdExtract.cjs");
const posts = require("./fixtures/jd-redwood.json").map((p) => ({ title: p.t, parts: [{ html: jd.decode(p.h) }] }));

function seeded() { const state = jd.loadState(null); for (const p of posts) jd.observe(state, p.title, p.parts); return state; }

test("Redwood: the job stays word for word, pay and company text are taken out", () => {
  const state = seeded();
  const r = jd.structure(posts[0], state);
  const f = r.fields;
  assert.match(f.jd, /^## Solutions Engineer, Energy Storage/);
  assert.match(f.jd, /## Responsibilities will include:/);
  assert.match(f.jd, /## Desired Qualifications/);
  assert.doesNotMatch(f.jd, /was founded in 2017/);
  assert.doesNotMatch(f.jd, /We collect personal information/);
  assert.equal(f.jdFallback, false);
  assert.deepEqual({ min: f.pay.min, max: f.pay.max, currency: f.pay.currency, period: f.pay.period }, { min: 125000, max: 165000, currency: "USD", period: "year" });
  const kinds = Object.values(r.blocks).map((b) => b.kind);
  assert.ok(kinds.includes("company") && kinds.includes("legal"));
  assert.equal(f.companyBlocks.length, Object.keys(r.blocks).length);
  // Word for word: every line of the job field is a block of the posting.
  const original = new Set(jd.blocks(posts[0].parts[0].html).map((b) => b.text));
  for (const line of f.jd.split("\n").filter(Boolean)) assert.ok(original.has(line.replace(/^(## |- )/, "")), line.slice(0, 60));
});

test("a company not yet counted keeps its text in the job (only legal wording goes)", () => {
  const r = jd.structure(posts[0], jd.loadState(null));
  assert.match(r.fields.jd, /was founded in 2017/);
  assert.match(r.fields.jd, /Responsibilities will include/);
});

test("counts: a title is counted once, and the state survives storing", () => {
  const state = jd.loadState(null);
  assert.equal(jd.observe(state, posts[1].title, posts[1].parts), true);
  assert.equal(jd.observe(state, posts[1].title, posts[1].parts), false);
  assert.equal(jd.observe(state, `Senior ${posts[1].title} (Remote)`, posts[1].parts), false);
  const full = seeded(); const back = jd.loadState(jd.saveState(full));
  assert.equal(back.titles.size, full.titles.size);
  assert.equal(back.counts.size, full.counts.size);
  assert.equal(jd.structure(posts[0], back).fields.jd, jd.structure(posts[0], seeded()).fields.jd);
});

test("job text is never set aside for looking like company text", () => {
  const html = "<h3>About us</h3><p>Acme builds rockets for everyone and has done so for many years across the world.</p><p>In this job you will own the telemetry pipeline end to end and work with the avionics group every day of the week.</p><h3>Requirements</h3><ul><li>Five years of Python</li><li>Acme is an equal opportunity employer</li></ul>";
  const state = jd.loadState(null);
  const about = "<h3>About us</h3><p>Acme builds rockets for everyone and has done so for many years across the world.</p>";
  for (const t of ["Welder", "Accountant", "Recruiter", "Designer", "Machinist"]) jd.observe(state, t, [{ html: `${about}<p>Some text about ${t} work that is unique to this job and long enough.</p>` }]);
  const f = jd.structure({ title: "Telemetry Engineer", parts: [{ html }] }, state).fields;
  assert.doesNotMatch(f.jd, /builds rockets/);
  assert.match(f.jd, /own the telemetry pipeline/);
  assert.match(f.jd, /- Five years of Python/);
  assert.match(f.jd, /- Acme is an equal opportunity employer/); // a bullet under a job heading always stays
});

test("a posting that would keep almost nothing is kept whole and marked", () => {
  const state = jd.loadState(null);
  const body = "<h3>About us</h3><p>" + "We are a friendly company that makes very good things for people. ".repeat(12) + "</p>";
  for (const t of ["A one", "B two", "C three", "D four", "E five"]) jd.observe(state, t, [{ html: body }]);
  const f = jd.structure({ title: "Talent community", parts: [{ html: body }] }, state).fields;
  assert.equal(f.jdFallback, true);
  assert.match(f.jd, /friendly company/);
});

test("who can apply is copied; pay with several ranges stays as text", () => {
  const f = jd.structure({ title: "Analyst", parts: [{ html: "<p>We do not offer visa sponsorship for this position.</p><p>The salary range in California is $100,000 - $120,000.</p><p>The salary range in New York is $110,000 - $130,000.</p><p>You will analyse a great many things and write clear reports about them for the team.</p>" }] }, jd.loadState(null)).fields;
  assert.equal(f.jdEligibility[0].kind, "sponsorship");
  assert.equal(f.pay.text.length, 2);
  assert.equal(f.pay.min, undefined);
  assert.doesNotMatch(f.jd, /\$100,000/);
});

test("no description: nothing to store", () => {
  assert.equal(jd.structure({ title: "x", parts: [{ html: "" }] }, jd.loadState(null)).fields, null);
});

test("the board's own parts: a company part is marked, a qualifications part is a job section", () => {
  const state = jd.loadState(null);
  const co = "Globex is a worldwide maker of fine widgets with offices in forty countries and a long history.";
  for (const t of ["A one", "B two", "C three", "D four", "E five"]) jd.observe(state, t, [{ label: "company", html: `<p>${co}</p>` }, { label: "job", html: `<p>Work on ${t} things all day long, every day, with care and attention.</p>` }]);
  const r = jd.structure({ title: "Widget Tester", parts: [{ label: "company", html: `<p>${co}</p>` }, { label: "job", html: "<p>Test widgets carefully and report every defect you find to the line lead before the shift ends.</p>" }, { label: "job", head: "Qualifications", html: "<ul><li>Steady hands</li></ul>" }] }, state);
  assert.doesNotMatch(r.fields.jd, /Globex/);
  assert.match(r.fields.jd, /## Qualifications\n- Steady hands/);
  assert.equal(Object.values(r.blocks)[0].kind, "company");
});

test("what the AI reads: the job field, plus who-can-apply sentences that sat in company text", () => {
  const job = { jd: "## Role\n" + "You will build things. ".repeat(12), jdEligibility: [{ kind: "sponsorship", sentence: "We do not sponsor visas." }, { kind: "sponsorship", sentence: "We do not sponsor visas." }] };
  const t = jd.aiJobText(job);
  assert.ok(t.startsWith(job.jd));
  assert.match(t, /## Who can apply\n- We do not sponsor visas\.$/);
  assert.equal(jd.aiJobText({ jd: job.jd + " We do not sponsor visas.", jdEligibility: job.jdEligibility }), job.jd + " We do not sponsor visas.");
  assert.equal(jd.aiJobText({ jd: "short" }), null);
  assert.equal(jd.aiJobText({ fullDescription: "x".repeat(900) }), null);
});

test("a posting not held: pay and legal wording out, the job word for word", () => {
  const t = jd.aiTextFromHtml(posts[0].parts[0].html);
  assert.match(t, /Responsibilities will include/);
  assert.doesNotMatch(t, /We collect personal information/);
  assert.doesNotMatch(t, /\$125,000/);
  assert.equal(jd.aiTextFromHtml(""), null);
});

test("application answers are given the job field, not the whole posting", () => {
  const { aiContext } = require("../lib/apply/ai-text.cjs");
  const base = { title: "T", companyName: "C", descriptionHtml: posts[0].parts[0].html };
  const stored = aiContext({ fullName: "A" }, {}, { ...base, jdText: "## Role\nOnly the job." });
  assert.equal(stored.jobDescription, "## Role\nOnly the job.");
  const fresh = aiContext({ fullName: "A" }, {}, base);
  assert.match(fresh.jobDescription, /Desired Qualifications/);
  assert.doesNotMatch(fresh.jobDescription, /We collect personal information/);
});

test("the scorer reads the job field when given one", async () => {
  const { assessJobFit } = require("../lib/jobFit.cjs");
  let sent = null;
  const client = { chat: { completions: { create: async (req) => { sent = JSON.stringify(req); return { choices: [{ message: { content: "{}" } }] }; } } } };
  await assessJobFit({ client, model: "m", profileText: "p", jobTitle: "T", jobDescription: "FULL-POSTING", jobJd: "JOB-FIELD" });
  assert.ok(sent.includes("JOB-FIELD") && !sent.includes("FULL-POSTING"));
  await assessJobFit({ client, model: "m", profileText: "p", jobTitle: "T", jobDescription: "FULL-POSTING" });
  assert.ok(sent.includes("FULL-POSTING"));
});

test("a state lie-detector notice is legal wording", () => {
  assert.equal(jd.legalStrict("It is unlawful in Massachusetts to require or administer a lie detector test as a condition of employment or continued employment. An employer who violates this law shall be subject to criminal penalties and civil liability."), true);
});
