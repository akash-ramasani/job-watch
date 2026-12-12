// Rippling ATS as a feed and an auto-apply board (2026-12-05): the board's
// public list (one item per job AND location, no dates) becomes one row per
// job; a new feed's first read only remembers what is listed; a job id listed
// later is fetched once (description, creation date) when it is in the US;
// the queue offers it with the application step's URL.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const boards = require("../lib/boards.cjs");
const { ripplingRows, ripplingPageJob, ripplingDay } = boards.__internals;
const { applyUrlFor, feedSlug, ripplingApplyUrl, buildQueue } = require("../lib/apply/autoApply.cjs");
const ledger = require("../lib/apply/ledger.cjs");

const U1 = "3cac8edd-092e-47c0-891d-2b28dbef4efb", U2 = "9d805e1a-130c-4994-99e5-79ade85d6e1a", U3 = "df9cf9ca-a5e1-4d57-857e-03249c0816db", U4 = "4edd1242-98ee-4f94-b100-01ff9c9a8a9a";
const FEED_URL = "https://ats.rippling.com/api/v2/board/bedrock-data/jobs";
const loc = (name, countryCode, workplaceType = "ON_SITE", extra = {}) => ({ name, country: countryCode === "US" ? "United States" : "India", countryCode, state: null, stateCode: null, city: null, workplaceType, ...extra });
const item = (id, name, locations, department = "Engineering") => ({ id, name, url: `https://ats.rippling.com/bedrock-data/jobs/${id}`, department: { name: department }, locations, language: "en-US" });
const LIST = [
  item(U1, "Deployment Engineer (Infrastructure & DevOps)", [loc("San Mateo, CA", "US")]),
  // The same job once per location, as the API lists it.
  item(U2, "Engineer, Backend ", [loc("Hyderabad, India", "IN")]),
  item(U2, "Engineer, Backend ", [loc("Remote (United States)", "US", "REMOTE")]),
  item(U3, "Design Engineer HVCB", [loc("Hyderabad, India", "IN")]),
];
const detailOf = (id, createdOn) => ({
  uuid: id, name: "x", createdOn, companyName: "Bedrock Data", workLocations: ["San Mateo, CA"],
  description: { company: "<meta><p><b>About Bedrock Data</b></p><p>We map data.</p>", role: "<p><strong>About The Role</strong></p><ul><li>Run Kubernetes &amp; Terraform</li></ul>" },
  employmentType: { label: "SALARIED_FT", id: "Salaried, full-time" },
  payRangeDetails: [{ location: "US", currency: "USD", frequency: "YEAR", rangeStart: 185000, rangeEnd: 240000, isRemote: false }],
});

test("rippling feed: a board, job or apply link, the list URL or the board's name all name the board", () => {
  for (const u of [
    FEED_URL, "bedrock-data", "https://ats.rippling.com/bedrock-data/jobs", "ats.rippling.com/bedrock-data",
    `https://ats.rippling.com/bedrock-data/jobs/${U1}`, `https://ats.rippling.com/en-GB/bedrock-data/jobs/${U1}/apply?step=application`,
    "https://api.rippling.com/platform/api/ats/v1/board/bedrock-data/jobs",
  ]) {
    const p = boards.parse("rippling", u);
    assert.equal(p?.slug, "bedrock-data", u);
    assert.equal(p.listUrl, FEED_URL);
    assert.equal(boards.parse("rippling", p.listUrl).listUrl, FEED_URL, "the feed URL parses back to itself");
  }
  for (const u of ["", "https://www.rippling.com/careers", "https://ats.rippling.com/", "https://ats.rippling.com/api/v2/health", "https://jobs.lever.co/acme", "not a board"]) assert.equal(boards.parse("rippling", u), null, u);
  assert.equal(boards.detect(`https://ats.rippling.com/ayr-careers/jobs/${U3}`)?.source, "rippling");
  // A bare word is a board's name only when Rippling was asked for: no other platform takes it, and detect() never guesses.
  assert.equal(boards.detect("bedrock-data"), null);
  assert.equal(boards.parse("taleo", "bedrock-data"), null);
  assert.ok(boards.has("rippling"));
});

