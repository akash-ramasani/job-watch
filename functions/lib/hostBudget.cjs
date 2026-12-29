// hostBudget.cjs — one request budget per board host, shared by every run.
//
// Greenhouse's public board API began refusing callers that ask too often on
// 2026-12-05 ("Rate limit exceeded. To avoid this, include a job board API
// key"; keys are per company, so there is none to send). Reading all ~1,750
// boards every 2 minutes got ~750 refused per run. A host's budget is a RATE:
// how many of its boards may be read per PERIOD_MS (2 minutes). A run takes the
// share of it that matches the time since the previous run started (shareFor),
// so running every minute, or skipping a tick, never changes the request rate.
// It finds the real limit by itself:
// a refusal (429) shrinks the next run's budget and rests the host; a clean
// run that used its whole budget grows it a little. The state lives in
// system/hostBudget/{host} so every function instance sees the same numbers.
//
// A 429 is the caller's doing, never the board's: it does not mark a feed as
// failing (the sync counts it as "read later").
"use strict";

// A budget is "boards per this long". Every number named budget is per 2 minutes.
const PERIOD_MS = 2 * 60 * 1000;

const DEFAULTS = {
  // boards per PERIOD_MS: where a host starts, its floor and ceiling, the
  // growth per PERIOD_MS of clean full runs, and the share kept after a refusal.
  start: 400, min: 100, max: 1000, step: 50, shrink: 0.6,
  // no calls to the host for this long after a refusal
  coolMs: 5 * 60 * 1000,
  // requests in flight at once
  concurrency: 10,
};
// Hosts with no limit known (insurance): the budget starts above any number of
// boards, so every run reads all of them, exactly as before, until a first 429
// brings it down to what was being asked, less 40%.
const OPEN = { ...DEFAULTS, start: 100000, max: 100000, min: 50 };
const HOSTS = {
  // rule "mixed": which boards a run reads (lib/boardSchedule.cjs pickMixed): the busiest every run, the rest
  // by time unread x sqrt(rate). The other hosts keep pickBoards (their share covers nearly every board).
  greenhouse: { ...DEFAULTS, rule: "mixed" },
  // Ashby (about 1,730 boards) was read whole every 2 minutes with no refusal.
  // At one run a minute that stays the request rate: each run reads the half
  // most worth reading (lib/boardSchedule.cjs), so busy boards are seen every
  // minute and Ashby is not asked twice as often as before (its own data
  // refreshes every 60 seconds).
  ashby: { ...OPEN, start: 1800, max: 2000 },
  lever: { ...OPEN },
  // ADP (54 boards) refuses bursts ("Exceeded requests limit"): with all 54
  // asked at once every 2 minutes, 14 to 27 were refused per run (2026-12-05).
  // Small numbers, so it settles under ADP's limit instead of flapping.
  adp: { ...DEFAULTS, start: 24, min: 6, max: 60, step: 4 },
  // Rippling ATS (2026-12-05): every board is on one host (ats.rippling.com,
  // api.rippling.com for a posting) and no limit is published, so it starts
  // small like ADP: 15 boards a minute, fewer after a first 429.
  rippling: { ...DEFAULTS, start: 30, min: 6, max: 120, step: 6 },
};

/** The budgeted host a feed source belongs to, or null (no budget: read every run). */
function hostOf(source) {
  const s = String(source || "").toLowerCase();
  if (s.includes("greenhouse")) return "greenhouse";
  if (s === "ashby" || s === "ashbyhq") return "ashby";
  if (s === "lever") return "lever";
  if (s === "adp") return "adp";
  if (s === "rippling") return "rippling";
  return null;
}

