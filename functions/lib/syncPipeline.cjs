// syncPipeline.cjs — the pure rules of the read → score → signal pipeline
// (functions/index.js does the I/O):
//
//   read   every minute: boards are read and jobs written (exports.syncJobs);
//   score  new jobs are handed to a second function through a queue document
//          (scoreQueue/{id}), so a slow model call never delays the next read;
//   signal a job scoring at or above the person's auto-apply minimum on a
//          board auto-apply handles moves users/{uid}/syncState/applySignal,
//          which the extension polls;
//   keep   the slow work (re-scoring the backlog, rollup repair, queue
//          clean-up) runs on its own schedule (syncHousekeeping).
"use strict";

const boardSchedule = require("./boardSchedule.cjs");

const MIN = 60 * 1000;

// ---------------------------------------------------------------- stage times

/** The set-once stage fields of a job about to be written:
 *    firstSeenAt          when JobWatch first stored it;
 *    firstSourceUpdatedTs when it was published, as first known (boards move
 *                         sourceUpdatedTs on every edit of the posting).
 *  stored: the doc as it is now ({ exists, firstSeenAt, fetchedAt,
 *  firstSourceUpdatedTs, sourceUpdatedTs }), null when there is none. A value
 *  already stored is returned as it is, so a rewrite never changes it; a doc
 *  from before the fields existed takes the oldest times it still has.
 *  incoming: { sourceUpdatedTs, firstPublished } of this read (firstPublished:
 *  the board's own first-publication time, Greenhouse's first_published).
 *  isNew only when there was no doc at all. */
function firstSeenFor(stored, now, { sourceUpdatedTs = null, firstPublished = null } = {}) {
  if (!stored || !stored.exists) return { firstSeenAt: now, firstSourceUpdatedTs: firstPublished || sourceUpdatedTs || now, isNew: true };
  return {
    firstSeenAt: stored.firstSeenAt || stored.fetchedAt || now,
    firstSourceUpdatedTs: stored.firstSourceUpdatedTs || firstPublished || stored.sourceUpdatedTs || sourceUpdatedTs || now,
    isNew: false,
  };
}

/** Is a feed of a source auto-apply does not work from due this run? Those
 *  keep a slower rate: not when read less than gapMs ago. */
function dueThisRun(lastOkMs, nowMs, gapMs) {
  const last = Number(lastOkMs) || 0;
  return !last || nowMs - last >= gapMs;
}

// ------------------------------------------------------------------ the queue

const QUEUE_CHUNK = 60; // jobs per queue document (one scorer run)
const CLAIM_MS = 9 * MIN; // a scorer run lives at most this long
const QUEUE_KEEP_MS = 60 * MIN; // an unclaimed or abandoned document is dropped after this

/** The queue documents for one batch of new jobs: light rows only (the scorer
 *  reads the description from the job doc), no job twice, chunked. */
function queueDocs(jobs, { ownerUid, atMs, chunk = QUEUE_CHUNK } = {}) {
  const seen = new Set();
  const rows = [];
  for (const j of jobs || []) {
    if (!j?.jobDocId || seen.has(j.jobDocId)) continue;
    seen.add(j.jobDocId);
    // runAt / readAt (ms): when the run that found it started and when its board's answer was taken in, so the
    // apply signal can say how long each part took (exports.scoreQueuedJobs, 2026-12-28).
    const marks = {};
    for (const k of ["runAt", "readAt"]) if (Number(j[k]) > 0) marks[k] = Number(j[k]);
    rows.push({ jobDocId: j.jobDocId, source: j.source || "", externalId: j.externalId == null ? "" : String(j.externalId), feedUrl: j.feedUrl || "", jobUrl: j.jobUrl || null, ...marks });
  }
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) out.push({ ownerUid, at: atMs, jobs: rows.slice(i, i + chunk) });
  return out;
}

/** May this scorer run take the queue document? Not when it is gone (done by
 *  an earlier delivery) or another run claimed it and may still be alive. */
function canClaim(doc, nowMs) {
  if (!doc) return false;
  const claimed = Number(doc.claimedAt) || 0;
  return !claimed || nowMs - claimed > CLAIM_MS;
}

/** Is a listed job still the scorer's (queued moments ago)? The backlog leaves
 *  such jobs alone, so a job is never scored by both at once.
 *  j: a job-list entry ({ firstSeenAt, fetchedAt } as Timestamp, {_seconds} or ms). */
