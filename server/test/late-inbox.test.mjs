// A Workday posting that reaches the inbox while a run is under way is written and handed to the scorer inside that
// run (functions/index.js syncUserRecentJobs, lateInbox), and nothing else the run keeps is lost for it. The whole
// scheduled function runs here against an in-process database; the one board it "reads" is a local server that
// answers slowly, so the run lasts long enough for a posting to arrive.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { readConfig } from "../lib/config.mjs";
import { loadFunctions } from "../lib/functions-host.mjs";

const functionsDir = fileURLToPath(new URL("../../functions", import.meta.url));
const installed = fs.existsSync(`${functionsDir}/node_modules/openai`);
const cfg = readConfig({ DB_HOST: "x", DB_NAME: "jobwatch", DB_APP_SECRET: "s", FILES_BUCKET: "f", BACKUPS_BUCKET: "b", FUNCTIONS_DIR: functionsDir, TRIGGERS: "on" });
const ADMIN = "7Tojjo8l5PZIYctPmdwncf7PC133";

const posting = (req, title) => ({
  reqId: req, careerUrl: "https://acme.wd5.myworkdayjobs.com/en-US/Careers",
  list: { title, externalPath: `/job/Seattle-WA/${title.replace(/\s+/g, "-")}_${req}`, locationsText: "Seattle, WA", postedOn: "Posted Today" },
  detail: { title, jobReqId: req, location: "Seattle, WA", country: { alpha2Code: "US" }, startDate: "2026-12-29", timeType: "Full time",
    jobDescription: "<p>We are hiring a software engineer to build and run backend services in Python and TypeScript on AWS. You will design APIs, write tests, and work with product teams. Requirements: 3+ years of experience, PostgreSQL, Kubernetes.</p>" },
});

test("a Workday posting that arrives during the run is taken in that run", { skip: !installed && "functions/node_modules is not installed", timeout: 120000 }, async () => {
  const pg = new PGlite();
  for (const f of ["001_setup.sql", "002_docs.sql", "003_docs_meta.sql"]) await pg.exec(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  const app = await loadFunctions(cfg, null, { driver, secrets: { EXT_TOKEN_KEY: "test-key", OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-ant-test", JW_PUSH_VAPID_PRIVATE: "never-given" } });
  const db = app.runtime.state.db;
  // The slow board: a Greenhouse list that takes 5 s to answer (an empty list).
  let asked = 0;
  const slow = http.createServer((req, res) => { asked++; setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ jobs: [] })); }, 5000); });
  await new Promise((r) => slow.listen(0, r));
  const now = Date.now();
  try {
    const u = `users/${ADMIN}`;
    await db.doc(u).set({ email: "owner@example.com", status: "active", role: "admin" });
    await db.doc(`${u}/feeds/slow1`).set({ source: "greenhouse", url: `http://127.0.0.1:${slow.address().port}/v1/boards/slow/jobs`, companyName: "Slow Co", archivedAt: null, lastError: null, createdAt: new Date(now) });
    for (const id of ["wd1", "wd2", "wd3"]) await db.doc(`${u}/feeds/${id}`).set({ source: "workday", url: `https://acme${id}.wd5.myworkdayjobs.com/Careers`, companyName: `Acme ${id}`, archivedAt: null, lastError: null, createdAt: new Date(now) });
    // Every company is one the browser reads (the server met a bot check an hour ago): the run asks none of them.
    const state = Object.fromEntries(["wd1", "wd2", "wd3"].map((id) => [id, { ok: now - 10 * 60000, w: 2, wt: now, b: now - 3600000 }]));
    await db.doc(`${u}/syncState/workday`).set({ json: JSON.stringify(state), seeded: true, find: { day: "2026-12-29", n: 3 } });
    // In the inbox before the run begins: the first pass takes it, as it always has.
    await db.collection(`${u}/workdayInbox`).add({ feedId: "wd2", jobs: [posting("R-200", "Data Engineer")], at: new Date(now - 5000) });

    const run = app.functions.get("syncJobs").handler({ scheduleTime: new Date().toISOString(), jobName: "syncJobs" });
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(asked, 1, "the run is under way: it is waiting on the slow board");
    const lateRef = await db.collection(`${u}/workdayInbox`).add({ feedId: "wd1", jobs: [posting("R-100", "Software Engineer")], at: new Date() });
    const addedAt = Date.now();
    // Written and queued within a few seconds, while the slow board has still not answered.
    let seenAt = 0;
    for (let i = 0; i < 40 && !seenAt; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const jobs = (await db.collection(`${u}/jobs`).get()).docs.map((d) => d.data());
      if (jobs.some((j) => j.externalId === "R-100")) seenAt = Date.now();
    }
    assert.ok(seenAt, "the late posting was written during the run");
    assert.ok(seenAt - addedAt < 4500, `written ${seenAt - addedAt} ms after it reached the inbox`);
    await run;

    const jobs = (await db.collection(`${u}/jobs`).get()).docs.map((d) => d.data());
    assert.deepEqual(jobs.map((j) => j.externalId).sort(), ["R-100", "R-200"]);
    assert.ok(jobs.every((j) => j.source === "workday" && j.firstSeenAt), "both stored as Workday jobs with their first-seen time");
    // Both went to the scorer.
    const queued = (await db.collection("scoreQueue").get()).docs.flatMap((d) => (d.data().jobs || []).map((j) => j.externalId)).sort();
    assert.deepEqual(queued, ["R-100", "R-200"]);
    // Both inbox documents are gone (written, so not for the next run).
    assert.equal((await db.collection(`${u}/workdayInbox`).get()).docs.length, 0);
    assert.equal((await lateRef.get()).exists, false);
    // The Workday state still holds every company and what was beside it.
    const st = (await db.doc(`${u}/syncState/workday`).get()).data();
    const after = JSON.parse(st.json);
    assert.deepEqual(Object.keys(after).sort(), ["wd1", "wd2", "wd3"]);
    assert.equal(after.wd3.b, state.wd3.b);
    assert.deepEqual(st.find, { day: "2026-12-29", n: 3 });
    // The run's own record says one came late.
    const runs = (await db.collection(`${u}/syncRuns`).get()).docs.map((d) => d.data());
    assert.equal(runs.length, 1);
    assert.equal(runs[0].status, "DONE", JSON.stringify(runs[0]).slice(0, 400));
    assert.equal(runs[0].workday.inbox, 1);
    assert.equal(runs[0].workday.late, 1);
  } finally {
    slow.close();
  }
});
