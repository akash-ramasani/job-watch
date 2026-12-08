// Chainguard, 2026-12-08: "Which of the following best describes you?" offered
// "I am an AI, bot, or automated program." and "I am a human."; the AI picker
// chose the first and the review passed it.
const test = require("node:test");
const assert = require("node:assert");
const { withBotAnswers } = require("../lib/apply/review.cjs");

const mk = (label, vals) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: vals.map((l, i) => ({ label: l, value: i })) }] });

test("a person-or-bot question is answered as a human", async () => {
  const { answerQuestion } = await import("../lib/apply/answer-engine.mjs");
  const a = answerQuestion(mk("Which of the following best describes you?", ["I am an AI, bot, or automated program. ", "I am a human. "]), {}, null);
  assert.deepStrictEqual(a.answers, [{ name: "q", value: 1 }]);
  const b = answerQuestion(mk("Are you a human?", ["A bot", "A real person"]), {}, null);
  assert.deepStrictEqual(b.answers, [{ name: "q", value: 1 }]);
});

test("ordinary options that mention AI are not a person-or-bot question", async () => {
  const { humanOption } = await import("../lib/apply/answer-engine.mjs");
  assert.strictEqual(humanOption(mk("Which area interests you most?", ["AI", "Infrastructure", "Product"])), null);
  assert.strictEqual(humanOption(mk("Your background?", ["I am a machine learning engineer", "I am a person who likes data"])), null);
});

test("the review holds an answer that says the applicant is a bot, and nothing else", () => {
  const items = [
    { question: "Which of the following best describes you?", answer: "I am an AI, bot, or automated program. " },
    { question: "Tell us about yourself", answer: "I am an AI engineer at Runn and I use AI tools every day." },
    { question: "Area", answer: "AI" },
  ];
  const out = withBotAnswers([], items);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].question, "Which of the following best describes you?");
  assert.strictEqual(out[0].severity, "wrong");
});