/** The budgeted host a request URL goes to, or null. */
function hostOfUrl(url) {
  const m = /^https?:\/\/([^/?#]+)/i.exec(String(url || ""));
  const h = m ? m[1].toLowerCase() : "";
  if (/(^|\.)greenhouse\.io$/.test(h)) return "greenhouse";
  if (/(^|\.)ashbyhq\.com$/.test(h)) return "ashby";
  if (/(^|\.)lever\.co$/.test(h)) return "lever";
  if (/(^|\.)adp\.com$/.test(h)) return "adp";
  if (/(^|\.)rippling\.com$/.test(h)) return "rippling";
  return null;
}

const cfgFor = (host) => HOSTS[host] || DEFAULTS;
const clamp = (n, cfg) => Math.max(cfg.min, Math.min(cfg.max, Math.round(n)));

/** The stored state as numbers ({ budget (per PERIOD_MS), coolUntil, resting }). */
function budgetNow(state, host, nowMs = Date.now()) {
  const cfg = cfgFor(host);
  const budget = clamp(Number(state?.budget) || cfg.start, cfg);
  const coolUntil = Number(state?.coolUntil) || 0;
  return { budget, coolUntil, resting: nowMs < coolUntil };
}

/** Time this run stands for: since the previous run started. Unknown (first
 *  run) counts as one cadence. A gap counts as a cadence and a quarter at most:
 *  the first run after an outage, or after a deploy, is not a burst.
 *  (It was two periods, four minutes' worth in one run. On 2026-12-28, with
 *  Greenhouse's budget at 850 per 2 minutes, a deploy left a 4-minute gap, the
 *  next run set out to read 1,700 boards at once and was refused at the 498th;
 *  425 a minute, run after run, had not been. A host's limit is on what it is
 *  asked in a short time, so a missed minute is not made up.) */
const CATCH_UP = 1.25;
function elapsedFor(prevRunAtMs, nowMs, { cadenceMs = 60 * 1000 } = {}) {
  const prev = Number(prevRunAtMs) || 0;
  if (!prev || !(nowMs > prev)) return cadenceMs;
  return Math.max(15 * 1000, Math.min(CATCH_UP * cadenceMs, nowMs - prev));
}

/** Boards this run may read: budget x elapsed / period, at least 1. */
function shareFor(budget, elapsedMs, { periodMs = PERIOD_MS } = {}) {
  if (!(budget > 0)) return 0;
  const e = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : periodMs;
  return Math.max(1, Math.round((budget * e) / periodMs));
}

// A refusal shows where the host's limit is: the budget then stays under
// CEIL_KEEP of that level instead of climbing back into it (every refusal
// costs a rest of coolMs with no reads at all). The limit may move, so after
// CEIL_PROBE_MS without a refusal the remembered level rises by 5% and the
// budget may try a little higher.
const CEIL_KEEP = 0.85;
const CEIL_PROBE_MS = 6 * 60 * 60 * 1000;
// A level remembered from before refusals were counted (no ceilN) is a first sighting, not the limit:
// Greenhouse's 850 came from one burst after a deploy (2026-12-28), and 425 boards a minute had run for an hour
// with nothing refused. So it is tried 5% higher every hour until a run at the steady rate is refused; a refusal
// costs a rest of coolMs with no reads at all, so from then on (ceilN counts the refusals) the tries are every
// six hours again. On 2026-12-29 the hourly tries went 797 -> 837 -> 879 -> 923 and the run at 784 per 2 minutes
// (392 boards a minute) was refused at 11:10 UTC: Greenhouse's limit for this server is between 373 and 392
// boards a minute, and the budget settles at 85% of the refused level, where it was before.
const CEIL_SEEK_MS = 60 * 60 * 1000;
const CEIL_SURE = 1;

/** Next budget after this run: { budget, coolUntil, ceil?, ceilAt? }.
 *  refused: 429s this run; share: boards this run set out to read; allowed:
 *  what shareFor gave it (omit: the whole budget, a run per period);
 *  elapsedMs: the time this run stood for (omit: one period). ceil / ceilAt:
 *  the rate (per period) last refused and when. */
function budgetNext({ budget, coolUntil = 0, ceil = 0, ceilAt = 0, ceilN = 0 }, { refused = 0, share = 0, allowed = null, elapsedMs = null, restUntil = 0, nowMs = Date.now() }, host) {
  const cfg = cfgFor(host);
  const e = Number.isFinite(elapsedMs) && elapsedMs > 0 ? elapsedMs : PERIOD_MS;
  let c = Number(ceil) > 0 ? Number(ceil) : 0;
  let cAt = Number(ceilAt) || 0;
  let n = Math.max(0, Math.round(Number(ceilN) || 0));
  const mem = () => (c ? { ceil: Math.round(c), ceilAt: cAt, ...(n ? { ceilN: n } : {}) } : {});
  if (refused > 0) {
    // Shrink from the rate really asked for: a host reading all its boards
    // under an open budget was at share / elapsed, far below the stored number.
    const asked = share > 0 ? Math.max(1, Math.round((share * PERIOD_MS) / e)) : budget;
    const level = Math.min(budget, asked);
    c = c ? Math.min(c, level) : level;
    cAt = nowMs;
    n += 1;
    return { budget: clamp(level * cfg.shrink, cfg), coolUntil: Math.max(restUntil, coolUntil), ...mem() };
  }
  if (c && nowMs - cAt >= (n >= CEIL_SURE ? CEIL_PROBE_MS : CEIL_SEEK_MS)) { c *= 1.05; cAt = nowMs; }
  const cap = c ? Math.max(cfg.min, Math.floor(c * CEIL_KEEP)) : cfg.max;
  // Grow only when the whole allowance was used and nothing was refused; the
  // step is per period, so a one-minute run adds half of it.
  const full = share >= (allowed == null ? budget : allowed);
  if (full) return { budget: clamp(Math.min(cap, budget + Math.max(1, Math.round((cfg.step * e) / PERIOD_MS))), cfg), coolUntil, ...mem() };
  return { budget: clamp(Math.min(budget, Math.max(cap, cfg.min)), cfg), coolUntil, ...mem() };
}

const is429 = (msg) => /\bHTTP 429\b/.test(String(msg || ""));

// A board that answers 404 is gone (the company left the host, or renamed its
// board). It never gets a "last read" time, so the schedule took it for a
// board never read and put it first in EVERY run: 18 of Greenhouse's 150
// reads a run and 23 of Ashby's went to such boards (2026-12-28). Its cache
// entry now carries x (when it last answered 404) and it is asked again only
// after GONE_RETRY_MS, in case the board comes back.
const GONE_RETRY_MS = 6 * 60 * 60 * 1000;
const is404 = (msg) => /\bHTTP 404\b/.test(String(msg || ""));
const goneNow = (entry, nowMs) => Number(entry?.x) > 0 && nowMs - Number(entry.x) < GONE_RETRY_MS;
const stateRef = (db, host) => db.collection("system").doc("hostBudget").collection("hosts").doc(host);

module.exports = { HOSTS, DEFAULTS, PERIOD_MS, cfgFor, hostOf, hostOfUrl, budgetNow, budgetNext, CEIL_KEEP, CEIL_PROBE_MS, CEIL_SEEK_MS, CEIL_SURE, elapsedFor, shareFor, is429, is404, goneNow, GONE_RETRY_MS, stateRef };
