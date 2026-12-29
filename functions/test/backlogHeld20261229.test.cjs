// The scans of accounts' scored jobs held in one process stay bounded (lib/apply/autoApply.cjs holdBacklog).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { holdBacklog, BACKLOG_HELD_MAX } = require("../lib/apply/autoApply.cjs");

test("a scan is let go after half an hour, and no more than the limit are held", () => {
  const db = {}, t0 = 1e12, min = 60000;
  let held = holdBacklog(db, "a|x|60", { at: t0, rows: [1] }, t0);
  held = holdBacklog(db, "b|x|60", { at: t0 + 10 * min, rows: [2] }, t0 + 10 * min);
  assert.deepEqual([...held.keys()], ["a|x|60", "b|x|60"]);
  // The same account with another minimum score: the old one goes when it is half an hour old.
  held = holdBacklog(db, "a|x|70", { at: t0 + 31 * min, rows: [3] }, t0 + 31 * min);
  assert.deepEqual([...held.keys()], ["b|x|60", "a|x|70"]);
  // Asked again: it is the newest, and it is held once.
  held = holdBacklog(db, "b|x|60", { at: t0 + 32 * min, rows: [4] }, t0 + 32 * min);
  assert.deepEqual([...held.keys()], ["a|x|70", "b|x|60"]);
  assert.deepEqual(held.get("b|x|60").rows, [4]);
  // Many accounts inside the half hour: the oldest beyond the limit go.
  for (let i = 0; i < BACKLOG_HELD_MAX + 50; i++) held = holdBacklog(db, `u${i}|x|60`, { at: t0 + 33 * min + i, rows: [] }, t0 + 33 * min + i);
  assert.equal(held.size, BACKLOG_HELD_MAX);
  assert.equal(held.has("a|x|70"), false);
  assert.equal(held.has(`u${BACKLOG_HELD_MAX + 49}|x|60`), true);
  // Another database (a test's stand-in) has its own.
  assert.equal(holdBacklog({}, "k", { at: t0, rows: [] }, t0).size, 1);
});