const BACKLOG_MIN_AGE_MS = 10 * MIN;
function tooFreshForBacklog(j, nowMs, minAgeMs = BACKLOG_MIN_AGE_MS) {
  const ms = (t) => (t == null ? 0 : typeof t === "number" ? t : typeof t.toMillis === "function" ? t.toMillis() : typeof t._seconds === "number" ? t._seconds * 1000 : typeof t.seconds === "number" ? t.seconds * 1000 : Date.parse(t) || 0);
  const seen = ms(j?.firstSeenAt) || ms(j?.fetchedAt);
  return seen > 0 && nowMs - seen < minAgeMs;
}

// ----------------------------------------------------------------- the signal

const SIGNAL_BOARDS = { greenhouse: "greenhouse", ashby: "ashby", ashbyhq: "ashby", lever: "lever", workday: "workday", rippling: "rippling", oracle: "oracle" };
const DEFAULT_MIN_SCORE = 40; // lib/apply/autoApply.cjs MIN_SCORE

/** The board auto-apply would use for a job id ("source|feed|id_…"), or "". */
function signalBoard(jobId) {
  return SIGNAL_BOARDS[String(jobId || "").split("|")[0].toLowerCase()] || "";
}

/** The person's auto-apply minimum (settings/preferences.autoApplyMinScore),
 *  read the way lib/apply/autoApply.cjs reads it. */
function minScoreOf(prefs) {
  return Number.isFinite(Number(prefs?.autoApplyMinScore)) ? Number(prefs.autoApplyMinScore) : DEFAULT_MIN_SCORE;
}

/** The job to signal for among this batch's scores, or null: the best final
 *  score at or above the minimum on a board auto-apply handles. A rule score
 *  still waiting for the AI is not final. results: [{ jobId, score, fit }]. */
function signalFor(results, minScore = DEFAULT_MIN_SCORE) {
  return signalHits(results, minScore)[0] || null;
}

/** Every job of the batch that qualifies for the signal, best score first (one entry per job). */
function signalHits(results, minScore = DEFAULT_MIN_SCORE) {
  const best = new Map();
  for (const r of results || []) {
    if (!r || typeof r.score !== "number" || r.score < 0 || r.score < minScore) continue;
    if (r.fit?.aiPending || r.fit?.screened || r.fit?.blocked) continue;
    if (!signalBoard(r.jobId)) continue;
    if (!best.has(r.jobId) || r.score > best.get(r.jobId).score) best.set(r.jobId, { jobId: r.jobId, score: r.score });
  }
  // A stable sort: of equal scores the first in the batch stays first, as signalFor always chose.
  return [...best.values()].sort((a, b) => b.score - a.score);
}

// ------------------------------------------------------- ID-tracked feed state

/** seenIds to store for an ID-tracked feed once the run's job writes are
 *  known: what was seen before (pruned), plus this run's ids. When a job write
 *  of this feed failed for good, the ids of the jobs it kept (keptIds) stay
 *  unseen, so the next run fetches and writes them again. */
function seenAfterRun(prevSeen, newlySeen, keptIds, { writeFailed = false, pruneBefore = "" } = {}) {
  const out = {};
  for (const [id, first] of Object.entries(prevSeen || {})) if (String(first) >= pruneBefore) out[id] = first;
  const drop = writeFailed ? new Set((keptIds || []).map(String)) : null;
  for (const [id, first] of Object.entries(newlySeen || {})) if (!drop || !drop.has(String(id))) out[id] = first;
  return out;
}

// -------------------------------------------------------------------- Workday

/** users/{uid}/syncState/workday json: { feedId: { ok, w, wt, lm, s, b, t } }. Before
 *  2026-12-05 it was { feedId: lastReadMs }; both read the same.
 *  s, b, t (2026-12-28) are the server's own tries: s its last good read, b when
 *  the company's site last answered it with a bot check, t a try that failed otherwise. */
function parseWorkdayState(json) {
  let raw = {};
  try { raw = JSON.parse(json || "{}") || {}; } catch (_) { raw = {}; }
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (typeof v === "number") { if (v > 0) out[id] = { ok: v }; continue; }
    if (!v || typeof v !== "object") continue;
    const e = {};
    if (Number(v.ok) > 0) e.ok = Number(v.ok);
    if (Number.isFinite(v.w)) { e.w = v.w; e.wt = Number(v.wt) || 0; }
    if (Number(v.lm) > 0) e.lm = Number(v.lm);
    for (const k of ["s", "b", "t"]) if (Number(v[k]) > 0) e[k] = Number(v[k]);
    if (Object.keys(e).length) out[id] = e;
  }
  return out;
}

