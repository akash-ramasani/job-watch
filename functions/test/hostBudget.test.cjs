// The per-host request budget (lib/hostBudget.cjs): it shrinks and rests after
// a refusal, grows after a clean full run, and reads the stalest boards first.
const test = require("node:test");
const assert = require("node:assert/strict");
const { budgetNow, budgetNext, is429, cfgFor } = require("../lib/hostBudget.cjs");

test("a host starts at its default and is clamped to its floor and ceiling", () => {
  const c = cfgFor("greenhouse");
  assert.equal(budgetNow(null, "greenhouse").budget, c.start);
  assert.equal(budgetNow({ budget: 5 }, "greenhouse").budget, c.min);
  assert.equal(budgetNow({ budget: 99999 }, "greenhouse").budget, c.max);
});
test("a refusal shrinks the next budget and rests the host", () => {
  const n = budgetNext({ budget: 400 }, { refused: 3, share: 400, restUntil: 5000 }, "greenhouse");
  assert.equal(n.budget, 240);
  assert.equal(n.coolUntil, 5000);
  assert.equal(budgetNow(n, "greenhouse", 4000).resting, true);
  assert.equal(budgetNow(n, "greenhouse", 6000).resting, false);
});
test("a clean run that used the whole budget grows it; a partial one keeps it", () => {
  assert.equal(budgetNext({ budget: 400 }, { refused: 0, share: 400 }, "greenhouse").budget, 450);
  assert.equal(budgetNext({ budget: 400 }, { refused: 0, share: 120 }, "greenhouse").budget, 400);
  assert.equal(budgetNext({ budget: 1000 }, { refused: 0, share: 1000 }, "greenhouse").budget, 1000);
  assert.equal(budgetNext({ budget: 110 }, { refused: 9, share: 110 }, "greenhouse").budget, 100);
});
test("only a 429 counts as a refusal", () => {
  assert.equal(is429("HTTP 429 Too Many Requests for https://boards-api.greenhouse.io/v1/boards/x/jobs"), true);
  assert.equal(is429("HTTP 404 Not Found"), false);
});
