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
