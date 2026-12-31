// The nightly re-check of every saved job's place (functions/index.js recheckJobPlaces), run against an in-process
// database. A job the rules now read as abroad is removed with its scores, and an application of it that was not sent
// is closed, so the retry sweep does not open its form again; one that was submitted, and the jobs in the US, stay.
// Ruby Labs' list of 25 countries was stored as "Albany, NY" and its form opened four times (2026-12-29).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { readConfig } from "../lib/config.mjs";
import { loadFunctions } from "../lib/functions-host.mjs";
import { migrationFiles, migrationPlan } from "../migrate.mjs";

const require = createRequire(import.meta.url);
const functionsDir = fileURLToPath(new URL("../../functions", import.meta.url));
const installed = fs.existsSync(`${functionsDir}/node_modules/openai`);
const cfg = readConfig({ DB_HOST: "x", DB_NAME: "jobwatch", DB_APP_SECRET: "s", FILES_BUCKET: "f", BACKUPS_BUCKET: "b", FUNCTIONS_DIR: functionsDir });

const LIST = "European Union; Moldova; Latvia; Albania; North Macedonia; Slovakia; Malta; Croatia; Czech Republic; Slovenia; Romania; Spain; Bulgaria; Kazakhstan; Poland; Hungary; Montenegro; Estonia; Ukraine; Cyprus; Lithuania; Greece; Serbia; Bosnia; Georgia";

test("a saved job now read as abroad is removed, and its unsent applications are closed", { skip: !installed && "functions/node_modules is not installed", timeout: 120000 }, async () => {
  const pg = new PGlite();
  for (const f of migrationFiles()) {
    const plan = migrationPlan(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
    if (!plan.alone) await pg.exec(plan.statements[0]);
    else for (const statement of plan.statements) await pg.query(statement);
  }
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  const app = await loadFunctions(cfg, null, { driver, secrets: { EXT_TOKEN_KEY: "test-key", OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-ant-test", JW_PUSH_VAPID_PRIVATE: "never-given" } });
  const db = app.runtime.state.db;
  const { recheckJobPlaces, extractLocationTokens, ADMIN_UID } = require("../../functions/index.js").__internals;
  const owner = `users/${ADMIN_UID}`;
  await db.doc(owner).set({ accountStatus: "active", role: "admin" });
  await db.doc("users/second").set({ accountStatus: "active" });

  // Saved as it was on the day: the old rules' reading is on the job.
  const saved = (locationName, countries) => ({ title: "Senior Backend Engineer", companyName: "Example Co", locationName, locationTokens: extractLocationTokens(locationName), countries, isRemote: true,
    place: { v: 1, inUS: true, why: "us-place", remote: true, countries, city: "Albany", state: "NY", zip: "12207", display: "Albany, NY 12207", cityWhy: "single listed city" } });
  await db.doc(`${owner}/jobs/abroad1`).set(saved(LIST, LIST.split("; ").map((c) => c.toUpperCase())));
  // A board that gives its countries and a text the text rules alone would keep: only the board's list takes it out.
  await db.doc(`${owner}/jobs/abroad2`).set(saved("Georgia; Malta", ["GEORGIA", "MALTA"]));
  await db.doc(`${owner}/jobs/us1`).set(saved("Austin, TX", ["US"]));
  await db.doc(`${owner}/jobs/us2`).set(saved("Malta, NY", []));
  for (const u of [owner, "users/second"]) for (const id of ["abroad1", "abroad2", "us1"]) await db.doc(`${u}/jobScores/${id}`).set({ score: 87 });

  const stopped = { status: "needs_attention", jobId: "abroad1", formKey: "ashby|example|p1", retryRequested: "2026-12-29T09:57:53.326Z", retryPriority: true, retryApplyUrl: "https://jobs.ashbyhq.com/example/p1/application" };
  await db.doc(`${owner}/applications/ashby|example|p1`).set(stopped);
  await db.doc("users/second/applications/ashby|example|p1").set({ status: "in_progress", jobId: "abroad1", formKey: "ashby|example|p1" });
  await db.doc(`${owner}/applications/ashby|example|p2`).set({ status: "submitted", jobId: "abroad2", formKey: "ashby|example|p2", submittedAt: "2026-12-29T09:00:00.000Z" });
  await db.doc("users/second/applications/ashby|example|p2").set({ status: "dismissed", jobId: "abroad2", dismissReason: "posting closed", dismissedAt: "2026-12-28T00:00:00.000Z" });
  await db.doc(`${owner}/applications/ashby|example|p3`).set({ status: "needs_attention", jobId: "us1", formKey: "ashby|example|p3" });

  const out = await recheckJobPlaces(ADMIN_UID, { force: true });
  assert.equal(out.seen, 4);
  assert.equal(out.removed, 2);
  assert.deepEqual(out.why, { "abroad-board": 1, "abroad-location": 1 });
  assert.equal(out.closed, 2);

  const ids = async (path) => (await db.collection(path).get()).docs.map((d) => d.id).sort();
  assert.deepEqual(await ids(`${owner}/jobs`), ["us1", "us2"]);
  assert.deepEqual(await ids(`${owner}/jobScores`), ["us1"]);
  assert.deepEqual(await ids("users/second/jobScores"), ["us1"]);

  const app1 = (await db.doc(`${owner}/applications/ashby|example|p1`).get()).data();
  assert.equal(app1.status, "dismissed");
  assert.equal(app1.dismissReason, "the job is outside the United States");
  assert.ok(app1.dismissedAt && app1.updatedAt);
  assert.equal(app1.formKey, stopped.formKey, "the rest of the record is kept");
  assert.equal((await db.doc("users/second/applications/ashby|example|p1").get()).data().status, "dismissed");
  // Sent, or closed before for another reason: left exactly as they were.
  const sent = (await db.doc(`${owner}/applications/ashby|example|p2`).get()).data();
  assert.equal(sent.status, "submitted");
  assert.equal(sent.dismissReason, undefined);
  assert.equal((await db.doc("users/second/applications/ashby|example|p2").get()).data().dismissReason, "posting closed");
  assert.equal((await db.doc(`${owner}/applications/ashby|example|p3`).get()).data().status, "needs_attention");

  // The same rules a second time: nothing is read again.
  const again = await recheckJobPlaces(ADMIN_UID);
  assert.equal(again.skipped, true);
  await pg.close();
});
