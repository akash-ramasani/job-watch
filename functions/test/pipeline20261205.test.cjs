// The one-minute read pipeline (2026-12-05): host budgets as rates, the feed
// cache in parts, set-once stage times, the score queue, the apply signal,
// seen marks stored after the job writes, and the Workday plan by value.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const hb = require("../lib/hostBudget.cjs");
const fc = require("../lib/feedCache.cjs");
const p = require("../lib/syncPipeline.cjs");
const boardSchedule = require("../lib/boardSchedule.cjs");

const MIN = 60 * 1000;
const NOW = Date.parse("2026-12-07T18:00:00Z"); // a Monday, 10 AM Pacific

// ------------------------------------------------------------ budget as a rate

test("a run's share is the budget for the time since the previous run started", () => {
  assert.equal(hb.shareFor(800, 2 * MIN), 800); // the old 2-minute run
  assert.equal(hb.shareFor(800, 1 * MIN), 400); // every minute: half each run
  assert.equal(hb.shareFor(800, 3 * MIN), 1200); // a skipped tick: that run takes both
  assert.equal(hb.shareFor(1, 15 * 1000), 1); // never zero while the host is open
  assert.equal(hb.shareFor(0, MIN), 0);
});

test("any cadence asks the host for the same number of boards per 2 minutes", () => {
  for (const everySec of [30, 60, 90, 120, 240]) {
    const runs = (60 * 60) / everySec;
    const perHour = runs * hb.shareFor(700, everySec * 1000);
    assert.ok(Math.abs(perHour - 700 * 30) <= runs, `every ${everySec}s -> ${perHour}`);
  }
});

test("the time a run stands for: one cadence when unknown, capped after an outage", () => {
  assert.equal(hb.elapsedFor(0, NOW), MIN);
  assert.equal(hb.elapsedFor(undefined, NOW, { cadenceMs: 2 * MIN }), 2 * MIN);
  assert.equal(hb.elapsedFor(NOW - 61 * 1000, NOW), 61 * 1000);
  // A missed minute is not made up (2026-12-28: four minutes' worth in one run was refused by Greenhouse).
  assert.equal(hb.elapsedFor(NOW - 3 * MIN, NOW), 75 * 1000);
  assert.equal(hb.elapsedFor(NOW - 3 * 3600 * 1000, NOW), 75 * 1000); // not three hours' worth at once
  assert.equal(hb.elapsedFor(NOW - 4 * MIN, NOW, { cadenceMs: 2 * MIN }), 150 * 1000);
  assert.equal(hb.shareFor(850, hb.elapsedFor(NOW - 4 * MIN, NOW)), 531, "a run after a gap asks a quarter more than a usual run (425), not four times as much");
  assert.equal(hb.elapsedFor(NOW - 2000, NOW), 15 * 1000); // two runs back to back
  assert.equal(hb.elapsedFor(NOW + 5000, NOW), MIN); // a clock that went backwards
});

test("growth and shrink do not depend on the cadence", () => {
  // Clean full one-minute runs add half a step each: 50 per 2 minutes, as before.
  let b = { budget: 400, coolUntil: 0 };
  for (let i = 0; i < 2; i++) b = hb.budgetNext(b, { refused: 0, share: hb.shareFor(b.budget, MIN), allowed: hb.shareFor(b.budget, MIN), elapsedMs: MIN }, "greenhouse");
  assert.equal(b.budget, 450);
  // A share cut short by the number of boards is not "full": no growth.
  assert.equal(hb.budgetNext({ budget: 400 }, { refused: 0, share: 150, allowed: 200, elapsedMs: MIN }, "greenhouse").budget, 400);
  // A refusal on a one-minute run shrinks from the 2-minute rate (400 -> 240), not from the run's 200.
  assert.equal(hb.budgetNext({ budget: 400 }, { refused: 1, share: 200, allowed: 200, elapsedMs: MIN, restUntil: 9 }, "greenhouse").budget, 240);
});

test("Ashby keeps the request rate it had at 2-minute runs: half its boards a minute", () => {
  const s0 = hb.budgetNow(null, "ashby", NOW);
  assert.equal(hb.shareFor(s0.budget, MIN), 900); // of ~1,730 boards: the likeliest and the ones whose turn came
  assert.equal(hb.shareFor(s0.budget, 2 * MIN), 1800); // a skipped tick: all of them, as before
  const s1 = hb.budgetNext(s0, { refused: 2, share: 900, allowed: 900, elapsedMs: MIN, restUntil: NOW + 5 * MIN }, "ashby");
  assert.equal(s1.budget, Math.round(1800 * 0.6));
  assert.equal(s1.ceil, 1800);
});

