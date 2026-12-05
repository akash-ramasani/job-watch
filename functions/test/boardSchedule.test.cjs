// The board reading schedule (lib/boardSchedule.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../lib/boardSchedule.cjs");

const NOON = Date.parse("2026-12-02T20:00:00Z"); // Wednesday noon Pacific
const NIGHT = Date.parse("2026-12-02T10:00:00Z"); // Wednesday 2 AM Pacific
const MIN = 60 * 1000;

test("a board never read comes first; a busy board beats a quiet one", () => {
  const e = { hot: { ok: NOON - 2 * MIN, w: S.seedWeight(40, 4), wt: NOON }, quiet: { ok: NOON - 2 * MIN, w: 0.1, wt: NOON }, fresh: null };
  assert.deepEqual(S.pickBoards(["quiet", "hot", "fresh"], (id) => e[id], 2, NOON), ["fresh", "hot"]);
});
test("the whole budget is spent, the likeliest boards first", () => {
  const e = { a: { ok: NOON - 2 * MIN, w: 5, wt: NOON }, b: { ok: NOON - 2 * MIN, w: 50, wt: NOON }, c: { ok: NOON - 2 * MIN, w: 0.1, wt: NOON } };
  assert.deepEqual(S.pickBoards(["a", "b", "c"], (id) => e[id], 3, NOON, { maxAgeMs: 60 * MIN }), ["b", "a", "c"]);
});
test("a board whose turn has come is read before a merely likely one", () => {
  const e = { old: { ok: NOON - 90 * MIN, w: 0.05, wt: NOON }, hot: { ok: NOON - 2 * MIN, w: 200, wt: NOON } };
  assert.deepEqual(S.pickBoards(["hot", "old"], (id) => e[id], 1, NOON, { maxAgeMs: 60 * MIN }), ["old"]);
});
test("turns take their share of the budget: the longest wait follows from it", () => {
  assert.equal(S.maxAgeFor(1757, 400), (1757 * S.RUN_MS) / (0.5 * 400)); // ~17.6 minutes
  assert.equal(S.maxAgeFor(1757, 20), S.MAX_AGE_CAP_MS);
  assert.equal(S.maxAgeFor(100, 1000), 2 * S.RUN_MS);
});
test("a busy board is likelier by day than at night", () => {
  const w = S.seedWeight(10, 4);
  assert.ok(S.chance({ w, wt: NOON }, NOON - 2 * MIN, NOON) > 3 * S.chance({ w, wt: NIGHT }, NIGHT - 2 * MIN, NIGHT));
});
test("the weight decays by half in a week and grows with what a read finds", () => {
  const week = 7 * 24 * 3600 * 1000;
  assert.ok(Math.abs(S.weightNow({ w: 8, wt: NOON - week }, NOON) - 4) < 0.01);
  const o = S.observe({ w: 8, wt: NOON - week }, 3, NOON);
  assert.ok(Math.abs(o.w - 7) < 0.01);
  assert.equal(o.lm, NOON);
  assert.equal(S.observe({ w: 1, wt: NOON, lm: 5 }, 0, NOON).lm, 5);
});
test("a board that just posted is looked at again soon", () => {
  const base = { w: 0.5, wt: NOON };
  const quiet = S.chance(base, NOON - 4 * MIN, NOON);
  const burst = S.chance({ ...base, lm: NOON - 5 * MIN }, NOON - 4 * MIN, NOON);
  assert.ok(burst > quiet * 4);
});
test("weekends count for less", () => {
  const sat = Date.parse("2026-12-05T20:00:00Z");
  assert.ok(S.clock(sat) < S.clock(NOON) / 2);
});
test("starting weights come from the record of matching postings", () => {
  const day = 24 * 3600 * 1000;
  const rows = [{ feedId: "a", t: NOON - day }, { feedId: "a", t: NOON - 2 * day }, { feedId: "b", t: NOON - 10 * day }, { feedId: "old", t: NOON - 90 * day }];
  const s = S.seedsFromHistory(rows, NOON, 45);
  assert.ok(s.a > s.b);
  assert.equal(s.old, undefined);
});
test("freshness is kept per day", () => {
  let f = S.addFreshness(null, [1, 5, 30, 200], "2026-12-05");
  assert.deepEqual([f.n, f.in2, f.in10, f.in60, f.maxMin], [4, 1, 2, 3, 200]);
  f = S.addFreshness(f, [1], "2026-12-06");
  assert.deepEqual([f.day, f.n], ["2026-12-06", 1]);
});
test("a read may count its postings as fractions (a weighted count), and the entry keeps only w, wt and lm", () => {
  const o = S.observe({ w: 2, wt: NOON }, 0.5, NOON);
  assert.deepEqual(o, { w: 2.5, wt: NOON, lm: NOON });
  assert.deepEqual(S.observe(null, 0, NOON), { w: S.PRIOR_W, wt: NOON });
});
