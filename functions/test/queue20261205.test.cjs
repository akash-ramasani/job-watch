// The auto-apply queue, 2026-12-05: matching jobs that left the Jobs page
// lists come back from the person's score docs (84 jobs scoring 60+ were
// never applied to over Dec 1-4: Otter.ai 96, NICE 98, Affirm 90), the best
// match goes first, and one company gets at most a few applications a month
// (Databricks 56, Waymo 48, Clera 35 in 30 days).
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildQueue, companyKeyOf, BACKLOG_MAX } = require("../lib/apply/autoApply.cjs");

const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

/** A Firestore double: docs in `data` by path, collections in `coll` by path
 *  ([[id, data]]), with the queries the queue makes and getAll. `reads`
 *  counts the documents each call cost. */
function fakeDb(data, coll) {
  const reads = { query: {}, getAll: 0, getAllCalls: 0 };
  const query = (path, rows) => ({
    where: (field, op, v) => { assert.equal(op, ">="); return query(path, rows.filter(([, d]) => typeof d[field] === "number" && d[field] >= v)); },
    select: () => query(path, rows),
    orderBy: (field, dir) => query(path, [...rows].sort((a, b) => (dir === "desc" ? b[1][field] - a[1][field] : a[1][field] - b[1][field]))),
    limit: (n) => query(path, rows.slice(0, n)),
    get: async () => { reads.query[path] = (reads.query[path] || 0) + rows.length; return { docs: rows.map(([id, d]) => ({ id, data: () => d })) }; },
  });
  const ref = (path) => ({
    path, id: path.split("/").pop(),
    ...(coll[path] ? query(path, coll[path]) : { get: async () => ({ id: path.split("/").pop(), exists: path in data, data: () => data[path] }) }),
    collection: (c) => ref(`${path}/${c}`),
    doc: (d) => ref(`${path}/${d}`),
  });
  return {
    reads,
    collection: (c) => ref(c),
    getAll: async (...refs) => {
      if (refs.length && !refs[refs.length - 1].path) refs.pop(); // { fieldMask }
      reads.getAll += refs.length; reads.getAllCalls++;
      return refs.map((r) => ({ id: r.id, exists: r.path in data, data: () => data[r.path] }));
    },
  };
}

const FEEDS = { f1: { url: "https://boards-api.greenhouse.io/v1/boards/acme/jobs" }, f2: { url: "https://api.ashbyhq.com/posting-api/job-board/otter" } };
let n = 1000;
/** A Greenhouse job in the shape of a list entry (and of a job doc). */
const gh = (id, title, company, extra = {}) => ({ id, source: "greenhouse", companyKey: "f1", externalId: String(++n), title, companyName: company, locationName: "San Francisco, CA", jobUrl: "", sourceUpdatedTs: ago(5 * HOUR), fam: ["software"], ...extra });
/** A job doc that is off the lists: posted a day ago, expiring in two. */
const stored = (title, company, extra = {}) => ({ source: "greenhouse", companyKey: "f1", externalId: String(++n), title, companyName: company, locationName: "San Francisco, CA", jobUrl: "", sourceUpdatedTs: ago(DAY), fetchedAt: ago(DAY), expireAt: new Date(Date.now() + 2 * DAY).toISOString(), el: [], ...extra });
const scoreDoc = (score, extra = {}) => ({ score, scoredAt: ago(DAY), fit: { version: 2, profileStamp: 7, roleFit: "same" }, ...extra });

function world({ listed = [], listedScores = {}, jobs = {}, scoreDocs = {}, apps = [], prefs = {}, user = {} } = {}) {
  const data = {
    "users/A/aggregations/allJobs": { jobs: listed }, "users/A/aggregations/recentJobs": { jobs: [] },
    "users/A/aggregations/feedList": { feeds: FEEDS, archived: ["f9"] },
    "users/U/aggregations/myJobScores": { scores: listedScores },
    "users/U/settings/preferences": { jobTypes: ["software"], autoApplyMinScore: 60, ...prefs },
    "users/U": user, "users/U/resume/profile": {},
  };
  for (const [id, j] of Object.entries(jobs)) data[`users/A/jobs/${id}`] = j;
  return fakeDb(data, { "users/U/applications": apps, "users/U/jobScores": Object.entries(scoreDocs) });
}
const ids = (q) => q.map((j) => j.jobId);