test("rippling feed: the list becomes one row per job, with every location and no date", () => {
  const rows = ripplingRows(LIST);
  assert.deepEqual(rows.map((r) => r.id), [U1, U2, U3]);
  assert.deepEqual(rows.map((r) => r.looksUS), [true, true, false]);
  assert.ok(rows.every((r) => r.ageDays === null), "no date in the list: the seed run only remembers these");
  assert.deepEqual(rows[1].raw.locations.map((l) => l.countryCode), ["IN", "US"]);
  assert.deepEqual(ripplingRows([{ name: "no id" }, null, item(U4.toUpperCase(), "X", [])]).map((r) => [r.id, r.looksUS]), [[U4, true]]);
  assert.deepEqual(ripplingRows(null), []);
});

test("rippling feed: a job as the sync stores it (id, US places, date, description)", () => {
  const I = require("../index.js").__internals;
  const admin = require("firebase-admin");
  const now = admin.firestore.Timestamp.fromDate(new Date("2026-12-05T18:00:00Z"));
  const parsed = boards.parse("rippling", FEED_URL);
  const norm = (row, detail) => I.normalizeJobMinimal({ id: row.id, list: row.raw, detail, parsed }, { source: "rippling", companyName: "Bedrock Data", companyKey: "FeedAbc123", now, url: FEED_URL });
  const [r1, r2, r3] = ripplingRows(LIST);

  const j1 = norm(r1, detailOf(U1, "2026-12-04T11:54:14.185000-08:00"));
  // "<source>|<feedId>|<externalId>_<hash>", lower-cased, like every other board's (makeJobDocId).
  assert.match(j1.jobDocId, new RegExp(`^rippling\\|feedabc123\\|${U1}_[0-9a-f]{8}$`));
  assert.equal(j1.jobDocId, I.normalizeJobMinimal({ id: r1.id, list: r1.raw, detail: null, parsed }, { source: "rippling", companyName: "x", companyKey: "FeedAbc123", now, url: FEED_URL }).jobDocId, "the id does not depend on the detail");
  assert.equal(require("../lib/syncPipeline.cjs").signalBoard(j1.jobDocId), "rippling");
  assert.equal(j1.source, "rippling");
  assert.equal(j1.externalId, U1);
  assert.equal(j1.jobUrl, `https://ats.rippling.com/bedrock-data/jobs/${U1}`);
  assert.equal(j1.title, "Deployment Engineer (Infrastructure & DevOps)");
  assert.equal(j1.locationName, "San Mateo, CA");
  assert.equal(j1.workplaceType, "on-site");
  assert.equal(j1.sourceUpdatedIso, "2026-12-04T19:54:14.185Z");
  assert.deepEqual(j1.meta, { Department: "Engineering", "Employment Type": "Salaried, full-time", Pay: "185000–240000 USD per year" });
  assert.match(j1.fullDescription, /^About The Role[\s\S]*Kubernetes & Terraform[\s\S]*About Bedrock Data/);
  assert.ok(I.jobMatchesLocationFilter(j1));

  // US and India: shown by its US place, remote.
  const j2 = norm(r2, null);
  assert.equal(j2.title, "Engineer, Backend");
  assert.equal(j2.locationName, "Remote (United States)");
  assert.equal(j2.isRemote, true);
  assert.equal(j2.workplaceType, "remote");
  assert.equal(j2.fullDescription, null, "no detail: scoring fetches the description later");
  assert.equal(j2.sourceUpdatedTs.toMillis(), now.toMillis(), "no date known: when it was first seen");
  assert.ok(I.jobMatchesLocationFilter(j2));

  const j3 = norm(r3, null);
  assert.equal(j3.locationName, "Hyderabad, India");
  assert.equal(I.jobMatchesLocationFilter(j3), false);

  // Created months before it was listed: dated by when it was first seen, the creation day kept.
  const late = norm(r1, { ...detailOf(U1, "2026-04-21T11:54:14.185000-07:00"), listedLate: true });
  assert.equal(late.sourceUpdatedTs.toMillis(), now.toMillis());
  assert.equal(late.meta.Created, "2026-04-21");
  assert.equal(ripplingDay("2026-04-21T23:54:14.185000-07:00"), "2026-04-22");
  assert.equal(ripplingDay("soon"), null);
});

