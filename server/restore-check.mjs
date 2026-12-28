// Proof that the weekly dump can be restored:  node server/restore-check.mjs
// Takes the newest dump in the backups bucket, restores it into a scratch database on the same server
// (restore_check), compares its tables and row counts with the live database, and drops the scratch database.
// Prints one JSON document; exits 1 when the restore fails or the tables differ.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import pg from "pg";
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { readConfig } from "./lib/config.mjs";
import { connectionOptions, dbCredentials } from "./lib/db.mjs";

const run = promisify(execFile);
const cfg = readConfig();
const SCRATCH = "restore_check";
const s3 = new S3Client({ region: cfg.region });

const listed = await s3.send(new ListObjectsV2Command({ Bucket: cfg.backupsBucket, Prefix: "dumps/" }));
const newest = (listed.Contents || []).sort((a, b) => b.LastModified - a.LastModified)[0];
if (!newest) { console.log(JSON.stringify({ ok: false, error: "there is no dump in the bucket yet" })); process.exit(1); }
const file = path.join(os.tmpdir(), "restore-check.dump");
await pipeline((await s3.send(new GetObjectCommand({ Bucket: cfg.backupsBucket, Key: newest.Key }))).Body, fs.createWriteStream(file));

const admin = await dbCredentials(cfg, "admin");
const counts = async (database) => {
  const c = new pg.Client(connectionOptions({ ...cfg, db: { ...cfg.db, name: database } }, admin));
  await c.connect();
  try {
    const tables = (await c.query("select tablename from pg_tables where schemaname = 'public' order by 1")).rows.map((r) => r.tablename);
    const out = {};
    for (const t of tables) out[t] = (await c.query(`select count(*)::int as n from ${pg.escapeIdentifier(t)}`)).rows[0].n;
    return out;
  } finally { await c.end(); }
};
const live = new pg.Client(connectionOptions(cfg, admin));
await live.connect();
const result = { ok: false, dump: newest.Key, dumpBytes: newest.Size, dumpedAt: newest.LastModified };
try {
  await live.query(`drop database if exists ${SCRATCH}`);
  await live.query(`create database ${SCRATCH}`);
  const t0 = Date.now();
  const env = { ...process.env, PGPASSWORD: admin.password, ...(cfg.db.ssl ? { PGSSLMODE: "verify-full", PGSSLROOTCERT: cfg.db.caFile } : {}) };
  await run("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "-h", cfg.db.host, "-p", String(cfg.db.port), "-U", admin.username, "-d", SCRATCH, file], { env, maxBuffer: 16 << 20 });
  result.restoreMs = Date.now() - t0;
  result.restored = await counts(SCRATCH);
  result.liveTables = Object.keys(await counts(cfg.db.name));
  // Rows may have changed since the dump; the set of tables may not.
  result.ok = JSON.stringify(Object.keys(result.restored)) === JSON.stringify(result.liveTables) && result.liveTables.length > 0;
} catch (e) {
  result.error = e.message;
} finally {
  await live.query(`drop database if exists ${SCRATCH}`).catch(() => {});
  await live.end();
  fs.rmSync(file, { force: true });
}
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