test("Lever (open budget): every board every run until a first 429, then a real budget", () => {
  for (const host of ["lever"]) {
    const boards = 1727;
    const s0 = hb.budgetNow(null, host, NOW);
    const allowed = hb.shareFor(s0.budget, MIN);
    assert.ok(allowed >= boards, "the open budget covers every board");
    assert.equal(s0.resting, false);
    // A clean run changes nothing (so nothing is stored).
    assert.deepEqual(hb.budgetNext(s0, { refused: 0, share: boards, allowed, elapsedMs: MIN }, host), { budget: s0.budget, coolUntil: 0 });
    // A 429: 60% of what was being asked (1,727 a minute = 3,454 per 2 minutes), and a rest.
    const s1 = hb.budgetNext(s0, { refused: 4, share: boards, allowed, elapsedMs: MIN, restUntil: NOW + 5 * MIN }, host);
    assert.equal(s1.budget, Math.round(3454 * 0.6));
    assert.equal(hb.budgetNow(s1, host, NOW + MIN).resting, true);
    assert.equal(hb.shareFor(s1.budget, MIN), 1036); // the next runs read 1,036 of 1,727
    // A second refusal shrinks again; clean full runs grow it back.
    const s2 = hb.budgetNext(s1, { refused: 1, share: 1036, allowed: 1036, elapsedMs: MIN, restUntil: NOW + 12 * MIN }, host);
    assert.equal(s2.budget, Math.round(2072 * 0.6));
    assert.equal(hb.budgetNext(s2, { refused: 0, share: 622, allowed: 622, elapsedMs: MIN }, host).budget, s2.budget + 25);
  }
});

test("which host a feed and a URL belong to", () => {
  assert.equal(hb.hostOf("greenhouse"), "greenhouse");
  assert.equal(hb.hostOf("Ashby"), "ashby");
  assert.equal(hb.hostOf("ashbyhq"), "ashby");
  assert.equal(hb.hostOf("lever"), "lever");
  for (const s of ["workday", "oracle", "smartrecruiters", "", null, "cleverboard"]) assert.equal(hb.hostOf(s), null, String(s));
  assert.equal(hb.hostOfUrl("https://boards-api.greenhouse.io/v1/boards/x/jobs"), "greenhouse");
  assert.equal(hb.hostOfUrl("https://api.ashbyhq.com/posting-api/job-board/x?includeCompensation=true"), "ashby");
  assert.equal(hb.hostOfUrl("https://api.eu.lever.co/v0/postings/x?mode=json"), "lever");
  assert.equal(hb.hostOfUrl("https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/jobs"), null);
  assert.equal(hb.hostOfUrl("https://notlever.co.example.com/x"), null);
  assert.equal(hb.hostOfUrl("https://example.com/?u=https://api.lever.co/x"), null);
});

test("the schedule's turn length follows the real time between runs", () => {
  // 1,756 boards at 800 per 2 minutes: the same turn whether run every 1 or 2 minutes.
  const two = boardSchedule.maxAgeFor(1756, hb.shareFor(800, 2 * MIN), { runMs: 2 * MIN });
  const one = boardSchedule.maxAgeFor(1756, hb.shareFor(800, MIN), { runMs: MIN });
  assert.equal(one, two);
  assert.equal(Math.round(one / MIN), 9);
});

// ------------------------------------------------------- feed cache in parts

const bigCache = (n, pad = 200) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`feed${String(i).padStart(5, "0")}`, { e: `W/"${"x".repeat(pad)}${i}"`, ok: NOW - i, ...(i % 7 === 0 ? { k: { [`${i}`]: NOW }, w: 1.5, wt: NOW } : {}) }]));

test("a small cache is one part and reads back the same", () => {
  const c = bigCache(50);
  const parts = fc.splitCache(c);
  assert.equal(parts.length, 1);
  assert.deepEqual(fc.joinCache(parts), c);
  assert.deepEqual(fc.splitCache({}), ["{}"]);
  assert.deepEqual(fc.joinCache(["{}"]), {});
});

