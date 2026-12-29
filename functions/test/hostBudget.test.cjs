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

test("after a refusal the budget stays under the refused level, and probes higher only later", () => {
  const { CEIL_KEEP, CEIL_PROBE_MS, CEIL_SEEK_MS } = require("../lib/hostBudget.cjs");
  const t0 = 1_000_000;
  let st = budgetNext({ budget: 1000 }, { refused: 3, share: 1000, restUntil: t0 + 300000, nowMs: t0 }, "greenhouse");
  assert.equal(st.budget, 600);
  assert.equal(st.ceil, 1000);
  assert.equal(st.ceilN, 1);
  for (let i = 0; i < 29; i++) st = budgetNext(st, { share: st.budget, nowMs: t0 + (i + 1) * 120000 }, "greenhouse");
  assert.equal(st.budget, Math.floor(1000 * CEIL_KEEP)); // 850 after 58 minutes: held, not climbing back into the limit
  // Refused once: a first sighting of the limit, tried 5% higher after an hour.
  st = budgetNext(st, { share: st.budget, nowMs: t0 + CEIL_SEEK_MS + 1 }, "greenhouse");
  assert.ok(st.ceil > 1000 && st.budget > 850);
  const t1 = t0 + CEIL_SEEK_MS + 2;
  const again = budgetNext({ ...st, budget: 880 }, { refused: 1, share: 880, nowMs: t1 }, "greenhouse");
  assert.equal(again.ceil, 880); // a lower refusal lowers the remembered level
  assert.equal(again.ceilN, 2);
  // Refused twice: that is the limit. An hour later it is left alone; six hours later it is tried again.
  let held = budgetNext(again, { share: again.budget, nowMs: t1 + CEIL_SEEK_MS + 1 }, "greenhouse");
  assert.equal(held.ceil, 880);
  held = budgetNext(held, { share: held.budget, nowMs: t1 + CEIL_PROBE_MS + 1 }, "greenhouse");
  assert.equal(held.ceil, 924);
  assert.equal(held.ceilN, 2);
});

test("a level learned before the count (no ceilN) is sought hourly", () => {
  const { CEIL_SEEK_MS } = require("../lib/hostBudget.cjs");
  const st = budgetNext({ budget: 677, ceil: 797, ceilAt: 5_000_000 }, { share: 339, allowed: 339, elapsedMs: 60000, nowMs: 5_000_000 + CEIL_SEEK_MS }, "greenhouse");
  assert.equal(st.ceil, 837);
  assert.equal(st.ceilN, undefined);
  assert.equal(st.budget, 702, "25 more for a one-minute run, under 85% of the new level (711)");
});
