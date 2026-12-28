import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { dataApi, LiveHub } from "../lib/data-api.mjs";
import { ADMIN_UID, Denied } from "../lib/rules.mjs";

const require = createRequire(import.meta.url);
const { Firestore, Timestamp, FieldValue } = require("../compat/firestore.cjs");
const A = ADMIN_UID, me = { uid: "me" }, other = { uid: "other" }, admin = { uid: A };

async function setup() {
  const pg = new PGlite();
  for (const f of ["002_docs.sql", "003_docs_meta.sql"]) await pg.exec(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  const db = new Firestore(driver, { notify: true });
  await db.doc("users/me").set({ email: "me@example.com", accountStatus: "trial", aiAccess: false });
  await db.doc("users/other").set({ email: "other@example.com" });
  await db.doc("users/me/applications/a1").set({ status: "submitted", company: "Acme", at: Timestamp.fromMillis(1000) });
  await db.doc("users/me/applications/a2").set({ status: "ready", company: "Beta", at: Timestamp.fromMillis(2000) });
  await db.doc("users/other/applications/b1").set({ status: "submitted" });
  await db.doc(`users/${A}/jobs/j1`).set({ title: "Engineer" });
  await db.doc(`users/${A}/aggregations/allJobs`).set({ jobs: [1, 2] });
  await db.doc(`users/${A}/settings/scoring`).set({ secret: true });
  await db.doc("invites/CODE").set({ used: false, expiresAt: null, accountType: "trial", trialDays: 0 });
  return { db, api: dataApi(db) };
}

test("reads go through the rules", async () => {
  const { api } = await setup();
  assert.deepEqual((await api.getDocs(me, ["users/me", "users/me/applications/a1", "users/me/applications/nope"])).map((d) => [d.id, d.exists]), [["me", true], ["a1", true], ["nope", false]]);
  assert.deepEqual((await api.getDocs(me, ["users/me/applications/a1"]))[0].data, { status: "submitted", company: "Acme", at: { $ts: 1000000 } });
  await assert.rejects(api.getDocs(me, ["users/me", "users/other"]), Denied);
  await assert.rejects(api.getDocs(me, [`users/${A}/settings/scoring`]), Denied);
  await assert.rejects(api.getDocs(null, ["users/me"]), Denied);
  assert.equal((await api.getDocs(null, ["invites/CODE"]))[0].exists, true);
  assert.deepEqual((await api.getDocs(me, [`users/${A}/jobs/j1`, `users/${A}/aggregations/allJobs`])).map((d) => d.exists), [true, true]);
  await assert.rejects(api.getDocs(me, ["users"]), /document paths/);

  const q = (who, query) => api.runQuery(who, query).then((docs) => docs.map((d) => d.id));
  assert.deepEqual(await q(me, { parent: "users/me/applications", filters: [{ field: "status", op: "==", value: "submitted" }] }), ["a1"]);
  assert.deepEqual(await q(me, { parent: "users/me/applications", orders: [{ field: "at", dir: "desc" }], limit: 1 }), ["a2"]);
  assert.deepEqual(await q(me, { parent: "users/me/applications", filters: [{ field: "at", op: ">=", value: { $ts: 1500000 } }] }), ["a2"]);
  assert.deepEqual(await q(me, { parent: `users/${A}/jobs` }), ["j1"]);
  await assert.rejects(q(me, { parent: "users/other/applications" }), Denied);
  await assert.rejects(q(me, { parent: "users" }), Denied);
  await assert.rejects(q(me, { parent: `users/${A}/aggregations` }), Denied);
  assert.deepEqual((await q(admin, { parent: "users" })).sort(), ["me", "other"]);
  await assert.rejects(q(me, { parent: "users/me" }), /collection path/);
  await assert.rejects(q(me, { parent: "users/me/applications", filters: [{ field: "x", op: "not-in", value: [1] }] }), /not supported/);
});

test("writes go through the rules, all of them or none", async () => {
  const { db, api } = await setup();
  await api.write(me, [
    { type: "set", path: "users/me/settings/preferences", data: { theme: "light", savedAt: { $fv: "serverTimestamp" }, tags: { $fv: "arrayUnion", els: ["a", "b"] } }, options: { merge: true } },
    { type: "update", path: "users/me/applications/a2", data: { status: "dismissed", "meta.reason": "closed", tries: { $fv: "increment", n: 2 }, company: { $fv: "delete" } } },
    { type: "delete", path: "users/me/applications/a1" },
    { type: "create", path: "users/me/chatHistory/c1", data: { at: { $ts: 5000000 } } },
  ]);
  const prefs = (await db.doc("users/me/settings/preferences").get()).data();
  assert.equal(prefs.theme, "light");
  assert.ok(prefs.savedAt instanceof Timestamp && Math.abs(prefs.savedAt.toMillis() - Date.now()) < 5000);
  assert.deepEqual(prefs.tags, ["a", "b"]);
  assert.deepEqual((await db.doc("users/me/applications/a2").get()).data().meta, { reason: "closed" });
  const a2 = (await db.doc("users/me/applications/a2").get()).data();
  assert.deepEqual([a2.status, a2.tries, "company" in a2], ["dismissed", 2, false]);
  assert.equal((await db.doc("users/me/applications/a1").get()).exists, false);
  assert.equal((await db.doc("users/me/chatHistory/c1").get()).get("at").toMillis(), 5000);

  // One refused write refuses the batch: the first of these two is not made either.
  await assert.rejects(api.write(me, [{ type: "set", path: "users/me/settings/x", data: { a: 1 } }, { type: "set", path: "users/other/settings/x", data: { a: 1 } }]), Denied);
  assert.equal((await db.doc("users/me/settings/x").get()).exists, false);
  await assert.rejects(api.write(me, [{ type: "update", path: "users/me", data: { aiAccess: true } }]), Denied);
  await assert.rejects(api.write(me, [{ type: "set", path: "users/me", data: { accountStatus: "active" }, options: { merge: true } }]), Denied);
  await api.write(me, [{ type: "set", path: "users/me", data: { phone: "5551234" }, options: { merge: true } }]);
  await assert.rejects(api.write(null, [{ type: "set", path: "users/me/settings/x", data: {} }]), Denied);
  await assert.rejects(api.write(other, [{ type: "delete", path: "users/me/applications/a2" }]), Denied);
  assert.equal((await db.doc("users/me/applications/a2").get()).exists, true);
});

test("signing up: the invite is marked used, then the profile is made on its terms", async () => {
  const { db, api } = await setup();
  const neu = { uid: "newperson" };
  const profile = { email: "new@example.com", inviteCode: "CODE", accountType: "trial", accountStatus: "trial", aiAccess: false, trialDays: 0, trialEndsAt: null, createdAt: { $fv: "serverTimestamp" } };
  await assert.rejects(api.write(neu, [{ type: "set", path: "users/newperson", data: profile }]), Denied, "not before the invite is used");
  await api.write(neu, [{ type: "set", path: "invites/CODE", data: { used: true, usedBy: "newperson", usedAt: { $fv: "serverTimestamp" } }, options: { merge: true } }]);
  await assert.rejects(api.write(neu, [{ type: "set", path: "users/newperson", data: { ...profile, aiAccess: true } }]), Denied);
  await api.write(neu, [{ type: "set", path: "users/newperson", data: profile }]);
  assert.equal((await db.doc("users/newperson").get()).get("accountStatus"), "trial");
  await assert.rejects(api.write(other, [{ type: "set", path: "invites/CODE", data: { used: true, usedBy: "other" }, options: { merge: true } }]), Denied, "an invite is used once");
});

test("the HTTP answers: 401 without a sign-in, 403 with the wrong one, 400 for a bad request", async () => {
  const { api } = await setup();
  const ask = async (verb, auth, body) => { let out; await api.http(verb, auth, body, (s, b) => { out = [s, b.error?.code || "ok"]; return s; }); return out; };
  assert.deepEqual(await ask("get", me, { paths: ["users/me"] }), [200, "ok"]);
  assert.deepEqual(await ask("get", null, { paths: ["users/me"] }), [401, "unauthenticated"]);
  assert.deepEqual(await ask("get", other, { paths: ["users/me"] }), [403, "permission-denied"]);
  assert.deepEqual(await ask("query", me, { query: { parent: "users/me" } }), [400, "invalid-argument"]);
  assert.deepEqual(await ask("write", me, { ops: [{ type: "update", path: "users/me/settings/none", data: { a: 1 } }] }), [404, "not-found"]);
  assert.deepEqual(await ask("write", me, { ops: [{ type: "create", path: "users/me", data: {} }] }), [409, "already-exists"]);
  assert.deepEqual(await ask("nope", me, {}), [404, "not-found"]);
});

test("live reads: the first result at once, a new one when a covered document changes, nothing for others' data", async () => {
  const { db, api } = await setup();
  const hub = new LiveHub({}, api, async (token) => { if (token === "bad") throw new Error("no"); return { uid: token, exp: Date.now() / 1000 + 3600 }; });
  const got = [];
  const ws = { readyState: 1, send: (text) => got.push(JSON.parse(text)), on() {} };
  const say = hub.attach(ws);
  const settle = () => new Promise((r) => setTimeout(r, 150));

  await say({ t: "sub", id: 1, doc: "users/me" });
  assert.deepEqual(got.pop(), { t: "err", id: 1, code: "permission-denied" }, "not before signing in");
  await say({ t: "auth", token: "bad" });
  assert.deepEqual(got.pop(), { t: "err", code: "unauthenticated" });
  await say({ t: "auth", token: "me" });
  assert.deepEqual(got.pop(), { t: "ready", uid: "me" });

  await say({ t: "sub", id: 2, doc: "users/me/applications/a1" });
  assert.equal(got.pop().doc.data.company, "Acme");
  await say({ t: "sub", id: 3, delta: true, query: { parent: "users/me/applications", orders: [{ field: "at", dir: "desc" }] } });
  assert.deepEqual(got.pop().docs.map((d) => d.id), ["a2", "a1"]);
  await say({ t: "sub", id: 4, query: { parent: "users/other/applications" } });
  assert.deepEqual(got.pop(), { t: "err", id: 4, code: "permission-denied" });

  // A change to a1: the document's subscription and the collection's query both get a new result.
  await db.doc("users/me/applications/a1").update({ company: "Acme Inc" });
  hub.changed("users/me/applications/a1");
  hub.changed("users/me/applications/a1"); // two notices in a moment are one refresh
  await settle();
  assert.deepEqual(got.map((m) => m.id).sort(), [2, 3]);
  assert.equal(got.find((m) => m.id === 2).doc.data.company, "Acme Inc");
  // The query gets only the document that changed, not its whole result again.
  const d3 = got.find((m) => m.id === 3);
  assert.deepEqual([d3.t, d3.set.map((d) => [d.id, d.data.company]), d3.del, d3.order], ["delta", [["a1", "Acme Inc"]], [], undefined]);
  got.length = 0;

  // A change elsewhere, or one that changes nothing this subscription sees: silence.
  hub.changed("users/other/applications/b1");
  hub.changed("users/me/applications/a1");
  await settle();
  assert.deepEqual(got, []);

  await db.doc("users/me/applications/a3").set({ status: "ready", at: Timestamp.fromMillis(3000) });
  hub.changed("users/me/applications/a3");
  await settle();
  assert.deepEqual(got.map((m) => [m.id, m.t, m.set.map((d) => d.id), m.order.map((p) => p.split("/").pop())]), [[3, "delta", ["a3"], ["a3", "a2", "a1"]]], "a new document comes alone, with the new order");
  got.length = 0;
  // A whole collection (no filter, order or limit), as the Applications page keeps: the written document is read by itself.
  await say({ t: "sub", id: 5, delta: true, query: { parent: "users/me/applications" } });
  await say({ t: "sub", id: 6, query: { parent: "users/me/applications" } }); // a page from before deltas: whole results
  assert.deepEqual(got.pop().docs.map((d) => d.id), ["a1", "a2", "a3"]);
  got.length = 0;
  await db.doc("users/me/applications/a2").update({ company: "Beta LLC" });
  await db.doc("users/me/applications/a0").set({ status: "ready" });
  hub.changed("users/me/applications/a2"); hub.changed("users/me/applications/a0");
  await settle();
  const whole = got.find((m) => m.id === 5);
  assert.deepEqual([whole.t, whole.set.map((d) => d.id).sort(), whole.del, whole.order.map((p) => p.split("/").pop())], ["delta", ["a0", "a2"], [], ["a0", "a1", "a2", "a3"]]);
  got.length = 0;
  await db.doc("users/me/applications/a0").delete();
  hub.changed("users/me/applications/a0");
  await settle();
  assert.deepEqual(got.filter((m) => m.id === 5).map((m) => [m.t, m.set.length, m.del.map((p) => p.split("/").pop())]), [["delta", 0, ["a0"]]]);
  assert.deepEqual(got.filter((m) => m.id === 6).map((m) => [m.t, m.docs.map((d) => d.id)]), [["snap", ["a1", "a2", "a3"]]], "the older page got the whole result again");
  await say({ t: "unsub", id: 5 }); await say({ t: "unsub", id: 6 });
  got.length = 0;
  await say({ t: "unsub", id: 3 });
  await db.doc("users/me/applications/a3").delete();
  hub.changed("users/me/applications/a3");
  await settle();
  assert.deepEqual(got, []);
  assert.ok(FieldValue);
});
