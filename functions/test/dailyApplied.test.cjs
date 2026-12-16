// Applications submitted per day, the public counts for the phone widget (lib/dailyApplied.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const daily = require("../lib/dailyApplied.cjs");

const sent = (submittedAt, over = {}) => ({ status: "submitted", companyName: "Acme", jobTitle: "Engineer", submittedAt, ...over });

// The index pages and the one counts document.
function fakeDb(rows, saved = null) {
  const s = { doc: saved, updates: [] };
  const counts = {
    set: async (d) => { s.doc = d; },
    update: async (...args) => { if (!s.doc) throw Object.assign(new Error("NOT_FOUND"), { code: 5 }); s.updates.push(args); },
  };
  const index = { get: async () => ({ empty: false, docs: [{ id: "p", data: () => ({ rows }) }] }) };
  s.db = { collection: () => ({ doc: () => ({ collection: (c) => (c === "aggregations" ? { doc: () => counts } : index) }) }) };
  return s;
}

test("a day is Pacific, from the first submission, and only submitted applications count", () => {
  assert.equal(daily.dayKey(sent("2026-12-15T07:30:00.000Z")), "2026-12-14");
  assert.equal(daily.dayKey(sent("2026-12-15T09:00:00.000Z")), "2026-12-15");
  assert.equal(daily.dayKey(sent("2026-12-15T20:00:00.000Z", { firstSubmittedAt: "2026-12-10T20:00:00.000Z" })), "2026-12-10");
  assert.equal(daily.dayKey(sent("2026-11-01T20:00:00.000Z")), null);
  assert.equal(daily.dayKey(sent("2026-12-15T20:00:00.000Z", { status: "ready" })), null);
});

test("the first submission builds the document, with dates and counts only", async () => {
  const a = sent("2026-12-14T20:00:00.000Z"), b = sent("2026-12-15T20:00:00.000Z"), c = sent("2026-12-15T21:00:00.000Z");
  const s = fakeDb({ a, b, c, d: sent("2026-12-15T21:00:00.000Z", { status: "error" }) });
  assert.equal(await daily.note(s.db, "U", { ...c, status: "ready" }, c), true);
  assert.deepEqual(s.doc.days, { "2026-12-14": 1, "2026-12-15": 2 });
  assert.deepEqual(Object.keys(s.doc).sort(), ["at", "days"]);
});

test("then a submission adds one, and a change that moves no count writes nothing", async () => {
  const c = sent("2026-12-15T21:00:00.000Z");
  const s = fakeDb({}, { days: {}, at: 0 });
  assert.equal(await daily.note(s.db, "U", c, { ...c, jobTitle: "Other" }), false);
  assert.equal(s.updates.length, 0);
  await daily.note(s.db, "U", { ...c, status: "ready" }, c);
  assert.deepEqual(s.updates[0][2].segments, ["days", "2026-12-15"]);
  assert.equal(s.updates[0][3].operand, 1);
  await daily.note(s.db, "U", c, null);
  assert.equal(s.updates[1][3].operand, -1);
});