/** A tenant's entry after a read that found n new postings of the person's job types. */
function workdayAfterRead(entry, n, nowMs) {
  const kept = {};
  for (const k of ["s", "b", "t"]) if (Number(entry?.[k]) > 0) kept[k] = Number(entry[k]);
  return { ...kept, ok: nowMs, ...boardSchedule.observe(entry, n, nowMs) };
}

// ── Workday from the server ─────────────────────────────────────────────────
// Most Workday career sites answer the server with a bot check (HTTP 429,
// "cf-mitigated: challenge", from its first request: checked 2026-12-28 on one
// company per data center). That check is not worked around: those companies
// are read by the person's Chrome (exports.workdayReader). The others answer
// the server like any browser (wd12, wd108, some of wd115 and wd504 on that
// day), so the server reads them itself, every run, whether the Mac is on or
// not. Which company is which is learned one request at a time.
const WD_REPROBE_MS = 7 * 24 * 60 * MIN; // a company behind the check is tried again after this long
const WD_RETRY_MS = 60 * MIN; // one whose read failed for another reason
const WD_SERVER_KEEP_MS = 15 * MIN; // Chrome leaves a company alone while the server has read it this lately

/** After the server's own good read. */
function workdayServerRead(entry, nowMs) {
  const e = { ...(entry || {}), ok: nowMs, s: nowMs };
  delete e.b; delete e.t;
  return e;
}
/** After the company's site answered the server with its bot check. */
function workdayChallenged(entry, nowMs) {
  const e = { ...(entry || {}), b: nowMs };
  delete e.t;
  return e;
}
/** After the server's read failed for another reason (a 422, a timeout). */
function workdayServerFailed(entry, nowMs) {
  return { ...(entry || {}), t: nowMs };
}
/** True when the server reads this company itself (its last try was a good read). */
function workdayOpen(entry) {
  return Number(entry?.s) > 0 && Number(entry.s) > (Number(entry.b) || 0);
}
/** True while the server is reading this company: Chrome leaves it out of its rounds. */
function workdayServerReads(entry, nowMs, keepMs = WD_SERVER_KEEP_MS) {
  return workdayOpen(entry) && nowMs - Number(entry.s) < keepMs;
}
/** The server's Workday companies this run: { read: the open ones, all of them;
 *  probe: up to `probes` it has not tried, or last tried long ago (never tried first). */
function workdayServerPick(feedIds, state, nowMs, { probes = 20 } = {}) {
  const read = [], waiting = [];
  for (const id of feedIds) {
    const e = state[id] || {};
    if (workdayOpen(e)) { read.push(id); continue; }
    const b = Number(e.b) || 0, t = Number(e.t) || 0;
    if (b && nowMs - b < WD_REPROBE_MS) continue;
    if (t && nowMs - t < WD_RETRY_MS) continue;
    waiting.push({ id, at: Math.max(b, t) });
  }
  waiting.sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1));
  return { read, probe: waiting.slice(0, Math.max(0, probes)).map((x) => x.id) };
}

/** A tenant's entry after a read that says nothing about its rate (the server's own read). */
function workdayTouched(entry, nowMs) {
  return { ...(entry || {}), ok: nowMs };
}

/** Starting rates from the person's applications (jobId "workday|feed|…"),
 *  only for tenants with no rate yet. feedIds: the followed tenants (job ids
 *  carry the feed id in lower case). Returns how many were seeded. */
function seedWorkday(state, apps, feedIds, nowMs) {
  const rows = (apps || []).map((a) => ({ feedId: String(a?.jobId || "").startsWith("workday|") ? String(a.jobId).split("|")[1] : "", t: Number(a?.t) || 0 }));
  const seeds = boardSchedule.seedsFromHistory(rows, nowMs);
  const byLower = new Map((feedIds || []).map((id) => [String(id).toLowerCase(), id]));
  let n = 0;
  for (const [lid, w] of Object.entries(seeds)) {
    const id = byLower.get(lid);
    if (!id || Number.isFinite(state[id]?.w)) continue;
    state[id] = { ...(state[id] || {}), w, wt: nowMs };
    n += 1;
  }
  return n;
}

