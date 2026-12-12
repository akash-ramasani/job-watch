// The auto-apply list, 2026-12-12: settings/preferences.autoApplyOnlyCompanies (the Profile page's "Companies to
// auto-apply to"). With a name on it, unattended auto-apply takes only those companies' jobs: the queue leaves the
// rest out, and the sweep does not send a stopped application at another company round again. An empty list changes
// nothing. The skip list wins when a company is on both, and a retry the person asked for themselves still goes.
const test = require("node:test");
const assert = require("node:assert/strict");
const { companyOnly } = require("../lib/companyExclude.cjs");
const { buildQueue } = require("../lib/apply/autoApply.cjs");

const HOUR = 3600 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

test("an empty list takes every company; a list takes its own, by name as typed", () => {
  for (const empty of [undefined, null, [], [""], ["Inc."], "CVS"]) {
    const ok = companyOnly(empty);
    assert.equal(ok.limited, false, JSON.stringify(empty));
    assert.equal(ok("CVS Health"), true);
    assert.equal(ok(""), true);
  }
  const ok = companyOnly(["CVS", "U.S. Bank"]);
  assert.equal(ok.limited, true);
  for (const c of ["CVS Health", "cvs", "US Bank", "U.S. Bank National Association"]) assert.equal(ok(c), true, c);
  for (const c of ["Costco", "Health CVS", "U.S. Bancorp", ""]) assert.equal(ok(c), false, c);
});

/** A Firestore double: docs in `data` by path, collections in `coll` by path ([[id, data]]). */
function fakeDb(data, coll) {
  const query = (rows) => ({
    where: (field, op, v) => query(rows.filter(([, d]) => (op === ">=" ? typeof d[field] === "number" && d[field] >= v : d[field] === v))),
    select: () => query(rows), orderBy: () => query(rows), limit: (n) => query(rows.slice(0, n)),
    get: async () => ({ docs: rows.map(([id, d]) => ({ id, data: () => d })) }),
  });
  const ref = (path) => ({
    path, id: path.split("/").pop(),
    ...(coll[path] ? query(coll[path]) : { get: async () => ({ id: path.split("/").pop(), exists: path in data, data: () => data[path] }) }),
    collection: (c) => ref(`${path}/${c}`),
    doc: (d) => ref(`${path}/${d}`),
  });
  return { collection: (c) => ref(c), getAll: async (...refs) => refs.filter((r) => r.path).map((r) => ({ id: r.id, exists: r.path in data, data: () => data[r.path] })) };
}

let n = 5000;
const gh = (id, title, company) => ({ id, source: "greenhouse", companyKey: "f1", externalId: String(++n), title, companyName: company, locationName: "San Francisco, CA", jobUrl: "", sourceUpdatedTs: ago(5 * HOUR), fam: ["software"] });
function world({ prefs = {}, apps = [] } = {}) {
  const listed = [gh("j-acme", "Backend Engineer", "Acme"), gh("j-acme-inc", "Data Engineer", "Acme Robotics, Inc."), gh("j-other", "Platform Engineer", "Other Co"), gh("j-low", "Software Engineer", "Acme")];
  return fakeDb({
    "users/A/aggregations/allJobs": { jobs: listed }, "users/A/aggregations/recentJobs": { jobs: [] },
    "users/A/aggregations/feedList": { feeds: { f1: { url: "https://boards-api.greenhouse.io/v1/boards/acme/jobs" } }, archived: [] },
    "users/U/aggregations/myJobScores": { scores: { "j-acme": { score: 80 }, "j-acme-inc": { score: 70 }, "j-other": { score: 95 }, "j-low": { score: 20 } } },
    "users/U/settings/preferences": { jobTypes: ["software"], autoApplyMinScore: 60, ...prefs },
    "users/U": {}, "users/U/resume/profile": {},
  }, { "users/U/applications": apps, "users/U/jobScores": [] });
}
const ids = (q) => q.map((j) => j.jobId);

test("queue: with names on the list, only those companies' matching jobs", async () => {
  // No list: every matching company, best match first.
  const all = await buildQueue(world(), "U", { adminUid: "A" });
  assert.deepEqual(ids(all), ["j-other", "j-acme", "j-acme-inc"]);
  assert.equal(all.stats.onlyCompanies, false);

  const why = {};
  const q = await buildQueue(world({ prefs: { autoApplyOnlyCompanies: ["Acme"] } }), "U", { adminUid: "A", onSkip: (id, w) => { why[id] = w; } });
  // "Acme" covers "Acme Robotics, Inc."; the list is one more check, so Acme's weak match still waits.
  assert.deepEqual(ids(q), ["j-acme", "j-acme-inc"]);
  assert.equal(q.stats.onlyCompanies, true);
  assert.equal(why["j-other"], "not on the auto-apply list");
  assert.equal(why["j-low"], "below the minimum score");
});

