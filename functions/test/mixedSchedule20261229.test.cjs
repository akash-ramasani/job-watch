// The mixed rule for which boards a run reads (lib/boardSchedule.cjs pickMixed), Greenhouse's use of it
// (lib/hostBudget.cjs), and Workday's rate by the clock (lib/syncPipeline.cjs workdayRate).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../lib/boardSchedule.cjs");
const hb = require("../lib/hostBudget.cjs");
const p = require("../lib/syncPipeline.cjs");

const NOW = Date.parse("2026-12-29T18:00:00Z");
const MIN = 60 * 1000;

test("never-read boards first, then the hot ones, then time unread x sqrt(rate)", () => {
  const e = {
    fresh: undefined,                                  // never read
    hot: { ok: NOW - MIN, w: 50, wt: NOW },            // the busiest: every run
    mid: { ok: NOW - 4 * MIN, w: 0.9, wt: NOW },       // index 4 x sqrt(1.0) = 4.0
    quiet: { ok: NOW - 9 * MIN, w: 0.06, wt: NOW },    // index 9 x sqrt(0.16) = 3.6
    read: { ok: NOW - MIN, w: 0.9, wt: NOW },          // index 1.0
  };
  const ids = ["quiet", "read", "mid", "hot", "fresh"];
  assert.deepEqual(S.pickMixed(ids, (id) => e[id], 5, NOW, { hot: 1, hotShare: 1 }), ["fresh", "hot", "mid", "quiet", "read"]);
  assert.deepEqual(S.pickMixed(ids, (id) => e[id], 3, NOW, { hot: 1, hotShare: 1 }), ["fresh", "hot", "mid"]);
  // With no hot boards the busy one takes its place by the index: 1 x sqrt(50.1) = 7.1.
  assert.deepEqual(S.pickMixed(ids, (id) => e[id], 3, NOW, { hot: 0 }), ["fresh", "hot", "mid"]);
  assert.deepEqual(S.pickMixed(ids, (id) => e[id], 0, NOW), []);
});

test("a quiet board is not starved by busier ones: its turn comes by the time it has gone unread", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `b${i}`);
  const st = {};
  ids.forEach((id, i) => { st[id] = { ok: NOW - (1 + (i % 7)) * MIN, w: i < 20 ? 30 : i < 80 ? 2 : 0.05, wt: NOW }; });
  const reads = Object.fromEntries(ids.map((id) => [id, 0]));
  let worst = 0;
  for (let t = NOW; t < NOW + 240 * MIN; t += MIN) {
    for (const id of S.pickMixed(ids, (x) => ({ ...st[x], wt: t }), 30, t, { hot: 8 })) { worst = Math.max(worst, t - st[id].ok); st[id] = { ...st[id], ok: t }; reads[id] += 1; }
  }
  assert.equal(reads.b0, 240, "a hot board is read every run");
  assert.ok(reads.b50 > reads.b150 && reads.b150 >= 8, `a mid board ${reads.b50} reads, a quiet one ${reads.b150}`);
  // By the rule a quiet board's turn here is about every 23 minutes (23 reads a run shared by sqrt of the rate).
  assert.ok(worst <= 30 * MIN, `the longest any board waited: ${worst / MIN} min`);
  // sqrt, not proportional: 40x the rate (2 against 0.05) gets about sqrt(2.1 / 0.15) = 3.7x the reads, not 40x.
  const ratio = reads.b50 / reads.b150;
  assert.ok(ratio > 2.5 && ratio < 5.5, `mid / quiet reads = ${ratio.toFixed(1)}`);
});

test("hot boards take a quarter of a run at most, and need a learned rate", () => {
  const ids = Array.from({ length: 300 }, (_, i) => `b${i}`);
  const st = Object.fromEntries(ids.map((id, i) => [id, { ok: NOW - 3 * MIN, w: 300 - i, wt: NOW }]));
  const top = (n) => S.pickMixed(ids, (id) => st[id], n, NOW);
  const hotOf = (pick) => pick.filter((id) => Number(id.slice(1)) < 80).length;
  assert.equal(hotOf(top(339).slice(0, 80)), 80, "80 hot boards lead a full run");
  // After a refusal the budget is cut: 40 reads leave room for 10 hot boards, the rest goes by the index
  // (all were read 3 minutes ago, so the index follows the rate and the next 30 are the next busiest).
  assert.deepEqual(top(40), ids.slice(0, 40));
  const noRate = Object.fromEntries(ids.map((id, i) => [id, { ok: NOW - (1 + (i % 5)) * MIN }]));
  const pick = S.pickMixed(ids, (id) => noRate[id], 60, NOW);
  assert.ok(pick.every((id) => NOW - noRate[id].ok === 5 * MIN), "with nothing learned there are no hot boards: the longest unread are read");
});

test("a board unread past the cap comes before the index", () => {
  const e = { old: { ok: NOW - 121 * MIN, w: 0, wt: NOW }, a: { ok: NOW - 30 * MIN, w: 400, wt: NOW }, b: { ok: NOW - 29 * MIN, w: 400, wt: NOW } };
  assert.deepEqual(S.pickMixed(["a", "b", "old"], (id) => e[id], 2, NOW, { hot: 0 }), ["old", "a"]);
});

test("Greenhouse reads by the mixed rule, the other hosts as before", () => {
  assert.equal(hb.cfgFor("greenhouse").rule, "mixed");
  for (const h of ["ashby", "lever", "adp", "rippling"]) assert.equal(hb.cfgFor(h).rule, undefined);
});