test("a scored job that left the lists is queued from its score and job docs", async () => {
  const db = world({
    listed: [gh("greenhouse|f1|listed", "Backend Engineer", "Acme")],
    listedScores: { "greenhouse|f1|listed": { score: 70, k: "2:7" } },
    jobs: {
      "greenhouse|f1|otter": stored("Senior Software Engineer", "Otter.ai"),
      "greenhouse|f1|nice": stored("Software Engineer II", "NICE", { firstSeenAt: ago(2 * DAY) }),
      "greenhouse|f1|listed": stored("Backend Engineer", "Acme"),
    },
    scoreDocs: {
      "greenhouse|f1|otter": scoreDoc(96), "greenhouse|f1|nice": scoreDoc(98),
      "greenhouse|f1|listed": scoreDoc(70), // on the lists: no second read
      "greenhouse|f1|weak": scoreDoc(59), // below the minimum: not even scanned
    },
  });
  const q = await buildQueue(db, "U", { adminUid: "A" });
  // Best score first; the two from outside the lists are marked.
  assert.deepEqual(ids(q), ["greenhouse|f1|nice", "greenhouse|f1|otter", "greenhouse|f1|listed"]);
  assert.deepEqual(q.map((j) => !!j.backlog), [true, true, false]);
  assert.equal(q[0].score, 98);
  assert.match(q[0].applyUrl, /^https:\/\/job-boards\.greenhouse\.io\/embed\/job_app\?for=acme&token=\d+$/);
  // When it came out: first seen, when that is before the board's date.
  assert.ok(Math.abs(q[0].postedAt - (Date.now() - 2 * DAY)) < 5000);
  assert.deepEqual(q.stats.backlog, { scanned: 3, fetched: 2, open: 2, queued: 2, cached: false });
  // Reads: the 3 score docs at 60+, and the 2 job docs off the lists.
  assert.equal(db.reads.query["users/U/jobScores"], 3);
  assert.equal(db.reads.getAll, 2);
});

test("old, unsupported, unrelated, hidden, applied and out-of-area jobs are not brought back", async () => {
  const db = world({
    prefs: { excludedCompanies: ["Hidden Co"] }, user: { requiresSponsorship: "Yes" },
    jobs: {
      "greenhouse|f1|good": stored("Software Engineer", "Good"),
      "greenhouse|f1|rescored": stored("Software Engineer", "Rescored"),
      // JobWatch's copy is past its 3 days and not removed yet: still a posting of this week.
      "greenhouse|f1|kept": stored("Software Engineer", "Kept", { sourceUpdatedTs: ago(3.5 * DAY), fetchedAt: ago(3.5 * DAY), expireAt: ago(HOUR) }),
      "greenhouse|f1|retained": stored("Software Engineer", "Retained", { sourceUpdatedTs: ago(9 * DAY), fetchedAt: ago(9 * DAY) }), // kept by the weekly harvest
      "greenhouse|f1|hidden": stored("Software Engineer", "Hidden Co"),
      "greenhouse|f1|abroad": stored("Software Engineer", "Abroad", { locationName: "Sofia, Bulgaria" }),
      "greenhouse|f9|archived": stored("Software Engineer", "Archived", { companyKey: "f9" }),
      "greenhouse|f1|visa": stored("Software Engineer", "Visa", { el: ["citizenship"] }),
      "greenhouse|f1|role": stored("Staff Engineer (Remote)", "Dup"),
      "greenhouse|f1|sales": stored("Account Executive", "Sales"),
      "greenhouse|f1|applied": stored("Software Engineer", "Applied"),
      "smartrecruiters|f1|other": stored("Software Engineer", "SmartRecruiters Board", { source: "smartrecruiters" }),
    },
    scoreDocs: {
      "greenhouse|f1|good": scoreDoc(80),
      "greenhouse|f1|gone": scoreDoc(99), // its job doc expired
      "greenhouse|f1|kept": scoreDoc(70), "greenhouse|f1|retained": scoreDoc(94),
      // Scored last week, edited by the company this week: the posting's date decides (Axon, Twilio, Dec 2-3).
      "greenhouse|f1|rescored": scoreDoc(65, { scoredAt: ago(6 * DAY) }),
      "greenhouse|f1|hidden": scoreDoc(92), "greenhouse|f1|abroad": scoreDoc(91), "greenhouse|f9|archived": scoreDoc(90),
      "greenhouse|f1|visa": scoreDoc(89), // asks for citizenship; the person needs sponsorship
      "greenhouse|f1|role": scoreDoc(88), // the same title was sent under another posting: still applied to
      // Scored for another set of job types and never by the AI since: not related.
      "greenhouse|f1|sales": scoreDoc(87, { fit: { version: 2, roleFit: "different" } }),
      "greenhouse|f1|applied": scoreDoc(86), // applied to by id: no read
      "smartrecruiters|f1|other": scoreDoc(85), // not a board auto-apply takes: no read
    },
    apps: [
      ["greenhouse|acme|1", { status: "submitted", jobId: "greenhouse|f1|applied", formKey: "greenhouse|acme|1", companyName: "Applied", jobTitle: "Software Engineer", submittedAt: ago(DAY) }],
      ["greenhouse|acme|2", { status: "submitted", formKey: "greenhouse|acme|2", companyName: "Dup", jobTitle: "Staff Engineer", submittedAt: ago(40 * DAY) }],
    ],
  });
  const why = {};
  const q = await buildQueue(db, "U", { adminUid: "A", locationOk: (name) => !/Bulgaria/.test(name), onSkip: (id, w) => { why[id] = w; } });
  // "role" (Staff Engineer at Dup, sent under another posting) is applied to again since 2026-12-27.
  assert.deepEqual(ids(q), ["greenhouse|f1|role", "greenhouse|f1|good", "greenhouse|f1|kept", "greenhouse|f1|rescored"]);
  assert.deepEqual(why, {
    "greenhouse|f1|hidden": "hidden company", "greenhouse|f1|abroad": "location", "greenhouse|f9|archived": "archived feed",
    "greenhouse|f1|visa": "not related",
  });
  // 13 scores at 60+ scanned; job docs read: all but sales, applied and other.
  assert.equal(db.reads.query["users/U/jobScores"], 13);
  assert.equal(db.reads.getAll, 10);
});