test("rippling feed: the posting a job page embeds", () => {
  const page = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { apiData: { jobPost: detailOf(U1, "2026-12-04T00:00:00Z") } } } })}</script></html>`;
  assert.equal(ripplingPageJob(page).uuid, U1);
  assert.equal(ripplingPageJob("<html></html>"), null);
  assert.equal(ripplingPageJob('<script id="__NEXT_DATA__">{broken</script>'), null);
});

// The real fetchBoardNewJobs over a stand-in for the feed's state document and for Rippling.
test("rippling feed: the first read is a seed; later only a new US id is fetched", async () => {
  const I = require("../index.js").__internals;
  const admin = require("firebase-admin");
  const db = admin.firestore();
  const realCollection = db.collection, realFetch = global.fetch;
  let state = null;
  const calls = [];
  let list = LIST;
  db.collection = () => ({ doc: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ exists: !!state, data: () => state }) }) }) }) });
  const now = admin.firestore.Timestamp.now();
  const created = new Date(now.toMillis() - 3600 * 1000).toISOString();
  global.fetch = async (url) => {
    calls.push(String(url));
    const json = (body, status = 200) => ({ ok: status < 400, status, statusText: "", json: async () => body, text: async () => JSON.stringify(body) });
    if (String(url).startsWith(`${FEED_URL}?`)) return json({ items: list, page: 0, pageSize: 1000, totalItems: list.length, totalPages: 1 });
    const m = String(url).match(/^https:\/\/api\.rippling\.com\/platform\/api\/ats\/v1\/board\/bedrock-data\/jobs\/([0-9a-f-]{36})$/);
    if (m) return json(detailOf(m[1], created));
    return json({}, 404);
  };
  try {
    const run = async () => {
      const deferSeen = [];
      const jobs = await I.fetchBoardNewJobs("rippling", { userId: "u", feedId: "f", url: FEED_URL, now, runBudget: { remaining: 150 }, deferSeen });
      return { jobs, mark: deferSeen[0] || null };
    };
    // A new feed: everything listed is remembered, nothing is fetched or returned.
    const seed = await run();
    assert.deepEqual(seed.jobs, []);
    assert.equal(seed.mark.isFirstRun, true);
    assert.deepEqual(Object.keys(seed.mark.newlySeen).sort(), [U1, U2, U3].sort());
    assert.deepEqual(calls, [`${FEED_URL}?page=0&pageSize=1000`], "the list only: no posting is fetched on a seed run");

    // Nothing new: one list request, nothing to store.
    state = { seenIds: seed.mark.newlySeen };
    calls.length = 0;
    const idle = await run();
    assert.deepEqual(idle.jobs, []);
    assert.equal(idle.mark, null);
    assert.equal(calls.length, 1);

    // Two new ids: the US one is fetched and returned, the Indian one only remembered.
    const U5 = "11111111-2222-4333-8444-555555555555", U6 = "66666666-7777-4888-8999-aaaaaaaaaaaa";
    list = [...LIST, item(U5, "Software Engineer, Platform", [loc("New York, NY", "US", "HYBRID")]), item(U6, "Software Engineer, Platform", [loc("Bengaluru, India", "IN")])];
    calls.length = 0;
    const next = await run();
    assert.deepEqual(next.jobs.map((j) => j.id), [U5]);
    assert.equal(next.mark.isFirstRun, false);
    assert.deepEqual(Object.keys(next.mark.newlySeen).sort(), [U5, U6].sort());
    assert.deepEqual(next.mark.keptIds, [U5]);
    assert.deepEqual(calls.filter((u) => u.includes("api.rippling.com")), [`https://api.rippling.com/platform/api/ats/v1/board/bedrock-data/jobs/${U5}`]);
    const job = I.normalizeJobMinimal(next.jobs[0], { source: "rippling", companyName: "Bedrock Data", companyKey: "f", now, url: FEED_URL });
    assert.ok(job.jobDocId.startsWith(`rippling|f|${U5}`));
    assert.equal(job.workplaceType, "hybrid");
    assert.equal(job.sourceUpdatedIso, created);
    assert.ok(job.fullDescription.length > 20);

    // The run's allowance is spent: the new id stays unseen for the next run.
    calls.length = 0;
    const capped = await I.fetchBoardNewJobs("rippling", { userId: "u", feedId: "f", url: FEED_URL, now, runBudget: { remaining: 0 }, deferSeen: [] });
    assert.deepEqual(capped, []);
    assert.equal(calls.length, 1);
  } finally {
    db.collection = realCollection;
    global.fetch = realFetch;
  }
});

