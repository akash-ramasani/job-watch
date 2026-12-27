// Duplicate check by requisition id, 2026-12-27: Salesforce's "Software Engineer"
// JR373412 (New York, scored 100) was never applied to, skipped as the
// "Software Engineer" JR371805 (San Francisco) submitted on Dec 11. On Workday
// and Oracle the posting id names the opening, so the id decides there (owner:
// "why dont you ID if it is there?"); other boards still go by company + title.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildQueue } = require("../lib/apply/autoApply.cjs");
const { openingKeyOf, openingKeyFor, recordEvent } = require("../lib/apply/ledger.cjs");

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

const FEEDS = { f1: { url: "https://boards-api.greenhouse.io/v1/boards/acme/jobs" }, sf: { url: "https://salesforce.wd12.myworkdayjobs.com/External_Career_Site" } };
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
const wd = (req, title, loc) => ({ id: `workday|sf|${req.toLowerCase()}`, source: "workday", companyKey: "sf", externalId: req, title, companyName: "Salesforce", locationName: loc,
  jobUrl: `https://salesforce.wd12.myworkdayjobs.com/External_Career_Site/job/${loc.replace(/\W+/g, "-")}/${title.replace(/\W+/g, "-")}_${req}`, sourceUpdatedTs: ago(5 * HOUR), fam: ["software"] });
const sent = (req, title, extra = {}) => [`workday|salesforce|${req}`, { status: "submitted", source: "workday", postingId: req, formKey: `workday|salesforce|${req}`, companyName: "Salesforce", jobTitle: title, submittedAt: ago(10 * DAY), ...extra }];

test("opening key: the requisition id on Workday and Oracle, company + title elsewhere", () => {
  assert.equal(openingKeyOf("workday", "Salesforce", "Software Engineer", "JR373412"), "req|workday|salesforce|jr373412");
  assert.equal(openingKeyOf("workday", "Salesforce", "Software Engineer", "JR361091-1"), "req|workday|salesforce|jr361091");
  assert.equal(openingKeyOf("oracle", "Citizens", "Engineer", "50560"), "req|oracle|citizens|50560");
  assert.equal(openingKeyOf("greenhouse", "Acme", "Software Engineer (Remote)", "123"), "role|acme|software engineer");
  assert.equal(openingKeyOf("workday", "Salesforce", "Software Engineer", ""), "role|salesforce|software engineer");
  // A stored record: its source and posting id, else read from its form key.
  assert.equal(openingKeyFor(sent("JR371805", "Software Engineer")[1]), "req|workday|salesforce|jr371805");
  assert.equal(openingKeyFor({ formKey: "workday|salesforce|JR371805", companyName: "Salesforce", jobTitle: "Software Engineer" }), "req|workday|salesforce|jr371805");
  assert.equal(openingKeyFor({ formKey: "greenhouse|acme|9", source: "greenhouse", postingId: "9", companyName: "Acme", jobTitle: "Software Engineer" }), "role|acme|software engineer");
});

test("queue: a Workday job with the same title and a new requisition id is applied to; the same requisition is not", async () => {
  const listed = [
    wd("JR373412", "Software Engineer", "New York - New York"), // new opening, same title as JR371805
    wd("JR371805", "Software Engineer", "California - San Francisco"), // applied to
    wd("JR361091", "Software Engineer SMTS", "Washington - Seattle"), // its "-1" copy was applied to
  ];
  const listedScores = Object.fromEntries(listed.map((j) => [j.id, { score: 100 }]));
  const db = world({ listed, listedScores, apps: [sent("JR371805", "Software Engineer"), sent("JR361091-1", "Software Engineer SMTS")] });
  const why = {};
  const q = await buildQueue(db, "U", { adminUid: "A", onSkip: (id, w) => { why[id] = w; } });
  assert.deepEqual(ids(q), ["workday|sf|jr373412"]);
  assert.equal(why["workday|sf|jr371805"], "applied: form");
  assert.equal(why["workday|sf|jr361091"], "applied: role");
});

test("queue: two Workday requisitions with one title are both queued (no 'same role earlier in the queue')", async () => {
  const listed = [wd("JR1", "Software Engineer", "New York - New York"), wd("JR2", "Software Engineer", "Texas - Austin")];
  const db = world({ listed, listedScores: Object.fromEntries(listed.map((j) => [j.id, { score: 90 }])) });
  const q = await buildQueue(db, "U", { adminUid: "A" });
  assert.deepEqual(ids(q).sort(), ["workday|sf|jr1", "workday|sf|jr2"]);
});

// The apply start's own check (recordEvent), on a tiny in-memory Firestore.
function memDb() {
  const store = new Map();
  const docRef = (path) => ({
    id: path.split("/").pop(), path,
    get: async () => ({ exists: store.has(path), id: path.split("/").pop(), data: () => (store.has(path) ? { ...store.get(path) } : undefined), ref: docRef(path) }),
    set: (data, opts) => { store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...data } : data); },
  });
  const runQuery = (q) => {
    const depth = q.path.split("/").length + 1;
    const docs = [...store.entries()].filter(([k, d]) => k.startsWith(q.path + "/") && k.split("/").length === depth && d[q.f] === q.v)
      .map(([k, d]) => ({ id: k.split("/").pop(), data: () => ({ ...d }), ref: docRef(k), exists: true }));
    return { empty: docs.length === 0, docs };
  };
  const colRef = (path) => ({
    doc: (id) => Object.assign(docRef(`${path}/${id}`), { collection: (sub) => colRef(`${path}/${id}/${sub}`) }),
    where: (f, op, v) => ({ limit: () => ({ _q: { path, f, v }, get: async () => runQuery({ path, f, v }) }) }),
  });
  return {
    collection: (name) => colRef(name),
    runTransaction: async (fn) => fn({ get: async (x) => (x._q ? runQuery(x._q) : x.get()), set: (ref, data, opts) => ref.set(data, opts), update: (ref, data) => ref.set(data, { merge: true }) }),
    _store: store,
  };
}

test("recordEvent: on Workday a new requisition id starts even with a submitted same-title record; a '-1' copy is a duplicate", async () => {
  const db = memDb();
  const [id, rec] = sent("JR371805", "Software Engineer", { roleKey: "role|salesforce|software engineer" });
  db._store.set(`users/u1/applications/${id}`, rec);
  const ev = (req) => ({ event: "start", formKey: `workday|salesforce|${req}`, source: "workday", org: "salesforce", postingId: req, companyName: "Salesforce", jobTitle: "Software Engineer" });
  let r = await recordEvent(db, "u1", ev("JR373412"), new Date());
  assert.equal(r.duplicate, false);
  r = await recordEvent(db, "u1", ev("JR371805-1"), new Date());
  assert.equal(r.duplicate, true);
  assert.equal(r.reason, "same requisition");
  assert.equal(r.docId, id);
  // Greenhouse still goes by company + title.
  db._store.set("users/u1/applications/greenhouse|acme|1", { status: "submitted", formKey: "greenhouse|acme|1", roleKey: "role|acme|software engineer", companyName: "Acme", jobTitle: "Software Engineer", submittedAt: ago(DAY) });
  r = await recordEvent(db, "u1", { event: "start", formKey: "greenhouse|acme|2", source: "greenhouse", org: "acme", postingId: "2", companyName: "Acme", jobTitle: "Software Engineer" }, new Date());
  assert.equal(r.duplicate, true);
  assert.equal(r.reason, "same role");
});
