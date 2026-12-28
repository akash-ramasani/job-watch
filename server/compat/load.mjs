// Load an export of Firestore (scripts/aws/export-firestore.mjs) from the backups bucket into `docs`, then read
// everything back and compare it with the files, collection by collection (a count and a hash of every document).
//   node server/compat/load.mjs import/<stamp>/ [--replace] [--verify-only]
// --replace empties `docs` first (a full copy); without it documents are added or overwritten (a delta).
import crypto from "node:crypto";
import readline from "node:readline";
import zlib from "node:zlib";
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { log, readConfig } from "../lib/config.mjs";
import { makePool } from "../lib/db.mjs";

const prefix = process.argv[2];
if (!prefix) { console.error("usage: load.mjs <prefix in the backups bucket> [--replace] [--verify-only]"); process.exit(2); }
const replace = process.argv.includes("--replace"), verifyOnly = process.argv.includes("--verify-only");
const cfg = readConfig();
const s3 = new S3Client({ region: cfg.region });
const db = await makePool(cfg, { max: 4, name: "jobwatch-load" });

/** The same text for the same value, whatever order its keys came in. */
const canon = (v) => (v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(",")}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`);
const M = 1n << 64n;
const mark = (path, data) => BigInt(`0x${crypto.createHash("sha1").update(`${path}\n${canon(data)}`).digest("hex").slice(0, 16)}`);
const collectionOf = (path) => { const parts = path.split("/"); return parts[parts.length - 2]; };
const tally = (into, path, data) => { const c = (into[collectionOf(path)] ||= { n: 0, sum: 0n }); c.n++; c.sum = (c.sum + mark(path, data)) % M; };

const listed = await s3.send(new ListObjectsV2Command({ Bucket: cfg.backupsBucket, Prefix: prefix }));
const parts = (listed.Contents || []).map((o) => o.Key).filter((k) => k.endsWith(".ndjson.gz")).sort();
if (!parts.length) { console.error(`no export files under s3://${cfg.backupsBucket}/${prefix}`); process.exit(1); }

const fromFiles = {};
const t0 = Date.now();
let loaded = 0;
if (replace && !verifyOnly) await db.query("truncate docs");
for (const Key of parts) {
  const body = (await s3.send(new GetObjectCommand({ Bucket: cfg.backupsBucket, Key }))).Body;
  const lines = readline.createInterface({ input: body.pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let batch = [], size = 0;
  const flush = async () => {
    if (!batch.length || verifyOnly) { batch = []; size = 0; return; }
    const values = [], params = [];
    for (const d of batch) {
      const i = params.length;
      values.push(`($${i + 1}, $${i + 2}, $${i + 3}, $${i + 4}::jsonb, $${i + 5}::timestamptz, $${i + 6}::timestamptz)`);
      params.push(d.path, d.path.slice(0, d.path.lastIndexOf("/")), d.path.slice(d.path.lastIndexOf("/") + 1), JSON.stringify(d.data), d.createdAt, d.updatedAt);
    }
    await db.query(`insert into docs (path, parent, id, data, created_at, updated_at) values ${values.join(", ")}
      on conflict (path) do update set data = excluded.data, created_at = excluded.created_at, updated_at = excluded.updated_at`, params);
    loaded += batch.length; batch = []; size = 0;
  };
  for await (const line of lines) {
    if (!line) continue;
    const d = JSON.parse(line);
    tally(fromFiles, d.path, d.data);
    batch.push(d); size += line.length;
    if (batch.length >= 400 || size > 8 * 1024 * 1024) await flush();
  }
  await flush();
  log("load.part", { key: Key, loaded, seconds: Math.round((Date.now() - t0) / 1000) });
}
if (!verifyOnly) await db.query("analyze docs");

// Read back, in pages by path, and compare. With a delta only the files' own documents are compared.
const fromDb = {};
const wanted = replace || verifyOnly ? null : new Set();
let last = "";
for (;;) {
  const r = await db.query(`select path, data from docs where path collate "C" > $1 order by path collate "C" limit 500`, [last]);
  if (!r.rows.length) break;
  for (const row of r.rows) tally(fromDb, row.path, row.data);
  last = r.rows[r.rows.length - 1].path;
}
const names = [...new Set([...Object.keys(fromFiles), ...Object.keys(fromDb)])].sort();
const rows = names.map((name) => {
  const f = fromFiles[name] || { n: 0, sum: 0n }, d = fromDb[name] || { n: 0, sum: 0n };
  return { collection: name, files: f.n, database: d.n, same: f.n === d.n && f.sum === d.sum };
});
const differ = rows.filter((r) => !r.same && (replace || verifyOnly || r.files > 0));
console.log(JSON.stringify({ ok: (replace || verifyOnly) ? differ.length === 0 : null, parts: parts.length, loaded, seconds: Math.round((Date.now() - t0) / 1000), collections: rows.length, documents: rows.reduce((n, r) => n + r.database, 0), differ, counts: Object.fromEntries(rows.map((r) => [r.collection, r.database])) }, null, 1));
await db.end();
process.exit((replace || verifyOnly) && differ.length ? 1 : 0);