test("the scan is held for ten minutes in a warm instance; applications are still read every call", async () => {
  const apps = [];
  const db = world({
    jobs: { "greenhouse|f1|a": stored("Software Engineer", "A"), "greenhouse|f1|b": stored("Data Engineer", "B") },
    scoreDocs: { "greenhouse|f1|a": scoreDoc(90), "greenhouse|f1|b": scoreDoc(80) },
    apps,
  });
  assert.deepEqual(ids(await buildQueue(db, "U", { adminUid: "A" })), ["greenhouse|f1|a", "greenhouse|f1|b"]);
  const before = { scores: db.reads.query["users/U/jobScores"], jobs: db.reads.getAll };
  // The first is submitted; the next call reads no score or job doc and no longer offers it.
  apps.push(["greenhouse|acme|9", { status: "submitted", jobId: "greenhouse|f1|a", companyName: "A", jobTitle: "Software Engineer", submittedAt: ago(1000) }]);
  const q2 = await buildQueue(db, "U", { adminUid: "A" });
  assert.deepEqual(ids(q2), ["greenhouse|f1|b"]);
  assert.equal(q2.stats.backlog.cached, true);
  assert.deepEqual({ scores: db.reads.query["users/U/jobScores"], jobs: db.reads.getAll }, before);
  // Without the hold (backlogCacheMs: 0) the scan runs again, skipping the applied job's doc.
  await buildQueue(db, "U", { adminUid: "A", backlogCacheMs: 0 });
  assert.equal(db.reads.query["users/U/jobScores"], before.scores + 2);
  assert.equal(db.reads.getAll, before.jobs + 1);
});

test("the job docs read by one scan are bounded, the best scores first", async () => {
  const jobs = {}, scoreDocs = {};
  for (let i = 0; i < BACKLOG_MAX + 50; i++) { jobs[`greenhouse|f1|j${i}`] = stored(`Software Engineer ${i}`, `Co ${i}`); scoreDocs[`greenhouse|f1|j${i}`] = scoreDoc(60 + (i % 40)); }
  const db = world({ jobs, scoreDocs });
  const q = await buildQueue(db, "U", { adminUid: "A" });
  assert.equal(db.reads.getAll, BACKLOG_MAX);
  assert.equal(q.length, BACKLOG_MAX);
  assert.equal(q[0].score, 99);
  assert.ok(db.reads.getAllCalls <= Math.ceil(BACKLOG_MAX / 300));
});