test("a large cache is split into parts under the size, nothing lost or repeated", () => {
  const c = bigCache(6000); // about 1.5 MB as one string: over Firestore's limit
  assert.ok(Buffer.byteLength(JSON.stringify(c)) > 1048576);
  const parts = fc.splitCache(c);
  assert.ok(parts.length >= 3);
  let entries = 0;
  for (const part of parts) {
    assert.ok(Buffer.byteLength(part, "utf8") <= fc.SHARD_BYTES, "each part is under the size");
    entries += Object.keys(JSON.parse(part)).length;
  }
  assert.equal(entries, 6000);
  assert.deepEqual(fc.joinCache(parts), c);
});

test("sizes are counted in bytes, and one oversized entry gets a part to itself", () => {
  const c = { a: { e: "é".repeat(60) }, b: { e: "é".repeat(60) }, c: { e: "x" } };
  const parts = fc.splitCache(c, { maxBytes: 150 }); // 60 two-byte characters each
  assert.equal(parts.length, 2);
  assert.deepEqual(fc.joinCache(parts), c);
  const huge = { big: { e: "x".repeat(500) }, s: { ok: 1 } };
  const hp = fc.splitCache(huge, { maxBytes: 100 });
  assert.equal(hp.length, 2);
  assert.deepEqual(fc.joinCache(hp), huge);
});

test("a missing or corrupt part costs only its own entries", () => {
  const parts = fc.splitCache(bigCache(40), { maxBytes: 3000 });
  assert.ok(parts.length > 2);
  const got = fc.joinCache([parts[0], undefined, "{bad", ...parts.slice(3)]);
  assert.ok(Object.keys(got).length > 0 && Object.keys(got).length < 40);
});

// A stand-in for the syncState collection: doc(id).get() / batch.set + commit.
function fakeStore(initial = {}) {
  const docs = { ...initial };
  const col = { doc: (id) => ({ id, get: async () => ({ data: () => docs[id] }) }) };
  const db = { batch: () => { const ops = []; return { set: (ref, data) => ops.push([ref.id, data]), commit: async () => { for (const [id, d] of ops) docs[id] = d; } }; } };
  return { docs, col, db };
}

test("the old single doc is still read; the next save writes parts and reads them back", async () => {
  const c = bigCache(30);
  const old = fakeStore({ feeds: { json: JSON.stringify(c), count: 30 } }); // before 2026-12-05
  assert.deepEqual(await fc.loadCache(old.col), c);
  assert.deepEqual(await fc.loadCache(fakeStore().col), {});

  const n = await fc.saveCache(old.db, old.col, c, { updatedAt: 1, maxBytes: 2000 });
  assert.ok(n > 1);
  assert.equal(old.docs.feeds.shards, n);
  assert.equal(old.docs.feeds.count, 30);
  assert.ok(old.docs[`feeds.${n - 1}`].json);
  assert.deepEqual(await fc.loadCache(old.col), c);

  // Fewer parts later: the stale extra docs are not read.
  const small = { only: { ok: 1 } };
  assert.equal(await fc.saveCache(old.db, old.col, small, { updatedAt: 2 }), 1);
  assert.deepEqual(await fc.loadCache(old.col), small);
});

// ---------------------------------------------------------------- stage times

test("firstSeenAt and firstSourceUpdatedTs are set once and survive rewrites", () => {
  // A new job: seen now; published when the board says (Greenhouse first_published), else its update time.
  assert.deepEqual(p.firstSeenFor(null, 100, { sourceUpdatedTs: 90, firstPublished: 80 }), { firstSeenAt: 100, firstSourceUpdatedTs: 80, isNew: true });
  assert.deepEqual(p.firstSeenFor({ exists: false }, 100, { sourceUpdatedTs: 90 }), { firstSeenAt: 100, firstSourceUpdatedTs: 90, isNew: true });
  assert.deepEqual(p.firstSeenFor(null, 100), { firstSeenAt: 100, firstSourceUpdatedTs: 100, isNew: true });
  // A rewrite after the board edited the posting: both stay as stored.
  const stored = { exists: true, firstSeenAt: 100, fetchedAt: 500, firstSourceUpdatedTs: 80, sourceUpdatedTs: 450 };
  assert.deepEqual(p.firstSeenFor(stored, 900, { sourceUpdatedTs: 880, firstPublished: 81 }), { firstSeenAt: 100, firstSourceUpdatedTs: 80, isNew: false });
  // A doc from before the fields existed: the oldest times it still has, and it is not new.
  assert.deepEqual(p.firstSeenFor({ exists: true, fetchedAt: 500, sourceUpdatedTs: 450 }, 900, { sourceUpdatedTs: 880 }), { firstSeenAt: 500, firstSourceUpdatedTs: 450, isNew: false });
  assert.deepEqual(p.firstSeenFor({ exists: true, fetchedAt: 500, sourceUpdatedTs: 450 }, 900, { sourceUpdatedTs: 880, firstPublished: 300 }), { firstSeenAt: 500, firstSourceUpdatedTs: 300, isNew: false });
  assert.deepEqual(p.firstSeenFor({ exists: true }, 900), { firstSeenAt: 900, firstSourceUpdatedTs: 900, isNew: false });
});

