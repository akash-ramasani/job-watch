// What was changed on 2026-12-29 so the data layer holds up with more people and more rows: lookups by a field's
// value use an index (migrations 004-006, firestore.cjs INDEXED_EQ), the expiry job reads what has expired and not
// the table, and a bulk write that fails reaches its handler.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { migrationFiles, migrationPlan } from "../migrate.mjs";

const require = createRequire(import.meta.url);
const { Firestore, Timestamp } = require("../compat/firestore.cjs");

// The migrations as the deploy runs them: a file in one piece, or (indexes built without stopping writes) one
// statement at a time, exactly as written.
async function applyMigrations(pg) {
  for (const f of migrationFiles()) {
    const plan = migrationPlan(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
    if (!plan.alone) await pg.exec(plan.statements[0]);
    else for (const statement of plan.statements) await pg.query(statement);
  }
}
async function memoryDb() {
  const pg = new PGlite();
  await applyMigrations(pg);
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  return { pg, db: new Firestore(driver) };
}

test("a lookup by an indexed field is answered from its index, and gives what it gave before", async () => {
  const { pg, db } = await memoryDb();
  // 3,000 jobs under one owner, as the shared corpus is; a few carry the id asked for.
  await pg.query(`insert into docs (path, parent, id, data)
    select 'users/o/jobs/j' || n, 'users/o/jobs', 'j' || n,
           jsonb_build_object('externalId', case when n % 1000 = 7 then 'R-7' else 'X-' || n end, 'title', 'Engineer ' || n, 'companyName', 'Co' || (n % 50), 'fullDescription', repeat('long text ', 60))
      from generate_series(1, 3000) n`);
  await db.doc("users/o/jobs/num").set({ externalId: 7, title: "a number, not the text" });
  await db.doc("users/o/jobs/big").set({ externalId: "R-7".padEnd(400, "x") });
  await pg.query("analyze docs");
  const q = db.collection("users/o/jobs").where("externalId", "==", "R-7");
  const got = (await q.get()).docs.map((d) => d.id).sort();
  assert.deepEqual(got, ["j1007", "j2007", "j7"]);
  const { where, params } = q._sql();
  const plan = (await pg.query(`explain select path from docs where ${where}`, params)).rows.map((r) => r["QUERY PLAN"]).join("\n");
  assert.match(plan, /docs_eq_external_id/, plan);
  // With a limit and a second condition, as the callers ask (functions/lib/apply/ai-text.cjs).
  assert.equal((await db.collection("users/o/jobs").where("externalId", "==", "R-7").where("companyName", "==", "Co7").limit(5).get()).size, 3);
  assert.equal((await db.collection("users/o/jobs").where("externalId", "==", "nothing").limit(1).get()).empty, true);
  // "in" over an indexed field (the open statuses of the Applications counts) and a field with no index: as before.
  await db.doc("users/o/applications/a1").set({ status: "ready", formKey: "greenhouse|x|1", jobId: "greenhouse|f|1" });
  await db.doc("users/o/applications/a2").set({ status: "submitted", formKey: "greenhouse|x|2", jobId: "greenhouse|f|2" });
  await db.doc("users/o/applications/a3").set({ status: "error", formKey: "greenhouse|x|3" });
  assert.deepEqual((await db.collection("users/o/applications").where("status", "in", ["ready", "error", "in_progress"]).get()).docs.map((d) => d.id).sort(), ["a1", "a3"]);
  assert.deepEqual((await db.collection("users/o/applications").where("formKey", "==", "greenhouse|x|2").get()).docs.map((d) => d.id), ["a2"]);
  assert.deepEqual((await db.collection("users/o/jobs").where("title", "==", "Engineer 12").get()).docs.map((d) => d.id), ["j12"]);
  // A value too long for the index's words is still found the strict way.
  assert.deepEqual((await db.collection("users/o/jobs").where("externalId", "==", "R-7".padEnd(400, "x")).get()).docs.map((d) => d.id), ["big"]);
  assert.deepEqual((await db.collection("users/o/jobs").where("externalId", "==", 7).get()).docs.map((d) => d.id), ["num"]);
});

test("the expiry job finds expired rows through the index on their time", async () => {
  const { pg, db } = await memoryDb();
  await pg.query(`insert into docs (path, parent, id, data)
    select 'users/o/jobScores/s' || n, 'users/o/jobScores', 's' || n, jsonb_build_object('score', n % 100, 'expireAt', jsonb_build_object('$ts', (1798500000000 + n * 60000)::bigint * 1000))
      from generate_series(1, 4000) n`);
  await pg.query("analyze docs");
  const now = 1798500000000 + 25 * 60000;
  const plan = (await pg.query(`explain select path from docs where meta ? 'expireAt' and fs_num(meta -> 'expireAt') <= $2::numeric and (parent = $1 or parent like '%/' || $1) and fs_rank(meta -> 'expireAt') = 3 order by fs_num(meta -> 'expireAt') limit $3`, ["jobScores", String(now * 1000), 5000])).rows.map((r) => r["QUERY PLAN"]).join("\n");
  assert.match(plan, /docs_expire/, plan);
  const { expireDocuments } = await import("../lib/ttl.mjs");
  assert.equal((await expireDocuments((sql, params) => pg.query(sql, params), { now })).jobScores, 25);
  assert.equal((await db.collection("users/o/jobScores").count().get()).data().count, 3975);
});

test("a bulk write that fails is told to the handler, tried again when it says so, and never left unhandled", async () => {
  const { db } = await memoryDb();
  const seen = [];
  let failing = 2;
  const real = db._write.bind(db);
  // The first two tries of "bad" fail; a write of "worse" always fails.
  db._write = async (ops) => {
    if (ops.some((o) => o.path.endsWith("/worse"))) throw Object.assign(new Error("timeout exceeded when trying to connect"), { code: "X" });
    if (ops.some((o) => o.path.endsWith("/bad")) && failing > 0) { if (ops.length === 1) failing--; throw new Error("aborted"); }
    return real(ops);
  };
  const bw = db.bulkWriter();
  bw.onWriteError((err) => { seen.push([err.documentRef.path, err.failedAttempts, err.message]); return /aborted/.test(err.message) && err.failedAttempts < 5; });
  bw.set(db.doc("users/o/jobs/good"), { a: 1 });
  bw.set(db.doc("users/o/jobs/bad"), { a: 2 });
  const lost = bw.set(db.doc("users/o/jobs/worse"), { a: 3 }); // not awaited by the sync: must not bring the process down
  await bw.close();
  assert.deepEqual((await db.collection("users/o/jobs").get()).docs.map((d) => d.id).sort(), ["bad", "good"]);
  assert.deepEqual(seen.map((s) => s.slice(0, 2)), [["users/o/jobs/bad", 1], ["users/o/jobs/bad", 2], ["users/o/jobs/worse", 1]]);
  await assert.rejects(lost, /timeout exceeded/);
  void Timestamp;
});

test("the sweep asks a board about a record nothing will retry once an hour, not at every sweep", async () => {
  const { db } = await memoryDb();
  const { sweepApplications } = require("../../functions/lib/apply/sweep.cjs");
  const now = Date.parse("2026-12-29T12:00:00Z"), iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const u = "users/u1";
  await db.doc(u).set({ status: "active" });
  await db.doc(`${u}/resume/profile`).set({ summary: "Software engineer", skillGroups: [{ label: "Languages", skills: ["Python"] }] });
  await db.doc(`${u}/settings/preferences`).set({ autoApplyRetryMinScore: 0 });
  // Tried three times already; and one that still has tries left.
  await db.doc(`${u}/applications/parked`).set({ status: "error", formKey: "greenhouse|acme|111", jobTitle: "Software Engineer", companyName: "Acme", startedAt: iso(600), lastStartedAt: iso(300), updatedAt: iso(300), retrySweeps: 3 });
  await db.doc(`${u}/applications/open`).set({ status: "error", formKey: "greenhouse|beta|222", jobTitle: "Software Engineer", companyName: "Beta", startedAt: iso(600), lastStartedAt: iso(300), updatedAt: iso(300) });
  const asked = [];
  const fetch = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => ({ title: "Software Engineer", content: "Build backend services in Python on AWS.", questions: [] }) }; };
  const run = (at) => sweepApplications({ db, uid: "u1", adminUid: "u1", fetch, now: at });
  const first = await run(now);
  assert.equal(asked.filter((x) => x.includes("/acme/")).length, 1, "asked once");
  assert.equal(first.outcomes.triedEnough, 1);
  assert.ok((await db.doc(`${u}/applications/parked`).get()).data().postingCheckedAt, "and the time of the asking is kept");
  // Five minutes later: the parked one is not asked about again.
  asked.length = 0;
  const second = await run(now + 5 * 60000);
  assert.equal(asked.filter((x) => x.includes("/acme/")).length, 0);
  assert.equal(second.outcomes.triedEnough, 1);
  // After an hour it is.
  asked.length = 0;
  await run(now + 61 * 60000);
  assert.equal(asked.filter((x) => x.includes("/acme/")).length, 1);
});

