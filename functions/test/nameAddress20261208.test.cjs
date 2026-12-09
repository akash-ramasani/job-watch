// FanDuel and CoreWeave, 2026-12-08.
const test = require("node:test");
const assert = require("node:assert");

const profile = { firstName: "Akash", lastName: "Ramasani", addressLine1: "1025 Sutter St", addressLine2: "Apt 20", city: "San Francisco", region: "California", postalCode: "94109", country: "United States" };
const text = (label, name = "q") => ({ label, required: true, fields: [{ name, type: "input_text", values: [] }] });

test("legal first and last name in one box is the full name", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  for (const l of ["Please list legal first and last name", "Legal first & last name", "Full legal name", "First and last name"]) {
    assert.strictEqual(answerQuestion(text(l), profile, null).answers[0]?.value, "Akash Ramasani", l);
  }
  assert.strictEqual(answerQuestion(text("Legal last name"), profile, null).answers[0]?.value, "Ramasani");
  assert.strictEqual(answerQuestion(text("Legal first name"), profile, null).answers[0]?.value, "Akash");
});

test("a where-are-you question does not split the legal address into parts", async () => {
  const { mapForm } = await import("../lib/apply/answer-engine.mjs");
  const qs = [text("Where are you currently located? (city, state)", "loc"), text("Legal Address ", "addr")];
  const out = mapForm(qs, profile, null);
  assert.strictEqual(out.answers[1].answers[0]?.value, "1025 Sutter St, Apt 20, San Francisco, CA 94109");
  // Real parts still split it: line 1 in the address box.
  const parts = mapForm([text("Address", "a1"), text("City", "c"), text("Postal Code", "z")], profile, null);
  assert.strictEqual(parts.answers[0].answers[0]?.value, "1025 Sutter St");
});

test("the review holds a one-name answer to a both-names box and a street-only legal address", () => {
  const { withShapeChecks } = require("../lib/apply/review.cjs");
  const items = [
    { question: "Please list legal first and last name", answer: "Ramasani" },
    { question: "Legal Address", answer: "1025 Sutter St" },
    { question: "Address Line 1", answer: "1025 Sutter St" },
    { question: "Last Name", answer: "Ramasani" },
    { question: "Full legal name", answer: "Akash Ramasani" },
    { question: "Home address", answer: "1025 Sutter St, Apt 20, San Francisco, CA 94109" },
    { question: "Email address", answer: "a@b.com" },
  ];
  const out = withShapeChecks([], items, profile);
  assert.deepStrictEqual(out.map((i) => i.question).sort(), ["Legal Address", "Please list legal first and last name"]);
  assert.ok(out.every((i) => i.severity === "wrong"));
});
