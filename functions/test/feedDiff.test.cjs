// Which postings get a detail request (lib/feedDiff.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const { planDetails, mergeKnown, KNOWN_TTL_MS } = require("../lib/feedDiff.cjs");

const row = (id, iso, loc = "New York, NY") => ({ id, updated_at: iso, title: "Software Engineer", location: { name: loc } });
const T = (iso) => Date.parse(iso);

test("a version already fetched is not asked for again; a newer one is", () => {
  const recent = [row(1, "2026-12-05T10:00:00Z"), row(2, "2026-12-05T10:05:00Z")];
  const p = planDetails(recent, { known: { 1: T("2026-12-05T10:00:00Z"), 2: T("2026-12-05T09:00:00Z") } });
  assert.deepEqual(p.fetch.map((j) => j.id), [2]);
  assert.equal(p.skippedKnown, 1);
});
test("a posting plainly outside the US costs no request", () => {
  const recent = [row(1, "2026-12-05T10:00:00Z", "London, United Kingdom"), row(2, "2026-12-05T10:00:00Z")];
  const p = planDetails(recent, { foreign: (j) => /United Kingdom/.test(j.location.name) });
  assert.deepEqual(p.fetch.map((j) => j.id), [2]);
  assert.equal(p.skippedForeign, 1);
});
test("a burst is capped, newest first, and the rest is deferred", () => {
  const recent = Array.from({ length: 100 }, (_, i) => row(i, new Date(T("2026-12-05T10:00:00Z") + i * 1000).toISOString()));
  const p = planDetails(recent, { max: 40 });
  assert.equal(p.fetch.length, 40);
  assert.equal(p.deferred, 60);
  assert.equal(p.fetch[0].id, 99);
});
test("remembered versions expire and merge with this run's", () => {
  const now = T("2026-12-05T12:00:00Z");
  const k = mergeKnown({ 1: now - KNOWN_TTL_MS - 1, 2: now - 1000 }, { 3: now }, now);
  assert.deepEqual(Object.keys(k).sort(), ["2", "3"]);
  assert.equal(mergeKnown({}, {}, now), null);
});