test("a shared document watched by many sockets is read once per change, and each socket keeps a mark, not the text", async () => {
  const { dataApi, LiveHub } = await import("../lib/data-api.mjs");
  const { db } = await memoryDb();
  const A = "7Tojjo8l5PZIYctPmdwncf7PC133";
  const shared = `users/${A}/aggregations/recentJobs`;
  await db.doc(shared).set({ jobs: Array.from({ length: 50 }, (_, i) => ({ id: `j${i}`, title: `Engineer ${i}` })), count: 50 });
  await db.doc(`users/${A}/settings/scoring`).set({ secret: true });
  const api = dataApi(db);
  let reads = 0;
  const readDocs = api.readDocs; api.readDocs = async (paths) => { reads++; return readDocs(paths); };
  const hub = new LiveHub({ liveSpreadMs: 0 }, api, async (token) => ({ uid: token, exp: Date.now() / 1000 + 3600 }));
  const mk = () => { const got = []; const handlers = {}; const ws = { readyState: 1, send: (text) => got.push(JSON.parse(text)), on: (ev, fn) => { handlers[ev] = fn; } }; return { got, ws, say: hub.attach(ws), close: () => handlers.close?.() }; };
  const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
  const tabs = Array.from({ length: 40 }, mk);
  for (const [i, t] of tabs.entries()) { await t.say({ t: "auth", token: `user${i}` }); t.got.length = 0; }
  await Promise.all(tabs.map((t) => t.say({ t: "sub", id: 7, doc: shared })));
  assert.ok(tabs.every((t) => t.got.length === 1 && t.got[0].t === "snap" && t.got[0].id === 7 && t.got[0].doc.data.count === 50), "every tab has the list");
  assert.equal(reads, 1, "40 tabs opening together: one read");
  for (const t of tabs) t.got.length = 0;

  // The list is rewritten: one read, 40 sends of the same document.
  await db.doc(shared).set({ jobs: [{ id: "j0", title: "New" }], count: 1 });
  hub.changed(shared); hub.changed(shared);
  await settle();
  assert.equal(reads, 2);
  assert.ok(tabs.every((t) => t.got.length === 1 && t.got[0].doc.data.count === 1));
  const sub = [...hub.sockets][0].subs.get(7);
  assert.ok(typeof sub.last === "string" && sub.last.length < 80, "a mark is kept per subscription, not the text");
  for (const t of tabs) t.got.length = 0;
  // A notice with nothing new: one read, nothing sent.
  hub.changed(shared);
  await settle();
  assert.equal(reads, 3);
  assert.ok(tabs.every((t) => t.got.length === 0));

  // Someone else's private document is refused to each one who asks, whatever the others may read.
  await tabs[0].say({ t: "sub", id: 8, doc: `users/${A}/settings/scoring` });
  assert.deepEqual(tabs[0].got.pop(), { t: "err", id: 8, code: "permission-denied" });

  // A read that fails for the server's own reason: nothing is ended, and the next try delivers.
  let fail = true;
  api.readDocs = async (paths) => { reads++; if (fail) { fail = false; throw new Error("timeout exceeded when trying to connect"); } return readDocs(paths); };
  await db.doc(shared).set({ jobs: [], count: 0 });
  hub.changed(shared);
  await settle(400);
  assert.ok(tabs.every((t) => t.got.length === 1 && t.got[0].t === "snap" && t.got[0].doc.data.count === 0), "delivered on the retry, no error sent");
  // Not a document: refused as a bad request, not tried again.
  await tabs[0].say({ t: "sub", id: 9, doc: "users" });
  assert.deepEqual(tabs[0].got.pop(), { t: "err", id: 9, code: "invalid-argument" });
  assert.equal([...hub.sockets][0].subs.has(9), false);
  // Closing the tabs empties the maps: nothing is kept for sockets that are gone.
  for (const t of tabs) t.close();
  assert.equal(hub.docSubs.size, 0);
  assert.equal(hub.sockets.size, 0);
});

