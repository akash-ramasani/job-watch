// Nightly audit 2026-12-20: what went wrong in the last 24 hours, each with the real question.
const test = require("node:test");
const assert = require("node:assert/strict");
const { jobPlaceOf, locationFill, buildProfileForJob } = require("../lib/apply/ashby.cjs");
const { answerFreeText } = require("../lib/apply/ai-text.cjs");

const P = { firstName: "Akash", lastName: "Ramasani", city: "San Francisco", region: "CA", country: "United States", requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT" };
const CTX = { name: "Ada Lee", skills: "TypeScript, React, Next.js", roles: ["Senior Software Engineer at Runn Technologies"], projects: [], education: [], jobTitle: "Senior Full-Stack Engineer", companyName: "Manta Cares", jobDescription: "", today: "2026-12-20" };

/** answerFreeText with the model's drafts given in order; returns the result and how often it was asked. */
async function write(q, drafts) {
  const { sanitizeText, STYLE_PROMPT, readability } = await import("../lib/apply/style.mjs");
  const { aiTrapIn } = await import("../lib/apply/answer-engine.mjs");
  let n = 0;
  const aiClient = { chat: { completions: { create: async () => ({ choices: [{ message: { content: drafts[Math.min(n++, drafts.length - 1)] } }] }) } } };
  const r = await answerFreeText(q, CTX, { aiClient, sanitizeText, STYLE_PROMPT, aiTrapIn, readability });
  return { ...r, asked: n };
}

// Cohere: "Canada" (also open in Toronto) typed as the person's city; Ashby: "Missing entry for required field: Location".
test("a posting that names only a country gives the Location box the person's own city", () => {
  assert.equal(jobPlaceOf("Canada", "San Francisco"), null);
  assert.equal(jobPlaceOf("Germany", "San Francisco"), null);
  assert.equal(locationFill("p", "Canada", P).match, "San Francisco, California");
  assert.equal(buildProfileForJob(P, {}, { locationName: "Canada", title: "Software Engineer", companyName: "Cohere" }).presentedCity, "");
  // A city, a state and a US-wide posting read as before.
  assert.equal(jobPlaceOf("Boston, MA", "San Francisco").city, "Boston");
  assert.equal(jobPlaceOf("Utah | Hybrid", "San Francisco").city, "Salt Lake City");
  assert.equal(locationFill("p", "United States", P).match, "San Francisco, California");
});

// Cohere's own spelling: the rules read a country question, and the AI gave the legal-status answer.
test("'sponorship' is the sponsorship question, answered from the Profile", async () => {
  const E = await import("../lib/apply/answer-engine.mjs");
  const q = { label: "Do you, now or in the future, require sponorship to work in the country you currently reside in?", required: true, fields: [{ name: "q", type: "Boolean", values: ["Yes", "No"].map((o) => ({ label: o, value: o })) }] };
  assert.equal(E.classifyQuestion(q), "requiresSponsorship");
  assert.equal(E.answerQuestion(q, P, null, {}).answers[0].value, "Yes");
  assert.equal(E.answerQuestion(q, { ...P, requiresSponsorship: "No" }, null, {}).answers[0].value, "No");
  assert.equal((E.answerQuestion(q, { ...P, requiresSponsorship: "" }, null, {}).answers || []).length, 0);
});

// Manta Cares: the first text passed the checks, the "write it simpler" one was never checked.
test("the simpler rewrite never brings back a refusal or talk about itself", async () => {
  const q = { label: "Apply with your resume and, in a few sentences, tell us about the full-stack feature you're most proud of shipping to real users: the product and roughly how many people used it, one thing that broke in production, and how you fixed it.", description: "", ashbyType: "LongText" };
  const hard = "The accomplishment I consider most representative of my engineering capabilities is the comprehensive architectural transformation of the Runn Technologies advertising infrastructure, encompassing sophisticated orchestration capabilities, extensive integration responsibilities and considerable operational accountability throughout the organization.";
  const leak = "The feature I am most proud of is the Runn platform. I do not have a clear story about one thing that broke in production, so I will not make one up.";
  const r = await write(q, [hard, leak]);
  assert.equal(r.asked, 2); // the simpler text was asked for, and refused
  assert.ok(!/make one up|clear story/i.test(r.answer), r.answer);
  assert.match(r.answer, /Runn Technologies/);
  // A clean simpler text is still taken.
  assert.equal((await write(q, [hard, "I rebuilt the Runn platform. It serves 1200 customers."])).answer, "I rebuilt the Runn platform. It serves 1200 customers.");
});

// ClickHouse: "I have not done much with React state management in my work", from a resume that lists React.
test("a one-line question about the person's approach does not open on what they have not done", async () => {
  const q = { label: "What's your preferred approach to state management in React and why?", description: "", ashbyType: "String" };
  const good = "I keep state close to the component that uses it. It makes the code easy to follow.";
  assert.equal((await write(q, ["I have not done much with React state management in my work.", good])).answer, good);
  // A plain one-line question keeps its honest No.
  const plain = await write({ label: "Which of our products have you used?", description: "", ashbyType: "String" }, ["I have not used one yet.", good]);
  assert.equal(plain.answer, "I have not used one yet.");
});
