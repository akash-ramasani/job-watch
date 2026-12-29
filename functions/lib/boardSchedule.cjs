// boardSchedule.cjs — read each board as often as it posts jobs worth having.
//
// Over Dec 1-4, 2026, half of the Greenhouse jobs matching the person came
// from 26 of 1,757 boards, 80% from 103, 95% from 227; reading all 1,757 every
// run spends nearly every request on boards with nothing new, and the host now
// refuses callers that ask that often (lib/hostBudget.cjs). So each board
// keeps a learned rate of matching new postings, and a run reads the boards
// most likely to hold one right now:
//
//   chance = 1 - exp(-rate per hour x hours since the last read x clock)
//
// (the freshness-optimal order for a crawler with a fixed budget). The whole
// budget is always spent: TURN_SHARE of it gives every board its turn (so a
// quiet board that suddenly posts is never far behind), the rest goes to the
// likeliest boards, which are read nearly every run. Replayed over Dec 3-4,
// 2026 with 400 reads a run: half the matching postings found within 2
// minutes, 91% within 10, 99% within 16 (plain turns: a 4.4-minute median).
// The clock factor follows when postings appear (US working hours). Spending
// less at night was tried in the replay: a third fewer requests, but the 10-minute
// share fell from 91% to 80%, and the budget is already what the host allows.
//
// Per board, in the feed cache entry: w (decayed count of matching new
// postings), wt (when w was last decayed, ms), lm (last matching posting, ms).
//
// Tried and not kept (2026-12-05, scripts/simulate-board-schedule.cjs over
// Dec 1-4, learning on one part and replaying the rest, split at 40, 50 and
// 60% of the period, budgets 250 / 400 / 600):
//   - Each board's own posting hours (a decayed count per 3-hour Pacific
//     bucket, 8 characters a board, blended with the clock above): the hours
//     a board posted at on Dec 1-2 did not say when it posted on Dec 3-4. Of
//     164 replayed postings on boards with two or more learned ones, 8% fell
//     in the board's own busiest bucket, against 13% for a guess from the
//     clock alone (postings come in batches at odd hours). In the replay:
//     250 reads, within 10 minutes 76 -> 80%; 400 reads, within 4 minutes
//     72 -> 69%, within 10 91 -> 89%, p90 9 -> 10 minutes; 600 unchanged;
//     worse at 250 and 400 with the split at 40%.
//   - Counting a posting by its fit score instead of as 1 (observe() takes a
//     fraction; --score-weight in the simulator): with the square of
//     score/60, at the 50% split 400 reads found 60% within 2 minutes
//     instead of 50%, but 70% instead of 72% within 4; at 40% it was worse at
//     250 (median 2.6 -> 3.2 minutes) and at 60% worse at 400 (within 10
//     minutes 91 -> 89%, p90 9 -> 10). p99 never moved. That is the size of
//     the change from moving the split itself, so it is noise, not a gain.
// Try both again when there are a few weeks of posting times to learn from.
"use strict";

const HOUR = 3600 * 1000;
const HALF_LIFE_H = 7 * 24; // a posting counts half after a week
const PRIOR_W = 1; // a board never observed: about one matching posting in ten days
const TURN_SHARE = 0.5; // of a run's budget, for boards whose turn has come
const MAX_AGE_CAP_MS = 2 * HOUR; // no board waits longer than this, whatever the budget
const RUN_MS = 2 * 60 * 1000;
const BURST_MS = 20 * 60 * 1000; // companies post in batches: look again soon
const BURST_FACTOR = 5;
const LN2 = Math.log(2);

// When matching postings appear, by Pacific hour (measured Dec 1-4, 2026,
// smoothed; 1 = average). Weekends are scaled by WEEKEND.
const CLOCK = [0.3, 0.4, 0.3, 0.3, 0.5, 0.5, 0.8, 1.5, 2.0, 1.6, 2.4, 2.4, 1.3, 1.8, 1.4, 0.9, 0.7, 0.6, 0.4, 0.3, 0.3, 0.3, 0.3, 0.3];
const WEEKEND = 0.3;

/** The clock factor at a time (Pacific, UTC-8; an hour of drift in summer is fine). */
function clock(nowMs) {
  const d = new Date(nowMs - 8 * HOUR);
  const day = d.getUTCDay();
  return CLOCK[d.getUTCHours()] * (day === 0 || day === 6 ? WEEKEND : 1);
}

const decay = (w, fromMs, toMs) => w * Math.pow(2, -Math.max(0, toMs - fromMs) / HOUR / HALF_LIFE_H);
/** Matching new postings per hour, from the decayed count. */
const ratePerHour = (w) => (w * LN2) / HALF_LIFE_H;

