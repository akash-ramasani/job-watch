// 2026-12-11, Blank Metal (Ashby): Location said Minneapolis but "Do you currently reside within a commutable distance
// to Minneapolis, MN?" went out No; "Have you built your own skills, plugins, MCP integrations, or custom workflows in
// Claude Code or Cowork, and could you show or walk us through one in an interview?" went out No while the resume names
// Claude Code and an MCP server (the interview add-on's words were counted as skills).
const test = require("node:test");
const assert = require("node:assert/strict");

const RESUME = "senior software engineer at runn technologies. sole engineer on a typescript platform: fastify api, temporal workers running 14 workflows, an mcp server, next.js apps. builds daily with ai-assisted development tools (claude code, cursor) and has shipped production llm and agentic features on the anthropic and openai apis.";
const P = { city: "San Francisco", region: "CA", country: "United States", yearsOfExperience: 5.8, resumeText: RESUME, willingToRelocate: "Yes" };
const yn = (label) => ({ label, required: true, fields: [{ name: "q", type: "Boolean", values: [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }] }] });
const ans = async (label, p = P) => (await import("../lib/apply/answer-engine.mjs")).answerQuestion(yn(label), p, null).answers?.[0]?.value;

test("commutable distance to the city the form gives: Yes", async () => {
  const q = "Do you currently reside within a commutable distance to Minneapolis, MN?";
  assert.equal(await ans(q, { ...P, presentedCity: "Minneapolis" }), "yes");
  // Without a city on the form, the person's own city decides, as before.
  assert.equal(await ans(q, { ...P, presentedCity: "" }), "no");
  // Another city than the one the form gives is still No.
  assert.equal(await ans(q, { ...P, presentedCity: "Austin" }), "no");
});

test("built on Claude Code (MCP, workflows) with both on the resume: Yes", async () => {
  assert.equal(await ans("Have you built your own skills, plugins, MCP integrations, or custom workflows in Claude Code or Cowork, and could you show or walk us through one in an interview?"), "yes");
});

test("an AI tool the resume does not name is not a Yes", async () => {
  assert.notEqual(await ans("Have you built custom extensions for Windsurf?"), "yes");
});

test("a workshop for 30 or more people, not on the resume: still No", async () => {
  assert.equal(await ans("Have you led a technical workshop or training session for 30 or more people, and could you walk us through how you planned and ran it?"), "no");
});

test("the interview add-on does not change a plain stack question", async () => {
  assert.equal(await ans("Have you shipped and maintained production software using TypeScript, and could you walk us through one of those projects in an interview?"), "yes");
});
