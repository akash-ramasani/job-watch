// One script of database work, run against real Firestore and against server/compat/firestore.cjs. What each
// step returns is written down; the two transcripts must be the same (test/compat.test.mjs holds the PostgreSQL
// one to test/fixtures/firestore-transcript.json, recorded from Firestore by test/compat-record.mjs).
// Only queries Firestore answers without a composite index are here, so it can run in any project.

/** Values as plain JSON: times as { ts }, bytes as { bytes }, a time within a minute of now as "<now>". */
export function plain(v, started = Date.now()) {
  if (v === undefined) return "<undefined>";
  if (v === null || typeof v !== "object") return v;
  if (typeof v.toMillis === "function") { const ms = v.toMillis(); return Math.abs(ms - started) < 120000 ? "<now>" : { ts: ms }; }
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { bytes: Buffer.from(v).toString("hex") };
  if (Array.isArray(v)) return v.map((x) => plain(x, started));
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, plain(v[k], started)]));
}

export async function scenario(db, { Timestamp, FieldValue, FieldPath }, rootPath) {
  const started = Date.now();
  const out = {};
  const P = (v) => plain(v, started);
  const root = db.doc(rootPath);
  const step = async (name, fn) => { try { out[name] = P(await fn()); } catch (e) { out[name] = { error: Number(e.code) || String(e.message).slice(0, 60) }; } };
  const ids = (snap) => snap.docs.map((d) => d.id);
  const t = (iso) => Timestamp.fromDate(new Date(iso));

  // ── one document: types, merge, update, transforms ──
  const a = root.collection("things").doc("a");
  await step("missing", async () => { const s = await a.get(); return [s.exists, s.data(), s.get("x"), s.id]; });
  await a.set({ s: "text", n: 3, f: 1.5, b: true, z: null, m: { x: 1, y: { deep: "d" } }, arr: [1, "two", { three: 3 }], at: t("2026-12-01T10:00:00.123Z"), date: new Date("2026-11-30T00:00:00Z"), bin: Buffer.from("hello") });
  await step("types", async () => { const s = await a.get(); return [s.exists, s.data(), s.get("m.y.deep"), s.get(new FieldPath("m", "x")), s.get("nope"), s.get("m.nope.deeper")]; });
  await a.set({ m: { y: { more: 1 }, w: 2 }, n: FieldValue.increment(2), arr: FieldValue.arrayUnion("two", "four"), gone: FieldValue.delete(), z: FieldValue.delete(), stamped: FieldValue.serverTimestamp() }, { merge: true });
  await step("merge", async () => (await a.get()).data());
  await a.set({ m: { only: true }, s: "kept?", extra: 1 }, { mergeFields: ["m", "extra"] });
  await step("mergeFields", async () => (await a.get()).data());
  await a.update({ "m.only": false, "m.added.deep": 1, f: FieldValue.increment(0.5), arr: FieldValue.arrayRemove("two", 1), b: FieldValue.delete(), "new.map": { k: "v" } });
  await step("update", async () => (await a.get()).data());
  await a.update("s", "pairs", new FieldPath("m", "added"), { replaced: true });
  await step("update pairs", async () => (await a.get()).data());
  await step("update missing", () => root.collection("things").doc("nope").update({ x: 1 }));
  await step("create existing", () => a.create({ x: 1 }));
  await step("create new", async () => { await root.collection("things").doc("made").create({ x: 1, at: FieldValue.serverTimestamp() }); return (await root.collection("things").doc("made").get()).data(); });
  await a.set({ replaced: true });
  await step("set replaces", async () => (await a.get()).data());
  await step("set merge on missing", async () => { const r = root.collection("things").doc("m2"); await r.set({ a: { b: 1 }, n: FieldValue.increment(5), l: FieldValue.arrayRemove(1) }, { merge: true }); return (await r.get()).data(); });
  await step("add", async () => { const r = await root.collection("things").add({ added: true }); return [r.id.length, r.parent.id, (await r.get()).data()]; });
  await step("delete", async () => { await a.delete(); await a.delete(); return (await a.get()).exists; });

  // ── a collection to query ──
  const col = root.collection("jobs");
  const rows = {
    j01: { title: "Engineer", score: 80, tags: ["ca", "ny"], at: t("2026-12-20T00:00:00Z"), open: true, archivedAt: null, mix: 5 },
    j02: { title: "engineer", score: 80, tags: ["ca"], at: t("2026-12-21T00:00:00Z"), open: false, archivedAt: t("2026-12-22T00:00:00Z"), mix: "five" },
    j03: { title: "Designer", score: 55.5, tags: [], at: t("2026-12-19T00:00:00Z"), open: true, archivedAt: null, mix: true },
    j04: { title: "Analyst", score: 91, tags: ["ny", "tx"], at: t("2026-12-22T12:00:00Z"), open: true, mix: null },
    j05: { title: "Zoo keeper", score: 10, at: t("2026-12-18T00:00:00Z"), open: false, archivedAt: null, mix: t("2026-01-01T00:00:00Z") },
    j06: { title: "Écrivain", score: -3, tags: ["ca"], open: true, archivedAt: null, mix: 4.5 },
    "B|x_1": { title: "Ops", score: 80, tags: ["wa"], at: t("2026-12-20T00:00:00Z"), open: true, archivedAt: null, mix: [1] },
    _under: { title: "Under", score: 0, tags: ["ca", "wa"], at: t("2026-12-23T00:00:00Z"), open: false, archivedAt: null, mix: { k: 1 } },
    "10": { title: "Ten", score: 100, tags: ["ny"], at: t("2026-12-24T00:00:00Z"), open: true, archivedAt: null, mix: "Five" },
    "9": { title: "Nine", score: 99, tags: ["ny"], at: t("2026-12-17T00:00:00Z"), open: true, archivedAt: null },
  };
  const batch = db.batch();
  for (const [id, data] of Object.entries(rows)) batch.set(col.doc(id), data);
  await batch.commit();

  await step("all, by id", async () => ids(await col.get()));
  await step("== text", async () => ids(await col.where("title", "==", "engineer").get()));
  await step("== number", async () => ids(await col.where("score", "==", 80).get()));
  await step("== bool", async () => ids(await col.where("open", "==", false).get()));
  await step("== null", async () => ids(await col.where("archivedAt", "==", null).get()));
  await step("!= null", async () => ids(await col.where("archivedAt", "!=", null).get()));
  await step("== and ==", async () => ids(await col.where("score", "==", 80).where("open", "==", true).get()));
  await step("in", async () => ids(await col.where("title", "in", ["Ops", "Ten", "nobody"]).get()));
  await step("array-contains", async () => ids(await col.where("tags", "array-contains", "ca").get()));
  await step(">= number", async () => ids(await col.where("score", ">=", 80).get()));
  await step("< number", async () => ids(await col.where("score", "<", 10).get()));
  await step(">= time, newest first", async () => ids(await col.where("at", ">=", t("2026-12-20T00:00:00Z")).orderBy("at", "desc").get()));
  await step("< time", async () => ids(await col.where("at", "<", t("2026-12-19T00:00:00Z")).get()));
  await step(">= text", async () => ids(await col.where("title", ">=", "Ops").get()));
  await step("order by score", async () => ids(await col.orderBy("score").get()));
  await step("order by score desc, 3", async () => ids(await col.orderBy("score", "desc").limit(3).get()));
  await step("order by title", async () => ids(await col.orderBy("title").get()));
  await step("order by time (some have none)", async () => ids(await col.orderBy("at").get()));
  await step("order by mixed types", async () => ids(await col.orderBy("mix").get()));
  await step("order by mixed types desc", async () => ids(await col.orderBy("mix", "desc").get()));
  await step("mixed >= 5", async () => ids(await col.where("mix", ">=", 5).get()));
  await step("mixed >= text", async () => ids(await col.where("mix", ">=", "a").get()));
  await step("pages by id", async () => {
    const pages = []; let last = null;
    for (;;) { let q = col.orderBy("__name__").limit(4); if (last) q = q.startAfter(last); const s = await q.get(); if (s.empty) break; pages.push(ids(s)); last = s.docs[s.docs.length - 1]; }
    return pages;
  });
  await step("pages by documentId, select", async () => {
    const first = await col.orderBy(FieldPath.documentId()).select("title").limit(3).get();
    const next = await col.orderBy(FieldPath.documentId()).select("title", "score").limit(2).startAfter(first.docs[2]).get();
    return [first.docs.map((d) => d.data()), next.docs.map((d) => [d.id, d.data()])];
  });
  await step("after a value", async () => ids(await col.orderBy("score").startAfter(80).get()));
  await step("at a value, desc", async () => ids(await col.orderBy("score", "desc").startAt(80).limit(4).get()));
  await step("after a snapshot, by score", async () => { const s = await col.doc("j01").get(); return ids(await col.orderBy("score").startAfter(s).get()); });
  await step("select none", async () => { const s = await col.where("open", "==", false).select().get(); return s.docs.map((d) => [d.id, d.data()]); });
  await step("select nested", async () => { await col.doc("nest").set({ title: "N", a: { b: 1, c: 2 }, score: 1 }); const s = await col.where("title", "==", "N").select("a.b", "title").get(); const r = s.docs.map((d) => d.data()); await col.doc("nest").delete(); return r; });
  await step("count", async () => [(await col.count().get()).data().count, (await col.where("score", ">=", 80).count().get()).data().count]);
  await step("snapshot shape", async () => { const s = await col.where("title", "==", "Ops").get(); const d = s.docs[0]; let n = 0; s.forEach(() => n++); return [s.size, s.empty, n, d.id, d.exists, d.ref.id, d.ref.parent.id, d.ref.path.split("/").slice(-2), d.get("tags"), typeof d.createTime?.toMillis, typeof d.updateTime?.toMillis]; });
  await step("getAll", async () => { const s = await db.getAll(col.doc("j02"), col.doc("nope"), col.doc("j01")); return s.map((d) => [d.id, d.exists, d.get("title")]); });
  await step("getAll, field mask", async () => { const s = await db.getAll(col.doc("j02"), col.doc("10"), { fieldMask: ["title", "at"] }); return s.map((d) => d.data()); });
  await step("listDocuments", async () => (await col.listDocuments()).map((r) => r.id));

  // ── batches, bulk writers, transactions ──
  await step("batch", async () => {
    const b = db.batch();
    b.update(col.doc("j01"), { score: FieldValue.increment(1) }).set(col.doc("j07"), { title: "New", score: 1 }).delete(col.doc("j05")).create(col.doc("j08"), { title: "Made", score: 2 });
    await b.commit();
    return [(await col.doc("j01").get()).get("score"), (await col.doc("j05").get()).exists, ids(await col.where("score", "<", 5).get())];
  });
  await step("batch fails whole", async () => {
    const b = db.batch();
    b.set(col.doc("j09"), { title: "Never" }).update(col.doc("missing"), { x: 1 });
    let code = 0; try { await b.commit(); } catch (e) { code = Number(e.code); }
    return [code, (await col.doc("j09").get()).exists];
  });
  await step("bulk writer", async () => {
    const bw = db.bulkWriter();
    for (let i = 0; i < 5; i++) bw.set(root.collection("bulk").doc(`b${i}`), { i, at: FieldValue.serverTimestamp() });
    // (No second write to one document here: Firestore's bulk writer does not promise their order.)
    bw.update(root.collection("bulk").doc("zzz-missing"), { x: 1 }).catch(() => {});
    await bw.close();
    return (await root.collection("bulk").get()).docs.map((d) => d.data());
  });
  await step("transaction", async () => {
    const counter = root.collection("counters").doc("c");
    const bump = () => db.runTransaction(async (tx) => { const s = await tx.get(counter); const n = (s.exists ? s.get("n") : 0) + 1; tx.set(counter, { n, list: FieldValue.arrayUnion(n) }, { merge: true }); return n; });
    const got = await Promise.all([bump(), bump(), bump(), bump(), bump()]);
    return [[...got].sort(), (await counter.get()).data()];
  });
  await step("transaction: query, then writes", async () => db.runTransaction(async (tx) => {
    const s = await tx.get(col.where("title", "==", "Ops"));
    const [one, two] = await tx.getAll(col.doc("j02"), col.doc("nope"));
    tx.update(s.docs[0].ref, { seenBy: "tx" }); tx.create(col.doc("fromTx"), { title: "T", score: 7 }); tx.delete(col.doc("j08"));
    return [s.size, one.get("title"), two.exists];
  }));
  await step("after the transaction", async () => [(await col.doc("B|x_1").get()).get("seenBy"), (await col.doc("fromTx").get()).exists, (await col.doc("j08").get()).exists]);
  await step("transaction rolls back", async () => {
    try { await db.runTransaction(async (tx) => { tx.set(col.doc("ghost"), { title: "G" }); throw new Error("stop"); }); } catch { /* expected */ }
    return (await col.doc("ghost").get()).exists;
  });

  // ── deleting a tree ──
  await root.collection("jobs").doc("j01").collection("notes").doc("n1").set({ t: 1 });
  await step("recursiveDelete", async () => {
    await db.recursiveDelete(root.collection("jobs"));
    return [(await col.get()).size, (await col.doc("j01").collection("notes").doc("n1").get()).exists, (await root.collection("bulk").get()).size];
  });
  await db.recursiveDelete(root);
  await root.delete().catch(() => {});
  return out;
}