/** A board's weight now ({ w, wt } from its cache entry; the prior when never observed). */
function weightNow(entry, nowMs) {
  if (!entry || !Number.isFinite(entry.w)) return PRIOR_W;
  return decay(entry.w, Number(entry.wt) || nowMs, nowMs);
}

/** After a read that found n matching new postings: the fields to store. */
function observe(entry, n, nowMs) {
  const w = weightNow(entry, nowMs) + Math.max(0, n);
  const out = { w: Math.round(w * 1000) / 1000, wt: nowMs };
  const lm = n > 0 ? nowMs : Number(entry?.lm) || 0;
  if (lm) out.lm = lm;
  return out;
}

/** The chance a matching posting is waiting on this board. lastReadMs 0 = never read. */
function chance(entry, lastReadMs, nowMs, clockFactor = clock(nowMs)) {
  if (!lastReadMs) return 1;
  const hours = Math.max(0, nowMs - lastReadMs) / HOUR;
  let rate = ratePerHour(weightNow(entry, nowMs));
  if (entry?.lm && nowMs - entry.lm < BURST_MS) rate *= BURST_FACTOR;
  return 1 - Math.exp(-rate * hours * clockFactor);
}

/** How long a board may go unread, so that turns use `turnShare` of the budget. */
function maxAgeFor(boards, budget, { runMs = RUN_MS, turnShare = TURN_SHARE } = {}) {
  if (!(budget > 0)) return MAX_AGE_CAP_MS;
  return Math.min(MAX_AGE_CAP_MS, Math.max(2 * runMs, (boards * runMs) / (turnShare * budget)));
}

/** This run's boards, at most `budget`: never-read boards first, then the
 *  ones whose turn has come (unread for maxAge, the longest first), then the
 *  likeliest to hold a matching posting. entryOf(id) -> cache entry
 *  ({ ok, w, wt, lm }). */
function pickBoards(ids, entryOf, budget, nowMs, { maxAgeMs = null, runMs = RUN_MS, turnShare = TURN_SHARE } = {}) {
  const cf = clock(nowMs);
  const maxAge = maxAgeMs || maxAgeFor(ids.length, budget, { runMs, turnShare });
  const all = [];
  for (const id of ids) {
    const e = entryOf(id) || null;
    const last = Number(e?.ok) || 0;
    const age = last ? nowMs - last : Infinity;
    all.push({ id, score: !last ? 3 : age >= maxAge ? 2 + Math.min(0.999, age / (100 * maxAge)) : chance(e, last, nowMs, cf) });
  }
  all.sort((a, b) => b.score - a.score);
  return all.slice(0, Math.max(0, budget)).map((x) => x.id);
}

// ── The mixed rule ──────────────────────────────────────────────────────────
// pickBoards above reads the likeliest boards nearly every run and gives every other board a turn: the best rule
// for the first minute and the worst for what is left, because a board that is neither among the likeliest nor
// due waits its whole turn (11.5 minutes at 339 reads a minute for 1,950 boards).
//
// For the lowest AVERAGE wait on a fixed number of reads, a board's reads should go with the SQUARE ROOT of its
// rate (the freshness result for a crawler; reads in proportion to the rate wait as long on average as plain
// turns do). As a rule for one run: read the boards with the highest
//
//   time unread x sqrt(rate)
//
// The mixed rule keeps the first minute for the busiest boards (the MIXED_HOT with the highest rate, every run)
// and gives the rest of the run by that index. With hot = 0 it is the square-root rule alone.
//
// Replayed 2026-12-29 on the postings the person applied to, with their first-publication times: Greenhouse, 154
// postings in 14 days at 339 reads a minute, twice. (a) Rates learned from the applications of the 35 days before
// (few events, so it shows a rule on boards it knows little about; half the postings came from boards with none
// before). (b) The rates stored in production that day, kept fixed (they hold these days' own postings, which
// flatters any rule that follows the rate). Average / slowest tenth / found within one minute:
//   pickBoards   (a) 2.7 min / 8.0 / 53%    (b) 1.8 / 4.1 / 51%
//   mixed, 80    (a) 2.3 min / 5.7 / 44%    (b) 1.75 / 4.0 / 47%
//   sqrt alone   (a) 2.0 min / 4.5 / 36%    (b) 1.9 / 3.8 / 33%
// and the same order over 21 days. So the mixed rule is never worse on the average or the tail and gives up 4
// to 9 points of the first minute. 40 hot boards gave up more of it; 120 and 160 were worse on the average
// with production's rates. No clock factor: it is the same for every board, so it changes no order. No burst
// factor: with the index it made the replay slightly worse.
//
// Workday from Chrome (464 companies; the postings applied to in 14 days, by when they were first seen; 34 reads
// a minute on weekdays 06-18 Pacific and 6 otherwise), average / median / slowest tenth: (a) pickBoards 8.1 min
// / 3.0 / 18.9, sqrt alone 6.2 / 4.0 / 11.9; (b) pickBoards 8.3 / 3.9 / 24.7, sqrt alone with Workday's
// allowance 7.3 / 3.8 / 11.0. Hot boards made it worse (at 6 a minute they take the reads the turns need). So
// Workday uses hot = 0 (lib/syncPipeline.cjs workdayPlan).
const MIXED_HOT = 80;          // boards read every run
const MIXED_HOT_SHARE = 0.25;  // of a run's reads at most, so a budget cut after a refusal still reaches the others
const MIXED_HOT_MIN_W = 0.2;   // a hot board has a learned rate (one matching posting in about seven weeks, or more)
const MIXED_ALLOW = 0.1;       // added to every rate: a board with none learned still gets its reads (0.03 and 0.3 were close)