test("slower sources keep a 2-minute rate under a one-minute read", () => {
  assert.equal(p.dueThisRun(0, NOW, 100 * 1000), true); // never read
  assert.equal(p.dueThisRun(NOW - 60 * 1000, NOW, 100 * 1000), false);
  assert.equal(p.dueThisRun(NOW - 120 * 1000, NOW, 100 * 1000), true);
  let reads = 0, last = 0;
  for (let t = NOW; t < NOW + 60 * MIN; t += MIN) if (p.dueThisRun(last, t, 100 * 1000)) { reads += 1; last = t; }
  assert.equal(reads, 30);
});

test("reading order: auto-apply's boards first, the longest unread first inside each group", () => {
  const feeds = [{ id: "o1", source: "oracle" }, { id: "g1", source: "Greenhouse" }, { id: "a1", source: "ashby" }, { id: "o2", source: "oracle" }, { id: "l1", source: "lever" }];
  const ok = { o1: 50, o2: 10, g1: 30, a1: 20 }; // l1 never read
  assert.deepEqual(p.orderFeeds(feeds, (id) => ok[id]).map((f) => f.id), ["l1", "a1", "g1", "o2", "o1"]);
});

// ------------------------------------------------------------------ the queue

test("queue documents carry light rows, no job twice, in chunks", () => {
  const jobs = Array.from({ length: 130 }, (_, i) => ({ jobDocId: `greenhouse|acme|${i}`, source: "greenhouse", externalId: i, feedUrl: "u", jobUrl: null, fullDescription: "x".repeat(5000) }));
  const docs = p.queueDocs([...jobs, jobs[0], { source: "x" }, null], { ownerUid: "admin", atMs: 5 });
  assert.deepEqual(docs.map((d) => d.jobs.length), [60, 60, 10]);
  assert.equal(docs[0].ownerUid, "admin");
  assert.equal(docs[0].at, 5);
  assert.deepEqual(docs[0].jobs[1], { jobDocId: "greenhouse|acme|1", source: "greenhouse", externalId: "1", feedUrl: "u", jobUrl: null });
  assert.ok(JSON.stringify(docs[0]).length < 20000, "no descriptions in the queue");
  assert.deepEqual(p.queueDocs([], { ownerUid: "a", atMs: 1 }), []);
});

test("a queue document is scored by one run: claimed, or gone", () => {
  assert.equal(p.canClaim(null, NOW), false); // deleted: an earlier delivery finished it
  assert.equal(p.canClaim({ claimedAt: 0 }, NOW), true);
  assert.equal(p.canClaim({ claimedAt: NOW - 20 * 1000 }, NOW), false); // another run is on it
  assert.equal(p.canClaim({ claimedAt: NOW - p.CLAIM_MS - 1 }, NOW), true); // that run is dead by now
});

test("the backlog leaves the scorer's fresh jobs alone, and takes them when they are older", () => {
  const ts = (ms) => ({ toMillis: () => ms });
  assert.equal(p.tooFreshForBacklog({ firstSeenAt: ts(NOW - 2 * MIN) }, NOW), true);
  assert.equal(p.tooFreshForBacklog({ firstSeenAt: ts(NOW - 11 * MIN) }, NOW), false);
  // Rewritten a moment ago but first seen long ago: not fresh.
  assert.equal(p.tooFreshForBacklog({ firstSeenAt: ts(NOW - 60 * MIN), fetchedAt: ts(NOW - MIN) }, NOW), false);
  // List entries from before firstSeenAt existed go by fetchedAt; plain objects from Firestore too.
  assert.equal(p.tooFreshForBacklog({ fetchedAt: { _seconds: (NOW - MIN) / 1000 } }, NOW), true);
  assert.equal(p.tooFreshForBacklog({}, NOW), false);
  assert.equal(p.tooFreshForBacklog(null, NOW), false);
});

