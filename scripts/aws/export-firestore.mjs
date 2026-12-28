#!/usr/bin/env node
// Copy every Firestore document into files the AWS server loads into PostgreSQL (server/compat/load.mjs).
//   node scripts/aws/export-firestore.mjs <out-dir> [--since <ISO time>]
// Read-only on Firestore. One line per document: { path, data, createdAt, updatedAt }, data in the stored form of
// server/compat/firestore.cjs. With --since, only documents changed at or after that time (the delta before the
// switch); deletions since then are not seen by a delta, so the switch itself is done with writers stopped.
//
// Collections are found by name: the root's, each user's and each system document's, then the first 30 documents
// of every collection found, and so on down. Each name is then read whole as a collection group, so no document
// is asked one by one for its children.
process.env.JOBWATCH_BACKEND = "firebase"; // this script reads Firebase itself, whatever the scripts' default is
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { db } from "../../worker/lib/firestore.mjs";

const require = createRequire(import.meta.url);
const { encode } = require("../../server/compat/firestore.cjs");
const workerRequire = createRequire(new URL("../../worker/package.json", import.meta.url));
const { FieldPath, Timestamp } = workerRequire("firebase-admin/firestore");

const outDir = process.argv[2];
if (!outDir) { console.error("usage: export-firestore.mjs <out-dir> [--since ISO]"); process.exit(2); }
const sinceArg = process.argv.includes("--since") ? process.argv[process.argv.indexOf("--since") + 1] : "";
const since = sinceArg ? Timestamp.fromDate(new Date(sinceArg)) : null;
fs.mkdirSync(outDir, { recursive: true });
const firestore = await db();
const SKIP = new Set(["awsCompatTests"]);

// ── Which collection names exist ─────────────────────────────────────────────
const names = new Set();
const sampled = new Set();
async function discover(colRef, depth = 0) {
  names.add(colRef.id);
  const key = `${depth}:${colRef.id}`;
  if (sampled.has(key) || depth > 6) return;
  sampled.add(key);
  // Every user and system document; elsewhere the first 30 of a collection.
  const all = depth === 0 && ["users", "system"].includes(colRef.id);
  const docs = all ? await colRef.listDocuments() : (await colRef.limit(30).select().get()).docs.map((d) => d.ref);
  for (const ref of docs) for (const sub of await ref.listCollections()) await discover(sub, depth + 1);
}
for (const col of await firestore.listCollections()) if (!SKIP.has(col.id)) await discover(col);
console.log(`collections: ${[...names].sort().join(", ")}`);

// ── Read each name whole ─────────────────────────────────────────────────────
const odd = new Map(); // value types the stored form has no place for
const check = (v, where) => {
  if (v === null || typeof v !== "object" || Buffer.isBuffer(v)) return;
  const kind = v.constructor?.name;
  if (["DocumentReference", "GeoPoint", "VectorValue"].includes(kind)) { odd.set(kind, (odd.get(kind) || 0) + 1); if (odd.get(kind) <= 3) console.warn(`  ${kind} at ${where}`); return; }
  if (Array.isArray(v)) return v.forEach((x) => check(x, where));
  if (typeof v.toMillis !== "function") for (const x of Object.values(v)) check(x, where);
};
const counts = {};
let total = 0, bytes = 0, part = 0, inPart = 0, gz = null;
const open = () => { gz = zlib.createGzip({ level: 6 }); gz.pipe(fs.createWriteStream(path.join(outDir, `part-${String(part++).padStart(3, "0")}.ndjson.gz`))); inPart = 0; };
const close = () => new Promise((r) => { if (!gz) return r(); gz.on("finish", () => setTimeout(r, 50)); gz.end(); gz = null; });
for (const name of [...names].sort()) {
  let last = null, n = 0;
  for (;;) {
    let q = firestore.collectionGroup(name).orderBy(FieldPath.documentId()).limit(name === "jobs" || name === "tailoredResumePdfs" ? 200 : 1000);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    for (const d of snap.docs) {
      if (d.ref.path.startsWith("awsCompatTests/")) continue;
      if (since && d.updateTime < since) continue;
      const data = d.data();
      check(data, d.ref.path);
      const line = JSON.stringify({ path: d.ref.path, data: encode(data), createdAt: d.createTime.toDate().toISOString(), updatedAt: d.updateTime.toDate().toISOString() }) + "\n";
      if (!gz || inPart > 256 * 1024 * 1024) { await close(); open(); }
      gz.write(line);
      inPart += line.length; bytes += line.length; n++;
    }
    last = snap.docs[snap.docs.length - 1];
  }
  counts[name] = n; total += n;
  console.log(`  ${name}: ${n}`);
}
await close();
fs.writeFileSync(path.join(outDir, "manifest.txt"), JSON.stringify({ exportedAt: new Date().toISOString(), since: sinceArg || null, total, bytes, parts: part, counts, unsupported: Object.fromEntries(odd) }, null, 1) + "\n");
console.log(`${total} documents, ${(bytes / 1048576).toFixed(1)} MB before compression, ${part} file(s)${odd.size ? `; UNSUPPORTED VALUES: ${JSON.stringify(Object.fromEntries(odd))}` : ""}`);
process.exit(0);
