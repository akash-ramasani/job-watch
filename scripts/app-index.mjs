#!/usr/bin/env node
// Application summaries (functions/lib/appIndex.cjs) from this Mac: build them the first time, or audit and repair.
//   node scripts/app-index.mjs            every user with applications
//   node scripts/app-index.mjs --queue    also build the auto-apply queue both ways and compare (read-only)
// Uses worker/service-account.json. Connects with the functions' own firebase-admin, so the library's field paths
// and delete marks belong to the same module as the database.
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
const require = createRequire(new URL("../functions/x.cjs", import.meta.url));
const admin = require("firebase-admin");
const sa = JSON.parse(await readFile(new URL("../worker/service-account.json", import.meta.url), "utf8"));
if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const appIndex = require("./lib/appIndex.cjs");
const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

for (const u of (await db.collection("users").select().get()).docs) {
  if ((await u.ref.collection("applications").limit(1).get()).empty) continue;
  const r = await appIndex.audit(db, u.id);
  const pages = await u.ref.collection("applicationIndex").get();
  const big = Math.max(0, ...pages.docs.map((d) => JSON.stringify(d.data()).length));
  console.log(`${u.id}: ${r.applications} applications on ${pages.size} pages (largest ${Math.round(big / 1024)} KB); missing ${r.missing}, stale ${r.stale}, extra ${r.extra}${r.built ? " (built)" : ""}`);
}

if (process.argv.includes("--queue")) {
  const { buildQueue } = require("./lib/apply/autoApply.cjs");
  const key = (q) => q.map((j) => `${j.jobId}|${j.source}|${j.priority ? 1 : 0}|${j.backlog ? 1 : 0}`);
  const old = await buildQueue(db, ADMIN_UID, { adminUid: ADMIN_UID, appsFrom: "collection" });
  const neu = await buildQueue(db, ADMIN_UID, { adminUid: ADMIN_UID, appsFrom: "index" });
  const a = key(old), b = key(neu), B = new Set(b), A = new Set(a);
  console.log(`queue from the records: ${a.length}; from the summaries: ${b.length}; same order: ${a.length === b.length && a.every((x, i) => x === b[i])}`);
  console.log("only in records:", a.filter((x) => !B.has(x)).slice(0, 5), "only in summaries:", b.filter((x) => !A.has(x)).slice(0, 5));
}
process.exit(0);
