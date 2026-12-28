// Ashby's old copies (lib/staleReread.cjs): which boards are read twice, inside the same share, and what a
// second read does with each pair of answers.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const sr = require("../lib/staleReread.cjs");

const NOW = Date.parse("2026-12-28T18:00:00Z");
const headers = (o) => ({ get: (k) => o[k.toLowerCase()] ?? null });

test("an answer is an old copy when the cache says it is refreshing it", () => {
  assert.equal(sr.staleAnswer(headers({ "cf-cache-status": "UPDATING", age: "76" })), true);
  assert.equal(sr.staleAnswer(headers({ "cf-cache-status": "STALE" })), true);
  assert.equal(sr.staleAnswer(headers({ "cf-cache-status": "HIT", age: "59" })), false);
  assert.equal(sr.staleAnswer(headers({ "cf-cache-status": "EXPIRED" })), false);
  assert.equal(sr.staleAnswer(headers({})), false, "Greenhouse sends no such header");
  assert.equal(sr.ageOf(headers({ "cf-cache-status": "HIT", age: "41" })), 41);
  assert.equal(sr.ageOf(headers({ "cf-cache-status": "EXPIRED" })), 0, "fetched just now");
  assert.ok(Number.isNaN(sr.ageOf(headers({ age: "12" }))), "not this kind of cache");
});

test("the plan never asks for more reads than the share, and the hot boards are the ones that posted most", () => {
  const ids = Array.from({ length: 2000 }, (_, i) => `b${String(i).padStart(4, "0")}`);
  // 700 boards have posted matching jobs; b0000 the most. Every board was read a minute ago.
  const entry = (id) => { const i = Number(id.slice(1)); return i < 700 ? { ok: NOW - 60000, w: 10 - i / 100, wt: NOW } : { ok: NOW - 60000 }; };
  const p = sr.plan(ids, entry, 900, NOW, { runMs: 60000 });
  assert.equal(p.max, 180, "a fifth of the share");
  assert.equal(p.hot.size, 180);
  assert.deepEqual([...p.hot].slice(0, 3), ["b0000", "b0001", "b0002"]);
  assert.ok(p.hot.has("b0179") && !p.hot.has("b0180"));
  assert.equal(new Set(p.pick).size, p.pick.length, "no board twice");
  assert.equal(p.pick.length, 900, "first reads are the share; the second reads come on top, a fifth at most");
  for (const id of p.hot) assert.ok(p.pick.includes(id), "a hot board is read every run");
  // Kept inside the share instead (how it ran for its first hours).
  const inside = sr.plan(ids, entry, 900, NOW, { runMs: 60000, onTop: false });
  assert.equal(inside.pick.length + inside.max, 900);
});

test("the plan: no board has posted yet, or the share covers every board", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const none = sr.plan(ids, () => ({ ok: NOW - 60000 }), 4, NOW);
  assert.deepEqual([none.max, none.hot.size, none.pick.length], [0, 0, 4]);
  const some = sr.plan(ids, (id) => (id < "c" ? { ok: NOW - 60000, w: 2, wt: NOW } : { ok: NOW - 60000 }), 5, NOW);
  assert.deepEqual([some.max, [...some.hot], some.pick.length], [1, ["a"], 5]);
  const wide = sr.plan(ids, (id) => (id === "a" ? { ok: NOW, w: 3, wt: NOW } : { ok: NOW }), 10, NOW);
  assert.deepEqual([wide.max, [...wide.hot], wide.pick.length], [1, ["a"], 6]);
  // A weight learned long ago has decayed, but still ranks the board above one that never posted.
  const old = sr.plan(ids, (id) => (id === "c" ? { ok: NOW, w: 1, wt: NOW - 30 * 86400000 } : { ok: NOW }), 5, NOW);
  assert.deepEqual([...old.hot], ["c"]);
});

/** A read with a scripted cache: answers in order, a clock that only sleep() moves. */
function scripted(answers, { take = () => true, mayWait = () => true, refusal = () => false } = {}) {
  let t = NOW; const calls = [], notes = [], sleeps = [];
  const fetchOnce = async (etag, second) => { calls.push({ etag, second, at: t - NOW }); const a = answers.shift(); if (a instanceof Error) throw a; return a; };
  const opts = { take, mayWait, refusal, note: (w) => notes.push(w), sleep: async (ms) => { sleeps.push(ms); t += ms; }, now: () => t };
  return { fetchOnce, opts, calls, notes, sleeps, at: (ms) => { t = NOW + ms; } };
}
const OLD = { notModified: true, json: null, etag: "E0", stale: true, age: 76 };

test("a current answer is used as it is: one read", async () => {
  sr.turns.clear();
  const s = scripted([{ notModified: true, json: null, etag: "E0", stale: false, age: 12 }]);
  const got = await sr.read("u1", s.fetchOnce, "E0", s.opts);
  assert.deepEqual([got.notModified, got.stale, s.calls.length, s.notes, s.sleeps], [true, false, 1, [], []]);
});