/** The tenants Chrome reads this round: never read first, then those whose
 *  turn has come, then the likeliest to hold a new posting (boardSchedule). */
function workdayPlan(feedIds, state, perRound, nowMs, { roundMs = 5 * MIN } = {}) {
  return boardSchedule.pickBoards(feedIds, (id) => state[id], perRound, nowMs, { runMs: roundMs });
}

// ---------------------------------------------------------------- read order

/** Feeds in reading order: the boards auto-apply works from first, and inside
 *  each group the ones read longest ago, so when a run's time is up it is not
 *  always the same boards that wait. lastOk(id) -> ms of the last good read.
 *  weight(id) (optional) -> a board's learned rate of new postings of the
 *  person's job types: among the first group those boards are read before the
 *  rest, the busiest first. They are read every run, so "longest ago" put them
 *  LAST: behind every other Greenhouse board, ten at a time (about 10 seconds
 *  of a run at 500 boards, 2026-12-28). */
function orderFeeds(feeds, lastOk, first = new Set(["greenhouse", "ashby", "ashbyhq", "lever", "rippling"]), weight = null) {
  const rank = (f) => (first.has(String(f.source || "").toLowerCase()) ? 0 : 1);
  const w = (f) => (weight && rank(f) === 0 ? Math.max(0, Number(weight(f.id)) || 0) : 0);
  return [...feeds].sort((a, b) => rank(a) - rank(b) || w(b) - w(a) || (Number(lastOk(a.id)) || 0) - (Number(lastOk(b.id)) || 0));
}

// ── A board whose first page has not changed ────────────────────────────────
// An ID-tracked board (Workday, Oracle, Taleo, iCIMS…) is asked for its newest postings every pass, and its list of
// seen ids (users/{uid}/feedState/{feedId}) was read before each ask: about 300 documents a minute, 430,000 a day,
// the largest single cause of the project's reads (read meter, 2026-12-12). On almost every pass the first page is
// the one of the pass before and every posting on it is already known. So a pass that found nothing new remembers
// its first page (settle), and a later pass that gets the same page back stops there (isSettled), with no read.
//
// Why this is safe: a board lists newest first, so anything new changes the first page (the walk already relies on
// this to stop). The list of seen ids only grows between prunings, so "everything on this page is known" stays
// true wherever it was learned; it is kept in this function instance only, and for SETTLED_PAGE_MS at most, well
// inside the days an id is kept.
const SETTLED_PAGE_MS = 6 * 60 * 60 * 1000;
const settledPages = new Map(); // "uid|feedId" -> { fp, at }

/** A first page as a short text: how many the board lists, and the ids on the page in order. "" when it has none to tell by. */
function pageFingerprint(page) {
  const rows = Array.isArray(page?.rows) ? page.rows : null;
  if (!rows) return "";
  if (rows.some((r) => !r || r.id == null || r.id === "")) return ""; // a row with no id cannot be compared
  return require("node:crypto").createHash("sha1").update(`${Number(page.total) || 0}|${rows.map((r) => String(r.id)).join("\u0001")}`).digest("base64");
}
/** Did a pass of this instance find nothing new behind this very page, recently? */
function isSettled(key, fp, nowMs = Date.now()) {
  const known = settledPages.get(key);
  if (!known || !fp) return false;
  if (nowMs - known.at >= SETTLED_PAGE_MS) { settledPages.delete(key); return false; }
  return known.fp === fp;
}
/** After a pass: remember the page when nothing on it was new (quiet), forget it otherwise. */
function settle(key, fp, quiet, nowMs = Date.now()) {
  if (quiet && fp) settledPages.set(key, { fp, at: nowMs }); else settledPages.delete(key);
}

module.exports = {
  pageFingerprint, isSettled, settle, SETTLED_PAGE_MS,
  firstSeenFor, dueThisRun, queueDocs, canClaim, tooFreshForBacklog, signalBoard, minScoreOf, signalFor, signalHits, seenAfterRun,
  parseWorkdayState, workdayAfterRead, workdayTouched, seedWorkday, workdayPlan, orderFeeds,
  workdayServerRead, workdayChallenged, workdayServerFailed, workdayOpen, workdayServerReads, workdayServerPick, WD_REPROBE_MS, WD_RETRY_MS, WD_SERVER_KEEP_MS,
  QUEUE_CHUNK, CLAIM_MS, QUEUE_KEEP_MS, BACKLOG_MIN_AGE_MS, DEFAULT_MIN_SCORE,
};
