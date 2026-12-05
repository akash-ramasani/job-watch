// hostBudget.cjs — one request budget per board host, shared by every run.
//
// Greenhouse's public board API began refusing callers that ask too often on
// 2026-12-05 ("Rate limit exceeded. To avoid this, include a job board API
// key"; keys are per company, so there is none to send). Reading all ~1,750
// boards every 2 minutes got ~750 refused per run. A host's budget is how many
// of its boards one sync run may read. It finds the real limit by itself:
// a refusal (429) shrinks the next run's budget and rests the host; a clean
// run that used its whole budget grows it a little. The state lives in
// system/hostBudget/{host} so every function instance sees the same numbers.
//
// A 429 is the caller's doing, never the board's: it does not mark a feed as
// failing (the sync counts it as "read later").
"use strict";

const DEFAULTS = {
  // boards per run: where a host starts, its floor and ceiling, the growth
  // after a clean full run, and the share kept after a refusal.
  start: 400, min: 100, max: 1000, step: 50, shrink: 0.6,
  // no calls to the host for this long after a refusal
  coolMs: 5 * 60 * 1000,
  // requests in flight at once
  concurrency: 10,
};
const HOSTS = {
  greenhouse: { ...DEFAULTS },
};

const cfgFor = (host) => HOSTS[host] || DEFAULTS;
const clamp = (n, cfg) => Math.max(cfg.min, Math.min(cfg.max, Math.round(n)));

/** This run's budget from the stored state ({ budget, coolUntil }). */
function budgetNow(state, host, nowMs = Date.now()) {
  const cfg = cfgFor(host);
  const budget = clamp(Number(state?.budget) || cfg.start, cfg);
  const coolUntil = Number(state?.coolUntil) || 0;
  return { budget, coolUntil, resting: nowMs < coolUntil };
}

/** Next run's budget after this one: { budget, coolUntil }.
 *  refused: 429s this run; share: boards this run was allowed; read: boards read. */
function budgetNext({ budget, coolUntil = 0 }, { refused = 0, share = 0, restUntil = 0 }, host) {
  const cfg = cfgFor(host);
  if (refused > 0) return { budget: clamp(budget * cfg.shrink, cfg), coolUntil: Math.max(restUntil, coolUntil) };
  // Grow only when the whole budget was used and nothing was refused.
  if (share >= budget) return { budget: clamp(budget + cfg.step, cfg), coolUntil };
  return { budget, coolUntil };
}

const is429 = (msg) => /\bHTTP 429\b/.test(String(msg || ""));
const stateRef = (db, host) => db.collection("system").doc("hostBudget").collection("hosts").doc(host);

module.exports = { HOSTS, DEFAULTS, cfgFor, budgetNow, budgetNext, is429, stateRef };
