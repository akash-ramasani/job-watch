// The Mac asleep: a Workday company nobody has read for an hour is read from the employer's own careers site by the
// scheduled sync itself, stored as the same Workday job and sent to the scorer; the next run does not ask again, a
// company Chrome read lately is left to Chrome, and a site that refuses rests without an error on the feed.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { readConfig } from "../lib/config.mjs";
import { loadFunctions } from "../lib/functions-host.mjs";

const functionsDir = fileURLToPath(new URL("../../functions", import.meta.url));
const installed = fs.existsSync(`${functionsDir}/node_modules/openai`);
const cfg = readConfig({ DB_HOST: "x", DB_NAME: "jobwatch", DB_APP_SECRET: "s", FILES_BUCKET: "f", BACKUPS_BUCKET: "b", FUNCTIONS_DIR: functionsDir, TRIGGERS: "on" });
const ADMIN = "7Tojjo8l5PZIYctPmdwncf7PC133";
const today = new Date().toISOString().slice(0, 10);
const job = (id, title) => ({ jobId: id, reqId: id, jobSeqNo: `SEQ${id}`, title, country: "United States of America", multi_location: ["Pittsburgh, Pennsylvania, United States of America"], postedDate: `${today}T00:00:00.000+0000`, applyUrl: `https://pnc.wd5.myworkdayjobs.com/External/job/PA---Pittsburgh/${title.replace(/ /g, "-")}_${id}-1/apply` });

test("the employer's own site stands in while the Mac sleeps", { skip: !installed && "functions/node_modules is not installed", timeout: 120000 }, async () => {
  const pg = new PGlite();
  for (const f of ["001_setup.sql", "002_docs.sql", "003_docs_meta.sql"]) await pg.exec(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  const app = await loadFunctions(cfg, null, { driver, secrets: { EXT_TOKEN_KEY: "test-key", OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-ant-test", JW_PUSH_VAPID_PRIVATE: "never-given" } });
  const db = app.runtime.state.db;
  const real = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, o) => {
    const u = new URL(String(url?.url || url));
    asked.push(u.hostname);
    const say = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "careers.truist.com") return say({}, 429);
    if (u.hostname !== "careers.pnc.com") return say({ error: "not in this test" }, 404);
    const b = JSON.parse(o.body);
    return b.ddoKey === "jobDetail"
      ? say({ jobDetail: { data: { job: { title: "Software Engineer", description: `<p>${"Build backend services in Python on AWS with product teams. ".repeat(8)}</p>` } } } })
      : say({ refineSearch: { totalHits: 2, data: { jobs: [job("R500", "Software Engineer"), job("R400", "Data Engineer")] } } });
  };
  const now = Date.now(), u = `users/${ADMIN}`;
  try {
    await db.doc(u).set({ email: "owner@example.com", status: "active", role: "admin" });
    const feeds = { pnc: "https://pnc.wd5.myworkdayjobs.com/External", truist: "https://truist.wd1.myworkdayjobs.com/Careers", fiserv: "https://fiserv.wd5.myworkdayjobs.com/EXT" };
    for (const [id, url] of Object.entries(feeds)) {
      await db.doc(`${u}/feeds/${id}`).set({ source: "workday", url, companyName: id, archivedAt: null, lastError: null, createdAt: new Date(now) });
      await db.doc(`${u}/feedState/${id}`).set({ source: "workday", seenIds: { R400: today } });
    }
    const asleep = { ok: now - 90 * 60000, w: 2, wt: now, b: now - 3600000 };
    await db.doc(`${u}/syncState/workday`).set({ json: JSON.stringify({ pnc: asleep, truist: asleep, fiserv: { ...asleep, ok: now - 20 * 60000 } }), seeded: true });
    const run = () => app.functions.get("syncJobs").handler({ scheduleTime: new Date().toISOString(), jobName: "syncJobs" });
    await run();

    const jobs = (await db.collection(`${u}/jobs`).get()).docs.map((d) => d.data());
    assert.deepEqual(jobs.map((j) => [j.source, j.externalId, j.companyKey]), [["workday", "R500", "pnc"]], "the new one only; R400 was seen before");
    assert.equal(jobs[0].jobUrl, "https://pnc.wd5.myworkdayjobs.com/External/job/PA---Pittsburgh/Software-Engineer_R500-1");
    assert.match(jobs[0].fullDescription, /Build backend services/);
    const queued = (await db.collection("scoreQueue").get()).docs.flatMap((d) => (d.data().jobs || []).map((j) => j.externalId));
    assert.deepEqual(queued, ["R500"]);
    const state = JSON.parse((await db.doc(`${u}/syncState/workday`).get()).data().json);
    assert.equal(state.pnc.ok, asleep.ok, "still Chrome's to read when the Mac wakes");
    assert.ok(state.pnc.f >= now && !state.pnc.fn && state.truist.fn === 1 && !state.fiserv.f);
    assert.equal((await db.doc(`${u}/feeds/truist`).get()).data().lastError, null);
    assert.equal(asked.includes("careers.fiserv.com"), false, "Chrome read it 20 minutes ago");
    assert.equal(asked.some((h) => h.endsWith("myworkdayjobs.com")), false, "nothing was asked of a site with a bot check");

    const before = asked.length;
    await run();
    assert.equal(asked.slice(before).filter((h) => /pnc|truist/.test(h)).length, 0, "ten minutes between reads, an hour after a refusal");
    assert.equal((await db.collection(`${u}/jobs`).get()).docs.length, 1);
  } finally { globalThis.fetch = real; await pg.close().catch(() => {}); }
});
