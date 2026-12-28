#!/usr/bin/env node
// The way back, second half: put documents written on AWS since the switch into Firestore.
//   AWS_PROFILE=nimesh node scripts/aws/import-to-firestore.mjs <s3 key of changed.ndjson.gz> [--write]
// Reads the file server/compat/export-changed.mjs made. Without --write it only lists what it would do.
// Each document replaces the one in Firestore (it is the newer copy). Deletions made on AWS are not carried back.
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { db } from "../../worker/lib/firestore.mjs";

const key = process.argv[2], write = process.argv.includes("--write");
if (!key) { console.error("usage: import-to-firestore.mjs <s3 key> [--write]"); process.exit(2); }
if (process.env.JOBWATCH_BACKEND === "aws") { console.error("This writes to Firestore: run it without JOBWATCH_BACKEND=aws."); process.exit(2); }
const require = createRequire(new URL("../../server/package.json", import.meta.url));
const { S3Client, GetObjectCommand } = require("@aws-sdk/client-s3");
const { decode } = require("./compat/firestore.cjs");
const workerRequire = createRequire(new URL("../../worker/package.json", import.meta.url));
const { Timestamp } = workerRequire("firebase-admin/firestore");

/** The stored form back into Firestore's own types. */
const real = (v) => {
  if (v === null || typeof v !== "object") return v;
  if (Buffer.isBuffer(v)) return v;
  if (Array.isArray(v)) return v.map(real);
  if (typeof v.toMillis === "function") return new Timestamp(v.seconds, v.nanoseconds);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, real(x)]));
};
const obj = await new S3Client({ region: "us-west-2" }).send(new GetObjectCommand({ Bucket: "jobwatch-backups-413790913288-usw2", Key: key }));
const text = zlib.gunzipSync(Buffer.from(await obj.Body.transformToByteArray())).toString("utf8");
const docs = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
const counts = {};
for (const d of docs) { const p = d.path.split("/"); counts[p[p.length - 2]] = (counts[p[p.length - 2]] || 0) + 1; }
console.log(`${docs.length} document(s):`, JSON.stringify(counts));
if (!write) { console.log("nothing written (add --write)"); process.exit(0); }
const firestore = await db();
const bw = firestore.bulkWriter();
let failed = 0;
bw.onWriteError((e) => { failed++; console.warn(`  ${e.documentRef.path}: ${e.message}`); return false; });
for (const d of docs) bw.set(firestore.doc(d.path), real(decode(d.data)));
await bw.close();
console.log(`written ${docs.length - failed}, failed ${failed}`);
process.exit(failed ? 1 : 0);