test("queue: the skip list wins over the auto-apply list", async () => {
  const q = await buildQueue(world({ prefs: { autoApplyOnlyCompanies: ["Acme", "Other Co"], excludedCompanies: ["Other Co"] } }), "U", { adminUid: "A" });
  assert.deepEqual(ids(q), ["j-acme", "j-acme-inc"]);
});

test("queue: a retry at a company off the list goes only when the person asked for it", async () => {
  const stopped = (company, extra = {}) => ({ status: "needs_attention", formKey: `greenhouse|${company.toLowerCase()}|9`, source: "greenhouse", companyName: company, jobTitle: "Staff Engineer", lastStartedAt: ago(30 * HOUR), retryRequested: ago(HOUR), retryPriority: true, retryApplyUrl: `https://job-boards.greenhouse.io/embed/job_app?for=${company.toLowerCase()}&token=9`, ...extra });
  const prefs = { autoApplyOnlyCompanies: ["Acme"] };
  // Marked by the sweep before the list was written: stays out.
  const swept = await buildQueue(world({ prefs, apps: [["greenhouse|zed|9", stopped("Zed")]] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(swept), ["j-acme", "j-acme-inc"]);
  // The person pressed Retry on the Applications page: first in the queue.
  const asked = await buildQueue(world({ prefs, apps: [["greenhouse|zed|9", stopped("Zed", { retryBy: "person" })]] }), "U", { adminUid: "A" });
  assert.deepEqual(ids(asked), ["retry|greenhouse|zed|9", "j-acme", "j-acme-inc"]);
  // A listed company's retry goes as before, whoever marked it.
  const listed = await buildQueue(world({ prefs, apps: [["greenhouse|acmelabs|9", stopped("Acme Labs")]] }), "U", { adminUid: "A" });
  assert.equal(ids(listed)[0], "retry|greenhouse|acmelabs|9");
});

test("sweep: a stopped application at a company off the list is left for the person, not retried or dismissed", async () => {
  const { sweepApplications } = require("../lib/apply/sweep.cjs");
  const now = Date.parse("2026-12-12T12:00:00Z");
  const at = (h) => new Date(now - h * HOUR).toISOString();
  const rec = (org, company) => ({ status: "needs_attention", formKey: `greenhouse|${org}|77`, source: "greenhouse", jobId: `job-${org}`, companyName: company, jobTitle: "Software Engineer", filledAt: at(5), lastStartedAt: at(6), startedAt: at(6), updatedAt: at(5) });
  const apps = { "greenhouse|acme|77": rec("acme", "Acme"), "greenhouse|other|77": rec("other", "Other Co") };
  const docs = {
    "users/U": {}, "users/U/resume/profile": {},
    "users/A/jobs/job-acme": { title: "Software Engineer" }, "users/A/jobs/job-other": { title: "Software Engineer" },
    "users/U/jobScores/job-acme": { score: 80 }, "users/U/jobScores/job-other": { score: 90 },
  };
  const run = async (prefs) => {
    const writes = {};
    const ref = (path) => ({
      path, id: path.split("/").pop(),
      get: async () => (path === "users/U/applications"
        ? { docs: Object.entries(apps).map(([id, d]) => ({ id, ref: ref(`${path}/${id}`), data: () => d })) }
        : path === "users/U/settings/preferences" ? { exists: true, data: () => prefs }
          : path.endsWith("/applicationIndex") ? { empty: true, docs: [] }
            : { id: path.split("/").pop(), exists: path in docs, data: () => docs[path] }),
      collection: (c) => ref(`${path}/${c}`),
      doc: (d) => ref(`${path}/${d}`),
    });
    const db = { collection: (c) => ref(c), batch: () => ({ update: (r, patch) => { writes[r.id] = patch; }, commit: async () => {} }) };
    const fetch = async () => ({ ok: true, status: 200, json: async () => ({ title: "Software Engineer", content: "<p>Build services in Go.</p>", questions: [] }) });
    const r = await sweepApplications({ db, uid: "U", adminUid: "A", now, fetch });
    return { r, writes };
  };

  // No list: both go round again.
  const open = await run({});
  assert.equal(open.r.outcomes.retry, 2);
  assert.equal(open.r.outcomes.offList, 0);

  const kept = await run({ autoApplyOnlyCompanies: ["Acme"] });
  assert.equal(kept.r.outcomes.retry, 1);
  assert.equal(kept.r.outcomes.offList, 1);
  assert.ok(kept.writes["greenhouse|acme|77"].retryRequested);
  assert.equal(kept.writes["greenhouse|other|77"], undefined);
});
