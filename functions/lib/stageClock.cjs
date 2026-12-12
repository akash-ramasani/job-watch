// stageClock.cjs — where the minutes go between a job being published and the
// application being submitted, per job board and per Pacific day.
//
// Stages (each is the minutes between two moments):
//   seen       published -> seen       (the sync read the job)
//   scored     seen      -> scored     (the fit score was written)
//   started    scored    -> started    (the extension opened the form)
//   submitted  started   -> submitted
//   total      published -> submitted
//
// A board that gives no publish time (Workday, Rippling) is taken to have published ASSUMED_FIND_MIN minutes
// before the sync saw the job (the person's call, 2026-12-07: about what finding takes on the boards that do
// say), so it has a "total" and a place in "Board by board". Those rows are marked `assumed`, and their made-up
// finding time is kept out of the all-boards "seen", which stays a measurement.
//
// Pure part: computeStageClock(rows, opts). Reads: collectStageRows(db, uid,
// sinceMs). Write: updateStageClock(db, uid, { days }) -> users/{uid}/syncState/stageClock.
// Nothing here touches the network at import.

const MIN = 60000;
const DAY = 24 * 60 * MIN;
const STAGES = ["seen", "scored", "started", "submitted", "total"];
// Boards whose "updated" time is not a publish time (the sync stamps it itself).
// Rippling gives when a posting was created, which can be days before it is
// listed (2026-12-05).
const NO_PUBLISH_TIME = new Set(["workday", "rippling"]);
const ASSUMED_FIND_MIN = 3;   // published this long before it was seen, on a board that gives no publish time
const TOLERANCE_MIN = 5;      // clocks differ: a stage this far below zero counts as zero
const LATE_MIN = 24 * 60;     // longer than this is a backlog apply, not a speed measure

/** Any stored time (Timestamp, ISO string, ms, Date) -> ms, 0 when absent. */
function toMs(v) {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis() || 0;
  if (v instanceof Date) return v.getTime() || 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "string") return Date.parse(v) || 0;
  if (typeof v === "object" && Number.isFinite(v.seconds)) return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
  if (typeof v === "object" && Number.isFinite(v._seconds)) return v._seconds * 1000 + Math.floor((v._nanoseconds || 0) / 1e6);
  return 0;
}

/** Nearest-rank (lower) quantile, the same rule the first measurements used. */
function quantile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(p * (s.length - 1))];
}

const fmtCache = new Map();
/** "YYYY-MM-DD" of a moment, in a time zone (default Pacific) or at a fixed offset in minutes. */
function dayKey(ms, { timeZone = "America/Los_Angeles", tzOffsetMinutes } = {}) {
  if (Number.isFinite(tzOffsetMinutes)) return new Date(ms + tzOffsetMinutes * MIN).toISOString().slice(0, 10);
  let f = fmtCache.get(timeZone);
  if (!f) { f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }); fmtCache.set(timeZone, f); }
  return f.format(new Date(ms));
}

/**
 * One application -> its stage minutes, or the reason it is left out.
 * row: { source, publishedMs, seenMs, scoredMs, startedMs, submittedMs }
 * A stage with a missing end is null (unknown), not zero.
 */
function stageMinutes(row) {
  const source = String(row.source || "").toLowerCase() || "unknown";
  const noPublish = NO_PUBLISH_TIME.has(source);
  let seen = row.seenMs || 0;
  let pub = noPublish ? (seen ? seen - ASSUMED_FIND_MIN * MIN : 0) : (row.publishedMs || 0);
  const scored = row.scoredMs || 0, start = row.startedMs || 0, sub = row.submittedMs || 0;
  // A board that edits a posting moves its "updated" time, and the sync then
  // rewrites the job (fetchedAt too, where firstSeenAt is not kept). Those
  // times no longer say when the job was published or first seen, so they are
  // unknown for this row; its later stages still count.
  const tol = TOLERANCE_MIN * MIN, next = scored || start || sub;
  if (seen && next && seen > next + tol) { seen = 0; pub = 0; }
  if (pub && seen && pub > seen + tol) pub = 0;
  if (!sub) return { source, drop: "no submit time" };
  const gap = (a, b) => (a && b ? (b - a) / MIN : null);
  const m = {
    seen: gap(pub, seen),
    scored: gap(seen, scored),
    started: gap(scored, start),
    submitted: gap(start, sub),
    total: gap(pub, sub),
  };
  for (const k of STAGES) {
    if (m[k] === null) continue;
    if (m[k] < -TOLERANCE_MIN) return { source, drop: `negative ${k}` };
    if (m[k] < 0) m[k] = 0;
  }
  // Late: the longest span we can measure for this row is over a day.
  const first = pub || seen || scored || start;
  const late = first ? (sub - first) / MIN > LATE_MIN : false;
  return { source, m, late, ...(noPublish && pub ? { assumed: true } : {}) };
}

