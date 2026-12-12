// autoApply.cjs — the queue behind the extension's unattended auto-apply.
//
// Every Ashby, Greenhouse, Lever, Workday and Rippling job on the person's Jobs page (the same
// "related" rule the page uses: job types, AI/rule verdicts, visa
// eligibility), the best match first and then the newest (jobs first seen in
// the last two hours go ahead of that), minus every job already applied to (by job id,
// form key and company+title). The jobs come from the Jobs page lists AND from
// the person's own scores (2026-12-05: the lists hold about 8 hours of
// postings, so a match that arrived while the runner was busy or the laptop
// slept was never applied to; see scoredBacklog). At most
// settings/preferences.autoApplyPerCompany applications to one company in 30
// days (default 3, 0 = no cap; autoApplyNoCapCompanies are never capped).
// With names in settings/preferences.autoApplyOnlyCompanies, only those companies' jobs (2026-12-12).
// Only matching jobs: a fit score of at least
// MIN_SCORE (Partial Match on the Jobs page; settings/preferences.autoApplyMinScore
// changes it, 0 takes every job), each sent with its tailored resume
// (2026-11-03). No daily cap. Each entry carries the URL the runner opens: the
// Ashby or Lever application page, or Greenhouse's own embedded form (a company's
// careers site may wrap it in an iframe the runner cannot drive), or Workday's
// "Apply Manually" page (2026-11-10: Workday signs in or makes the account with
// the password saved in the extension, fills each step and stops at Review),
// or Rippling's application step (2026-12-05: <board>/jobs/<uuid>/apply?step=application).

const { createAssistantContext, isRelatedJob } = require("../assistantTools.cjs");
const { classifyTitle } = require("../jobFamilies.cjs");
const MIN_SCORE = 40; // "Partial Match" and up on the Jobs page
const ledger = require("./ledger.cjs");

