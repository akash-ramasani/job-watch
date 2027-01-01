// Workday kept read while the Mac sleeps (the employer's own site), the requisition id, two browsers on one budget.
"use strict";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "x";
const test = require("node:test");
const assert = require("node:assert/strict");
const wf = require("../lib/workdayFront.cjs");
const p = require("../lib/syncPipeline.cjs");
const { workdayReqIdFromRow, fetchWorkdayNewJobs } = require("../index.js").__internals;

const MIN = 60 * 1000;
const NOW = Date.parse("2027-01-01T20:00:00Z");
const PNC = { tenant: "pnc", site: "External" };

test("the requisition id is never a place, a deadline or a department", () => {
  const id = (bulletFields, externalPath) => workdayReqIdFromRow({ bulletFields, externalPath });
  assert.equal(id(["Virginia"], "/job/Virginia/Engineer_100955-1"), "100955");
  assert.equal(id(["Application Deadline: 01/13/2027"], "/job/Madison/SPGC-Accountant_JR10017790"), "JR10017790");
  assert.equal(id(["New York - New York, 1 Battery Park Plaza", "101109"], "/job/NY/Analyst_101109"), "101109");
  assert.equal(id(["Aurora"], "/job/Aurora/Agent_JR0002289"), "JR0002289");
  assert.notEqual(id(["Virginia"], "/job/Virginia/A_100955"), id(["Virginia"], "/job/Virginia/B_100956"));
});
test("an id that was right stays as it was", () => {
  const id = (b, path) => workdayReqIdFromRow({ bulletFields: [b], externalPath: path });
  for (const [b, path] of [["R245412", "/job/X/T_R245412-1"], ["Job_Req_57153", "/job/X/T_57153"], ["R_00050682", "/job/X/T_00050682"], ["26_08832", "/job/X/T_08832-1"], ["R.0063498", "/job/X/T_R0063498-1"], ["PT-JR046531", "/job/X/T_PT-JR046531"]]) assert.equal(id(b, path), b);
  assert.equal(workdayReqIdFromRow({ bulletFields: ["JR1997977"] }), "JR1997977");
  assert.equal(workdayReqIdFromRow({ externalPath: "/job/X/T_JR5" }), "JR5");
  assert.equal(workdayReqIdFromRow({}), null);
});

test("the employer's own site is read only after an hour unread, and rests after a failure", () => {
  const feeds = [{ id: "a", parsed: PNC }, { id: "b", parsed: { tenant: "pnc", site: "Other" } }];
  const due = (e, at = NOW) => wf.dueFronts(feeds, { a: e, b: e }, at);
  assert.deepEqual(due({ ok: NOW - 54 * MIN }), [], "Chrome's own turn");
  assert.deepEqual(due({ ok: NOW - 61 * MIN }), ["a"]);
  assert.deepEqual(due({}), [], "never read: the first read is Workday's own");
  assert.deepEqual(due({ ok: NOW - 90 * MIN, f: NOW - 9 * MIN }), []);
  assert.deepEqual(due({ ok: NOW - 90 * MIN, f: NOW - 10 * MIN }), ["a"]);
  const failed = wf.afterFront(wf.afterFront({ ok: 5 }, false, NOW), false, NOW);
  assert.deepEqual([failed.ok, failed.fn, wf.restMs(1) / MIN, wf.restMs(2) / MIN, wf.restMs(30) / MIN], [5, 2, 60, 120, 1440]);
  assert.deepEqual(wf.afterFront(failed, true, NOW + 1), { ok: 5, f: NOW + 1 });
  assert.deepEqual(p.parseWorkdayState(JSON.stringify({ a: failed })), { a: failed });
});

const job = (n, over = {}) => ({ jobId: `R${n}`, reqId: `R${n}`, jobSeqNo: `PNC${n}`, title: n % 10 ? "Teller" : "Software Engineer", country: "United States of America", multi_location: ["Humble, Texas, United States of America"], postedDate: "2027-01-01T00:00:00.000+0000", applyUrl: `https://pnc.wd5.myworkdayjobs.com/External/job/TX---Humble/Job_R${n}-1/apply`, ...over });
const answer = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body, arrayBuffer: async () => null });

