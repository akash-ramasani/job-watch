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

/** May the backlog score this listed job now? Not one just found (the scorer has it), unless the scorer is done
 *  with it and left a rule score waiting for the AI (s.p in the score list): that one is the backlog's at its
 *  next pass, two minutes at most, not after BACKLOG_MIN_AGE_MS. */
function backlogMayTake(j, s, nowMs, minAgeMs = BACKLOG_MIN_AGE_MS) {
  if (!(minAgeMs > 0)) return true;
  if (s && s.p) return true;
  return !tooFreshForBacklog(j, nowMs, minAgeMs);
}

// ── How late Workday postings are found ─────────────────────────────────────
// Workday gives a posting's day, not its time, so "posted -> seen" cannot be measured as on the other boards. What
// is known is how long the company had gone unread when the read that found the posting was made: the posting
// appeared somewhere in that gap, on average half of it ago. Kept per Pacific day for the postings of the
// person's job types that Chrome finds (users/{uid}/syncState/workday: find, findDays):
//   { day, n, sumMin (of the gaps), in5, in15, in30, in60 (gaps of at most that many minutes), maxMin }
/** stats after `count` postings were found on a read made `gapMin` minutes after the company's last one. */
function addFinds(stats, count, gapMin, day) {
  const s = stats && stats.day === day ? { ...stats } : { day, n: 0, sumMin: 0, in5: 0, in15: 0, in30: 0, in60: 0, maxMin: 0 };
  const n = Math.max(0, Math.round(Number(count) || 0));
  if (!n || !Number.isFinite(gapMin) || gapMin < 0) return s;
  s.n += n; s.sumMin = Math.round((s.sumMin + n * gapMin) * 10) / 10;
  if (gapMin <= 5) s.in5 += n;
  if (gapMin <= 15) s.in15 += n;
  if (gapMin <= 30) s.in30 += n;
  if (gapMin <= 60) s.in60 += n;
  s.maxMin = Math.max(s.maxMin, Math.round(gapMin));
  return s;
}
/** The days kept: the current day's stats apart, the last `keep` finished days by date. */
function keepFindDays(days, prev, day, keep = 14) {
  const out = { ...(days || {}), ...(prev && prev.day && prev.day !== day ? { [prev.day]: prev } : {}) };
  for (const d of Object.keys(out).sort().slice(0, -keep)) delete out[d];
  return out;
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

/** users/{uid}/syncState/workday json: { feedId: { ok, w, wt, lm, s, b, t, p, pf, c, cn, f, fn } }. Before
 *  2026-12-05 it was { feedId: lastReadMs }; both read the same.
 *  s, b, t (2026-12-28) are the server's own tries: s its last good read, b when
 *  the company's site last answered it with a bot check, t a try that failed otherwise.
 *  p, pf (2026-12-28): when Chrome was last handed the company, and how many times in a row with no read since.
 *  c, cn (2026-12-29): when the company's site last refused Chrome (429), and how many times in a row.
 *  f, fn (2027-01-01): when the server last asked the employer's own site, and failures in a row (lib/workdayFront.cjs). */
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
    for (const k of ["s", "b", "t", "p", "pf", "c", "cn", "f", "fn"]) if (Number(v[k]) > 0) e[k] = Number(v[k]);
    if (Object.keys(e).length) out[id] = e;
  }
  return out;
}

/** A tenant's entry after a read that found n new postings of the person's job types.
 *  (p, pf, c and cn are not kept: a good read ends a run of failed or refused ones.) */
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

