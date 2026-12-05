// feedDiff.cjs — which postings of a board's list need a detail request.
//
// A Greenhouse board's list is one request; each posting's description is one
// more. Boards re-stamp hundreds of old postings at once, and a list read again
// inside the sync's recent window asked for the same postings again. A detail
// request is spent only on a posting that can be kept (not plainly outside the
// US) and whose version (id + updated_at) was not fetched already; a burst is
// spread over the next runs.
"use strict";

const KNOWN_TTL_MS = 2 * 60 * 60 * 1000; // a fetched version is remembered this long
const KNOWN_MAX = 400; // per board

/** recent: list rows ({ id, updated_at, title, location }) inside the cutoff.
 *  known: { [id]: updatedAtMs } already fetched. foreign(row): plainly not US.
 *  -> { fetch: rows to request (newest first, at most max), deferred, skippedKnown, skippedForeign } */
function planDetails(recent, { known = {}, foreign = () => false, max = 40 } = {}) {
  let skippedKnown = 0, skippedForeign = 0;
  const want = [];
  for (const j of recent || []) {
    const ts = Date.parse(j?.updated_at || "") || 0;
    if (known[String(j?.id)] && known[String(j.id)] >= ts) { skippedKnown += 1; continue; }
    if (foreign(j)) { skippedForeign += 1; continue; }
    want.push(j);
  }
  want.sort((a, b) => (Date.parse(b.updated_at || "") || 0) - (Date.parse(a.updated_at || "") || 0));
  const fetch = want.slice(0, Math.max(0, max));
  return { fetch, deferred: want.length - fetch.length, skippedKnown, skippedForeign };
}

/** The remembered versions after a run: old ones still fresh plus this run's; null when empty. */
function mergeKnown(prev, fetched, nowMs) {
  const out = {};
  for (const [id, ts] of Object.entries(prev || {})) if (Number(ts) >= nowMs - KNOWN_TTL_MS) out[id] = Number(ts);
  for (const [id, ts] of Object.entries(fetched || {})) out[id] = Math.max(Number(ts) || nowMs, out[id] || 0);
  const ids = Object.keys(out);
  if (!ids.length) return null;
  if (ids.length > KNOWN_MAX) for (const id of ids.sort((a, b) => out[a] - out[b]).slice(0, ids.length - KNOWN_MAX)) delete out[id];
  return out;
}

module.exports = { planDetails, mergeKnown, KNOWN_TTL_MS, KNOWN_MAX };