const round1 = (v) => (v === null ? null : Math.round(v * 10) / 10);
// Upper ends, in minutes, of the bands the total time is counted in: under 5 min, 5 to 15, 15 to 60, 1 to 4 hours,
// 4 hours to a day (longer is "late", counted apart). The page's labels follow this list (SpeedCard.tsx).
const BANDS_MIN = [5, 15, 60, 240, Infinity];

/** Rows already turned into stage minutes -> { n, late, dropped, seen: {p50,p90,n}|null, ... }.
 *  A stage's own n is how many rows had both of its ends (it can be below the group's n). */
function summarize(items) {
  const good = items.filter((x) => x.m && !x.late);
  const out = { n: good.length, late: items.filter((x) => x.late).length, dropped: items.filter((x) => x.drop).length };
  for (const k of STAGES) {
    const v = good.map((x) => x.m[k]).filter((x) => x !== null);
    out[k] = v.length ? { p50: round1(quantile(v, 0.5)), p90: round1(quantile(v, 0.9)), n: v.length } : null;
  }
  // How many went in within each span of time, posted to submitted (the Dashboard's "How quickly they go in"):
  // one count per band of BANDS_MIN, the last band everything up to a day.
  const totals = good.map((x) => x.m.total).filter((x) => x !== null);
  if (totals.length) {
    out.bands = BANDS_MIN.map(() => 0);
    for (const t of totals) out.bands[Math.max(0, BANDS_MIN.findIndex((max) => t < max))]++;
  }
  return out;
}

/**
 * rows -> { days: { "YYYY-MM-DD": { [source]: summary, all: summary } },
 *           range: { [source]: summary, all: summary } }
 * The day is the day of the submit, Pacific unless opts says otherwise.
 * "all" combines every board; "range" is every row given, as one group
 * (medians of several days cannot be combined from the per-day medians).
 * n counts the applications in the medians; late (over 24 h end to end) and
 * dropped (a stage ran backwards by more than 5 minutes) are counted apart.
 */
function computeStageClock(rows, opts = {}) {
  const byDay = new Map(), range = new Map();
  const push = (map, key, item) => { let a = map.get(key); if (!a) map.set(key, (a = [])); a.push(item); };
  for (const row of rows || []) {
    const item = stageMinutes(row);
    if (!row.submittedMs) continue;
    const day = dayKey(row.submittedMs, opts);
    let d = byDay.get(day); if (!d) byDay.set(day, (d = new Map()));
    // In "all", an assumed finding time is not a measurement of finding.
    const forAll = item.assumed ? { ...item, m: { ...item.m, seen: null } } : item;
    push(d, item.source, item); push(d, "all", forAll);
    push(range, item.source, item); push(range, "all", forAll);
  }
  const sum = (map) => Object.fromEntries([...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [k, summarize(v)]));
  const days = {};
  for (const day of [...byDay.keys()].sort()) days[day] = sum(byDay.get(day));
  return { days, range: sum(range) };
}

/**
 * When a job was posted: its first publication (the queue's rule, lib/apply/autoApply.cjs), else the date on the
 * board's list. The list date moves on every edit: Glean's "Founding Forward Deployed Engineer", first published
 * 2026-01-21 and edited 2026-12-11, counted as posted that evening, and Saturday's one application read "3.5 hr"
 * (2026-12-12). With its first publication it is a backlog apply (over a day), left out of the timings.
 */
function publishedOf(job) {
  return toMs(job?.firstSourceUpdatedTs) || toMs(job?.sourceUpdatedTs) || toMs(job?.sourceUpdatedIso);
}

