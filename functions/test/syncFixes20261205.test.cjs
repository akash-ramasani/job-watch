// Sync, eligibility and auto-apply fixes from the 2026-12-05 review: clearance
// tags after a dash in titles, non-US places with US namesakes, more
// no-sponsorship wording, one application per role, stale "ready" records,
// popup counts, the job-list merge, feedList size, and lapsed trials.
const test = require("node:test");
const assert = require("node:assert/strict");
const { eligibilityOf } = require("../lib/eligibility.cjs");

const flags = (t) => eligibilityOf(`${t}. We build things.`).flags;

test("clearance tag after a dash, bar or bracket in a title", () => {
  for (const t of [
    "Backend Software Engineer – TS/SCI", // Esri, applied to 5 times
    "Contractor Program Security Officer (CPSO) – TS/SCI",
    "Backend Software Engineer - Secret Clearance",
    "Engineer — TS/SCI w/ Poly",
    "RHEL, AWS Sys Admin | TS/SCI | Warrenton VA, Washington DC or Fort Washington MD",
    "Senior Software Engineer - CTJ - Top Secret",
    "Technology Consultant-CTJ-Poly",
    "Solution Engineering-Apps & AI-CTJ-Secret",
    "Forward Deployed Engineer - Security Clearance Required",
    "Sr. Site Reliability Engineer-Federal, Security Clearance",
    "Staff  Site Reliability Engineer, Networking w/ active TS/SCI",
    "DevOps Software Engineer - TS/SCI Cleared",
    "Software Engineer - Full Stack Developer (TS//SCI with Polygraph)",
    "Customer Success Engineer (Federal) TS/SCI w/CI Poly",
    "Software Engineer (5710) (Boulder, CO) (Secret)",
    "Program Manager, Open Architecture - Active Clearance",
  ]) assert.deepEqual(flags(t), ["clearance"], t);
});

test("no clearance flag for secrets, security, or a soft clearance line", () => {
  for (const t of [
    "Lead Engineer, Security Engineering – Secrets Portal",
    "Senior Security Engineer, PKI & Secrets",
    "Secrets Management Engineer",
    "Business Coordinator, Secret Lair",
    "Software Engineer - Security",
    "Security Engineer - Secrets & Identity",
    "Polysomnographer - 0.9 Night",
    "Test Engineer (5875) (Boulder, CO) (Able to obtain Secret)",
    "Software Engineer - Security Clearance Preferred",
    "Candidates with an active Secret or higher clearance are strongly encouraged to apply",
    "Employment is contingent upon export-control, background-investigation, security-clearance, and customer-access requirements",
  ]) assert.deepEqual(flags(t), [], t);
});

test("no-sponsorship wording", () => {
  for (const t of [
    "Must be authorized to work in the U.S. without employer sponsorship now or in the future.",
    "Applicants must be authorized to work in the US without sponsorship.",
    "Must be eligible to work in the US and Canada without sponsorship.",
    "Legally authorized to work in the United States on a continuing and permanent basis without company sponsorship.",
    "We are unable to sponsor.",
    "The company will not sponsor applicants for work visas.",
    "This position does not provide visa sponsorship.",
    "Candidates must not require sponsorship now or in the future.",
    "Visa sponsorship is unavailable for this position.",
  ]) assert.ok(eligibilityOf(t).flags.includes("no_sponsorship"), t);
  for (const t of [
    "We sponsor visas.",
    "Sponsorship available.",
    "Visa sponsorship is available for this role.",
    "No sponsorship required for US citizens.",
    "We do sponsor H-1B transfers.",
    "Applicants must be authorized to work in the US.",
    "Work authorization for employment in the United States is required (CPT/OPT is accepted); visa sponsorship is unavailable",
    "Without sponsorship from leadership the project fails.",
  ]) assert.ok(!eligibilityOf(t).flags.includes("no_sponsorship"), t);
});

test("location filter: a named foreign country, nation or province wins over a US namesake", () => {
  const I = require("../index.js").__internals;
  const us = (l) => I.jobMatchesLocationFilter({ locationName: l, locationTokens: I.extractLocationTokens(l) });
  for (const l of [
    "Cambridge, United Kingdom", "Cambridge, UK", "Tbilisi, Georgia", "Naples, Italy", "Richmond, British Columbia, Canada",
    "Richmond, BC", "Birmingham, England", "Durham, UK", "Lincolnshire, UK", "London, United Kingdom", "Toronto, ON",
    "CA-Ontario-Toronto", "Remote, Ontario; Remote, British Columbia", "Bengaluru, IN", "Tel Aviv, IL", "Remote, Poland",
    "Panama City, PM, Panama", "Bristol, UK; Cambridge, UK; London, UK",
  ]) assert.equal(us(l), false, l);
  for (const l of [
    "San Francisco, CA", "Atlanta, Georgia", "Atlanta, GA", "Georgia", "Naples, FL", "Cambridge, MA", "Albuquerque, New Mexico",
    "New Mexico-Remote", "Panama City, FL", "Panama City FL", "Lebanon, NH", "Vienna, VA", "Melbourne, FL", "Manchester, NH",
    "Washington, D.C.", "Mountain View, California | Munich", "Remote - US or Canada", "United States; Canada",
    "Bozeman, MT | London, UK", "New York, NY or London, UK", "Jordan Creek, West Des Moines, IA (10178)",
    "125 Witchwood Dr, North Wales,PA 19454-1833", "Florida Tech Main Campus Melbourne", "Charlottesville - 540", "Remote",
  ]) assert.equal(us(l), true, l);
  // A country code that says US still counts beside a foreign string.
  const t = I.extractLocationTokens("Toronto, ON");
  t.push("United States");
  assert.equal(I.jobMatchesLocationFilter({ locationTokens: t }), true);
});

