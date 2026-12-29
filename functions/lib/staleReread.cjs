// staleReread.cjs — ask a board again when its answer was an old copy.
//
// Ashby's board API sits behind a cache: "max-age=60, stale-while-revalidate=60".
// A read that arrives when the stored copy is 60 to 120 seconds old is given
// that OLD copy at once ("cf-cache-status: UPDATING") and only sets off a
// refresh behind it. The sync reads a busy board every minute or two, so it
// was nearly always the reader that got the old copy: a new posting showed
// one read late. Measured from the server on 2026-12-28: 29 of the 40 busiest
// boards answered UPDATING, with a copy 76 seconds old at the median.
//
// The refresh takes about a second, so a second read a moment later gets the
// list as it is now. A read of the same board sooner than 60 seconds after a
// refresh gets nothing newer, so two reads a minute is the most a board is
// worth, and one a minute without the second read is the worst case.
//
// The boards that have posted the most jobs of the person's types (the hot
// boards) are read every run, and again after an old copy; the other boards
// share the rest of the run's share (lib/boardSchedule.cjs picks them as
// before). The second reads are ON TOP of the share (the owner's decision,
// 2026-12-28; they came out of it for the first hours, which left the quiet
// boards a turn every 7 minutes instead of 4.5): at most a fifth more
// requests than before, 180 a minute on 900. Ashby has never refused the
// sync; if it does, the host's budget shrinks and rests as for any refusal
// (lib/hostBudget.cjs), and the second reads count in the rate it shrinks from.
"use strict";

const boardSchedule = require("./boardSchedule.cjs");

// Of a run's share: this part is hot boards, each with one second read on top.
const HOT_SHARE = 0.2;
// The other boards answer with an old copy too, about 180 of the 720 read in a run (305 at the 90th of 100,
// 2026-12-28), and used it: a new posting on one of them showed a whole turn late, three to four minutes. They
// are now read again as well (the owner, 2026-12-29: "do everything"), without waiting for the copy to turn:
// at most this many second reads a run, on top of the share like the hot boards' (about a fifth more requests
// to Ashby again).
const OTHER_REREADS = 220;
// From the old copy to the second read. Ashby's refresh was done within a
// second in every check; a big board's list takes longer to build.
const WAIT_MS = 2500;
// The cache keeps a copy this long before it calls it old.
const MAX_AGE_MS = 60 * 1000;
// A copy can be refreshed once per MAX_AGE_MS plus the refresh itself, a
// little MORE than the minute between runs: read at the same second of every
// run, a hot board would find its copy 59 seconds old every other time, get
// nothing newer and set off no refresh. So a read that would come up to this
// much too early waits for the copy to turn old (its place in the run does
// not matter, only that a refresh happens every time). Past this it reads
// at once, misses one refresh and starts over.
const PRE_WAIT_MAX_MS = 20 * 1000;
const MARGIN_MS = 400;

const header = (headers, name) => String((headers && typeof headers.get === "function" ? headers.get(name) : headers?.[name]) || "");

/** True when the answer was a copy the cache knew to be old (and is refreshing). */
function staleAnswer(headers) {
  const s = header(headers, "cf-cache-status").toUpperCase();
  return s === "UPDATING" || s === "STALE";
}

/** Seconds the cache has held the copy it answered with; 0 for an answer fetched
 *  just now; NaN when the answer did not come through this kind of cache. */
function ageOf(headers) {
  if (!header(headers, "cf-cache-status")) return NaN;
  const a = Number(header(headers, "age"));
  return Number.isFinite(a) && a >= 0 ? a : 0;
}

/**
 * This run's boards for a host whose old copies are read again.
 *   ids: every board of the host; entryOf(id) -> cache entry ({ ok, w, wt, lm });
 *   share: reads this run may make.
 * -> { pick: [ids to read], hot: Set (the boards that may be read twice), max: second reads at most }
 * pick.length never exceeds share; with onTop false, pick.length + max does not either.
 */
function plan(ids, entryOf, share, nowMs, { hotShare = HOT_SHARE, runMs, onTop = true } = {}) {
  const n = Math.max(0, Math.floor(share * hotShare));
  const ranked = ids
    .map((id) => ({ id, w: Number.isFinite(entryOf(id)?.w) ? boardSchedule.weightNow(entryOf(id), nowMs) : 0 }))
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w || (a.id < b.id ? -1 : 1))
    .slice(0, n)
    .map((x) => x.id);
  const hot = new Set(ranked);
  const rest = ids.filter((id) => !hot.has(id));
  const left = Math.max(0, share - (onTop ? 1 : 2) * ranked.length);
  const others = left >= rest.length ? rest : boardSchedule.pickBoards(rest, entryOf, left, nowMs, runMs ? { runMs } : {});
  return { pick: [...ranked, ...others], hot, max: ranked.length };
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// board -> when the cache's copy of it turns old (ms). Kept by the process
// that runs the sync; empty after a restart, which costs one refresh a board.
const turns = new Map();
function remember(key, answer, nowMs) {
  if (key && answer && Number.isFinite(answer.age)) turns.set(key, nowMs - answer.age * 1000 + MAX_AGE_MS);
}

/**
 * Read a hot board: the list as it is now, in at most two reads.
 *   key: the board (its URL); etag: the ETag of the list last read, or null
 *   fetchOnce(etag, second) -> { notModified, json, etag, stale, age }
 *   take(): true when this board may be read again now (it spends one second read)
 *   mayWait(ms): true when the run has the time to wait this long
 *   note(what): "waited" | "stale" | "asked" | "fresh" | "changed" | "failed", for the run's counts
 *   refusal(err): true when the error is the host refusing the caller (429): it is
 *     thrown on, so the host is rested exactly as for a first read.
 * -> the answer to use; its `stale` says whether it is still an old copy.
 */
async function read(key, fetchOnce, etag, { take, mayWait = () => true, note = () => {}, refusal = () => false, sleep = defaultSleep, now = Date.now } = {}) {
  const due = turns.get(key);
  if (due) {
    const wait = due + MARGIN_MS - now();
    if (wait > 0 && wait <= PRE_WAIT_MAX_MS && mayWait(wait)) { await sleep(wait); note("waited"); }
  }
  const first = await fetchOnce(etag || null, false);
  remember(key, first, now());
  if (!first.stale) return first;
  note("stale");
  if (typeof take !== "function" || !take()) return first;
  await sleep(WAIT_MS);
  let next;
  try { next = await fetchOnce(first.etag || etag || null, true); }
  catch (e) {
    if (refusal(e)) throw e;
    note("failed"); // the first answer stands
    return first;
  }
  remember(key, next, now());
  note("asked");
  if (!next.stale) note("fresh");
  // Nothing newer than what the first read gave (its list, or its own "not modified").
  if (next.notModified) return { ...first, stale: !!next.stale };
  note("changed");
  return next;
}

module.exports = { staleAnswer, ageOf, plan, read, turns, HOT_SHARE, OTHER_REREADS, WAIT_MS, MAX_AGE_MS, PRE_WAIT_MAX_MS, MARGIN_MS };