/**
 * The stage times of every application submitted since sinceMs.
 * Reads: one query on applications (submittedAt >= since, an ISO string, on
 * the automatic single-field index: one read per application submitted in the
 * window; if that query is refused it falls back to status == "submitted",
 * which reads every submitted application), then for each one its job and its
 * score with getAll in batches of 100. So about 3 reads per application.
 */
async function collectStageRows(db, uid, sinceMs) {
  const u = db.collection("users").doc(uid);
  const fields = ["jobId", "source", "status", "startedAt", "submittedAt"];
  const sinceIso = new Date(sinceMs).toISOString();
  let docs;
  try {
    docs = (await u.collection("applications").where("submittedAt", ">=", sinceIso).select(...fields).get()).docs;
  } catch {
    docs = (await u.collection("applications").where("status", "==", "submitted").select(...fields).get()).docs;
  }
  const apps = docs.map((d) => ({ ...d.data(), id: d.id }))
    .filter((a) => a.status === "submitted" && a.jobId && toMs(a.submittedAt) >= sinceMs);
  const rows = [];
  let reads = docs.length;
  for (let i = 0; i < apps.length; i += 100) {
    const part = apps.slice(i, i + 100);
    const [jobs, scores] = await Promise.all([
      db.getAll(...part.map((a) => u.collection("jobs").doc(String(a.jobId))), { fieldMask: ["firstSeenAt", "fetchedAt", "createdAt", "firstSourceUpdatedTs", "sourceUpdatedTs", "sourceUpdatedIso", "source", "scoredAt"] }),
      db.getAll(...part.map((a) => u.collection("jobScores").doc(String(a.jobId))), { fieldMask: ["fit.scoredAt", "scoredAt"] }),
    ]);
    reads += part.length * 2;
    part.forEach((a, k) => {
      const j = jobs[k].exists ? jobs[k].data() : null;
      const s = scores[k].exists ? scores[k].data() : null;
      rows.push({
        id: a.id,
        source: String(a.source || j?.source || "").toLowerCase(),
        publishedMs: publishedOf(j),
        seenMs: toMs(j?.firstSeenAt) || toMs(j?.fetchedAt) || toMs(j?.createdAt),
        scoredMs: toMs(s?.fit?.scoredAt) || toMs(s?.scoredAt) || toMs(j?.scoredAt),
        startedMs: toMs(a.startedAt),
        submittedMs: toMs(a.submittedAt),
      });
    });
  }
  rows.reads = reads;
  return rows;
}

/** The last `count` day keys ending today, oldest first. */
function lastDayKeys(nowMs, count, opts = {}) {
  const keys = [];
  for (let i = 0; keys.length < count && i < count + 3; i++) {
    const k = dayKey(nowMs - i * DAY, opts);
    if (!keys.includes(k)) keys.push(k);
  }
  return keys.reverse();
}

/** The stored doc from rows: the last `days` days, plus the last 7 days as one group. */
function buildStageClockDoc(rows, { days = 14, nowMs = Date.now(), ...opts } = {}) {
  const keep = new Set(lastDayKeys(nowMs, days, opts));
  const week = new Set(lastDayKeys(nowMs, Math.min(7, days), opts));
  const clean = (s) => { const { dropped, ...rest } = s; return dropped ? { ...rest, dropped } : rest; };
  const cleanAll = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, clean(v)]));
  const all = computeStageClock(rows, opts);
  const out = {};
  for (const [day, v] of Object.entries(all.days)) if (keep.has(day)) out[day] = cleanAll(v);
  const last7 = computeStageClock((rows || []).filter((r) => r.submittedMs && week.has(dayKey(r.submittedMs, opts))), opts).range;
  return { days: out, last7: cleanAll(last7) };
}

/**
 * Stored rows and newly read rows -> one list, one row per application.
 * A job is rewritten when its board edits it and is deleted a few days after,
 * so the times read first are the true ones: the earliest known seen time wins
 * (with the publish time read alongside it), and the earliest score time.
 * Rows submitted before keepSinceMs are let go.
 */