/** This run's boards by the mixed rule, at most `budget`: boards never read, then the hot ones, then any
 *  unread for maxAgeMs (the longest unread first), then the rest by time unread x sqrt(rate).
 *  entryOf(id) -> { ok, w, wt }. */
function pickMixed(ids, entryOf, budget, nowMs, { hot = MIXED_HOT, hotShare = MIXED_HOT_SHARE, allow = MIXED_ALLOW, maxAgeMs = MAX_AGE_CAP_MS } = {}) {
  const n = Math.max(0, Math.floor(budget));
  const rows = ids.map((id) => {
    const e = entryOf(id) || null;
    return { id, last: Number(e?.ok) || 0, known: Number.isFinite(e?.w), w: weightNow(e, nowMs) };
  });
  const hotN = Math.max(0, Math.min(hot, Math.floor(n * hotShare)));
  const hotIds = new Set(rows.filter((r) => r.last && r.known && r.w >= MIXED_HOT_MIN_W)
    .sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1)).slice(0, hotN).map((r) => r.id));
  const tier = (r) => (!r.last ? 3 : hotIds.has(r.id) ? 2 : nowMs - r.last >= maxAgeMs ? 1 : 0);
  const index = (r) => (!r.last ? 0 : (nowMs - r.last) * Math.sqrt(Math.max(0, r.w) + allow));
  const score = (r, t) => (t === 2 ? r.w : t === 1 ? nowMs - r.last : index(r));
  return rows.map((r) => { const t = tier(r); return { id: r.id, t, s: score(r, t) }; })
    .sort((a, b) => b.t - a.t || b.s - a.s || (a.id < b.id ? -1 : 1))
    .slice(0, n).map((x) => x.id);
}

/** A starting weight from history: `count` matching postings over `days` days ending now. */
function seedWeight(count, days) {
  const rate = Math.max(0, count) / Math.max(1, days * 24); // per hour
  return Math.round(Math.max(rate * HALF_LIFE_H / LN2, 0.05) * 1000) / 1000;
}

/** Starting weights from a record of matching postings: rows [{ feedId, t }]
 *  (e.g. the person's applications) over the `days` before now -> { feedId: w }. */
function seedsFromHistory(rows, nowMs, days = 45) {
  const since = nowMs - days * 24 * HOUR;
  const count = {}; let first = nowMs;
  for (const r of rows || []) { if (!r?.feedId || !(r.t >= since) || r.t > nowMs) continue; count[r.feedId] = (count[r.feedId] || 0) + 1; first = Math.min(first, r.t); }
  const span = Math.max(1, (nowMs - first) / (24 * HOUR));
  const out = {};
  for (const [id, n] of Object.entries(count)) out[id] = seedWeight(n, span);
  return out;
}

/** How fresh the finds are, per day: { day, n, sumMin, in2, in10, in60, maxMin }.
 *  delaysMin: minutes from a posting's first publication to this read. */
function addFreshness(stats, delaysMin, day) {
  const s = stats && stats.day === day ? { ...stats } : { day, n: 0, sumMin: 0, in2: 0, in10: 0, in60: 0, maxMin: 0 };
  for (const d of delaysMin || []) {
    if (!Number.isFinite(d) || d < 0) continue;
    s.n += 1; s.sumMin = Math.round((s.sumMin + d) * 10) / 10;
    if (d <= 2) s.in2 += 1;
    if (d <= 10) s.in10 += 1;
    if (d <= 60) s.in60 += 1;
    s.maxMin = Math.max(s.maxMin, Math.round(d));
  }
  return s;
}

module.exports = { pickMixed, MIXED_HOT, MIXED_HOT_SHARE, MIXED_HOT_MIN_W, MIXED_ALLOW, clock, weightNow, observe, chance, pickBoards, maxAgeFor, ratePerHour, seedWeight, seedsFromHistory, addFreshness, HALF_LIFE_H, PRIOR_W, TURN_SHARE, MAX_AGE_CAP_MS, RUN_MS, BURST_MS, CLOCK, WEEKEND };
