// Workday from the server (lib/syncPipeline.cjs): which companies the server reads itself, which it tries, and
// which are left to Chrome.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../lib/syncPipeline.cjs");

const NOW = Date.parse("2026-12-28T18:00:00Z");
const MIN = 60 * 1000, DAY = 24 * 60 * MIN;

test("the state keeps the server's marks, and Chrome's read does not lose them", () => {
  const st = p.parseWorkdayState(JSON.stringify({ a: { ok: 5, w: 1, wt: 4, s: 3, b: 2, t: 1, junk: 9 }, c: { b: 7 } }));
  assert.deepEqual(st, { a: { ok: 5, w: 1, wt: 4, s: 3, b: 2, t: 1 }, c: { b: 7 } });
  const after = p.workdayAfterRead({ ok: NOW - 30 * MIN, b: NOW - DAY }, 1, NOW);
  assert.equal(after.b, NOW - DAY, "Chrome read it; it is still behind the check for the server");
  assert.equal(after.ok, NOW);
  assert.ok(after.w > 0);
});

test("after each kind of try", () => {
  const open = p.workdayServerRead({ ok: 1, w: 2, wt: 1, b: NOW - 8 * DAY, t: 5 }, NOW);
  assert.deepEqual(open, { ok: NOW, w: 2, wt: 1, s: NOW });
  assert.equal(p.workdayOpen(open), true);
  const shut = p.workdayChallenged(open, NOW + MIN);
  assert.deepEqual([shut.s, shut.b, p.workdayOpen(shut)], [NOW, NOW + MIN, false], "a company that starts checking goes back to Chrome");
  assert.deepEqual(p.workdayServerFailed({ ok: 3 }, NOW), { ok: 3, t: NOW });
  assert.equal(p.workdayOpen(undefined), false);
  assert.equal(p.workdayOpen({ ok: NOW }), false, "read by Chrome only");
});

test("the server reads every open company, and tries the unknown ones a few at a time", () => {
  const state = {
    open1: { ok: NOW - MIN, s: NOW - MIN }, open2: { ok: NOW - MIN, s: NOW - MIN, b: NOW - 9 * DAY },
    shut: { ok: NOW - MIN, b: NOW - DAY },                    // behind the check yesterday: not asked
    shutOld: { ok: NOW - MIN, b: NOW - 8 * DAY },             // a week on: one more try
    failed: { t: NOW - 10 * MIN },                            // failed 10 minutes ago: not yet
    failedOld: { t: NOW - 2 * 60 * MIN },
    chromeOnly: { ok: NOW - 5 * MIN, w: 3, wt: NOW },         // never tried by the server
  };
  const ids = [...Object.keys(state), "new1", "new2"];
  const all = p.workdayServerPick(ids, state, NOW, { probes: 20 });
  assert.deepEqual(all.read.sort(), ["open1", "open2"]);
  assert.deepEqual(all.probe, ["chromeOnly", "new1", "new2", "shutOld", "failedOld"], "never tried first, then the longest ago");
  assert.deepEqual(p.workdayServerPick(ids, state, NOW, { probes: 2 }).probe, ["chromeOnly", "new1"]);
  assert.deepEqual(p.workdayServerPick(ids, state, NOW, { probes: 0 }), { read: all.read, probe: [] });
});

test("Chrome leaves a company out only while the server is really reading it", () => {
  assert.equal(p.workdayServerReads({ s: NOW - 2 * MIN }, NOW), true);
  assert.equal(p.workdayServerReads({ s: NOW - 20 * MIN }, NOW), false, "the sync stopped: Chrome takes it back");
  assert.equal(p.workdayServerReads({ s: NOW - 2 * MIN, b: NOW - MIN }, NOW), false);
  assert.equal(p.workdayServerReads({ ok: NOW }, NOW), false);
  // The plan for Chrome, as exports.workdayReader builds it.
  const state = { direct: { ok: NOW - MIN, s: NOW - MIN }, checked: { ok: NOW - 40 * MIN, b: NOW - DAY } };
  const forChrome = ["direct", "checked", "fresh"].filter((id) => !p.workdayServerReads(state[id], NOW));
  assert.deepEqual(p.workdayPlan(forChrome, state, 16, NOW, { roundMs: MIN }).sort(), ["checked", "fresh"]);
});
