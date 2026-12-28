#!/usr/bin/env node
// Copy every file in Firebase Storage to the AWS files bucket, under the same path.
//   AWS_PROFILE=nimesh node scripts/aws/copy-storage.mjs [--since <ISO time>] [--dry]
// Read-only on Firebase. A file already in S3 with the same size is left alone, so it can be run again.
process.env.JOBWATCH_BACKEND = "firebase"; // this script reads Firebase itself, whatever the scripts' default is
import { createRequire } from "node:module";
import { bucket } from "../../worker/lib/firestore.mjs";

const require = createRequire(new URL("../../server/package.json", import.meta.url));
const { S3Client, PutObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const BUCKET = process.env.FILES_BUCKET || "jobwatch-files-413790913288-usw2";
const s3 = new S3Client({ region: process.env.AWS_REGION || "us-west-2" });
const dry = process.argv.includes("--dry");
const since = process.argv.includes("--since") ? new Date(process.argv[process.argv.indexOf("--since") + 1]) : null;

const [files] = await (await bucket()).getFiles();
const todo = files.filter((f) => !f.name.endsWith("/") && (!since || new Date(f.metadata.updated) >= since));
const byTop = {};
for (const f of todo) { const k = f.name.split("/")[0]; (byTop[k] ||= { n: 0, bytes: 0 }); byTop[k].n++; byTop[k].bytes += Number(f.metadata.size || 0); }
console.log(`${todo.length} file(s) in Firebase Storage:`, Object.entries(byTop).map(([k, v]) => `${k} ${v.n} (${(v.bytes / 1048576).toFixed(1)} MB)`).join(", "));
if (dry) process.exit(0);

let copied = 0, same = 0, failed = 0, next = 0;
async function one(f) {
  const size = Number(f.metadata.size || 0);
  try {
    // The file's download token travels with it: a link stored in a profile (its resume, its avatar) carries that
    // token, and the API's /files/<path>?token=... checks it against the file (server/lib/site-api.mjs).
    const custom = Object.fromEntries(Object.entries(f.metadata.metadata || {}).map(([k, v]) => [k.toLowerCase(), encodeURIComponent(String(v)).slice(0, 1000)]));
    const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: f.name })).catch(() => null);
    if (head && head.ContentLength === size && (head.Metadata?.firebasestoragedownloadtokens || "") === (custom.firebasestoragedownloadtokens || "")) { same++; return; }
    const [body] = await f.download({ decompress: false }); // the stored bytes, gzip left as it is
    await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: f.name, Body: body, ContentType: f.metadata.contentType || "application/octet-stream", ContentEncoding: f.metadata.contentEncoding || undefined, Metadata: custom }));
    copied++;
  } catch (e) { failed++; if (failed <= 5) console.warn(`  ${f.name}: ${e.message}`); }
}
await Promise.all(Array.from({ length: 16 }, async () => { while (next < todo.length) await one(todo[next++]); }));
console.log(`copied ${copied}, already there ${same}, failed ${failed}`);
process.exit(failed ? 1 : 0);