test("rippling apply: the application step's URL, from the job's page or the feed's board", () => {
  const feeds = new Map([["f1", feedSlug(FEED_URL)], ["f2", feedSlug("https://api.lever.co/v0/postings/plaid")]]);
  assert.deepEqual(feeds.get("f1"), { source: "rippling", slug: "bedrock-data" });
  assert.deepEqual(feedSlug("https://ats.rippling.com/ayr-careers/jobs"), { source: "rippling", slug: "ayr-careers" });
  const want = `https://ats.rippling.com/bedrock-data/jobs/${U1}/apply?step=application`;
  assert.equal(ripplingApplyUrl("bedrock-data", U1.toUpperCase()), want);
  assert.equal(applyUrlFor({ source: "rippling", companyKey: "zz", externalId: U1, jobUrl: `https://ats.rippling.com/bedrock-data/jobs/${U1}` }, feeds), want);
  assert.equal(applyUrlFor({ source: "rippling", companyKey: "f1", externalId: U1, jobUrl: "" }, feeds), want);
  assert.equal(applyUrlFor({ source: "rippling", companyKey: "f2", externalId: U1, jobUrl: "" }, feeds), "", "another board's feed is not a Rippling board");
  assert.equal(applyUrlFor({ source: "rippling", companyKey: "f1", externalId: "12345", jobUrl: "" }, feeds), "");
  // The other boards' links are unchanged.
  assert.equal(applyUrlFor({ source: "lever", companyKey: "f2", externalId: U1, jobUrl: "" }, feeds), `https://jobs.lever.co/plaid/${U1}/apply`);
  assert.equal(feedSlug("https://boards-api.greenhouse.io/v1/boards/stitchfix/jobs?content=true").source, "greenhouse");
});

test("rippling apply: the form key the extension reports, the sweep's link, the host budget and the apply signal", () => {
  const k = ledger.formKeyFromUrl(`https://ats.rippling.com/bedrock-data/jobs/${U1}/apply?step=application`);
  assert.deepEqual(k, { source: "rippling", org: "bedrock-data", postingId: U1, formKey: `rippling|ats.rippling.com|${U1}`, altKey: `rippling|bedrock-data|${U1}` });
  assert.equal(ledger.formKeyFromUrl("https://ats.rippling.com/bedrock-data/jobs"), null);
  assert.equal(ledger.formKeyFromUrl(`https://jobs.lever.co/plaid/${U1}/apply`).formKey, `lever|plaid|${U1}`);
  const { applyUrlOf } = require("../lib/apply/sweep.cjs");
  assert.equal(applyUrlOf({ formKey: k.formKey, jobUrl: `https://ats.rippling.com/bedrock-data/jobs/${U1}/apply?step=application#x` }), `https://ats.rippling.com/bedrock-data/jobs/${U1}/apply?step=application`);
  assert.equal(applyUrlOf({ formKey: k.formKey }), "", "no saved link: the board is unknown");
  const hb = require("../lib/hostBudget.cjs");
  assert.equal(hb.hostOf("rippling"), "rippling");
  assert.equal(hb.hostOfUrl(FEED_URL), "rippling");
  assert.equal(hb.hostOfUrl("https://api.rippling.com/platform/api/ats/v1/board/x/jobs"), "rippling");
  assert.equal(hb.hostOf("lever"), "lever");
  assert.ok(hb.HOSTS.rippling.start <= 60, "a small budget to start with");
  const pipeline = require("../lib/syncPipeline.cjs");
  assert.equal(pipeline.signalBoard(`rippling|f|${U1}`), "rippling");
  assert.deepEqual(pipeline.signalFor([{ jobId: `rippling|f|${U1}`, score: 80, fit: {} }]), { jobId: `rippling|f|${U1}`, score: 80 });
  assert.deepEqual(pipeline.orderFeeds([{ id: "a", source: "icims" }, { id: "b", source: "rippling" }], () => 0).map((f) => f.id), ["b", "a"]);
});

