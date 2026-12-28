// The way back, first half: write every document changed since a moment to the backups bucket, in the same
// form the copy from Firestore came in:  node server/compat/export-changed.mjs <ISO time> [<prefix>]
// scripts/aws/import-to-firestore.mjs (on the owner's machine) then puts them into Firestore. Jobs, scores, sync
// runs and traces are left out: Firebase rebuilds or does not need them; what a person would miss is the rest.
import zlib from "node:zlib";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { readConfig } from "../lib/config.mjs";
import { makePool } from "../lib/db.mjs";

const since = process.argv[2];
if (!since || Number.isNaN(Date.parse(since))) { console.error("usage: export-changed.mjs <ISO time> [prefix]"); process.exit(2); }
const prefix = process.argv[3] || `back/${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}/`;
const SKIP = ["jobs", "jobScores", "syncRuns", "workdayTraces", "oracleTraces", "feedState", "syncState", "aggregations", "applicationIndex", "extensionSessions", "hosts", "system"];
const cfg = readConfig();
const pool = await makePool(cfg, { max: 2, name: "jobwatch-export-changed" });
const r = await pool.query("select path, data, created_at, updated_at from docs where updated_at >= $1::timestamptz order by path", [since]);
const counts = {};
const lines = [];
for (const row of r.rows) {
  const parts = row.path.split("/"), col = parts[parts.length - 2];
  if (SKIP.includes(col) || parts[0] === "system") continue;
  counts[col] = (counts[col] || 0) + 1;
  lines.push(JSON.stringify({ path: row.path, data: row.data, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString() }));
}
const Key = `${prefix}changed.ndjson.gz`;
await new S3Client({ region: cfg.region }).send(new PutObjectCommand({ Bucket: cfg.backupsBucket, Key, Body: zlib.gzipSync(lines.join("\n") + (lines.length ? "\n" : "")), ContentType: "application/gzip" }));
console.log(JSON.stringify({ since, documents: lines.length, counts, file: `s3://${cfg.backupsBucket}/${Key}` }, null, 1));
await pool.end();