function mergeStageRows(stored, fresh, { keepSinceMs = 0 } = {}) {
  const by = new Map();
  const tol = TOLERANCE_MIN * MIN;
  for (const r of [...(stored || []), ...(fresh || [])]) {
    if (!r || !r.id || !r.submittedMs || r.submittedMs < keepSinceMs) continue;
    const old = by.get(r.id);
    if (!old) { by.set(r.id, { ...r }); continue; }
    const usable = (x) => x.seenMs && x.seenMs <= x.submittedMs + tol;
    const first = usable(old) && (!usable(r) || old.seenMs <= r.seenMs) ? old : usable(r) ? r : (old.seenMs ? old : r);
    const minNz = (a, b) => (a && b ? Math.min(a, b) : a || b || 0);
    by.set(r.id, {
      id: r.id,
      source: old.source || r.source,
      publishedMs: first.publishedMs || 0,
      seenMs: first.seenMs || 0,
      scoredMs: minNz(old.scoredMs, r.scoredMs),
      startedMs: old.startedMs || r.startedMs || 0,
      submittedMs: old.submittedMs || r.submittedMs,
    });
  }
  return [...by.values()].sort((a, b) => a.submittedMs - b.submittedMs);
}

// The rows are kept as one JSON string (about 100 bytes a row), so Firestore
// does not index a thousand small maps.
const packRows = (rows) => JSON.stringify((rows || []).map((r) => [r.id, r.source, r.publishedMs || 0, r.seenMs || 0, r.scoredMs || 0, r.startedMs || 0, r.submittedMs || 0]));
function unpackRows(text) {
  try {
    return JSON.parse(text || "[]").map(([id, source, publishedMs, seenMs, scoredMs, startedMs, submittedMs]) => ({ id, source, publishedMs, seenMs, scoredMs, startedMs, submittedMs }));
  } catch { return []; }
}

/** The rows kept by updateStageClock: { rows, throughMs } (empty when never run). 1 read. */
async function readStoredStageRows(db, uid) {
  const snap = await db.collection("users").doc(uid).collection("syncState").doc("stageClockRows").get();
  if (!snap.exists) return { rows: [], throughMs: 0 };
  const d = snap.data();
  return { rows: unpackRows(d.rows), throughMs: toMs(d.through) };
}

/**
 * Recompute and store users/{uid}/syncState/stageClock (what the page reads):
 *   { updatedAt, days: { "YYYY-MM-DD": { [source|"all"]: { n, late, seen, scored, started, submitted, total } } },
 *     last7: { [source|"all"]: same } }
 * each stage { p50, p90, n } in minutes, or null when unknown.
 * It also keeps users/{uid}/syncState/stageClockRows (the rows behind it, for
 * `days` days), because a job's publish and seen times do not survive: the
 * board's edits rewrite them and the job is deleted a few days later. Each run
 * reads only the applications submitted since the last run.
 * Cost of a run: 1 read, then about 3 reads per application submitted since
 * the last run (every one in the window on the first run), and 2 writes.
 */
async function updateStageClock(db, uid, { days = 14, nowMs = Date.now(), ...opts } = {}) {
  const windowStart = nowMs - (days + 1) * DAY;
  const stored = await readStoredStageRows(db, uid);
  const sinceMs = stored.throughMs ? Math.max(windowStart, stored.throughMs - 15 * MIN) : windowStart;
  const fresh = await collectStageRows(db, uid, sinceMs);
  const rows = mergeStageRows(stored.rows, fresh, { keepSinceMs: windowStart });
  const doc = { updatedAt: new Date(nowMs), ...buildStageClockDoc(rows, { days, nowMs, ...opts }) };
  const state = db.collection("users").doc(uid).collection("syncState");
  await Promise.all([
    state.doc("stageClock").set(doc),
    state.doc("stageClockRows").set({ through: new Date(nowMs), count: rows.length, rows: packRows(rows) }),
  ]);
  return { applications: rows.length, added: fresh.length, reads: 1 + fresh.reads, writes: 2, days: Object.keys(doc.days).length, doc };
}

module.exports = {
  publishedOf,
  STAGES, NO_PUBLISH_TIME, ASSUMED_FIND_MIN, TOLERANCE_MIN, LATE_MIN, BANDS_MIN,
  toMs, quantile, dayKey, stageMinutes, summarize, lastDayKeys,
  computeStageClock, buildStageClockDoc, mergeStageRows, packRows, unpackRows,
  collectStageRows, readStoredStageRows, updateStageClock,
};
