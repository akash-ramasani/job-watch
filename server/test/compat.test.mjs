import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { scenario } from "./compat-scenario.mjs";

const require = createRequire(import.meta.url);
const { Firestore, Timestamp, FieldValue, FieldPath, encode, decode } = require("../compat/firestore.cjs");

/** The adapter on an in-memory PostgreSQL (PGlite), with the real migration. */
export async function memoryDb(opts) {
  const pg = new PGlite();
  for (const f of ["002_docs.sql", "003_docs_meta.sql"]) await pg.exec(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  return { db: new Firestore(driver, opts), pg };
}

test("the same answers as Firestore, step by step", async () => {
  const expected = JSON.parse(fs.readFileSync(new URL("./fixtures/firestore-transcript.json", import.meta.url), "utf8"));
  const { db } = await memoryDb();
  const got = await scenario(db, { Timestamp, FieldValue, FieldPath }, "awsCompatTests/run-test");
  for (const step of Object.keys(expected)) assert.deepEqual(got[step], expected[step], `step "${step}"`);
  assert.deepEqual(Object.keys(got), Object.keys(expected));
});

test("values survive storage: times to the microsecond, bytes, nesting", () => {
  const v = { at: new Timestamp(1798425363, 331000000), bin: Buffer.from([0, 255, 7]), list: [1, { deep: Timestamp.fromMillis(5) }], n: null, inf: Infinity };
  const back = decode(JSON.parse(JSON.stringify(encode(v))));
  assert.equal(back.at.toMillis(), 1798425363331);
  assert.ok(back.at instanceof Timestamp && back.at.isEqual(v.at));
  assert.deepEqual([...back.bin], [0, 255, 7]);
  assert.equal(back.list[1].deep.toMillis(), 5);
  assert.equal(back.inf, Infinity);
  assert.deepEqual(JSON.parse(JSON.stringify(v.at)), { _seconds: 1798425363, _nanoseconds: 331000000 }); // as firebase-admin prints one
});

test("a range with an order and a list filter, as the assistant's job search asks (needs an index on Firestore)", async () => {
  const { db } = await memoryDb();
  const col = db.collection("users/u/jobs");
  const day = (d) => Timestamp.fromDate(new Date(`2026-12-${d}T00:00:00Z`));
  await col.doc("a").set({ sourceUpdatedTs: day(20), stateCodes: ["CA"], title: "A", jd: "x".repeat(5000) });
  await col.doc("b").set({ sourceUpdatedTs: day(22), stateCodes: ["CA", "NY"], title: "B" });
  await col.doc("c").set({ sourceUpdatedTs: day(24), stateCodes: ["NY"], title: "C" });
  await col.doc("d").set({ sourceUpdatedTs: day(10), stateCodes: ["CA"], title: "D" });
  const snap = await col.where("sourceUpdatedTs", ">=", day(15)).orderBy("sourceUpdatedTs", "desc").select("title", "stateCodes").where("stateCodes", "array-contains", "CA").limit(10).get();
  assert.deepEqual(snap.docs.map((d) => [d.id, d.data()]), [["b", { title: "B", stateCodes: ["CA", "NY"] }], ["a", { title: "A", stateCodes: ["CA"] }]]);
  assert.deepEqual((await col.where("status", "in", ["x"]).get()).size, 0);
  // A field too long for the row's summary is still filtered and selected right.
  const long = "L".repeat(2000);
  await col.doc("e").set({ sourceUpdatedTs: day(25), stateCodes: ["CA"], title: long, big: { a: "x".repeat(1000), n: 7 } });
  assert.deepEqual((await col.where("title", "==", long).select("title").get()).docs.map((d) => [d.id, d.data().title.length]), [["e", 2000]]);
  assert.deepEqual((await col.where("big.n", "==", 7).get()).docs.map((d) => d.id), ["e"]);
  assert.deepEqual((await col.orderBy("title", "desc").limit(1).get()).docs.map((d) => d.id), ["e"]);
  const scores = db.collection("users/u/jobScores");
  await scores.doc("1").set({ score: 70 }); await scores.doc("2").set({ score: 90 });
  assert.deepEqual((await scores.where("score", ">=", 60).orderBy("score", "desc").limit(5).get()).docs.map((d) => d.id), ["2", "1"]);
});

test("every changed document is reported inside its own transaction (what triggers hang on)", async () => {
  const seen = [];
  const { db } = await memoryDb({ onWrite: async (_q, e) => { seen.push([e.path, e.before, e.after]); }, wantsBefore: (p) => p.includes("/applications/") });
  await db.doc("users/u/applications/x").set({ status: "in_progress" });
  await db.doc("users/u/applications/x").set({ status: "submitted" });
  await db.doc("users/u/scoreQueue/q1").create({ jobIds: ["a"] });
  await db.doc("users/u/applications/x").delete();
  assert.deepEqual(seen, [
    ["users/u/applications/x", null, { status: "in_progress" }],
    ["users/u/applications/x", { status: "in_progress" }, { status: "submitted" }],
    ["users/u/scoreQueue/q1", null, { jobIds: ["a"] }],
    ["users/u/applications/x", { status: "submitted" }, null],
  ]);
});

test("expired jobs, scores and sync runs are removed, as Firestore's TTL did; nothing else is", async () => {
  const { expireDocuments } = await import("../lib/ttl.mjs");
  const { db, pg } = await memoryDb();
  const now = Date.parse("2026-12-28T00:00:00Z"), at = (h) => Timestamp.fromMillis(now + h * 3600000);
  await db.doc("users/u/jobs/old").set({ expireAt: at(-1) });
  await db.doc("users/u/jobs/new").set({ expireAt: at(5) });
  await db.doc("users/u/jobs/none").set({ title: "no expiry" });
  await db.doc("users/u/jobs/text").set({ expireAt: "2020-01-01" }); // not a time: Firestore's TTL ignores it too
  await db.doc("users/v/jobScores/old").set({ expireAt: at(-48) });
  await db.doc("users/u/syncRuns/old").set({ expireAt: at(-1) });
  await db.doc("users/u/applications/old").set({ expireAt: at(-1) }); // no policy on applications
  await db.doc("users/u/myjobs/old").set({ expireAt: at(-1) }); // a different collection that only ends the same
  await db.doc("users/u/workdayTraces/old").set({ expireAt: at(-1), kind: "step" });
  await db.doc("users/u/workdayTraces/kept").set({ kind: "step" }); // written before traces had an expiry: stays
  assert.deepEqual(await expireDocuments((sql, params) => pg.query(sql, params), { now }), { jobs: 1, jobScores: 1, syncRuns: 1, workdayTraces: 1, oracleTraces: 0 });
  assert.deepEqual((await pg.query("select path from docs order by path")).rows.map((r) => r.path), ["users/u/applications/old", "users/u/jobs/new", "users/u/jobs/none", "users/u/jobs/text", "users/u/myjobs/old", "users/u/workdayTraces/kept"]);
  assert.deepEqual(await expireDocuments((sql, params) => pg.query(sql, params), { now }), { jobs: 0, jobScores: 0, syncRuns: 0, workdayTraces: 0, oracleTraces: 0 });
  // More expired than one round takes: it goes round again until a round comes back short.
  for (let i = 0; i < 7; i++) await db.doc(`users/u/jobs/gone${i}`).set({ expireAt: at(-2 - i) });
  assert.equal((await expireDocuments((sql, params) => pg.query(sql, params), { now, limit: 3 })).jobs, 7);
  for (let i = 0; i < 7; i++) await db.doc(`users/u/jobs/gone${i}`).set({ expireAt: at(-2 - i) });
  assert.equal((await expireDocuments((sql, params) => pg.query(sql, params), { now, limit: 3, rounds: 2 })).jobs, 6, "a pass has an end");
});

test("values made by the real firebase-admin (a script's FieldValue, its Timestamp) are understood, not stored as maps", async () => {
  class ServerTimestampTransform {}
  class NumericIncrementTransform { constructor(n) { this.operand = n; } }
  class ArrayUnionTransform { constructor(...e) { this.elements = e; } }
  class DeleteTransform {}
  class TheirTimestamp { constructor(ms) { this.ms = ms; this.nanoseconds = (ms % 1000) * 1e6; } toMillis() { return this.ms; } toDate() { return new Date(this.ms); } }
  class OddTransform {}
  const { db } = await memoryDb();
  const ref = db.doc("users/u/settings/x");
  await ref.set({ n: 1, list: ["a"], gone: true, at: new TheirTimestamp(1798425363331) });
  await ref.set({ n: new NumericIncrementTransform(2), list: new ArrayUnionTransform("b"), gone: new DeleteTransform(), stamped: new ServerTimestampTransform(), nested: { when: new TheirTimestamp(5) } }, { merge: true });
  const d = (await ref.get()).data();
  assert.deepEqual([d.n, d.list, "gone" in d], [3, ["a", "b"], false]);
  assert.ok(d.at instanceof Timestamp && d.at.toMillis() === 1798425363331 && d.nested.when.toMillis() === 5);
  assert.ok(d.stamped instanceof Timestamp && Math.abs(d.stamped.toMillis() - Date.now()) < 5000);
  await assert.rejects(ref.update({ x: new OddTransform() }), /cannot be stored/);
});
