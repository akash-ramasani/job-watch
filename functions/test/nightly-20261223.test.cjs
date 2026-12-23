// Nightly audit 2026-12-23: what went out wrong in the last 24 hours, each with the real wording.
const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseResumeLocation } = require("../lib/resumeLocation.cjs");
const { jobMatchesLocationFilter, extractLocationTokens } = require("../index.js").__internals;

const ROLES = [
  { title: "Senior Software Engineer", company: "Runn Technologies", startDate: "2026-06", endDate: "", description: "Sole engineer on a TypeScript platform rebuild, Fastify API, Temporal worker" },
  { title: "Senior Software Engineer", company: "Compass Group", startDate: "2024-08", endDate: "2026-05", description: "Led a zero-downtime DB2 to PostgreSQL migration" },
  { title: "Software Development Engineer II", company: "Oracle", startDate: "2022-05", endDate: "2024-07", description: "Python, FastAPI and Flask on Oracle Cloud Infrastructure" },
];
const P = { firstName: "Akash", lastName: "Ramasani", city: "San Francisco", region: "CA", country: "United States", yearsOfExperience: 5.8,
  resumeText: ROLES.map((r) => `${r.title} ${r.company} ${r.description}`).join(" "), roles: ROLES, todayISO: "2026-12-23" };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const txt = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });
const ask = async (q) => (await import("../lib/apply/answer-engine.mjs")).answerQuestion(q, P, null);

// Stevens (Workday, 5 tries): "1-2 / 3-5 / 6+" with no zero. Left to the AI it picked "1-2" beside "No" to supervisory
// experience, the review called it wrong three times, and the fourth try picked "3-5", which went out.
test("supervisory years and direct reports with no 'none' option are for the person, never the AI", async () => {
  for (const label of ["How many years of supervisory experience do you have?", "How many direct reports have you supervised?"]) {
    const r = await ask(sel(label, ["1-2", "3-5", "6+"]));
    assert.deepEqual(r.answers, [], label);
    assert.match(r.note || r.reason || JSON.stringify(r), /only you can answer/i, label);
  }
});
test("direct reports with a zero option, or in a text box, are zero from the resume", async () => {
  assert.equal((await ask(sel("How many direct reports have you supervised?", ["0", "1-2", "3-5", "6+"]))).answers[0].value, "0");
  assert.equal((await ask(sel("How many direct reports have you supervised?", ["None", "1-2", "3+"]))).answers[0].value, "None");
  assert.equal((await ask(txt("How many people have you managed?"))).answers[0].value, "0");
  // The plain career years and the Yes/No beside it are unchanged.
  assert.equal((await ask(txt("How many years of experience do you have?"))).answers[0].value, "5.8");
  assert.equal((await ask(sel("Do you have supervisory experience?", ["Yes", "No"]))).answers[0].value, "No");
});

// Locations the feed met on Dec 22.
const inFeed = (l) => jobMatchesLocationFilter({ title: "Software Engineer", locationTokens: extractLocationTokens(l) });
test("a city written as a web slug and a misspelt 'United Sates' are US, a slug abroad is not", () => {
  for (const l of ["san-mateo", "United Sates", "san-francisco", "new-york", "Delaware County"]) assert.equal(inFeed(l), true, l);
  for (const l of ["sao-paulo", "tel-aviv"]) assert.equal(inFeed(l), false, l);
});
test("bases and towns read as the state's main city get their own place", () => {
  const city = (l) => chooseResumeLocation({ locationName: l }).display;
  assert.equal(city("USA SC Shaw"), "Sumter, SC");
  assert.equal(city("Joint Base Langley-Eustis, VA"), "Hampton, VA");
  assert.equal(city("NC-Ballantyne Car Care Plus"), "Charlotte, NC");
  assert.equal(city("Studio City California United States"), "Los Angeles, CA");
  assert.match(city("WESTWORTH, TX"), /^(Fort Worth|Dallas), TX$/); // Fort Worth's metro
  assert.equal(city("Pecan Island, LA"), "Abbeville, LA");
  assert.equal(city("Herber Springs, Arkansas, United States "), "Heber Springs, AR");
});
test("a county named after a state is that state only where the state has one", () => {
  const city = (l) => chooseResumeLocation({ locationName: l }).display;
  assert.equal(city("Oklahoma County"), "Oklahoma City, OK");
  assert.equal(city("Delaware County"), "San Francisco, CA"); // a State of Oklahoma job; no state named
  assert.equal(city("Washington County, OR"), "Portland, OR");
  assert.equal(city("Texas County, MO"), "Kansas City, MO");
  assert.equal(city("Delaware County, PA"), "Philadelphia, PA");
});