const GH_SOURCES = new Set(["greenhouse"]);
const ASHBY_SOURCES = new Set(["ashby", "ashbyhq"]);
const LEVER_SOURCES = new Set(["lever"]);
const WORKDAY_SOURCES = new Set(["workday"]);
const RIPPLING_SOURCES = new Set(["rippling"]);
// Oracle Recruiting Cloud (2026-12-11, after 804 test runs filled to the last page): content/oracle.js signs in with
// the email and the PIN Oracle sends, fills every page and presses Submit when nothing is left for the person.
const ORACLE_SOURCES = new Set(["oracle"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Board slug of a feed URL: boards-api.greenhouse.io/v1/boards/<token>/..., posting-api/job-board/<org>. */
function feedSlug(url) {
  const u = String(url || "");
  const gh = u.match(/greenhouse\.io\/v1\/boards\/([^/?#]+)/i) || u.match(/greenhouse\.io\/([^/?#]+)/i);
  if (gh && !/^(v1|embed)$/i.test(gh[1])) return { source: "greenhouse", slug: gh[1] };
  const ash = u.match(/ashbyhq\.com\/posting-api\/job-board\/([^/?#]+)/i) || u.match(/jobs\.ashbyhq\.com\/([^/?#]+)/i);
  if (ash) return { source: "ashby", slug: ash[1] };
  const lev = u.match(/api\.(eu\.)?lever\.co\/v0\/postings\/([^/?#]+)/i) || u.match(/jobs\.(eu\.)?lever\.co\/([^/?#]+)/i);
  if (lev) return { source: "lever", slug: decodeURIComponent(lev[2]), eu: !!lev[1] };
  // ats.rippling.com/api/v2/board/<board>/jobs (the feed URL), or the board's own page.
  const rip = u.match(/rippling\.com\/(?:[^?#]*\/)?board\/([^/?#]+)/i) || u.match(/ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?(?!api\/)([^/?#]+)/);
  if (rip) return { source: "rippling", slug: decodeURIComponent(rip[1]) };
  return null;
}

/** The page the runner opens for a job, or "" when it cannot be built. */
function applyUrlFor(job, feedSlugs) {
  const src = String(job.source || "").toLowerCase();
  const url = String(job.jobUrl || "");
  const ext = String(job.externalId || "");
  if (ASHBY_SOURCES.has(src)) {
    const m = url.match(/jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i);
    if (m) return `https://jobs.ashbyhq.com/${m[1]}/${m[2]}/application`;
    const org = feedSlugs.get(job.companyKey)?.slug;
    return org && /^[0-9a-f-]{36}$/i.test(ext) ? `https://jobs.ashbyhq.com/${org}/${ext}/application` : "";
  }
  if (LEVER_SOURCES.has(src)) {
    const m = url.match(/jobs\.(eu\.)?lever\.co\/([^/?#]+)\/([0-9a-f-]{36})/i);
    if (m) return `https://jobs.${m[1] ? "eu." : ""}lever.co/${m[2]}/${m[3].toLowerCase()}/apply`;
    const f = feedSlugs.get(job.companyKey);
    return f?.source === "lever" && UUID.test(ext) ? `https://jobs.${f.eu ? "eu." : ""}lever.co/${encodeURIComponent(f.slug)}/${ext.toLowerCase()}/apply` : "";
  }
  if (RIPPLING_SOURCES.has(src)) {
    // The application step itself; the posting page only has an Apply button.
    const m = url.match(/ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/jobs\/([0-9a-f-]{36})/i);
    if (m && UUID.test(m[2])) return ripplingApplyUrl(m[1], m[2]);
    const f = feedSlugs.get(job.companyKey);
    return f?.source === "rippling" && UUID.test(ext) ? ripplingApplyUrl(f.slug, ext) : "";
  }
  if (ORACLE_SOURCES.has(src)) {
    // https://<pod>.fa.<region>.oraclecloud.com/hcmUI/CandidateExperience/<locale>/sites/<site>/job/<id>: the
    // application's email step, in English (the page the test runs opened).
    const m = url.match(/^(https:\/\/[a-z0-9.-]+\.oraclecloud\.com\/hcmUI\/CandidateExperience\/)[a-z]{2}(?:-[A-Z]{2})?(\/sites\/[^/?#]+\/job\/[^/?#]+)/i);
    return m ? `${m[1]}en${m[2]}/apply/email` : "";
  }
  if (WORKDAY_SOURCES.has(src)) {
    // <tenant>.wdN.myworkdayjobs.com/[locale/]<site>/job/<loc>/<Title>_<Req>
    // (or wdN.myworkdaysite.com/recruiting/<tenant>/<site>/job/...): the posting
    // plus /apply/applyManually, which skips the "how to apply" choice.
    const m = url.match(/^(https:\/\/(?:[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com|wd\d+\.myworkdaysite\.com\/recruiting\/[^/?#]+)\/(?:[a-z]{2}-[A-Z]{2}\/)?[^/?#]+\/(?:job|details)\/[^?#]*?[^/?#]*_[A-Za-z0-9-]+)(?:\/apply(?:\/[^?#]*)?)?\/?(?:[?#].*)?$/i);
    return m ? `${m[1]}/apply/applyManually` : "";
  }
  if (GH_SOURCES.has(src)) {
    let token = feedSlugs.get(job.companyKey)?.slug || "";
    let id = ext;
    const m = url.match(/greenhouse\.io\/([^/?#]+)\/jobs\/(\d+)/i);
    if (m && m[1] !== "embed") { token = token || m[1]; id = id || m[2]; }
    const q = url.match(/[?&]gh_jid=(\d+)/i);
    if (q) id = id || q[1];
    return token && /^\d+$/.test(id) ? `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(token)}&token=${id}` : "";
  }
  return "";
}

/** A Rippling posting's application step. */
const ripplingApplyUrl = (board, uuid) => `https://ats.rippling.com/${board}/jobs/${String(uuid).toLowerCase()}/apply?step=application`;

/** "Akash_Ramasani_Resume_Senior_Software_Engineer_Payments.pdf" */
function resumeFileName(fullName, jobTitle) {
  const part = (s, max) => String(s || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/\((?:[^)]*?\b(?:req|r-?\d|jr\d|id)\b[^)]*)\)/gi, " ") // "(Req 1234)"
    .replace(/\b(?:req(?:uisition)?\s*#?\s*\d+|jr\d+|r-?\d{4,})\b/gi, " ")
    .replace(/&/g, " and ").replace(/\+/g, " Plus ").replace(/#/g, " Sharp ")
    .replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean)
    .map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
    .join("_").slice(0, max).replace(/_+$/, "");
  const name = part(fullName, 40) || "Resume";
  const title = part(jobTitle, 60);
  return `${name}_Resume${title ? `_${title}` : ""}.pdf`;
}

/**
 * The queue: [{ jobId, source, applyUrl, title,
 * companyName, externalId, locationName, postedAt }]; source is "ashby",
 * "greenhouse", "lever", "workday" or "rippling".
 */
// A job JobWatch first saw this recently is applied to before the backlog.
const FRESH_MS = 2 * 60 * 60 * 1000;
// A posting first published longer ago than this is not applied to, whatever its date on the list says: a company
// editing its board (Verkada, 349 postings in one second, 2026-12-09) makes every posting look new, and the runner
// applied to roles open 20 to 1,125 days. The owner's choice (A): skip them.
const STALE_MS = 30 * 24 * 60 * 60 * 1000;
// "Fresh" (applied to first) also needs the posting itself to be new, not only new to JobWatch.
const FRESH_PUBLISHED_MS = 24 * 60 * 60 * 1000;
// An attempt started this recently is still being filled.
const IN_FLIGHT_MS = 2 * 60 * 60 * 1000;
// The ledger fields the queue reads (not answersLog, the bulk of each record).
// dismissReason: the rule that brings back a job dismissed only for its score (SCORE_DISMISS) reads it. It was not in
// this list until 2026-12-10, so the reason was never read and the rule never fired outside the tests.
const APP_FIELDS = ["status", "jobId", "formKey", "roleKey", "companyName", "jobTitle", "source", "postingId", "lastStartedAt", "startedAt", "submittedAt", "appliedAt", "retryRequested", "retryPriority", "retryApplyUrl", "retryScore", "retryBy", "dismissReason"];

// ── Matching jobs that left the Jobs page lists ─────────────────────────────
// allJobs holds the newest 1,500 jobs of every kind (about 8 hours at 10,000
// postings a day) and the score rollup (aggregations/myJobScores) mirrors
// exactly those ids, so neither knows a match from yesterday. The person's
// score docs do (users/{uid}/jobScores, kept 5 days): every score at or above
// the minimum whose job is off the lists and not applied to by id has its job
// doc read (users/{adminUid}/jobs; JobWatch drops a job doc about 3 days after
// the posting's date, so that is how far back this reaches in practice) and
// goes through the same checks as a listed job.
const BACKLOG_DAYS = 5; // a posting dated longer ago is not brought back
const BACKLOG_SCAN_MAX = 3000; // score docs read by one scan
const BACKLOG_MAX = 400; // job docs read by one scan, the best scores first
// One scan serves this long in a warm instance. What it holds is by
// definition hours old, and every call still checks it against the
// applications read fresh, so a stale scan can delay a job, never repeat one.
const BACKLOG_CACHE_MS = 10 * 60 * 1000;
const BACKLOG_STORE_MS = 30 * 60 * 1000; // the scan kept in the database for instances that have not scanned
const SCORE_FIELDS = ["score", "fit.version", "fit.profileStamp", "fit.screened", "fit.method", "fit.targetsKey", "fit.aiPending", "fit.roleFit"];
const JOB_FIELDS = ["title", "companyKey", "companyName", "locationName", "source", "externalId", "jobUrl", "sourceUpdatedTs", "firstSourceUpdatedTs", "firstSeenAt", "fetchedAt", "el"];
const backlogCache = new WeakMap(); // db -> Map(key -> { at, rows, scanned, fetched })

const msOf = (ts) => (ts?.toMillis ? ts.toMillis() : ts?._seconds ? ts._seconds * 1000 : ts?.seconds ? ts.seconds * 1000 : (Date.parse(ts) || 0));
const boardOf = (source) => {
  const src = String(source || "").toLowerCase();
  return ASHBY_SOURCES.has(src) ? "ashby" : LEVER_SOURCES.has(src) ? "lever" : WORKDAY_SOURCES.has(src) ? "workday" : GH_SOURCES.has(src) ? "greenhouse" : RIPPLING_SOURCES.has(src) ? "rippling" : ORACLE_SOURCES.has(src) ? "oracle" : "";
};
/** A score doc as the rollup holds it (lib/userJobScores.cjs rollupFlags): what isRelatedJob reads. */
function rollupEntry(x) {
  const fit = x?.fit || null;
  const rule = fit?.method === "rule";
  return {
    score: typeof x?.score === "number" ? x.score : null,
    ...(fit?.version ? { k: `${fit.version}:${fit.profileStamp ?? ""}` } : {}),
    ...(fit?.screened ? { t: fit.targetsKey || "" } : {}),
    ...(rule ? { m: "r", rt: fit.targetsKey || "", ...(fit.aiPending ? { p: 1 } : {}) } : {}),
    ...(fit?.screened || fit?.roleFit === "different" ? { o: 1 } : {}),
  };
}

/**
 * [{ job, score }] for the person's scored jobs that are off the lists: job in
 * the shape of a list entry, score in the shape of a rollup entry. `skip(id)`
 * is true for ids not worth a read (listed, applied to). Reads: the score
 * docs at or above `minScore` (one query, a few fields each) plus one read
 * per job doc asked for, at most BACKLOG_MAX; nothing when a scan from the
 * last `cacheMs` is held. A db without queries (a test double) gives [].
 */
async function scoredBacklog(db, uid, adminUid, { minScore, skip = () => false, nowMs = Date.now(), cacheMs = BACKLOG_CACHE_MS } = {}) {
  const col = db.collection("users").doc(uid).collection("jobScores");
  if (typeof col.where !== "function" || typeof db.getAll !== "function") return Object.assign([], { scanned: 0, fetched: 0, cached: false });
  const key = `${uid}|${adminUid}|${minScore}`;
  const held = backlogCache.get(db)?.get(key);
  if (held && cacheMs > 0 && nowMs - held.at < cacheMs) return Object.assign(held.rows.filter((r) => !skip(r.job.id)), { scanned: held.scanned, fetched: held.fetched, cached: true });
  // A new server instance starts with nothing held: the last scan is kept in the database for BACKLOG_STORE_MS, so
  // most calls read one document instead of up to 3,400 (the scan ran on most calls: they come minutes apart, on
  // instances that had not scanned yet, 2026-12-10).
  const storeRef = cacheMs > 0 && typeof db.collection("users").doc(uid).collection("syncState")?.doc === "function" ? db.collection("users").doc(uid).collection("syncState").doc("backlogScan") : null;
  if (storeRef) {
    try {
      const st = (await storeRef.get()).data();
      if (st && st.key === key && nowMs - Number(st.at) < BACKLOG_STORE_MS) {
        const rows = JSON.parse(st.json || "[]");
        if (!backlogCache.has(db)) backlogCache.set(db, new Map());
        backlogCache.get(db).set(key, { at: Number(st.at), rows, scanned: st.scanned || 0, fetched: st.fetched || 0 });
        return Object.assign(rows.filter((r) => !skip(r.job.id)), { scanned: st.scanned || 0, fetched: st.fetched || 0, cached: true });
      }
    } catch { /* unreadable: scan */ }
  }
  const since = nowMs - BACKLOG_DAYS * 24 * 60 * 60 * 1000;
  let q = col.where("score", ">=", minScore);
  if (typeof q.select === "function") q = q.select(...SCORE_FIELDS);
  const snap = await q.orderBy("score", "desc").limit(BACKLOG_SCAN_MAX).get();
  const want = [];
  for (const d of snap.docs) {
    const x = d.data() || {};
    if (typeof x.score !== "number" || skip(d.id)) continue;
    // Job ids start with the board ("greenhouse|<feed>|..."): other boards need no read.
    if (d.id.includes("|") && !boardOf(d.id.split("|")[0])) continue;
    const score = rollupEntry(x);
    if (score.o) continue; // another field: never related
    want.push({ id: d.id, score });
  }
  const ask = want.slice(0, BACKLOG_MAX); // already best score first
  const jobs = db.collection("users").doc(adminUid).collection("jobs");
  const rows = [];
  for (let i = 0; i < ask.length; i += 300) {
    const part = ask.slice(i, i + 300);
    const docs = await db.getAll(...part.map((w) => jobs.doc(w.id)), { fieldMask: JOB_FIELDS });
    docs.forEach((d, k) => {
      if (!d?.exists) return; // JobWatch no longer holds it
      const x = d.data() || {};
      // Recent by the date the lists go by. (expireAt is when JobWatch drops
      // its copy, 3 days after that date, not when the posting closes; a
      // posting closed since is found closed by the runner, as on the lists.)
      const dated = msOf(x.sourceUpdatedTs) || msOf(x.fetchedAt) || msOf(x.firstSeenAt);
      if (!dated || dated < since) return; // kept longer for another reason (the weekly harvest): not brought back
      if (!boardOf(x.source)) return;
      rows.push({ score: part[k].score, job: {
        id: part[k].id, title: x.title || "", companyKey: x.companyKey || "", companyName: x.companyName || "Unknown",
        locationName: x.locationName || "", source: x.source || "", externalId: x.externalId || "", jobUrl: x.jobUrl || "",
        sourceUpdatedTs: x.sourceUpdatedTs || null, firstSeenAt: x.firstSeenAt || null, fetchedAt: x.fetchedAt || null,
        ...(x.firstSourceUpdatedTs ? { pub: x.firstSourceUpdatedTs } : {}),
        fam: classifyTitle(x.title), ...(Array.isArray(x.el) && x.el.length ? { el: x.el } : {}),
      } });
    });
  }
  if (cacheMs > 0) {
    if (!backlogCache.has(db)) backlogCache.set(db, new Map());
    backlogCache.get(db).set(key, { at: nowMs, rows, scanned: snap.docs.length, fetched: ask.length });
    // Dates as text, so the stored copy reads the same as the scan (msOf reads both).
    const plain = (v) => (v && typeof v.toMillis === "function" ? new Date(v.toMillis()).toISOString() : v);
    const stored = rows.map((r) => ({ score: r.score, job: Object.fromEntries(Object.entries(r.job).map(([k, v]) => [k, plain(v)])) }));
    if (storeRef && typeof storeRef.set === "function") await Promise.resolve(storeRef.set({ key, at: nowMs, scanned: snap.docs.length, fetched: ask.length, json: JSON.stringify(stored) })).catch(() => {});
  }
  return Object.assign(rows, { scanned: snap.docs.length, fetched: ask.length, cached: false });
}

// ── At most this many applications to one company in CAP_WINDOW ─────────────
// 0: no cap. It was 3 (2026-12-05: half of all applications went to companies
// with five or more each), and held back matching jobs at Snowflake, NewsBreak
// and Echo until they were sent by hand; the person asked for no cap on any
// company (2026-12-08). users/{uid}.autoApplyPerCompany still sets one.
const PER_COMPANY = 0;
/** A dismissal for the job's score alone (the clean-up's reasons). Closed postings, eligibility, the person's own and
 *  reasonless dismissals are not this. */
const SCORE_DISMISS = /^(match score \d+ is below \d+|score below \d+ \(match score \d+\)|match score below \d+ \(top matches only\)|not a match for your job types or score)$/i;
const CAP_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/** A company's name as ledger.roleKeyOf reads it: "Databricks (US)" and "databricks" are one company. */
const companyKeyOf = (name) => String(name || "").replace(/\(.*?\)/g, " ").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// onSkip(jobId, why): told why a supported board's job was left out (for a trace; optional).
// appsFrom "index": the applications come from their summaries (lib/appIndex.cjs: a few pages, plus the records
// changed in the last 15 minutes) instead of every record, about 4,500 reads a call (2026-12-10). With no index yet,
// the records are read as before.
async function buildQueue(db, uid, { adminUid, limit = 2000, locationOk = null, backlogCacheMs = BACKLOG_CACHE_MS, onSkip = null, appsFrom = "collection" } = {}) {
  const ctx = createAssistantContext(db, uid, { adminUid });
  const aggs = db.collection("users").doc(adminUid).collection("aggregations");
  // The admin's feeds come from the feedList aggregation (one read; it holds
  // the active feeds' URLs and the archived ids), not the ~3,500 feed docs
  // read on every call (review, 2026-12-05). Only a list without the
  // archived ids (built before they were kept) falls back to the collection.
  const apps = db.collection("users").doc(uid).collection("applications");
  const readApps = async () => {
    const rows = appsFrom === "index" ? await require("../appIndex.cjs").appRows(db, uid, { fields: APP_FIELDS }) : null;
    return rows ? { docs: rows, fromIndex: true } : (typeof apps.select === "function" ? apps.select(...APP_FIELDS) : apps).get();
  };
  const [allSnap, recentSnap, feedListSnap, appsSnap, listedScores, jobTypes, sponsorship, prefs] = await Promise.all([
    aggs.doc("allJobs").get(),
    aggs.doc("recentJobs").get(),
    aggs.doc("feedList").get(),
    readApps(),
    ctx.scores(), ctx.jobTypes(), ctx.sponsorship(), ctx.prefs(),
  ]);
  // Citizenship, U.S.-person status and sponsorship need, for the posting flags (eligibility.cjs).
  const standing = ctx.standing ? await ctx.standing() : null;
  const feedList = feedListSnap.exists ? feedListSnap.data() : null;
  const feedRows = feedList?.feeds && Array.isArray(feedList.archived)
    ? [...Object.entries(feedList.feeds).map(([id, f]) => [id, f]), ...feedList.archived.map((id) => [id, { archivedAt: true }])]
    : (await db.collection("users").doc(adminUid).collection("feeds").get()).docs.map((d) => [d.id, d.data() || {}]);
  // Companies the person hid on the Jobs page (settings/preferences.excludedCompanies).
  const minScore = Number.isFinite(Number(prefs?.autoApplyMinScore)) ? Number(prefs.autoApplyMinScore) : MIN_SCORE;
  // Boards auto-apply takes (settings/preferences.autoApplyBoards, e.g. ["workday"]
  // while Workday is being tested, 2026-11-10); unset or empty: every board.
  const boardsOn = new Set((Array.isArray(prefs?.autoApplyBoards) ? prefs.autoApplyBoards : []).map((x) => String(x).toLowerCase()));
  // Test runs (settings/preferences.autoApplyTest = { board: "workday", limit: 60,
  // perCompany: 2 }): the newest jobs of that board, any score, a few per
  // company, each marked test: filled to Review, traced, never submitted.
  const test = prefs?.autoApplyTest && typeof prefs.autoApplyTest === "object" ? prefs.autoApplyTest : null;
  const testBoard = test ? String(test.board || "workday").toLowerCase() : "";
  const perCompany = new Map();
  // Applications to one company in 30 days (autoApplyPerCompany; 0 = no cap).
  const capRaw = prefs?.autoApplyPerCompany;
  const cap = capRaw == null || capRaw === "" || !Number.isFinite(Number(capRaw)) ? PER_COMPANY : Math.max(0, Math.floor(Number(capRaw)));
  const noCap = require("../companyExclude.cjs").companyExcluder(prefs?.autoApplyNoCapCompanies);
  const capUsed = new Map(); // company -> applications sent or under way in the window
  const useSlot = (name) => { const ck = companyKeyOf(name); if (ck) capUsed.set(ck, (capUsed.get(ck) || 0) + 1); };
  // Workday Submit (2026-11-10): off until the person turns it on.
  // settings/preferences.autoApplySubmit: true submits every Workday job;
  // autoApplySubmitJobs: [jobId] submits only those (the first real tries).
  // Anything else stops at Review for the person.
  const submitAll = prefs?.autoApplySubmit === true;
  const submitJobs = new Set((Array.isArray(prefs?.autoApplySubmitJobs) ? prefs.autoApplySubmitJobs : []).map(String));
  // By name as typed: "CVS" covers "CVS Health" (lib/companyExclude.cjs).
  const isHidden = require("../companyExclude.cjs").companyExcluder(prefs?.excludedCompanies);
  // The companies unattended auto-apply is kept to (settings/preferences.autoApplyOnlyCompanies, the Profile page's
  // "Companies to auto-apply to"): with a name on the list only those companies' jobs are queued; an empty list
  // leaves every company in. Matched like the skip list, which wins when a company is on both. The other checks
  // (job types, eligibility, the minimum score) still apply. Not in a test run.
  const onList = require("../companyExclude.cjs").companyOnly(prefs?.autoApplyOnlyCompanies);
  const feedSlugs = new Map();
  const archivedFeeds = new Set(); // archived on the Feeds page: no applications to its jobs
  for (const [id, f] of feedRows) { const s = feedSlug(f?.url); if (s) feedSlugs.set(id, s); if (f?.archivedAt) archivedFeeds.add(id); }

  // Already applied: by job id, by form, and by company + title.
  const applied = { ids: new Set(), forms: new Set(), roles: new Set() };
  // The same role (company + title, ledger.roleKeyOf) already filled under
  // another posting and stopped at Review or waiting on the person, or being
  // filled right now: another location's copy of it is not a new application
  // (FanDuel and Thumbtack were each applied to several times on Dec 4).
  const pendingRoles = new Map(); // roleKey -> formKey
  const nowMs = Date.now();
  for (const d of appsSnap.docs) {
    const a = d.data() || {};
    const pending = ["ready", "needs_attention"].includes(a.status) || (a.status === "in_progress" && nowMs - (Date.parse(a.lastStartedAt || a.startedAt || "") || 0) < IN_FLIGHT_MS);
    // The company's count: submitted in the window, or filled and waiting
    // (Review, the person, being filled now), which holds its place.
    if (a.status === "submitted" ? nowMs - (Date.parse(a.submittedAt || a.appliedAt || a.lastStartedAt || a.startedAt || "") || 0) < CAP_WINDOW_MS
      : pending && nowMs - (Date.parse(a.lastStartedAt || a.startedAt || "") || 0) < CAP_WINDOW_MS) useSlot(a.companyName);
    if (pending) {
      const prk = ledger.roleKeyFor(a);
      if (prk && !pendingRoles.has(prk)) pendingRoles.set(prk, String(a.formKey || d.id));
    }
    // Dismissed: the person (or the clean-up) gave up on it; never queued again.
    // Except one dismissed only for its score ("match score 55 is below 60",
    // "top matches only"): it comes back when its score now meets the minimum,
    // which the checks below decide (Echo, 2026-12-08: dismissed at a low score
    // on Oct 30, re-posted at 68, listed on the Jobs page and never applied to).
    if (a.status === "dismissed" && SCORE_DISMISS.test(String(a.dismissReason || ""))) continue;
    if (a.status === "dismissed") {
      if (a.jobId) applied.ids.add(String(a.jobId));
      if (a.formKey) applied.forms.add(String(a.formKey));
      continue;
    }
    if (a.status !== "submitted") continue;
    if (a.jobId) applied.ids.add(String(a.jobId));
    if (a.formKey) applied.forms.add(String(a.formKey));
    const rk = ledger.roleKeyFor(a);
    if (rk) applied.roles.add(rk);
  }

  const seen = new Set();
  const out = [];
  // For the log: Ashby/Greenhouse jobs on the Jobs page, how many are applied to, how many are left.
  const stats = { ashby: { total: 0, applied: 0 }, greenhouse: { total: 0, applied: 0 }, lever: { total: 0, applied: 0 }, workday: { total: 0, applied: 0 }, rippling: { total: 0, applied: 0 }, oracle: { total: 0, applied: 0 } };
  const lists = [...(allSnap.exists ? allSnap.data()?.jobs || [] : []), ...(recentSnap.exists ? recentSnap.data()?.jobs || [] : [])];
  // The person's scored jobs that left the lists (scoredBacklog). Not in a
  // test run. With "every job" (a minimum of 0) the backlog still asks for a match.
  const listedIds = new Set(lists.map((j) => j?.id).filter(Boolean));
  const late = test ? [] : await scoredBacklog(db, uid, adminUid, {
    minScore: minScore > 0 ? minScore : MIN_SCORE, nowMs, cacheMs: backlogCacheMs,
    skip: (id) => listedIds.has(id) || applied.ids.has(id),
  });
  const scores = late.length ? { ...listedScores } : listedScores;
  for (const r of late) if (!scores[r.job.id]) scores[r.job.id] = r.score;
  stats.backlog = { scanned: late.scanned || 0, fetched: late.fetched || 0, open: late.length, queued: 0, cached: !!late.cached };
  const consider = (j, isLate) => {
    if (!j?.id || seen.has(j.id)) return;
    seen.add(j.id);
    // Ashby, Greenhouse, Lever (back on after its 50-form test, 2026-11-02), Workday and Rippling (2026-12-05).
    const board = boardOf(j.source);
    if (!board || (boardsOn.size && !boardsOn.has(board))) return;
    if (test && board !== testBoard) return;
    const no = (why) => { if (typeof onSkip === "function") onSkip(j.id, why); };
    if (isHidden(j.companyName)) return no("hidden company");
    if (!test && !onList(j.companyName)) return no("not on the auto-apply list");
    if (j.companyKey && archivedFeeds.has(j.companyKey)) return no("archived feed");
    // The US filter again, as it reads today: jobs saved under an older one
    // ("-REMOTE, BULGARIA-" passed on its bare "REMOTE") are left out.
    if (typeof locationOk === "function" && j.locationName && !locationOk(j.locationName, j.title)) return no("location");
    const fam = Array.isArray(j.fam) ? j.fam : classifyTitle(j.title);
    if (!test && !isRelatedJob({ ...j, fam }, scores[j.id], jobTypes, { needsSponsorship: sponsorship, standing })) return no("not related");
    // Not scored yet (the AI is behind or down): only titles wholly in the
    // person's job types. "GTM Systems Engineer" is software and sales;
    // "Test & Launch Operations Engineer" is operations (2026-11-03).
    if (!test && !scores[j.id] && Array.isArray(jobTypes) && jobTypes.length && fam.length && !fam.every((f) => jobTypes.includes(f))) return no("unscored, mixed job types");
    // A matching job only; an unscored one waits for its score (not in a test run).
    if (!test && minScore > 0 && !(typeof scores[j.id]?.score === "number" && scores[j.id].score >= minScore)) return no("below the minimum score");
    if (test) {
      const co = String(j.companyKey || j.companyName || "").toLowerCase();
      if ((perCompany.get(co) || 0) >= Math.max(1, Number(test.perCompany) || 2)) return;
      perCompany.set(co, (perCompany.get(co) || 0) + 1);
    }
    const st = stats[board];
    st.total++;
    if (applied.ids.has(j.id)) { st.applied++; return no("applied: job id"); }
    const applyUrl = applyUrlFor(j, feedSlugs);
    if (!applyUrl) return no("no apply URL");
    const key = ledger.formKeyFromUrl(applyUrl);
    if (key && (applied.forms.has(key.formKey) || (key.altKey && applied.forms.has(key.altKey)))) { st.applied++; return no("applied: form"); }
    const rk = ledger.roleKeyOf(j.companyName, j.title);
    if (rk && applied.roles.has(rk)) { st.applied++; return no("applied: role"); }
    if (rk && pendingRoles.has(rk) && pendingRoles.get(rk) !== (key?.formKey || "") && pendingRoles.get(rk) !== (key?.altKey || key?.formKey || "")) { st.applied++; return no("role waiting under another posting"); }
    // When the job came out: its first publication when the board gives one (Greenhouse's date moves on every
    // edit), else the board's date, or when JobWatch first saw it if that is earlier.
    const ms = msOf;
    const published = ms(j.pub);
    if (!test && published > 0 && Date.now() - published > STALE_MS) return no(`first published ${Math.round((Date.now() - published) / 864e5)} days ago (an old posting edited, not a new one)`);
    const postedAt = Math.min(...[published, ms(j.sourceUpdatedTs), ms(j.firstSeenAt)].filter((t) => t > 0)) || 0;
    const score = typeof scores[j.id]?.score === "number" ? scores[j.id].score : -1;
    // Fresh: JobWatch first saw it within FRESH_MS. These go first (2026-11-11:
    // a job posted 10 minutes ago waited hours behind the day's Workday backlog).
    const seenAt = ms(j.firstSeenAt) || postedAt;
    const fresh = !test && seenAt > 0 && Date.now() - seenAt <= FRESH_MS && !(published > 0 && Date.now() - published > FRESH_PUBLISHED_MS);
    out.push({
      jobId: j.id, source: board, applyUrl,
      title: j.title || "", companyName: j.companyName || "", externalId: String(j.externalId || ""),
      locationName: j.locationName || "", postedAt, seenAt, score, roleKey: rk, updatedAt: ms(j.sourceUpdatedTs) || 0, ...(fresh ? { fresh: true } : {}), ...(test ? { test: true } : {}),
      ...(isLate ? { backlog: true } : {}),
      ...(board === "workday" && !test && (submitAll || submitJobs.has(String(j.id))) ? { submit: true } : {}),
    });
  };
  for (const j of lists) consider(j, false);
  for (const r of late) consider(r.job, true);
  // Fresh jobs first, the quick boards (Greenhouse, Ashby, Lever, Rippling: about a
  // minute each) before Workday, newest first. Then the rest: the best match
  // first, then the newest (2026-12-05; it was the newest day first, which put
  // yesterday's 96 behind every 60 of today).
  const slow = (j) => (j.source === "workday" ? 1 : 0);
  out.sort((a, b) => (b.fresh ? 1 : 0) - (a.fresh ? 1 : 0)
    || (a.fresh && b.fresh ? slow(a) - slow(b) || b.seenAt - a.seenAt : 0)
    || b.score - a.score || b.postedAt - a.postedAt);
  // Then the "needs you" forms marked for another try (the sweep, lib/apply/sweep.cjs; first
  // 2026-11-11): still open when marked, never submitted since. Each carries
  // its mark as retryToken so the runner starts it fresh.
  // Retries the sweep marked (lib/apply/sweep.cjs: open, eligible, score 60+):
  // ahead of everything, best score first.
  const first = [];
  if (!test) {
    const queued = new Set(out.map((j) => j.jobId));
    // A retry whose job is still listed passes the same check as a new job
    // (eligibility: a job needing US citizenship was retried, 2026-11-13).
    const listed = new Map([...late.map((r) => r.job), ...lists].filter((j) => j?.id).map((j) => [String(j.id), j]));
    for (const d of appsSnap.docs) {
      const a = d.data() || {};
      // Only retries marked retryPriority (the sweep, score
      // 60+): the clean-up's wider marks had brought back Samsung's AMHS
      // Engineer and Target's Executive Team Leader, 2026-11-13.
      if (!a.retryRequested || !a.retryPriority || a.status === "submitted" || a.status === "dismissed" || !a.retryApplyUrl) continue;
      if (isHidden(a.companyName)) continue;
      // Off the auto-apply list: only a retry the person asked for themselves (Applications page, retryBy "person").
      if (a.retryBy !== "person" && !onList(a.companyName)) continue;
      const board = boardOf(a.source || d.id.split("|")[0]);
      if (!board || (boardsOn.size && !boardsOn.has(board))) continue;
      const jobId = a.jobId || `retry|${d.id}`;
      if (a.formKey && applied.forms.has(String(a.formKey))) continue;
      const lj = a.jobId ? listed.get(String(a.jobId)) : null;
      // The US filter on a retry too ("Senior QA Engineer - Europe", 2026-11-23).
      if (typeof locationOk === "function" && !locationOk((lj && lj.locationName) || "Remote", a.jobTitle || (lj && lj.title) || "")) continue;
      if (lj && !isRelatedJob({ ...lj, fam: Array.isArray(lj.fam) ? lj.fam : classifyTitle(lj.title) }, scores[lj.id], jobTypes, { needsSponsorship: sponsorship, standing })) continue;
      if (applied.ids.has(jobId)) continue;
      // Already in the queue as a new job: that entry carries the mark (it was skipped, and the runner, its tries
      // used up, never started the job again: Akamai and Texas Instruments retries, 2026-12-11).
      if (queued.has(jobId)) {
        const k = out.findIndex((j) => j.jobId === jobId);
        if (k >= 0) { const [j] = out.splice(k, 1); (a.retryPriority ? first : out).push({ ...j, retryToken: String(a.retryRequested), ...(a.retryPriority ? { priority: true } : {}) }); }
        continue;
      }
      const rk = ledger.roleKeyFor(a);
      if (rk && applied.roles.has(rk)) continue;
      // A retry is never held back by the company's cap; it takes one of the
      // company's places unless it already holds one (counted above as waiting).
      const waiting = ["ready", "needs_attention"].includes(a.status) || (a.status === "in_progress" && nowMs - (Date.parse(a.lastStartedAt || a.startedAt || "") || 0) < IN_FLIGHT_MS);
      if (!(waiting && nowMs - (Date.parse(a.lastStartedAt || a.startedAt || "") || 0) < CAP_WINDOW_MS)) useSlot(a.companyName);
      (a.retryPriority ? first : out).push({ roleKey: rk, jobId, source: board, applyUrl: a.retryApplyUrl, title: a.jobTitle || "", companyName: a.companyName || "", externalId: String(a.postingId || ""), locationName: "", postedAt: 0, score: typeof a.retryScore === "number" ? a.retryScore : -1, retryToken: String(a.retryRequested), ...(a.retryPriority ? { priority: true } : {}),
        ...(board === "workday" && (submitAll || submitJobs.has(String(a.jobId || ""))) ? { submit: true } : {}) });
    }
  }
  first.sort((a, b) => b.score - a.score);
  out.unshift(...first);
  // One entry per role: the same title at the same company posted in several
  // locations is one application. The first in queue order is kept (a
  // retry, else the freshest / best match).
  const roles = new Set();
  for (let i = 0; i < out.length; i++) {
    const rk = out[i].roleKey;
    if (rk && roles.has(rk)) { if (typeof onSkip === "function") onSkip(out[i].jobId, "same role earlier in the queue"); out.splice(i--, 1); continue; }
    if (rk) roles.add(rk);
  }
  // The company cap: a company with `cap` applications in the window gets no
  // new one; with room for n, its n best matches stay (queue order breaks a
  // tie). Retries stay whatever the count.
  stats.onlyCompanies = onList.limited;
  stats.capped = { limit: cap, removed: 0, companies: {} };
  if (cap > 0 && !test) {
    const groups = new Map();
    for (const j of out) {
      if (j.retryToken) continue;
      const ck = companyKeyOf(j.companyName);
      if (!ck || noCap(j.companyName)) continue;
      if (!groups.has(ck)) groups.set(ck, []);
      groups.get(ck).push(j);
    }
    const drop = new Set();
    for (const [ck, list] of groups) {
      const room = Math.max(0, cap - (capUsed.get(ck) || 0));
      if (list.length <= room) continue;
      const order = new Map(list.map((j, i) => [j, i]));
      const cut = [...list].sort((a, b) => b.score - a.score || order.get(a) - order.get(b)).slice(room);
      for (const j of cut) { drop.add(j); if (typeof onSkip === "function") onSkip(j.jobId, "company cap"); }
      stats.capped.removed += cut.length;
      stats.capped.companies[list[0].companyName || ck] = cut.length;
    }
    if (drop.size) for (let i = out.length - 1; i >= 0; i--) if (drop.has(out[i])) out.splice(i, 1);
  }
  for (const j of out) delete j.roleKey;
  stats.backlog.queued = out.filter((j) => j.backlog).length;
  const list = out.slice(0, test ? Math.max(1, Number(test.limit) || 60) : limit);
  stats.ashby.left = out.filter((j) => j.source === "ashby").length;
  stats.greenhouse.left = out.filter((j) => j.source === "greenhouse").length;
  stats.lever.left = out.filter((j) => j.source === "lever").length;
  stats.workday.left = out.filter((j) => j.source === "workday").length;
  stats.rippling.left = out.filter((j) => j.source === "rippling").length;
  stats.oracle.left = out.filter((j) => j.source === "oracle").length;
  Object.defineProperty(list, "stats", { value: stats, enumerable: false });
  return list;
}

module.exports = { APP_FIELDS, SCORE_DISMISS, buildQueue, scoredBacklog, companyKeyOf, applyUrlFor, feedSlug, ripplingApplyUrl, resumeFileName, PER_COMPANY, BACKLOG_DAYS, BACKLOG_MAX };
