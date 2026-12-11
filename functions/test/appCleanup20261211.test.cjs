// 2026-12-11: dismissed applications are deleted or cut down to a marker (lib/appCleanup.cjs). Submitted ones, and
// anything still in progress, are never touched.
const test = require("node:test");
const assert = require("node:assert/strict");
const { planOf, markerOf, MARKER_FIELDS } = require("../lib/appCleanup.cjs");

const NOW = Date.parse("2026-12-11T08:00:00Z");
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const full = (over) => ({ jobId: "greenhouse|a|1", formKey: "greenhouse|acme|1", companyName: "Acme", jobTitle: "Engineer", source: "greenhouse", startedAt: day(3), updatedAt: day(2), dismissedAt: day(2), answersLog: { q: { label: "Why?", answer: "Because" } }, needsAttention: [{ label: "SSN" }], lastError: "x", records: [{ path: "p" }], ...over });

test("only dismissed records are touched", () => {
  const plan = planOf([
    { id: "s", ...full({ status: "submitted" }) }, { id: "n", ...full({ status: "needs_attention" }) }, { id: "r", ...full({ status: "ready" }) },
    { id: "p", ...full({ status: "in_progress" }) }, { id: "e", ...full({ status: "error" }) }, null,
  ], NOW);
  assert.deepEqual(plan, { remove: [], slim: [], keep: 0 });
});

test("dismissed for its score: deleted (the queue ignores those records; the job returns when its score meets the minimum)", () => {
  const reasons = ["match score 55 is below 60", "score below 60 (match score 41)", "match score below 60 (top matches only)", "not a match for your job types or score"];
  const plan = planOf(reasons.map((dismissReason, i) => ({ id: `d${i}`, ...full({ status: "dismissed", dismissReason }) })), NOW);
  assert.deepEqual(plan.remove, ["d0", "d1", "d2", "d3"]);
  assert.equal(plan.slim.length, 0);
});

test("dismissed by a rule: a marker for 30 days, then deleted", () => {
  const plan = planOf([
    { id: "new", ...full({ status: "dismissed", dismissReason: "posting closed", dismissedAt: day(5) }) },
    { id: "old", ...full({ status: "dismissed", dismissReason: "not eligible: Requires US citizenship", dismissedAt: day(31) }) },
    { id: "edge", ...full({ status: "dismissed", dismissReason: "posting closed", dismissedAt: day(29) }) },
  ], NOW);
  assert.deepEqual(plan.remove, ["old"]);
  assert.deepEqual(plan.slim.map((s) => s.id), ["new", "edge"]);
});

test("dismissed by hand (no reason): its marker is kept however old", () => {
  const plan = planOf([{ id: "hand", ...full({ status: "dismissed", dismissedAt: day(400), updatedAt: day(400) }) }], NOW);
  assert.deepEqual(plan.remove, []);
  assert.equal(plan.slim[0].id, "hand");
});

test("a marker holds who, what, when and why: no answers, no logs; and a marker is not rewritten", () => {
  const rec = full({ status: "dismissed", dismissReason: "posting closed", roleKey: "role|acme|engineer", postingId: "1" });
  const m = markerOf(rec);
  assert.equal(m.marker, true);
  for (const k of ["status", "dismissReason", "jobId", "formKey", "roleKey", "companyName", "jobTitle", "source", "postingId", "startedAt", "dismissedAt", "updatedAt"]) assert.equal(m[k], rec[k], k);
  for (const k of ["answersLog", "needsAttention", "lastError", "records"]) assert.equal(m[k], undefined, k);
  for (const k of Object.keys(m)) assert.ok(k === "marker" || MARKER_FIELDS.includes(k), k);
  const again = planOf([{ id: "m", ...m }], NOW);
  assert.deepEqual(again, { remove: [], slim: [], keep: 1 });
});

test("everything the queue reads from an application survives in a marker", () => {
  const { APP_FIELDS } = require("../lib/apply/autoApply.cjs");
  for (const f of APP_FIELDS) assert.ok(MARKER_FIELDS.includes(f), f);
});