// ── A company Chrome cannot read ────────────────────────────────────────────
// A read from Chrome that fails (the site moved, answers an error, times out) leaves no "last read" time, so
// the company stayed the one unread the longest and was handed to Chrome again in EVERY round: on 2026-12-28
// three companies took 3 of the 16 reads a minute, each failing every time. Now a hand-out is counted (pf) and
// a good read clears the count; after WD_HANDED_MAX hand-outs in a row with no read the company rests, 5
// minutes at first and twice as long after each further failed try, an hour at most. So a site that is down
// for a few minutes is back in the rounds soon, and one that is gone costs one read an hour.
const WD_HANDED_MAX = 3;
const WD_HANDED_REST_MS = 5 * MIN;
const WD_HANDED_REST_MAX_MS = 60 * MIN;
/** After Chrome was handed this company to read. */
function workdayHanded(entry, nowMs) {
  return { ...(entry || {}), p: nowMs, pf: (Number(entry?.pf) || 0) + 1 };
}
// Two browsers of the owner's may read at once (a second computer that stays on keeps Workday read while the
// laptop sleeps). They share one budget and never the same company: what was handed out in the last WD_SHARE_MS
// counts against the round, and a company handed out less than WD_LEASE_MS ago and not read yet is left out.
// One browser alone asks once a minute, so neither rule touches it.
const WD_SHARE_MS = 45 * 1000;
const WD_LEASE_MS = 50 * 1000;
/** Companies handed to any browser within the last WD_SHARE_MS. */
function workdayJustHanded(state, nowMs) {
  return Object.values(state || {}).filter((e) => Number(e?.p) > 0 && nowMs - Number(e.p) < WD_SHARE_MS).length;
}
/** True while another browser is on this company. */
function workdayLeased(entry, nowMs) {
  return Number(entry?.p) > 0 && Number(entry.p) > (Number(entry.ok) || 0) && nowMs - Number(entry.p) < WD_LEASE_MS;
}
/** How long a company rests after its last hand-out (0: it does not). */
function workdayRestMs(entry) {
  const over = (Number(entry?.pf) || 0) - WD_HANDED_MAX;
  return over < 0 ? 0 : Math.min(WD_HANDED_REST_MAX_MS, WD_HANDED_REST_MS * Math.pow(2, Math.min(over, 10)));
}
// ── A company that refuses Chrome ───────────────────────────────────────────
// A 429 from one company's site is that site's own bot check or limit, not Workday refusing the browser: in the
// 23 hours before 2026-12-29 10:21 UTC Chrome read 16 companies a minute with none, and then one company answered
// 429 on a round of six; asked again 16 minutes later it answered as usual, and so did the next 45 companies.
// Chrome used to stop for 15 minutes at the first 429 and never said which company it was, so a company that
// kept refusing would have been asked first after every wait and stopped the reader for good. Now Chrome names
// it and reads on (extension 1.12.199; a second refusal in the same round is about the browser, and only then
// does it stop). The company rests 15 minutes, twice as long after each further refusal, a day at most, and a
// round retries at most ONE company that refused before (workdayHeld), so two old refusals cannot stop a round.
const WD_REFUSED_REST_MS = 15 * MIN;
const WD_REFUSED_REST_MAX_MS = 24 * 60 * MIN;
/** After the company's site answered Chrome with a 429. */
function workdayRefused(entry, nowMs) {
  return { ...(entry || {}), c: nowMs, cn: (Number(entry?.cn) || 0) + 1 };
}
/** How long a company rests after its last refusal of Chrome (0: it has not refused). */
function workdayRefusedRestMs(entry) {
  const n = Number(entry?.cn) || 0;
  return n > 0 ? Math.min(WD_REFUSED_REST_MAX_MS, WD_REFUSED_REST_MS * Math.pow(2, Math.min(n - 1, 10))) : 0;
}
/** True while Chrome's reads of this company keep failing, or its site refused Chrome, and it is resting:
 *  left out of the rounds. */
function workdayResting(entry, nowMs) {
  const rest = workdayRestMs(entry);
  if (rest > 0 && nowMs - (Number(entry?.p) || 0) < rest) return true;
  const refused = workdayRefusedRestMs(entry);
  return refused > 0 && nowMs - (Number(entry?.c) || 0) < refused;
}
/** The companies held back this round: every one that refused Chrome before and is due again, except the one
 *  refused the longest ago. -> Set of ids. */
