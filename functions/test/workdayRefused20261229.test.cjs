// A company whose site refuses Chrome (HTTP 429) rests by itself (lib/syncPipeline.cjs "A company that refuses
// Chrome"): one site's check is not Workday refusing the browser.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../lib/syncPipeline.cjs");

const NOW = Date.parse("2026-12-29T10:21:00Z");
const MIN = 60 * 1000, HOUR = 60 * MIN;

test("a refusal rests the company 15 minutes, then twice as long each time, a day at most; a good read clears it", () => {
  let e = p.workdayHanded({ ok: NOW - 2 * HOUR, w: 3, wt: NOW, b: 7 }, NOW);
  e = p.workdayRefused(e, NOW);
  assert.deepEqual([e.c, e.cn, e.w, e.b], [NOW, 1, 3, 7]);
  assert.equal(p.workdayResting(e, NOW + 14 * MIN), true);
  assert.equal(p.workdayResting(e, NOW + 15 * MIN), false, "asked again after 15 minutes");
  const rest = (cn) => p.workdayRefusedRestMs({ cn }) / HOUR;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 30].map(rest), [0, 0.25, 0.5, 1, 2, 4, 8, 16, 24, 24]);
  e = p.workdayRefused(p.workdayHanded(e, NOW + HOUR), NOW + HOUR);
  assert.equal(e.cn, 2);
  assert.equal(p.workdayResting(e, NOW + HOUR + 29 * MIN), true);
  assert.equal(p.workdayResting(e, NOW + HOUR + 30 * MIN), false);
  const read = p.workdayAfterRead(p.workdayHanded(e, NOW + 3 * HOUR), 1, NOW + 3 * HOUR);
  assert.deepEqual([read.c, read.cn, read.p, read.pf, read.b], [undefined, undefined, undefined, undefined, 7]);
  assert.equal(p.workdayResting(read, NOW + 3 * HOUR + MIN), false);
});

test("the stored form keeps the refusal, and the two kinds of rest do not hide each other", () => {
  const st = p.parseWorkdayState(JSON.stringify({ a: { ok: 1, c: NOW, cn: 2, p: NOW, pf: 1 }, f: { p: NOW, pf: 3 } }));
  assert.deepEqual(st.a, { ok: 1, p: NOW, pf: 1, c: NOW, cn: 2 });
  assert.equal(p.workdayResting(st.a, NOW + 29 * MIN), true, "refused twice: half an hour");
  assert.equal(p.workdayResting(st.a, NOW + 31 * MIN), false);
  assert.equal(p.workdayResting(st.f, NOW + 4 * MIN), true, "failing: five minutes");
  assert.equal(p.workdayResting(st.f, NOW + 6 * MIN), false);
  assert.equal(p.workdayResting({ ok: NOW }, NOW), false);
});

test("a round retries one company that refused before, the one refused the longest ago", () => {
  const state = {
    first: { ok: 1, c: NOW - 5 * HOUR, cn: 1 },   // due again
    second: { ok: 1, c: NOW - 3 * HOUR, cn: 1 },  // due again, refused later
    third: { ok: 1, c: NOW - 2 * HOUR, cn: 1 },   // due again, refused last
    resting: { ok: 1, c: NOW - 10 * MIN, cn: 1 }, // still resting: not this function's business
    fine: { ok: NOW - 30 * MIN, w: 2, wt: NOW },
  };
  const ids = Object.keys(state);
  assert.deepEqual([...p.workdayHeld(ids, state, NOW)].sort(), ["second", "third"]);
  const open = ids.filter((id) => !p.workdayResting(state[id], NOW) && !p.workdayHeld(ids, state, NOW).has(id));
  assert.deepEqual(open.sort(), ["fine", "first"]);
  assert.equal(p.workdayHeld(["fine"], state, NOW).size, 0);
  assert.equal(p.workdayHeld([], {}, NOW).size, 0);
});

test("one refusal is not trouble for the rate; a stopped round is", () => {
  assert.equal(p.workdayTrouble({ planned: 34, read: 33, failed: 0, paused: false, refused: 1 }), false);
  assert.equal(p.workdayTrouble({ planned: 34, read: 9, failed: 0, paused: true, refused: 2 }), true);
});
