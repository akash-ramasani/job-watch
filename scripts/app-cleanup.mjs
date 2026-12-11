#!/usr/bin/env node
// Dismissed applications: deleted, or cut down to a marker (functions/lib/appCleanup.cjs). Submitted ones are not read.
//   node scripts/app-cleanup.mjs           what would change, and whether the auto-apply queue stays the same
//   node scripts/app-cleanup.mjs --apply   back the records up to private/backups/, then do it
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import zlib from "node:zlib";
const require = createRequire(new URL("../functions/x.cjs", import.meta.url));
const admin = require("firebase-admin");
const sa = JSON.parse(await readFile(new URL("../worker/service-account.json", import.meta.url), "utf8"));
if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const cleanup = require("./lib/appCleanup.cjs");
const { buildQueue } = require("./lib/apply/autoApply.cjs");
const I = require("./index.js").__internals;
const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";
const apply = process.argv.includes("--apply");

for (const u of (await db.collection("users").select().get()).docs) {
  const snap = await u.ref.collection("applications").where("status", "==", "dismissed").get();
  if (snap.empty) continue;
  const plan = cleanup.planOf(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  console.log(`${u.id}: ${snap.size} dismissed: ${plan.remove.length} to delete, ${plan.slim.length} to cut down to a marker, ${plan.keep} already markers`);
  if (u.id === ADMIN_UID) {
    // The queue as it is, and as it would be with the deleted records gone: they must be the same jobs.
    const locationOk = (name, title) => I.jobMatchesLocationFilter({ title, locationTokens: I.extractLocationTokens(name) });
    const gone = new Set(plan.remove);
    const without = new Proxy(db, { get(t, p) { if (p !== "collection") return typeof t[p] === "function" ? t[p].bind(t) : t[p]; return (name) => { const c = t.collection(name); if (name !== "users") return c; return new Proxy(c, { get(ct, cp) { if (cp !== "doc") return typeof ct[cp] === "function" ? ct[cp].bind(ct) : ct[cp]; return (id) => { const d = ct.doc(id); return new Proxy(d, { get(dt, dp) { if (dp !== "collection") return typeof dt[dp] === "function" ? dt[dp].bind(dt) : dt[dp]; return (sub) => { const sc = dt.collection(sub); if (sub !== "applications") return sc; return new Proxy(sc, { get(st, sp) { if (sp === "select") return (...f) => ({ get: async () => { const s = await st.select(...f).get(); return { docs: s.docs.filter((x) => !gone.has(x.id)) }; } }); return typeof st[sp] === "function" ? st[sp].bind(st) : st[sp]; } }); }; } }); }; } }); }; } });
    const key = (q) => q.map((j) => j.jobId).sort().join("\n");
    const a = await buildQueue(db, u.id, { adminUid: ADMIN_UID, appsFrom: "collection", locationOk });
    const b = await buildQueue(without, u.id, { adminUid: ADMIN_UID, appsFrom: "collection", locationOk });
    const same = key(a) === key(b);
    console.log(`  queue now ${a.length}; after the deletions ${b.length}; the same jobs: ${same}`);
    if (!same) { console.log("  not applied: the queue would change"); continue; }
  }
  if (!apply) continue;
  const dir = new URL("../private/backups/", import.meta.url);
  await mkdir(dir, { recursive: true });
  const file = new URL(`dismissed-applications-${u.id}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json.gz`, dir);
  await writeFile(file, zlib.gzipSync(JSON.stringify(snap.docs.map((d) => ({ id: d.id, ...d.data() })))));
  console.log(`  backed up to ${file.pathname}`);
  const r = await cleanup.run(db, u.id);
  console.log(`  done: ${r.removed} deleted, ${r.slimmed} cut down to markers, ${r.kept} markers kept`);
}
process.exit(0);
