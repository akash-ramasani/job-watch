"use strict";
// Reddit, 2026-12-07: a form filled from the Jobs page was accepted by Greenhouse, its tab closed, and 28 seconds
// later the sweep marked the record for a retry, so auto-apply opened the same form again.
const test = require("node:test");
const assert = require("node:assert/strict");
const { stoppedRecords } = require("../lib/apply/sweep.cjs");

test("a record touched in the last quarter hour is left alone; an older one is looked at", () => {
  const now = Date.parse("2026-12-07T19:14:19Z");
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const apps = [
    { id: "just-filled", status: "ready", startedAt: iso(3), filledAt: iso(1) },
    { id: "old-ready", status: "ready", startedAt: iso(60), filledAt: iso(50) },
    { id: "fresh-error", status: "error", startedAt: iso(5), erroredAt: iso(2) },
    { id: "old-needs", status: "needs_attention", startedAt: iso(40), filledAt: iso(30) },
  ];
  assert.deepEqual(stoppedRecords(apps, now).map((a) => a.id), ["old-ready", "old-needs"]);
});