test("its postings read as Workday's own: same id, link and place; another site's are left out", async () => {
  const asked = [];
  const fetchImpl = async (url, o) => {
    const b = JSON.parse(o.body); asked.push([url, o.headers["user-agent"], b.ddoKey]);
    return b.ddoKey === "jobDetail" ? answer({ jobDetail: { data: { job: { title: "Software Engineer", description: "<p>Build it.</p>" } } } })
      : answer({ refineSearch: { totalHits: 3, data: { jobs: [job(10), job(11, { country: "India" }), job(12, { applyUrl: "https://pnc.wd5.myworkdayjobs.com/Interns/job/X/Y_R12/apply" })] } } });
  };
  const r = wf.reader(PNC, { nowMs: NOW, fetchImpl, wait: async () => {} });
  const { rows } = await r.page(0);
  assert.deepEqual(rows.map((x) => [x.id, x.ageDays, x.looksUS, x.raw.postedOn]), [["R10", 0, true, "Posted Today"], ["R11", 0, false, "Posted Today"]]);
  assert.equal(workdayReqIdFromRow(rows[0].raw), "R10");
  const d = await r.detail(rows[0]);
  assert.deepEqual([d.externalUrl, d.country.alpha2Code, d.startDate, d.jobDescription], ["https://pnc.wd5.myworkdayjobs.com/External/job/TX---Humble/Job_R10-1", "US", "2027-01-01", "<p>Build it.</p>"]);
  assert.deepEqual(asked[0], ["https://careers.pnc.com/widgets", "JobWatch/1.0 (job posting reader)", "refineSearch"]);
  assert.equal(wf.workdayLink("https://evil.example/External/job/X/Y_R1", PNC), null);
});
test("a refusal is an error and is not asked again", async () => {
  let n = 0;
  await assert.rejects(wf.reader(PNC, { fetchImpl: async () => { n++; return answer({}, 429); } }).page(0), /answered 429/);
  assert.equal(n, 1);
});

test("more new postings than one read takes: the person's job types first", async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ title: i === 18 ? "Software Engineer" : "Store Associate", externalPath: `/job/X/T_R${100 + i}`, bulletFields: [`R${100 + i}`], locationsText: "Austin, TX", postedOn: "Posted Today" }));
  const provided = { page: { total: 20, jobPostings: rows }, details: {}, need: [], pagesSent: 1, needPage: null };
  const admin = require("firebase-admin");
  const ref = admin.firestore().collection("users").doc("u").collection("feedState").doc("cvs").constructor.prototype;
  const get = ref.get; ref.get = async () => ({ exists: true, data: () => ({ seenIds: {} }) });
  try {
    await fetchWorkdayNewJobs({ userId: "u", feedId: "cvs", url: "https://cvshealth.wd1.myworkdayjobs.com/CVS", now: admin.firestore.Timestamp.fromMillis(NOW), runBudget: { remaining: 15 }, provided, deferSeen: [], targets: ["software"] });
  } finally { ref.get = get; }
  assert.equal(provided.need.length, 15);
  assert.equal(provided.need[0], "/job/X/T_R118");
  assert.equal(provided.need[1], "/job/X/T_R100");
});

test("two browsers share one budget and never the same company; one alone is not touched", () => {
  const e = p.workdayHanded({ ok: NOW - 30 * MIN }, NOW);
  assert.equal(p.workdayLeased(e, NOW + 30 * 1000), true);
  assert.equal(p.workdayLeased(e, NOW + 60 * 1000), false, "the same browser's next round");
  assert.equal(p.workdayLeased({ ...e, ok: NOW + 5000 }, NOW + 30 * 1000), false, "read since");
  assert.equal(p.workdayJustHanded({ a: e, b: { ok: 1 }, c: { p: NOW - 60 * 1000 } }, NOW + 1000), 1);
  assert.equal(p.workdayJustHanded({ a: e }, NOW + 60 * 1000), 0);
});
