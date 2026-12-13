"use strict";
// Per-feed memory for the job sync (Greenhouse, Ashby and other list feeds
// read by update time):
//   e  — the board's ETag from the last list we processed. The next run sends
//        it back (If-None-Match); an unchanged board answers 304 with no body,
//        so ~1,700 Ashby boards (up to 14 MB each, descriptions included) and
//        ~1,700 Greenhouse lists are not downloaded and parsed on every read (every minute).
//   ok — when this feed was last read successfully. The next read keeps every
//        job updated since then (minus a margin), not only the last 20 minutes,
//        so a skipped run, a deploy, or a board that failed for an hour never
//        loses a posting.
// Stored as JSON strings (not indexed), split over as many documents as it
// takes to keep each far below Firestore's 1 MiB limit (430 KB for ~4,150
// feeds on 2026-12-05, and growing with every feed and remembered posting):
//   users/{uid}/syncState/feeds      { json: part 0, shards: N, count, updatedAt }
//   users/{uid}/syncState/feeds.1 …  { json: part i, updatedAt }
// A doc with no `shards` field is the old single doc and reads as before.

const MARGIN_MS = 5 * 60 * 1000;

function parseCache(str) {
  if (!str) return {};
  try {
    const x = JSON.parse(str);
    return x && typeof x === "object" && !Array.isArray(x) ? x : {};
  } catch (_) {
    return {};
  }
}

/**
 * Oldest update time to keep for one feed: the usual recent window, widened
 * back to the last successful read of this feed, never past maxAgeMs.
 */
function feedCutoffMs({ recentCutoffMs, lastOkMs, nowMs, maxAgeMs }) {
  if (recentCutoffMs == null) return null;
  let cutoff = recentCutoffMs;
  if (Number.isFinite(lastOkMs) && lastOkMs > 0) cutoff = Math.min(cutoff, lastOkMs - MARGIN_MS);
  return Math.max(cutoff, nowMs - maxAgeMs);
}

/**
 * The cache after a run: entries for feeds read this run replaced, the rest
 * kept, and entries for feeds no longer followed dropped.
 */
function mergeCache(prev, updates, activeIds) {
  const out = {};
  for (const id of activeIds) {
    const u = updates[id];
    const p = prev[id];
    if (u) out[id] = u;
    else if (p) out[id] = p;
  }
  return out;
}

// One part's size: half the limit, so a part can double in one run and still
// be written (a run adds a few KB at most).
const SHARD_BYTES = 500 * 1000;
const MAX_SHARDS = 40;

/** The cache as JSON strings of at most maxBytes each (UTF-8), ids in order.
 *  One entry larger than maxBytes gets a part to itself. Always at least one part. */
function splitCache(cache, { maxBytes = SHARD_BYTES } = {}) {
  const parts = [];
  let cur = [], size = 2; // "{}"
  for (const id of Object.keys(cache || {}).sort()) {
    const piece = `${JSON.stringify(id)}:${JSON.stringify(cache[id])}`;
    const bytes = Buffer.byteLength(piece, "utf8") + 1; // and its comma
    if (cur.length && size + bytes > maxBytes) { parts.push(`{${cur.join(",")}}`); cur = []; size = 2; }
    cur.push(piece); size += bytes;
  }
  parts.push(`{${cur.join(",")}}`);
  return parts;
}

/** The parts back as one cache; a missing or corrupt part reads as empty
 *  (its boards are read in full once, nothing is lost). */
function joinCache(parts) {
  const out = {};
  for (const p of parts || []) Object.assign(out, parseCache(p));
  return out;
}

const shardId = (i) => (i === 0 ? "feeds" : `feeds.${i}`);

/** Reads the cache: the old single doc, or every part (1 read, +1 per extra part). */
async function loadCache(stateCol) {
  const main = (await stateCol.doc(shardId(0)).get().catch(() => null))?.data?.() || null;
  if (!main) return {};
  const n = Math.min(MAX_SHARDS, Math.max(1, Number(main.shards) || 1));
  if (n === 1) return parseCache(main.json);
  const rest = await Promise.all(Array.from({ length: n - 1 }, (_, i) => stateCol.doc(shardId(i + 1)).get().catch(() => null)));
  return joinCache([main.json, ...rest.map((d) => d?.data?.()?.json)]);
}

/** Writes the cache in one batch (all parts or none); returns the number of parts. */
async function saveCache(db, stateCol, cache, { updatedAt, maxBytes = SHARD_BYTES } = {}) {
  const parts = splitCache(cache, { maxBytes });
  if (parts.length > MAX_SHARDS) throw new Error(`feed cache needs ${parts.length} parts (max ${MAX_SHARDS})`);
  const batch = db.batch();
  parts.forEach((json, i) => batch.set(stateCol.doc(shardId(i)), i === 0 ? { json, shards: parts.length, count: Object.keys(cache).length, updatedAt } : { json, updatedAt }));
  await batch.commit();
  return parts.length;
}

module.exports = { parseCache, feedCutoffMs, mergeCache, splitCache, joinCache, loadCache, saveCache, shardId, MARGIN_MS, SHARD_BYTES, MAX_SHARDS };
