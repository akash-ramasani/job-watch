// A board that answers 404 is asked again after some hours, not first in every run (lib/hostBudget.cjs).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const hostBudget = require("../lib/hostBudget.cjs");
const boardSchedule = require("../lib/boardSchedule.cjs");

const NOW = Date.parse("2026-12-28T18:00:00Z");

test("a 404 is told from the host refusing the caller and from other failures", () => {
  assert.equal(hostBudget.is404("HTTP 404 Not Found for https://boards-api.greenhouse.io/v1/boards/acme/jobs. Body: {}"), true);
  assert.equal(hostBudget.is404("HTTP 429 Too Many Requests for https://x"), false);
  assert.equal(hostBudget.is404("HTTP 4040 for https://x"), false);
  assert.equal(hostBudget.is404("fetch failed"), false);
});

test("a gone board is left out for six hours, then asked again", () => {
  assert.equal(hostBudget.goneNow({ x: NOW - 60 * 1000 }, NOW), true);
  assert.equal(hostBudget.goneNow({ x: NOW - hostBudget.GONE_RETRY_MS + 1 }, NOW), true);
  assert.equal(hostBudget.goneNow({ x: NOW - hostBudget.GONE_RETRY_MS }, NOW), false);
  assert.equal(hostBudget.goneNow({ ok: NOW - 1000, w: 2 }, NOW), false, "a board that answers has no x");
  assert.equal(hostBudget.goneNow(undefined, NOW), false, "a board never read is asked");
});

test("why it mattered: a board with no last read comes first in every run's share", () => {
  const cache = { dead1: {}, dead2: {}, busy: { ok: NOW - 60000, w: 9, wt: NOW }, quiet: { ok: NOW - 60000 } };
  const ids = Object.keys(cache);
  assert.deepEqual(boardSchedule.pickBoards(ids, (id) => cache[id], 2, NOW, { runMs: 60000 }).sort(), ["dead1", "dead2"], "both reads of the share went to the dead boards");
  cache.dead1 = { x: NOW - 1000 }; cache.dead2 = { x: NOW - 1000 };
  const live = ids.filter((id) => !hostBudget.goneNow(cache[id], NOW));
  assert.deepEqual(boardSchedule.pickBoards(live, (id) => cache[id], 2, NOW, { runMs: 60000 }).sort(), ["busy", "quiet"]);
});