test("Workday: 34 a minute on weekdays 06-18 Pacific, 16 otherwise (the rate that ran for weeks)", () => {
  const at = (iso) => p.workdayRate(Date.parse(iso));
  assert.equal(at("2026-12-29T14:00:00Z"), 34, "Tuesday 06:00 PST");
  assert.equal(at("2026-12-29T13:59:00Z"), 16, "Tuesday 05:59 PST");
  assert.equal(at("2026-12-30T01:59:00Z"), 34, "Tuesday 17:59 PST");
  assert.equal(at("2026-12-30T02:00:00Z"), 16, "Tuesday 18:00 PST");
  assert.equal(at("2026-12-26T20:00:00Z"), 16, "Saturday noon");
  assert.equal(at("2026-12-27T20:00:00Z"), 16, "Sunday noon");
  assert.equal(at("2026-12-28T20:00:00Z"), 34, "Monday noon");
  // Summer time: 06:30 PDT is 13:30 UTC.
  assert.equal(at("2026-07-01T13:30:00Z"), 34);
  assert.equal(at("2026-07-01T12:30:00Z"), 16);
  assert.deepEqual(p.pacificClock(Date.parse("2026-12-29T07:30:00Z")), { day: 1, hour: 23 }, "Monday 23:30 PST");
  // Outside working hours every company's turn comes inside 45 minutes even after Chrome's 15-minute pause
  // (at 9 a minute a turn was 52 minutes, and the companies read last were refused: 2026-12-29).
  assert.equal(p.WD_RATE_DAY * 5 * 12 * 60 + p.WD_RATE_OTHER * (7 * 24 * 60 - 5 * 12 * 60), 226080);
  assert.ok(464 / p.WD_RATE_OTHER + 15 <= p.WD_TURN_MS / MIN, "464 companies in turn at the slow rate, and a pause, fit inside the turn");
  assert.equal(p.WD_RATE_OTHER, p.WD_RATE_SAFE, "the rate outside working hours is the one that ran for weeks");
});

test("Workday: after a refusal, or a round that mostly failed, the old rate for a day", () => {
  const noon = Date.parse("2026-12-28T20:00:00Z"), night = Date.parse("2026-12-29T07:30:00Z");
  assert.equal(p.workdayRate(noon, { slowUntil: noon + 1 }), 16);
  assert.equal(p.workdayRate(night, { slowUntil: night + 1 }), 16, "never more than the hour's own rate");
  assert.equal(p.workdayRate(noon, { slowUntil: noon - 1 }), 34, "the rest is over");
  assert.equal(p.workdayRate(noon, { slowUntil: undefined }), 34);
  assert.equal(p.workdayTrouble({ planned: 34, read: 10, failed: 0, paused: true }), true);
  assert.equal(p.workdayTrouble({ planned: 34, read: 14, failed: 20 }), true);
  assert.equal(p.workdayTrouble({ planned: 34, read: 31, failed: 3 }), false, "the three companies that fail every time");
  assert.equal(p.workdayTrouble({ planned: 6, read: 2, failed: 4 }), false, "too few reads to say");
  assert.equal(p.WD_SLOW_MS, 24 * 60 * MIN);
});

test("Workday's round: never-read first, busy companies more often, none left out", () => {
  const ids = Array.from({ length: 464 }, (_, i) => `t${i}`);
  const st = {};
  ids.forEach((id, i) => { st[id] = { ok: NOW - (1 + (i % 30)) * MIN, w: i < 20 ? 60 : i < 150 ? 6 : 0.3, wt: NOW }; });
  delete st.t7;
  assert.equal(p.workdayPlan(ids, st, 34, NOW)[0], "t7");
  const reads = Object.fromEntries(ids.map((id) => [id, 0]));
  let worst = 0;
  for (let t = NOW; t < NOW + 180 * MIN; t += MIN) {
    for (const id of p.workdayPlan(ids, Object.fromEntries(ids.map((x) => [x, st[x] ? { ...st[x], wt: t } : undefined])), 34, t)) { if (st[id]?.ok) worst = Math.max(worst, t - st[id].ok); st[id] = { ...(st[id] || { w: 0.3 }), ok: t }; reads[id] += 1; }
  }
  assert.ok(reads.t0 > reads.t100 && reads.t100 > reads.t300, `busy ${reads.t0}, mid ${reads.t100}, quiet ${reads.t300} reads in 3 hours`);
  assert.ok(Math.min(...Object.values(reads)) >= 4 && worst <= 45 * MIN, `fewest reads ${Math.min(...Object.values(reads))}, longest wait ${worst / MIN} min`);
});

test("Workday: at the slow rate no company goes unread past 55 minutes", () => {
  const ids = Array.from({ length: 461 }, (_, i) => `t${i}`);
  const st = {};
  ids.forEach((id, i) => { st[id] = { ok: NOW - (1 + (i % 28)) * MIN, w: i < 20 ? 60 : i < 150 ? 6 : 0.3, wt: NOW }; });
  let worst = 0;
  for (let t = NOW; t < NOW + 300 * MIN; t += MIN) {
    for (const id of p.workdayPlan(ids, Object.fromEntries(ids.map((x) => [x, { ...st[x], wt: t }])), p.WD_RATE_OTHER, t)) { worst = Math.max(worst, t - st[id].ok); st[id] = { ...st[id], ok: t }; }
  }
  assert.ok(worst <= p.WD_MAX_AGE_MS, `the longest any company waited: ${worst / MIN} min`);
});