test("rippling apply: an open posting and a closed one for the sweep; the posting for a tailored resume", async () => {
  const { postingStatus } = require("../lib/apply/sweep.cjs");
  const { postingFromUrl } = require("../lib/apply/postingFromUrl.cjs");
  const applyUrl = `https://ats.rippling.com/bedrock-data/jobs/${U1}/apply?step=application`;
  const asked = [];
  const open = async (url) => { asked.push(String(url)); return { ok: true, status: 200, json: async () => ({ ...detailOf(U1, "2026-12-04T00:00:00Z"), name: "Deployment Engineer" }) }; };
  const a = { formKey: `rippling|ats.rippling.com|${U1}`, jobUrl: applyUrl };
  const p = await postingStatus(a, "x", open);
  assert.equal(p.open, true);
  assert.equal(p.title, "Deployment Engineer");
  assert.match(p.desc, /Kubernetes & Terraform/);
  assert.equal(asked[0], `https://api.rippling.com/platform/api/ats/v1/board/bedrock-data/jobs/${U1}`);
  assert.deepEqual(await postingStatus(a, "x", async () => ({ ok: false, status: 404 })), { open: false });
  assert.deepEqual(await postingStatus(a, "x", async () => ({ ok: false, status: 503 })), { open: null });
  assert.deepEqual(await postingStatus({ formKey: a.formKey }, "x", open), { open: null });
  const post = await postingFromUrl(applyUrl, open);
  assert.equal(post.title, "Deployment Engineer");
  assert.equal(post.companyName, "Bedrock Data");
  assert.equal(post.locationName, "San Mateo, CA");
  assert.match(post.description, /About The Role/);
  assert.equal(await postingFromUrl("https://ats.rippling.com/bedrock-data/jobs", open), null);
});