test("order: a priority retry, then jobs first seen in the last two hours, then the best match, then the newest", async () => {
  const listed = [
    gh("d1-70", "Engineer One", "One", { sourceUpdatedTs: ago(5 * HOUR) }),
    gh("d0-95", "Engineer Two", "Two", { sourceUpdatedTs: ago(30 * HOUR) }), // yesterday's best match
    gh("d1-70-newer", "Engineer Three", "Three", { sourceUpdatedTs: ago(3 * HOUR) }),
    gh("fresh-61", "Engineer Four", "Four", { sourceUpdatedTs: ago(600000), firstSeenAt: ago(600000) }),
  ];
  const listedScores = { "d1-70": { score: 70 }, "d0-95": { score: 95 }, "d1-70-newer": { score: 70 }, "fresh-61": { score: 61 } };
  const db = world({
    listed, listedScores,
    jobs: { "greenhouse|f1|late-99": stored("Engineer Five", "Five", { sourceUpdatedTs: ago(2 * DAY) }) },
    scoreDocs: { "greenhouse|f1|late-99": scoreDoc(99) },
    apps: [["greenhouse|acme|77", { status: "needs_attention", formKey: "greenhouse|acme|77", companyName: "Six", jobTitle: "Engineer Six", source: "greenhouse", retryRequested: "2026-12-05T01:00:00Z", retryPriority: true, retryApplyUrl: "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=77", retryScore: 65, lastStartedAt: ago(DAY) }]],
  });
  const q = await buildQueue(db, "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["retry|greenhouse|acme|77", "fresh-61", "greenhouse|f1|late-99", "d0-95", "d1-70-newer", "d1-70"]);
  assert.equal(q[0].priority, true);
});

// ── The company cap ──────────────────────────────────────────────────────────
const sub = (i, company, when, title = `Role ${i}`) => [`greenhouse|acme|s${i}`, { status: "submitted", formKey: `greenhouse|acme|s${i}`, companyName: company, jobTitle: title, submittedAt: when }];
function capWorld({ apps = [], prefs = {}, extra = [] } = {}) {
  const listed = [
    gh("db-70", "Backend Engineer", "Databricks"), gh("db-90", "Platform Engineer", "Databricks"), gh("db-80", "Data Engineer", "Databricks (US)"),
    gh("db-60", "Infra Engineer", "databricks"), gh("db-85", "ML Engineer", "Databricks"),
    gh("wm-75", "Software Engineer", "Waymo"), ...extra,
  ];
  const listedScores = Object.fromEntries(listed.map((j) => [j.id, { score: Number(j.id.split("-")[1]) }]));
  return world({ listed, listedScores, apps, prefs });
}

test("company cap: none by default (2026-12-08)", async () => {
  const q = await buildQueue(capWorld({ apps: [sub(1, "Databricks", ago(2 * DAY)), sub(2, "Databricks", ago(3 * DAY)), sub(3, "Databricks", ago(4 * DAY))] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["db-90", "db-85", "db-80", "wm-75", "db-70", "db-60"]);
  assert.equal(q.stats.capped.removed, 0);
});

test("company cap: with autoApplyPerCompany 3, three applications to one company in 30 days, the best matches kept", async () => {
  const q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 3 } }), "U", { adminUid: "A" });
  // Databricks has five matches and none sent: its three best. Names are compared normalized.
  assert.deepEqual(ids(q), ["db-90", "db-85", "db-80", "wm-75"]);
  assert.deepEqual(q.stats.capped, { limit: 3, removed: 2, companies: { Databricks: 2 } });
});