// A mock Firestore: docs by path, collections by path.
function mockDb(data, coll) {
  const docs = (rows) => ({ docs: rows.map(([id, d]) => ({ id, data: () => d })), exists: true });
  const ref = (path) => ({
    get: async () => (coll[path] ? docs(coll[path]) : { exists: path in data, data: () => data[path] }),
    collection: (c) => ref(`${path}/${c}`),
    doc: (d) => ref(`${path}/${d}`),
  });
  return { collection: (c) => ref(c) };
}

test("queue: every copy of a title is its own job (2026-12-27), feeds from feedList", async () => {
  const { buildQueue } = require("../lib/apply/autoApply.cjs");
  const gh = (id, ext, title, company, loc, day) => ({ id, source: "greenhouse", companyKey: "f1", externalId: ext, title, companyName: company, locationName: loc, jobUrl: "", sourceUpdatedTs: `2026-12-0${day}T12:00:00Z`, fam: ["software"] });
  const jobs = [
    // FanDuel posted the same role in three cities (Dec 4): one application.
    gh("a1", "101", "Senior Software Engineer", "FanDuel", "New York, NY", 4),
    gh("a2", "102", "Senior Software Engineer", "FanDuel", "Atlanta, GA", 4),
    gh("a3", "103", "Senior Software Engineer (Remote)", "FanDuel", "Remote - US", 4),
    // Another team is another role.
    gh("a4", "104", "Senior Software Engineer (Payments)", "FanDuel", "New York, NY", 4),
    // Thumbtack: a copy already stopped at Review under another posting.
    gh("b1", "201", "Backend Engineer", "Thumbtack", "San Francisco, CA", 4),
    // An archived feed's job.
    { ...gh("c1", "301", "Data Engineer", "Gone", "Austin, TX", 4), companyKey: "f9" },
  ];
  const data = {
    "users/A/aggregations/allJobs": { jobs }, "users/A/aggregations/recentJobs": { jobs: [] },
    "users/A/aggregations/feedList": { feeds: { f1: { url: "https://boards-api.greenhouse.io/v1/boards/acme/jobs" } }, archived: ["f9"] },
    "users/U/aggregations/myJobScores": { scores: {} }, "users/U/settings/preferences": { jobTypes: ["software"], autoApplyMinScore: 0 },
    "users/U": {}, "users/U/resume/profile": {},
  };
  const coll = {
    "users/U/applications": [["greenhouse|acme|999", { status: "ready", formKey: "greenhouse|acme|999", companyName: "Thumbtack", jobTitle: "Backend Engineer" }]],
    // Never read: the feedList has the archived ids.
    "users/A/feeds": [["f9", { url: "https://boards-api.greenhouse.io/v1/boards/gone/jobs" }]],
  };
  const q = await buildQueue(mockDb(data, coll), "U", { adminUid: "A" });
  const ids = q.map((j) => j.jobId);
  // The owner, 2026-12-27: apply to every matched job; the same title in three cities is three applications.
  for (const id of ["a1", "a2", "a3", "a4", "b1"]) assert.ok(ids.includes(id), `${id}: ${ids.join()}`);
  assert.ok(!ids.includes("c1"));
  assert.ok(q.every((j) => !("roleKey" in j)));
});

test("sweep: stale stopped records expire; an unstarted retry stops 'waiting' after two days", () => {
  const { stoppedRecords, awaitingRetry, tabCounts, EXPIRE_DAYS } = require("../lib/apply/sweep.cjs");
  const now = Date.parse("2026-12-05T12:00:00Z");
  // workday|bah|R0253728: filled Nov 19, retry marked Nov 20, never started: "waiting" for 15 days.
  const bah = { status: "ready", formKey: "workday|bah|R0253728", filledAt: "2026-11-19T15:14:20.356Z", lastStartedAt: "2026-11-19T15:10:02.585Z", retryRequested: "2026-11-20T18:43:08.887Z" };
  assert.equal(awaitingRetry(bah, now), false);
  assert.equal(stoppedRecords([bah], now).length, 1);
  const fresh = { ...bah, retryRequested: "2026-12-05T01:00:00Z" };
  assert.equal(awaitingRetry(fresh, now), true);
  assert.equal(stoppedRecords([fresh], now).length, 0);
  assert.equal(EXPIRE_DAYS.ready, 7);
  // Popup counts: a record waiting on its retry is Retrying only; Start fresh hides older records.
  const apps = [
    fresh,
    { status: "ready", filledAt: "2026-12-05T10:00:00Z", updatedAt: "2026-12-05T10:00:00Z" },
    { status: "needs_attention", updatedAt: "2026-11-01T00:00:00Z" },
  ];
  assert.deepEqual(tabCounts(apps, now), { needsYou: 1, errors: 0, ready: 1, retrying: 1, submitted24h: 0 });
  assert.equal(tabCounts(apps, now, { since: Date.parse("2026-12-01T00:00:00Z") }).needsYou, 0);
});