test("rippling queue: offered like Lever (board filter, applied forms, stats), with the application step's URL", async () => {
  const docs = (rows) => ({ docs: rows.map(([id, data]) => ({ id, data: () => data })), exists: true });
  const rip = (id, ext, title, companyName = "Bedrock Data") => ({ id, source: "rippling", companyKey: "f1", externalId: ext, title, companyName, locationName: "San Mateo, CA", jobUrl: `https://ats.rippling.com/bedrock-data/jobs/${ext}`, sourceUpdatedTs: "2026-12-01T00:00:00Z", fam: ["software"] });
  const jobs = [
    rip("r1", U1, "Deployment Engineer"),
    rip("r2", U2, "Backend Engineer"),
    rip("r3", U3, "Account Executive"), // not a job type of this person
    { id: "l1", source: "lever", companyKey: "f2", externalId: U4, title: "Software Engineer", companyName: "Plaid", jobUrl: `https://jobs.lever.co/plaid/${U4}`, sourceUpdatedTs: "2026-12-01T00:00:00Z", fam: ["software"] },
  ];
  jobs[2].fam = ["sales"];
  const data = {
    "users/A/aggregations/allJobs": { jobs }, "users/A/aggregations/recentJobs": { jobs: [] },
    "users/U/aggregations/myJobScores": { scores: { r1: { score: 90 }, r2: { score: 70 }, r3: { score: 80 }, l1: { score: 60 } } },
    "users/U/settings/preferences": { jobTypes: ["software"] }, "users/U": {}, "users/U/resume/profile": {},
  };
  const coll = { "users/A/feeds": [["f1", { url: FEED_URL }], ["f2", { url: "https://api.lever.co/v0/postings/plaid" }]], "users/U/applications": [] };
  const ref = (path) => ({ get: async () => (coll[path] ? docs(coll[path]) : { exists: path in data, data: () => data[path] }), collection: (c) => ref(`${path}/${c}`), doc: (d) => ref(`${path}/${d}`) });
  const db = { collection: (c) => ref(c) };
  const build = () => buildQueue(db, "U", { adminUid: "A", locationOk: () => true });

  let q = await build();
  assert.deepEqual(q.map((j) => j.jobId), ["r1", "r2", "l1"]);
  assert.deepEqual({ ...q[0] }, { jobId: "r1", source: "rippling", applyUrl: `https://ats.rippling.com/bedrock-data/jobs/${U1}/apply?step=application`, title: "Deployment Engineer", companyName: "Bedrock Data", externalId: U1, locationName: "San Mateo, CA", postedAt: Date.parse("2026-12-01T00:00:00Z"), seenAt: Date.parse("2026-12-01T00:00:00Z"), score: 90, updatedAt: Date.parse("2026-12-01T00:00:00Z") });
  assert.deepEqual(Object.keys(q[2]).sort(), Object.keys(q[0]).sort(), "the same fields as a Lever entry");
  assert.deepEqual(q.stats.rippling, { total: 2, applied: 0, left: 2 });

  // settings/preferences.autoApplyBoards
  data["users/U/settings/preferences"].autoApplyBoards = ["lever"];
  assert.deepEqual((await build()).map((j) => j.jobId), ["l1"]);
  data["users/U/settings/preferences"].autoApplyBoards = ["Rippling"];
  assert.deepEqual((await build()).map((j) => j.jobId), ["r1", "r2"]);
  delete data["users/U/settings/preferences"].autoApplyBoards;

  // Submitted under the key the extension reports (host), or one keyed by the board: not offered again.
  coll["users/U/applications"] = [["a", { status: "submitted", formKey: `rippling|ats.rippling.com|${U1}`, submittedAt: new Date().toISOString(), companyName: "Other Co", jobTitle: "Other" }]];
  q = await build();
  assert.deepEqual(q.map((j) => j.jobId), ["r2", "l1"]);
  assert.deepEqual(q.stats.rippling, { total: 2, applied: 1, left: 1 });
  coll["users/U/applications"] = [["a", { status: "submitted", formKey: `rippling|bedrock-data|${U2}`, submittedAt: new Date().toISOString(), companyName: "Other Co", jobTitle: "Other" }]];
  assert.deepEqual((await build()).map((j) => j.jobId), ["r1", "l1"]);

  // The company cap counts Rippling applications like any other board's.
  data["users/U/settings/preferences"].autoApplyPerCompany = 1;
  coll["users/U/applications"] = [];
  q = await build();
  assert.deepEqual(q.map((j) => j.jobId), ["r1", "l1"], "one application to Bedrock Data: the better match");
  assert.equal(q.stats.capped.removed, 1);

  // A stopped Rippling form the sweep marked for another try comes back first, with its own link.
  delete data["users/U/settings/preferences"].autoApplyPerCompany;
  // (its job has left the lists; a listed one is offered as a job anyway)
  const U9 = "99999999-aaaa-4bbb-8ccc-dddddddddddd";
  const retryUrl = `https://ats.rippling.com/bedrock-data/jobs/${U9}/apply?step=application`;
  coll["users/U/applications"] = [[`rippling|ats.rippling.com|${U9}`, { status: "needs_attention", source: "rippling", jobId: "gone1", formKey: `rippling|ats.rippling.com|${U9}`, companyName: "Bedrock Data", jobTitle: "Platform Engineer", lastStartedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(), retryRequested: new Date().toISOString(), retryPriority: true, retryApplyUrl: retryUrl, retryScore: 70 }]];
  q = await build();
  const retry = q.find((j) => j.retryToken);
  assert.equal(retry?.source, "rippling");
  assert.equal(retry.applyUrl, retryUrl);
  assert.equal(q[0], retry);

  // A retry of a job still in the queue as a new job: that entry carries the mark and goes first (it was skipped,
  // and the runner, its tries used up, never started it: Akamai, 2026-12-11).
  coll["users/U/applications"] = [[`rippling|ats.rippling.com|${U2}`, { status: "needs_attention", source: "rippling", jobId: "r2", formKey: `rippling|ats.rippling.com|${U2}`, companyName: "Bedrock Data", jobTitle: "Second Role", lastStartedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(), retryRequested: "2026-12-11T23:40:00.000Z", retryPriority: true, retryApplyUrl: "https://ats.rippling.com/x", retryScore: 99 }]];
  q = await build();
  assert.equal(q[0].jobId, "r2");
  assert.equal(q[0].retryToken, "2026-12-11T23:40:00.000Z");
  assert.equal(q[0].priority, true);
  assert.equal(q.filter((j) => j.jobId === "r2").length, 1);
});
