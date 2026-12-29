// The changes of 2026-12-29 before the form: a fit answer cut at the token limit is asked again with room
// (lib/jobFit.cjs); the backlog takes a job the scorer has left waiting for the AI at its next pass, and how late
// Workday postings are found is counted (lib/syncPipeline.cjs); Ashby's other boards are read again after an old
// copy (lib/staleReread.cjs).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { assessJobFit, buildProfileText, FIT_MAX_TOKENS } = require("../lib/jobFit.cjs");
const p = require("../lib/syncPipeline.cjs");
const staleReread = require("../lib/staleReread.cjs");

const NOW = Date.parse("2026-12-29T12:00:00Z");
const MIN = 60 * 1000;
const profileText = buildProfileText({
  summary: "Software engineer with 5+ years of experience shipping production backend systems.",
  skillGroups: [{ label: "Languages", skills: ["Python", "TypeScript"] }, { label: "Cloud", skills: ["AWS", "Kubernetes"] }],
  roles: [{ title: "Senior Software Engineer", company: "Compass Group", startDate: "Aug 2024", endDate: "May 2026", description: "Led a zero-downtime DB2 to PostgreSQL migration." }],
});
const ANSWER = JSON.stringify({ roleFit: "same", roleNote: "", minYears: 3, requirements: [{ r: "PostgreSQL", n: "must", c: "yes", e: "zero-downtime DB2 to PostgreSQL migration" }, { r: "Kubernetes", n: "must", c: "yes", e: "Kubernetes" }] });
const claude = (replies) => { const calls = []; let i = 0; return { calls, messages: { create: async (body) => { calls.push(body); const r = replies[Math.min(i++, replies.length - 1)]; return { content: [{ type: "text", text: r.text }], stop_reason: r.stop || "end_turn" }; } } }; };
const ask = (client, log) => assessJobFit({ client, model: "claude-haiku-5-5", profileText, candidateYears: 5, candidateTitles: ["Senior Software Engineer"], jobTitle: "Backend Engineer", jobDescription: "Must: PostgreSQL, Kubernetes.", log });

test("a fit answer cut at the token limit is asked once more with twice the room", async () => {
  const logs = [];
  const client = claude([{ text: ANSWER.slice(0, 120), stop: "max_tokens" }, { text: ANSWER }]);
  const fit = await ask(client, (m) => logs.push(m));
  assert.ok(fit && fit.roleFit === "same", "the second answer is used");
  assert.deepEqual(client.calls.map((c) => c.max_tokens), [FIT_MAX_TOKENS, FIT_MAX_TOKENS * 2]);
  assert.deepEqual(logs, []);
});

test("an answer that is whole but not usable is not asked again here, and says why", async () => {
  const logs = [];
  const client = claude([{ text: "I cannot assess this job." }]);
  assert.equal(await ask(client, (m) => logs.push(m)), null);
  assert.equal(client.calls.length, 1);
  assert.match(logs[0], /could not be used \(not the JSON asked for, 25 characters\)/);
  const cutTwice = claude([{ text: "{\"requirements\": [", stop: "max_tokens" }]);
  assert.equal(await ask(cutTwice, (m) => logs.push(m)), null);
  assert.equal(cutTwice.calls.length, 2);
  assert.match(logs[1], /cut at the token limit/);
});

test("a usable first answer is one request, as before", async () => {
  const client = claude([{ text: "```json\n" + ANSWER + "\n```" }]);
  assert.ok(await ask(client, () => { throw new Error("no log expected"); }));
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].max_tokens, 900);
});

test("the backlog leaves a job just found to the scorer, but takes one the scorer left waiting for the AI", () => {
  const fresh = { firstSeenAt: NOW - 2 * MIN }, old = { firstSeenAt: NOW - 11 * MIN };
  assert.equal(p.backlogMayTake(fresh, undefined, NOW), false, "no score yet: the scorer has it");
  assert.equal(p.backlogMayTake(fresh, { score: 40 }, NOW), false, "scored: nothing waits");
  assert.equal(p.backlogMayTake(fresh, { score: 40, p: 1 }, NOW), true, "a rule score waiting for the AI: now");
  assert.equal(p.backlogMayTake(old, undefined, NOW), true);
  assert.equal(p.backlogMayTake(fresh, undefined, NOW, 0), true, "no minimum age asked");
});

test("Workday finds: counted by how long the company had gone unread", () => {
  let s = p.addFinds(undefined, 2, 4, "2026-12-29");
  s = p.addFinds(s, 1, 22, "2026-12-29");
  s = p.addFinds(s, 1, 50.4, "2026-12-29");
  s = p.addFinds(s, 0, 500, "2026-12-29");   // nothing found: nothing counted
  s = p.addFinds(s, 1, NaN, "2026-12-29");   // a company never read before: no gap to count
  assert.deepEqual(s, { day: "2026-12-29", n: 4, sumMin: 80.4, in5: 2, in15: 2, in30: 3, in60: 4, maxMin: 50 });
  const next = p.addFinds(s, 1, 70, "2026-12-30");
  assert.deepEqual(next, { day: "2026-12-30", n: 1, sumMin: 70, in5: 0, in15: 0, in30: 0, in60: 0, maxMin: 70 });
  const days = p.keepFindDays({ "2026-12-10": { day: "2026-12-10", n: 1 }, "2026-12-28": { day: "2026-12-28", n: 9 } }, s, "2026-12-30", 2);
  assert.deepEqual(Object.keys(days), ["2026-12-28", "2026-12-29"]);
  assert.deepEqual(p.keepFindDays(undefined, s, "2026-12-29"), {}, "the current day is kept apart");
});

test("another Ashby board: read again after an old copy, without waiting for the copy to turn", async () => {
  const calls = []; const notes = []; let left = 1;
  const fetchOnce = async (etag, second) => { calls.push(second ? "second" : "first"); return second ? { notModified: false, json: { jobs: [1] }, etag: "b", stale: false, age: 1 } : { notModified: true, json: null, etag: "a", stale: true, age: 84 }; };
  const opts = { take: () => (left-- > 0), mayWait: () => false, note: (w) => notes.push(w), sleep: async () => {}, now: () => NOW };
  staleReread.turns.set("u1", NOW + 5000); // its copy turns old in 5 s: a hot board would wait, this one does not
  const got = await staleReread.read("u1", fetchOnce, "a", opts);
  assert.deepEqual(calls, ["first", "second"]);
  assert.deepEqual(notes, ["stale", "asked", "fresh", "changed"]);
  assert.deepEqual(got.json, { jobs: [1] });
  // No second reads left this run: the old copy is used, as before.
  const again = await staleReread.read("u2", fetchOnce, "a", opts);
  assert.equal(again.stale, true);
  assert.equal(calls.length, 3);
  assert.ok(staleReread.OTHER_REREADS > 0 && staleReread.OTHER_REREADS <= 300);
});
