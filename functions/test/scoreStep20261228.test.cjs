// From a job seen to a job handed to the scorer (2026-12-28): the busiest boards are read first in a run, and a
// queued job carries when its run started and when its board was read.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../lib/syncPipeline.cjs");

test("the busiest boards of the first group are read first; the rest keep 'longest ago first'", () => {
  const feeds = [
    { id: "ghQuietOld", source: "greenhouse" }, { id: "ghBusy", source: "greenhouse" }, { id: "ghBusier", source: "greenhouse" }, { id: "ghQuietNew", source: "greenhouse" },
    { id: "ashbyBusy", source: "ashby" }, { id: "oracleOld", source: "oracle" }, { id: "oracleBusy", source: "oracle" },
  ];
  const ok = { ghQuietOld: 10, ghBusy: 900, ghBusier: 950, ghQuietNew: 500, ashbyBusy: 990, oracleOld: 1, oracleBusy: 800 };
  const w = { ghBusy: 2, ghBusier: 7, ashbyBusy: 3, oracleBusy: 50 };
  // Without weights, as before: the boards read every run come last in their group.
  assert.deepEqual(p.orderFeeds(feeds, (id) => ok[id]).map((f) => f.id), ["ghQuietOld", "ghQuietNew", "ghBusy", "ghBusier", "ashbyBusy", "oracleOld", "oracleBusy"]);
  assert.deepEqual(p.orderFeeds(feeds, (id) => ok[id], undefined, (id) => w[id]).map((f) => f.id),
    ["ghBusier", "ashbyBusy", "ghBusy", "ghQuietOld", "ghQuietNew", "oracleOld", "oracleBusy"],
    "by rate among the first group; a weight changes nothing outside it");
  // A weight that is not a number, or negative, counts as none.
  assert.deepEqual(p.orderFeeds(feeds.slice(0, 2), (id) => ok[id], undefined, () => NaN).map((f) => f.id), ["ghQuietOld", "ghBusy"]);
});

test("a queued job carries its run's start and its board's read time, when it has them", () => {
  const docs = p.queueDocs([
    { jobDocId: "a", source: "ashby", externalId: 7, feedUrl: "u", jobUrl: "j", runAt: 1000, readAt: 1400 },
    { jobDocId: "b", source: "greenhouse", externalId: "8", feedUrl: "u2" },
    { jobDocId: "a", source: "ashby", runAt: 5 },
  ], { ownerUid: "me", atMs: 2000 });
  assert.equal(docs.length, 1);
  assert.deepEqual(docs[0], { ownerUid: "me", at: 2000, jobs: [
    { jobDocId: "a", source: "ashby", externalId: "7", feedUrl: "u", jobUrl: "j", runAt: 1000, readAt: 1400 },
    { jobDocId: "b", source: "greenhouse", externalId: "8", feedUrl: "u2", jobUrl: null },
  ] });
});