test("sweep: a ready Workday form untouched for over a week is dismissed as expired, without a board call", async () => {
  const { sweepApplications } = require("../lib/apply/sweep.cjs");
  const now = Date.parse("2026-12-05T12:00:00Z");
  const writes = [];
  const rec = { status: "ready", formKey: "workday|synechron|JR1046241", jobUrl: "https://synechron.wd1.myworkdayjobs.com/x/job/y/Engineer_JR1046241", companyName: "Synechron", jobTitle: "Engineer", filledAt: "2026-11-19T07:15:02.881Z", lastStartedAt: "2026-11-19T07:11:29.849Z" };
  const appRef = { update: () => {} };
  const doc = (d) => ({ exists: !!d, data: () => d });
  const users = {
    doc: () => ({
      collection: (c) => ({
        get: async () => ({ docs: c === "applications" ? [{ id: rec.formKey, ref: appRef, data: () => rec }] : [] }),
        doc: () => ({ get: async () => doc(null) }),
      }),
      get: async () => doc({ requiresSponsorship: "Yes" }),
    }),
  };
  const db = { collection: () => users, batch: () => ({ update: (ref, patch) => writes.push(patch), commit: async () => {} }) };
  const r = await sweepApplications({ db, uid: "U", adminUid: "A", now, fetch: () => { throw new Error("no board call expected"); } });
  assert.equal(r.outcomes.expired, 1);
  assert.equal(writes[0].status, "dismissed");
  assert.match(writes[0].dismissReason, /^expired: stopped at Review 16 days ago/);
});

test("job lists: a second merge keeps the first one's new jobs", () => {
  const { mergeLists } = require("../lib/recentJobs.cjs");
  const ts = (iso) => ({ toMillis: () => Date.parse(iso) });
  const nowMs = Date.parse("2026-12-05T12:00:00Z");
  const first = mergeLists([], [], [{ jobDocId: "x", title: "A", sourceUpdatedTs: ts("2026-12-05T10:00:00Z") }], { ttlDays: 3, nowMs });
  const second = mergeLists(first.recent, first.all, [{ jobDocId: "y", title: "B", sourceUpdatedTs: ts("2026-12-05T11:00:00Z") }], { ttlDays: 3, nowMs });
  assert.deepEqual([...second.ids].sort(), ["x", "y"]);
});

test("feedList entries carry a short error, not the response body", () => {
  const I = require("../index.js").__internals;
  const e = I.feedListEntry({ url: "u", source: "workday", lastError: `HTTP 500 Internal Server Error for https://x/y. Body: ${"z".repeat(400)}` });
  assert.equal(e.lastError, "HTTP 500 Internal Server Error for https://x/y");
  assert.ok(I.feedListEntry({ lastError: "e".repeat(1000) }).lastError.length <= 160);
  // The sync compares errors by the same key: a stored short key equals the full message's key.
  assert.equal(I.errorKey(e.lastError), I.errorKey(`HTTP 500 Internal Server Error for https://x/y. Body: other`));
});

test("a lapsed trial is not a member even before the web app deactivates it", () => {
  const { accountLive } = require("../index.js").__internals;
  const now = Date.parse("2026-12-05T12:00:00Z");
  assert.equal(accountLive({ accountStatus: "trial", trialEndsAt: { toMillis: () => now - 1000 } }, now), false);
  assert.equal(accountLive({ accountStatus: "active", trialEndsAt: "2026-12-01T00:00:00Z" }, now), false);
  assert.equal(accountLive({ accountStatus: "trial", trialEndsAt: { toMillis: () => now + 86400000 } }, now), true);
  assert.equal(accountLive({ accountStatus: "active" }, now), true);
  assert.equal(accountLive({ accountStatus: "deactivated" }, now), false);
});

test("firestore.rules: no owner delete of users/{uid}; create checks the invite's time, status and trial", () => {
  const rules = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../firestore.rules"), "utf8");
  assert.match(rules, /allow delete: if isAdmin\(\);/);
  assert.doesNotMatch(rules, /allow delete: if isAdmin\(\) \|\| isOwner\(userId\)/);
  assert.match(rules, /invite\.usedAt > request\.time - duration\.value\(15, 'm'\)/);
  assert.match(rules, /d\.get\('accountStatus', ''\) == \(paid \? 'active' : 'trial'\)/);
});
