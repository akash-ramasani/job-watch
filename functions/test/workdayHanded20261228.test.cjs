// A company Chrome cannot read (lib/syncPipeline.cjs): it was handed to Chrome again in every round, because a
// failed read leaves no "last read" time. Now it rests after three hand-outs in a row with no read.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../lib/syncPipeline.cjs");

const NOW = Date.parse("2026-12-28T18:00:00Z");
const MIN = 60 * 1000;

test("three hand-outs with no read, then it rests; a good read clears the count", () => {
  let e = { ok: NOW - 600 * MIN, w: 2, wt: NOW - 600 * MIN, b: 5 };
  e = p.workdayHanded(e, NOW);
  e = p.workdayHanded(e, NOW + MIN);
  assert.equal(p.workdayResting(e, NOW + 2 * MIN), false, "two failed tries: still in the rounds");
  e = p.workdayHanded(e, NOW + 2 * MIN);
  assert.deepEqual([e.pf, e.p, e.w, e.b], [3, NOW + 2 * MIN, 2, 5]);
  assert.equal(p.workdayResting(e, NOW + 3 * MIN), true);
  assert.equal(p.workdayResting(e, NOW + 2 * MIN + p.WD_HANDED_REST_MS), false, "tried again after the rest");
  const read = p.workdayAfterRead(e, 0, NOW + 8 * MIN);
  assert.deepEqual([read.p, read.pf, read.ok, read.b], [undefined, undefined, NOW + 8 * MIN, 5]);
  assert.equal(p.workdayResting(read, NOW + 9 * MIN), false);
});

test("the rest doubles with each further failed try, an hour at most", () => {
  const rest = (pf) => p.workdayRestMs({ pf }) / MIN;
  assert.deepEqual([0, 2, 3, 4, 5, 6, 7, 8, 40].map(rest), [0, 0, 5, 10, 20, 40, 60, 60, 60]);
  assert.equal(p.workdayResting(undefined, NOW), false);
  assert.equal(p.workdayResting({ ok: NOW }, NOW), false);
});

test("the count survives the stored form and the sync's own updates", () => {
  const st = p.parseWorkdayState(JSON.stringify({ a: { p: NOW, pf: 4, ok: 9 }, c: { p: NOW, pf: 1 } }));
  assert.deepEqual(st, { a: { ok: 9, p: NOW, pf: 4 }, c: { p: NOW, pf: 1 } });
  assert.equal(p.workdayResting(st.a, NOW + 9 * MIN), true);
  assert.equal(p.workdayResting(st.a, NOW + 10 * MIN), false);
  assert.equal(p.workdayTouched(st.a, NOW + MIN).pf, 4, "a touch by the sync is not a read by Chrome");
});

test("a round leaves out a resting company and reads another in its place", () => {
  const state = {};
  const ids = ["gone", ...Array.from({ length: 30 }, (_, i) => `c${i}`)];
  for (const id of ids) state[id] = { ok: NOW - (id === "gone" ? 5000 : 30) * MIN, w: 1, wt: NOW };
  state.gone = { ...state.gone, p: NOW - MIN, pf: 3 };
  const open = ids.filter((id) => !p.workdayResting(state[id], NOW));
  const picked = p.workdayPlan(open, state, 16, NOW, { roundMs: MIN });
  assert.equal(picked.length, 16);
  assert.equal(picked.includes("gone"), false);
  const later = p.workdayPlan(ids.filter((id) => !p.workdayResting(state[id], NOW + 5 * MIN)), state, 16, NOW + 5 * MIN, { roundMs: MIN });
  assert.equal(later[0], "gone", "after its rest it is the one unread the longest: tried first");
});