test("a connection the database ends in the middle of a transaction fails that transaction only", async () => {
  const { pgDriver } = require("../compat/firestore.cjs");
  const { EventEmitter } = await import("node:events");
  const released = [];
  class Client extends EventEmitter {
    constructor() { super(); this.dead = false; }
    async query(sql) { if (this.dead) throw new Error("Client has encountered a connection error and is not queryable"); return { rows: [], sql }; }
    release(err) { released.push(err || null); }
  }
  let client;
  const driver = pgDriver({ connect: async () => (client = new Client()), query: async () => ({ rows: [] }) });
  // The database ends the session while the transaction waits; no listener of ours would mean an uncaught "error".
  await assert.rejects(driver.tx(async (query) => {
    await query("select 1");
    client.dead = true;
    client.emit("error", new Error("terminating connection due to idle-in-transaction timeout"));
    await query("select 2");
  }), /not queryable/);
  assert.equal(released.length, 1);
  assert.match(released[0].message, /idle-in-transaction/, "the connection is thrown away, not put back");
  assert.equal(client.listenerCount("error"), 0, "and nothing is left listening on it");
  // An ordinary transaction gives its connection back whole.
  await driver.tx(async (query) => { await query("select 1"); });
  assert.equal(released[1], null);
});

test("the costly calls ask for an invited account, and AI scoring leaves out accounts that cannot sign in", { skip: !fs.existsSync(new URL("../../functions/node_modules/openai", import.meta.url)) && "functions/node_modules is not installed", timeout: 120000 }, async () => {
  const { readConfig } = await import("../lib/config.mjs");
  const { loadFunctions } = await import("../lib/functions-host.mjs");
  const { fileURLToPath } = await import("node:url");
  const cfg = readConfig({ DB_HOST: "x", DB_NAME: "jobwatch", DB_APP_SECRET: "s", FILES_BUCKET: "f", BACKUPS_BUCKET: "b", FUNCTIONS_DIR: fileURLToPath(new URL("../../functions", import.meta.url)) });
  const pg = new PGlite();
  await applyMigrations(pg);
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  const app = await loadFunctions(cfg, null, { driver, secrets: { EXT_TOKEN_KEY: "test-key", OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-ant-test", JW_PUSH_VAPID_PRIVATE: "never-given" } });
  const db = app.runtime.state.db;
  const call = (fn, uid, data = {}) => app.functions.get(fn).handler({ data, auth: uid ? { uid, token: {} } : null, rawRequest: { headers: {} }, acceptsStreaming: false });
  const past = Timestamp.fromMillis(Date.now() - 86400000), ahead = Timestamp.fromMillis(Date.now() + 86400000);
  await db.doc("users/invited").set({ accountStatus: "active", aiAccess: true });
  await db.doc("users/gone").set({ accountStatus: "deactivated", aiAccess: true });
  await db.doc("users/lapsed").set({ accountStatus: "trial", trialEndsAt: past, aiAccess: true });
  await db.doc("users/trying").set({ accountStatus: "trial", trialEndsAt: ahead, aiAccess: true });
  await db.doc("users/plain").set({ accountStatus: "active", aiAccess: false });
  // A sign-in with no profile (made without an invite) is not a user.
  for (const fn of ["recordApplication", "saveApplicationRecord", "compileResumePdf", "prepareGenericApplication", "prepareGreenhouseApplication", "prepareAshbyApplication", "prepareLeverApplication", "registerExtensionPush", "freshJobText"]) {
    assert.ok(app.functions.has(fn), fn);
    await assert.rejects(call(fn, "nobody"), (e) => e.code === "permission-denied", `${fn}: no profile`);
    await assert.rejects(call(fn, "gone"), (e) => e.code === "permission-denied", `${fn}: deactivated`);
    await assert.rejects(call(fn, null), (e) => e.code === "unauthenticated", `${fn}: no sign-in`);
  }
  // An invited account gets past the gate: it is told what is wrong with its empty request, not that it may not ask.
  await assert.rejects(call("recordApplication", "invited"), (e) => e.code === "invalid-argument");
  await assert.rejects(call("registerExtensionPush", "invited"), (e) => e.code === "invalid-argument");
  // Scored with AI: the owner, and each account with the flag that can still sign in.
  const internals = require("../../functions/index.js").__internals;
  assert.deepEqual((await internals.listAiEnabledUserIds()).sort(), [internals.ADMIN_UID, "invited", "trying"].sort());
});

test("a migration that builds an index without stopping writes is run one statement at a time", () => {
  const plain = migrationPlan("-- a table\ncreate table t (a int);\ncreate index t_a on t (a);\n");
  assert.equal(plain.alone, false);
  assert.equal(plain.statements.length, 1, "an ordinary file is one piece, in one transaction");
  const files = migrationFiles().filter((f) => f >= "004");
  assert.deepEqual(files, ["004_eq_indexes.sql", "005_eq_indexes_more.sql", "006_expire_index.sql"]);
  const made = [];
  for (const f of files) {
    const plan = migrationPlan(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
    assert.equal(plan.alone, true, f);
    // Each index is dropped, then built, both without holding the table; nothing else is in these files.
    for (let i = 0; i < plan.statements.length; i += 2) {
      const name = /^drop index concurrently if exists (\w+)$/.exec(plan.statements[i])?.[1];
      assert.ok(name, `${f}: ${plan.statements[i]}`);
      assert.match(plan.statements[i + 1], new RegExp(`^create index concurrently ${name} on docs \\(`), f);
      assert.ok(!plan.statements[i + 1].includes(";"));
      made.push(name);
    }
  }
  assert.deepEqual(made, ["docs_eq_external_id", "docs_eq_form_key", "docs_eq_job_id", "docs_eq_company_name", "docs_eq_status", "docs_eq_sig", "docs_expire"]);
});
