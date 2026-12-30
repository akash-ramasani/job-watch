// 2026-12-09: Verkada edited all 349 Greenhouse postings in one second; each looked new and five roles open 20 to
// 1,125 days were applied to. The owner's choice (A): a posting first published over 30 days ago is skipped, and only
// a newly published posting counts as fresh. Since 2026-12-30 an old posting scoring 60 or more is applied to (owner:
// "change it score above 60"); only one under 60 is skipped for its age.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildQueue } = require("../lib/apply/autoApply.cjs");

test("queue: an old posting the company edited is skipped under 60 and applied to at 60 or more; a recent one edited is not fresh", async () => {
  const docs = (rows) => ({ docs: rows.map(([id, data]) => ({ id, data: () => data })), exists: true });
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const day = 24 * 60;
  const gh = (id, ext, title, ts, pub) => ({ id, source: "greenhouse", companyKey: "f1", externalId: ext, title, companyName: "Verkada", jobUrl: "", sourceUpdatedTs: ts, firstSeenAt: ago(5), ...(pub ? { pub } : {}), fam: ["software"] });
  const jobs = [
    gh("old", "1", "Senior Backend Engineer - Alerts and Operations", ago(10), ago(1125 * day)), // edited tonight, open since 2023
    gh("recent", "2", "Senior iOS Engineer", ago(10), ago(20 * day)), // edited tonight, published 20 days ago
    gh("new", "3", "Platform Engineer", ago(10)), // really new
    gh("oldLow", "4", "Backend Engineer", ago(10), ago(300 * day)), // edited tonight, open 300 days, scores 59
    gh("oldAt60", "5", "Infrastructure Engineer", ago(10), ago(300 * day)), // the same, scores 60
  ];
  const data = {
    "users/A/aggregations/allJobs": { jobs }, "users/A/aggregations/recentJobs": { jobs: [] },
    "users/U/aggregations/myJobScores": { scores: { old: { score: 90 }, recent: { score: 90 }, new: { score: 70 }, oldLow: { score: 59 }, oldAt60: { score: 60 } } },
    "users/U/settings/preferences": { jobTypes: ["software"] }, "users/U": {}, "users/U/resume/profile": {},
  };
  const coll = { "users/A/feeds": [["f1", { url: "https://boards-api.greenhouse.io/v1/boards/verkada/jobs?content=true" }]], "users/U/applications": [] };
  const ref = (path) => ({ get: async () => (coll[path] ? docs(coll[path]) : { exists: path in data, data: () => data[path] }), collection: (c) => ref(`${path}/${c}`), doc: (d) => ref(`${path}/${d}`) });
  const skipped = {};
  const q = await buildQueue({ collection: (c) => ref(c) }, "U", { adminUid: "A", onSkip: (id, why) => { skipped[id] = why; } });
  assert.deepEqual(q.map((j) => j.jobId), ["new", "recent", "old", "oldAt60"]);
  assert.equal(q.find((j) => j.jobId === "new").fresh, true);
  assert.equal(q.find((j) => j.jobId === "recent").fresh, undefined);
  assert.equal(q.find((j) => j.jobId === "old").fresh, undefined, "an old posting never goes ahead as fresh");
  assert.equal(skipped.old, undefined);
  assert.match(skipped.oldLow || "", /first published 300 days ago/);
});

test("lists carry the first publication only when it is a day or more before the listed date", () => {
  const rj = require("../lib/recentJobs.cjs");
  const project = rj.projectJob;
  assert.ok(project, "projection exported");
  const t = (iso) => ({ toMillis: () => Date.parse(iso) });
  assert.ok(project("a", { title: "x", sourceUpdatedTs: t("2026-12-09T00:00:00Z"), firstSourceUpdatedTs: t("2023-11-10T00:00:00Z") }).pub);
  assert.equal(project("b", { title: "x", sourceUpdatedTs: t("2026-12-09T00:00:00Z"), firstSourceUpdatedTs: t("2026-12-08T20:00:00Z") }).pub, undefined);
});