test("company cap: what was sent in the window counts; older applications do not", async () => {
  // Two sent this month and one 40 days ago: room for one more.
  let q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 3 }, apps: [sub(1, "Databricks", ago(2 * DAY)), sub(2, "DATABRICKS (EMEA)", ago(20 * DAY)), sub(3, "Databricks", ago(40 * DAY))] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["db-90", "wm-75"]);
  // Three sent this month: none.
  q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 3 }, apps: [sub(1, "Databricks", ago(2 * DAY)), sub(2, "Databricks", ago(20 * DAY)), sub(3, "Databricks", ago(29 * DAY))] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["wm-75"]);
  assert.equal(q.stats.capped.companies.Databricks, 5);
  // A form filled and waiting at Review holds a place like a sent one.
  q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 3 }, apps: [sub(1, "Databricks", ago(2 * DAY)), sub(2, "Databricks", ago(3 * DAY)), ["greenhouse|acme|r1", { status: "ready", formKey: "greenhouse|acme|r1", companyName: "Databricks", jobTitle: "Role R", lastStartedAt: ago(DAY) }]] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["wm-75"]);
});

test("company cap: autoApplyPerCompany sets it, 0 turns it off, autoApplyNoCapCompanies are never capped", async () => {
  let q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 1 } }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["db-90", "wm-75"]);
  q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 0 } }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["db-90", "db-85", "db-80", "wm-75", "db-70", "db-60"]);
  assert.equal(q.stats.capped.removed, 0);
  // By name as typed, like the hidden companies: "Databricks" covers "Databricks (US)" and "databricks".
  q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 1, autoApplyNoCapCompanies: ["Databricks"] }, extra: [gh("wm-65", "Data Engineer", "Waymo")] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["db-90", "db-85", "db-80", "wm-75", "db-70", "db-60"]);
  assert.deepEqual(q.stats.capped.companies, { Waymo: 1 });
});

test("company cap: a retry of an application already started is never blocked, and holds one of the places", async () => {
  const retry = (i, status) => [`greenhouse|acme|t${i}`, { status, formKey: `greenhouse|acme|t${i}`, companyName: "Databricks", jobTitle: `Retried Role ${i}`, source: "greenhouse", retryRequested: "2026-12-05T01:00:00Z", retryPriority: true, retryApplyUrl: `https://job-boards.greenhouse.io/embed/job_app?for=acme&token=9${i}`, retryScore: 70 + i, lastStartedAt: ago(DAY) }];
  // Three sent this month: the cap is reached, the two retries still go.
  let q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 3 }, apps: [sub(1, "Databricks", ago(DAY)), sub(2, "Databricks", ago(DAY)), sub(3, "Databricks", ago(DAY)), retry(1, "needs_attention"), retry(2, "error")] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["retry|greenhouse|acme|t2", "retry|greenhouse|acme|t1", "wm-75"]);
  // None sent: the two retries (one waiting on the person, one that crashed) take two places, one new job gets the third.
  q = await buildQueue(capWorld({ prefs: { autoApplyPerCompany: 3 }, apps: [retry(1, "needs_attention"), retry(2, "error")] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["retry|greenhouse|acme|t2", "retry|greenhouse|acme|t1", "db-90", "wm-75"]);
});

test("company cap applies to jobs from outside the lists too; two copies of one title are two jobs", async () => {
  const db = world({
    listed: [gh("l-70", "Backend Engineer", "Affirm", { locationName: "New York, NY" }), gh("l-70b", "Backend Engineer", "Affirm", { locationName: "Remote - US" })],
    listedScores: { "l-70": { score: 70 }, "l-70b": { score: 70 } },
    jobs: { "greenhouse|f1|x90": stored("Staff Engineer", "Affirm"), "greenhouse|f1|x80": stored("Data Engineer", "Affirm"), "greenhouse|f1|x65": stored("QA Engineer", "Affirm") },
    scoreDocs: { "greenhouse|f1|x90": scoreDoc(90), "greenhouse|f1|x80": scoreDoc(80), "greenhouse|f1|x65": scoreDoc(65) },
    prefs: { autoApplyPerCompany: 3 },
  });
  const q = await buildQueue(db, "U", { adminUid: "A" });
  // The two copies of Backend Engineer are two jobs (2026-12-27), so the three places go to 90, 80 and one 70.
  assert.deepEqual(ids(q), ["greenhouse|f1|x90", "greenhouse|f1|x80", "l-70"]);
  assert.deepEqual(q.stats.capped.companies, { Affirm: 2 });
});

test("companyKeyOf reads a name as the role key does", () => {
  assert.equal(companyKeyOf("Databricks (US)"), "databricks");
  assert.equal(companyKeyOf("  Otter.ai "), "otter ai");
  assert.equal(companyKeyOf(""), "");
});