test("an old copy: the second read finds a newer list", async () => {
  sr.turns.clear();
  const s = scripted([OLD, { notModified: false, json: { jobs: [1] }, etag: "E1", stale: false, age: 2 }]);
  const got = await sr.read("u1", s.fetchOnce, "E0", s.opts);
  assert.deepEqual(got.json, { jobs: [1] });
  assert.deepEqual([got.etag, got.stale], ["E1", false]);
  assert.deepEqual(s.calls, [{ etag: "E0", second: false, at: 0 }, { etag: "E0", second: true, at: sr.WAIT_MS }]);
  assert.deepEqual(s.notes, ["stale", "asked", "fresh", "changed"]);
});

test("an old copy that was right: the first answer stands, and is no longer counted as old", async () => {
  sr.turns.clear();
  const s = scripted([OLD, { notModified: true, json: null, etag: "E0", stale: false, age: 2 }]);
  const got = await sr.read("u1", s.fetchOnce, "E0", s.opts);
  assert.deepEqual([got.notModified, got.etag, got.stale, s.notes], [true, "E0", false, ["stale", "asked", "fresh"]]);
  // The first read had a changed list (old copy, new to us), the second says nothing newer: keep that list.
  sr.turns.clear();
  const s2 = scripted([{ notModified: false, json: { jobs: [7] }, etag: "E5", stale: true, age: 90 }, { notModified: true, json: null, etag: "E5", stale: false, age: 1 }]);
  const got2 = await sr.read("u1", s2.fetchOnce, "E0", s2.opts);
  assert.deepEqual([got2.json, got2.etag, s2.calls[1].etag], [{ jobs: [7] }, "E5", "E5"]);
});

test("no second read when none is left, and a failed one keeps the first answer", async () => {
  sr.turns.clear();
  const none = scripted([OLD], { take: () => false });
  assert.equal((await sr.read("u1", none.fetchOnce, "E0", none.opts)).stale, true);
  assert.deepEqual([none.calls.length, none.notes], [1, ["stale"]]);
  sr.turns.clear();
  const failed = scripted([OLD, new Error("HTTP 502 Bad Gateway for u1")]);
  const got = await sr.read("u1", failed.fetchOnce, "E0", failed.opts);
  assert.deepEqual([got.notModified, got.stale, failed.notes], [true, true, ["stale", "failed"]]);
});

test("a refusal on the second read is thrown on, so the host is rested", async () => {
  sr.turns.clear();
  const s = scripted([OLD, new Error("HTTP 429 Too Many Requests for u1")], { refusal: (e) => /\bHTTP 429\b/.test(e.message) });
  await assert.rejects(() => sr.read("u1", s.fetchOnce, "E0", s.opts), /HTTP 429/);
});

test("the next run waits for the copy to turn old instead of reading it at 59 seconds", async () => {
  sr.turns.clear();
  // Run 1: old copy, then the current list, 2 seconds old when read (so it turns old 58 s after that read).
  const run1 = scripted([OLD, { notModified: true, json: null, etag: "E0", stale: false, age: 2 }]);
  await sr.read("u1", run1.fetchOnce, "E0", run1.opts);
  const turnsAt = sr.turns.get("u1") - NOW;
  assert.equal(turnsAt, sr.WAIT_MS - 2000 + sr.MAX_AGE_MS);
  // Run 2 starts its read 59 s after run 1's: 1.5 s too early. It waits, then gets the old copy and reads again.
  const run2 = scripted([OLD, { notModified: false, json: { jobs: [2] }, etag: "E2", stale: false, age: 1 }]);
  run2.at(59000);
  const got = await sr.read("u1", run2.fetchOnce, "E0", run2.opts);
  assert.equal(run2.sleeps[0], turnsAt + sr.MARGIN_MS - 59000);
  assert.equal(run2.calls[0].at, turnsAt + sr.MARGIN_MS, "the first read comes just after the copy turned");
  assert.deepEqual([got.json, run2.notes], [{ jobs: [2] }, ["waited", "stale", "asked", "fresh", "changed"]]);
});

test("it does not wait when the copy is already old, when the wait is too long, or when the run has no time", async () => {
  for (const [startMs, mayWait, why] of [[70000, () => true, "already old"], [20000, () => true, "40 s is too long"], [59000, () => false, "the run has no time"]]) {
    sr.turns.clear(); sr.turns.set("u1", NOW + 60500);
    const s = scripted([{ notModified: true, json: null, etag: "E0", stale: false, age: 30 }], { mayWait });
    s.at(startMs);
    await sr.read("u1", s.fetchOnce, "E0", s.opts);
    assert.deepEqual([s.sleeps, s.notes], [[], []], why);
  }
});

test("an answer that did not come through the cache leaves nothing to wait for", async () => {
  sr.turns.clear();
  const s = scripted([{ notModified: true, json: null, etag: "E0", stale: false, age: NaN }]);
  await sr.read("u1", s.fetchOnce, "E0", s.opts);
  assert.equal(sr.turns.has("u1"), false);
});