// ----------------------------------------------------------------- the signal

test("the apply signal: the best final score at or above the minimum on a board auto-apply handles", () => {
  const r = [
    { jobId: "greenhouse|acme|1_x", score: 55, fit: {} },
    { jobId: "ashbyhq|beta|2_x", score: 81, fit: {} },
    { jobId: "smartrecruiters|corp|3_x", score: 95, fit: {} }, // not a board auto-apply handles
    { jobId: "lever|co|4_x", score: 90, fit: { aiPending: true } }, // a rule score waiting for the AI
    { jobId: "workday|w|5_x", score: 0, fit: { screened: true } },
    { jobId: "greenhouse|acme|6_x", score: -1 },
  ];
  assert.deepEqual(p.signalFor(r, 40), { jobId: "ashbyhq|beta|2_x", score: 81 });
  assert.deepEqual(p.signalFor(r, 60), { jobId: "ashbyhq|beta|2_x", score: 81 });
  assert.equal(p.signalFor(r, 85), null);
  assert.equal(p.signalFor(r.slice(2), 40), null);
  assert.equal(p.signalFor([], 40), null);
  assert.deepEqual(p.signalFor([{ jobId: "workday|w|9_x", score: 40, fit: {} }]), { jobId: "workday|w|9_x", score: 40 });
  assert.equal(p.signalFor([{ jobId: "workday|w|9_x", score: 39, fit: {} }]), null);
});

test("the minimum is read the way auto-apply reads it", () => {
  assert.equal(p.minScoreOf({ autoApplyMinScore: 60 }), 60);
  assert.equal(p.minScoreOf({ autoApplyMinScore: "70" }), 70);
  assert.equal(p.minScoreOf({}), 40);
  assert.equal(p.minScoreOf(null), 40);
  assert.equal(p.minScoreOf({ autoApplyMinScore: "abc" }), 40);
  assert.equal(p.signalBoard("ashby|x|1"), "ashby");
  assert.equal(p.signalBoard("smartrecruiters|x|1"), "");
});

// ---------------------------------------------------- seen marks after writes

test("ids are marked seen when the jobs were written; a failed write leaves its jobs unseen", () => {
  const prev = { old1: "2026-10-01", a: "2026-12-01" };
  const newly = { b: "2026-12-05", c: "2026-12-05", foreign: "2026-12-05" };
  // b and c were returned as jobs; "foreign" was retired without one.
  assert.deepEqual(p.seenAfterRun(prev, newly, ["b", "c"], { pruneBefore: "2026-10-21" }), { a: "2026-12-01", b: "2026-12-05", c: "2026-12-05", foreign: "2026-12-05" });
  assert.deepEqual(p.seenAfterRun(prev, newly, ["b", "c"], { writeFailed: true, pruneBefore: "2026-10-21" }), { a: "2026-12-01", foreign: "2026-12-05" });
  // Ids seen before stay seen even when this run's write failed.
  assert.deepEqual(p.seenAfterRun({ a: "2026-12-01" }, { a: "2026-12-05" }, [], { writeFailed: true }), { a: "2026-12-05" });
  assert.deepEqual(p.seenAfterRun(null, null, null), {});
});

// -------------------------------------------------------------------- Workday

test("the Workday state reads the old shape (last-read times) and the new one", () => {
  assert.deepEqual(p.parseWorkdayState('{"a":1796497989797,"b":0}'), { a: { ok: 1796497989797 } });
  assert.deepEqual(p.parseWorkdayState('{"a":{"ok":5,"w":2.5,"wt":4,"lm":3},"b":{"w":0.2,"wt":9},"c":"x","d":{}}'), { a: { ok: 5, w: 2.5, wt: 4, lm: 3 }, b: { w: 0.2, wt: 9 } });
  for (const bad of [undefined, "", "{bad", "[1]", "null"]) assert.deepEqual(p.parseWorkdayState(bad), {});
});