function workdayHeld(feedIds, state, nowMs) {
  const due = (feedIds || []).filter((id) => Number(state[id]?.cn) > 0 && !workdayResting(state[id], nowMs))
    .sort((a, b) => (Number(state[a].c) || 0) - (Number(state[b].c) || 0) || (a < b ? -1 : 1));
  return new Set(due.slice(1));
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

// Added to every company's rate in the plan below. Workday's stored rates are larger than Greenhouse's (median
// 1.8 against 0.26, the busiest 200), so the allowance is too: the rate assumed for a company never observed.
// On the company state of 2026-12-29 at 34 a minute it puts a company's turn between 3 and 30 minutes (0.1:
// between 2 and 60).
const WD_ALLOW = 1;
// No company goes unread longer than this. For weeks every company was read at least every 55 minutes and none
// refused the browser (22,000 reads in the 23 hours before 2026-12-29 09:13 UTC). On the first night at 6 a
// minute, companies went unread for up to two hours, and two of about 440 such reads were answered 429 (10:21
// and 11:00 UTC, different companies, both unread for over an hour). So the old bound is kept, and the rate
// outside working hours is what it takes to keep it (WD_RATE_OTHER below). A company unread for WD_TURN_MS is
// read before any other, the longest unread first, so that none reaches the bound. (At 9 a minute for 464
// companies that was every company in turn about every 52 minutes, with nothing to spare: see WD_RATE_OTHER.)
const WD_MAX_AGE_MS = 55 * MIN;
const WD_TURN_MS = 45 * MIN;
/** The tenants Chrome reads this round: never read first, then any unread for WD_TURN_MS, then the ones with
 *  the highest time unread x sqrt(rate) (boardSchedule.pickMixed with no hot boards, and why). */
function workdayPlan(feedIds, state, perRound, nowMs) {
  return boardSchedule.pickMixed(feedIds, (id) => state[id], perRound, nowMs, { hot: 0, allow: WD_ALLOW, maxAgeMs: WD_TURN_MS });
}

// ── How many companies Chrome reads a minute ────────────────────────────────
// It was 16 a minute at every hour, a number set in November when Workday's refusals of the server were taken
// for a rate limit (they were a bot check on the server's address, 2026-12-28). Of the Workday postings the
// person applied to, 89% were first seen on a weekday between 06:00 and 18:00 Pacific and 3% at a weekend. So
// the reads go where the postings are: WD_RATE_DAY a minute in those hours and WD_RATE_OTHER otherwise. At 34
// and 6 that was the same number of requests a week as 16 all the time; 6 left companies unread for two hours
// and brought the first refusals (WD_MAX_AGE_MS above). 9 was tried next (every company in turn, 52 minutes)
// and the refusals went on through the night of 2026-12-29: ten between 10:21 and 13:01 UTC, on three of
// Workday's data centres, every one a company the browser had not read for 52 minutes or more, and each of
// them answered normally when asked again a few minutes later. A turn of 52 minutes has nothing to spare,
// and Chrome's 15-minute pause after two refusals in a round put a quarter of the companies past an hour,
// which brought the next refusals. So outside working hours it is 16 again, the rate that ran at every hour
// for weeks with no refusal: a turn of 29 minutes, inside 45 even after a pause. (34 x 3,600 + 16 x 6,480 =
// 226,080 requests a week against 161,280 at 16 all the time.)
// The same browser fills the Workday forms, so a refusal there matters more than a slow read: after a round
// that was refused (Chrome pauses 15 minutes on a 429), or one where most reads failed, the rate goes back to
// what ran for weeks, WD_RATE_SAFE at most, for WD_SLOW_MS.
const WD_RATE_DAY = 34;
const WD_RATE_OTHER = 16;
const WD_RATE_SAFE = 16;
const WD_DAY_HOURS = [6, 18]; // Pacific, Monday to Friday
const WD_SLOW_MS = 24 * 60 * MIN;
const PACIFIC = (() => { try { return new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short", hour: "numeric", hourCycle: "h23" }); } catch (_) { return null; } })();
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The Pacific weekday (0 = Sunday) and hour (0-23) of a moment. */
function pacificClock(ms) {
  try {
    const parts = PACIFIC.formatToParts(new Date(ms));
    const day = WEEKDAYS.indexOf(parts.find((x) => x.type === "weekday").value);
    const hour = Number(parts.find((x) => x.type === "hour").value) % 24;
    if (day >= 0 && Number.isFinite(hour)) return { day, hour };
  } catch (_) { /* no time zone data: standard time below */ }
  const d = new Date(ms - 8 * 60 * MIN);
  return { day: d.getUTCDay(), hour: d.getUTCHours() };
}
/** Companies a minute Chrome may read now. slowUntil: the end of the rest after a refusal (ms), if any. */
function workdayRate(nowMs, { slowUntil = 0 } = {}) {
  const { day, hour } = pacificClock(nowMs);
  const rate = day >= 1 && day <= 5 && hour >= WD_DAY_HOURS[0] && hour < WD_DAY_HOURS[1] ? WD_RATE_DAY : WD_RATE_OTHER;
  return nowMs < (Number(slowUntil) || 0) ? Math.min(rate, WD_RATE_SAFE) : rate;
}
/** True when a round Chrome reports calls for the safe rate: it stopped on refusals (two companies in one
 *  round since extension 1.12.199, the first before it), or at least 8 reads and half of them failed. */
function workdayTrouble({ planned = 0, failed = 0, paused = false } = {}) {
  return paused === true || (failed >= 8 && failed * 2 >= planned);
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
  firstSeenFor, dueThisRun, queueDocs, canClaim, tooFreshForBacklog, backlogMayTake, addFinds, keepFindDays, signalBoard, minScoreOf, signalFor, signalHits, seenAfterRun,
  parseWorkdayState, workdayAfterRead, workdayTouched, seedWorkday, workdayPlan, orderFeeds,
  workdayServerRead, workdayChallenged, workdayServerFailed, workdayOpen, workdayServerReads, workdayServerPick, WD_REPROBE_MS, WD_RETRY_MS, WD_SERVER_KEEP_MS,
  workdayHanded, workdayJustHanded, workdayLeased, WD_SHARE_MS, WD_LEASE_MS, workdayResting, workdayRestMs, WD_HANDED_MAX, WD_HANDED_REST_MS, WD_HANDED_REST_MAX_MS,
  workdayRate, workdayTrouble, pacificClock, WD_RATE_DAY, WD_RATE_OTHER, WD_RATE_SAFE, WD_SLOW_MS, WD_ALLOW, WD_MAX_AGE_MS, WD_TURN_MS,
  workdayRefused, workdayRefusedRestMs, workdayHeld, WD_REFUSED_REST_MS, WD_REFUSED_REST_MAX_MS,
  QUEUE_CHUNK, CLAIM_MS, QUEUE_KEEP_MS, BACKLOG_MIN_AGE_MS, DEFAULT_MIN_SCORE,
};