test("a Workday read takes the tenant's turn and teaches its rate", () => {
  const a = p.workdayAfterRead({ ok: NOW - 30 * MIN }, 2, NOW);
  assert.equal(a.ok, NOW);
  assert.equal(a.w, boardSchedule.PRIOR_W + 2);
  assert.equal(a.lm, NOW);
  const b = p.workdayAfterRead(a, 0, NOW + 7 * 24 * 3600 * 1000); // a week with nothing: half
  assert.equal(b.w, 1.5);
  assert.equal(b.lm, NOW);
  assert.deepEqual(p.workdayTouched({ ok: 1, w: 2, wt: 1 }, 9), { ok: 9, w: 2, wt: 1 });
  assert.deepEqual(p.workdayTouched(undefined, 9), { ok: 9 });
});

test("Workday rates start from the person's applications, once per tenant", () => {
  const day = 24 * 3600 * 1000;
  const apps = [
    ...Array.from({ length: 12 }, (_, i) => ({ jobId: `workday|feedbusy|r${i}_1`, t: NOW - (i + 1) * day })),
    { jobId: "workday|feedquiet|r1_1", t: NOW - 20 * day },
    { jobId: "workday|unfollowed|r1_1", t: NOW - day },
    { jobId: "greenhouse|feedbusy|9_1", t: NOW - day },
    { jobId: "workday|feedkept|r1_1", t: NOW - day },
  ];
  const state = { FeedKept: { ok: 1, w: 9, wt: 1 } };
  const n = p.seedWorkday(state, apps, ["FeedBusy", "FeedQuiet", "FeedKept", "FeedNone"], NOW);
  assert.equal(n, 2);
  assert.ok(state.FeedBusy.w > state.FeedQuiet.w);
  assert.equal(state.FeedKept.w, 9); // a learned rate is not replaced
  assert.equal(state.FeedNone, undefined);
  assert.equal(state.unfollowed, undefined);
});

// Since 2026-12-29 the plan goes by time unread x sqrt(rate) (boardSchedule.pickMixed with no hot boards): a busy
// tenant is read several times as often as a quiet one, no longer in every round whatever the others have waited.
test("the Workday plan: never-read first, then by time unread and the square root of the rate", () => {
  const ids = Array.from({ length: 470 }, (_, i) => `t${i}`);
  const state = {};
  // Read on strict turns until now: t0 the longest ago (about 29 minutes), t469 just now.
  ids.forEach((id, i) => { state[id] = { ok: NOW - (470 - i) * 3.75 * 1000 }; });
  delete state.t5; // a tenant added today
  for (const id of ["t460", "t461", "t462"]) state[id] = { ok: NOW - 5 * MIN, w: 40, wt: NOW }; // many postings a week, read last round
  const plan = p.workdayPlan(ids, state, 80, NOW);
  assert.equal(plan.length, 80);
  assert.equal(new Set(plan).size, 80);
  assert.equal(plan[0], "t5");
  assert.ok(plan.includes("t0") && plan.includes("t60"), "the tenants unread the longest are read");
  assert.ok(!plan.includes("t400"), "a quiet tenant read a few minutes ago waits");
  // 5 minutes x sqrt(40 + 1) = 32 for the busy ones: behind a quiet tenant unread for 23 minutes or more (x sqrt(2)),
  // ahead of every other. About 100 tenants have waited that long, so this round is theirs.
  assert.ok(!plan.includes("t460"));
  assert.ok(p.workdayPlan(ids, state, 120, NOW).includes("t460"), "the busy ones come next");

  // Simulated rounds of 5 minutes: every tenant is read within the cap, the busy ones several times as often.
  let t = NOW;
  const reads = Object.fromEntries(ids.map((id) => [id, 0]));
  let worstGap = 0;
  for (let round = 0; round < 60; round++) {
    for (const id of p.workdayPlan(ids, Object.fromEntries(ids.map((x) => [x, state[x] ? { ...state[x], ...(state[x].w != null ? { wt: t } : {}) } : undefined])), 80, t)) {
      if (state[id]?.ok) worstGap = Math.max(worstGap, t - state[id].ok);
      state[id] = { ...(state[id] || {}), ok: t };
      reads[id] += 1;
    }
    t += 5 * MIN;
  }
  const quiet = reads.t200;
  assert.ok(reads.t460 >= 3 * quiet && reads.t460 >= 30, `busy tenant read ${reads.t460} of 60 rounds, a quiet one ${quiet}`);
  assert.ok(Math.min(...Object.values(reads)) >= 3, "no tenant is starved");
  assert.ok(worstGap <= boardSchedule.MAX_AGE_CAP_MS + 5 * MIN, `longest wait ${Math.round(worstGap / MIN)} min`);
});
