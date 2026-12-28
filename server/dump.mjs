// A second copy of the database, beside RDS's own backups: a weekly pg_dump (custom format, compressed)
// streamed to the backups bucket under dumps/, which keeps eight weeks. The worker runs it when it is due;
// by hand:  node server/dump.mjs
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { log, readConfig } from "./lib/config.mjs";
import { dbCredentials, makePool } from "./lib/db.mjs";

const WEEK_MS = 7 * 24 * 3600 * 1000;

/** Due when there has never been one, or the last is a week old. */
export async function dumpIsDue(db, now = Date.now()) {
  const r = await db.query("select value from kv where key = 'dump.last'");
  const last = Number(r.rows[0]?.value?.at || 0);
  return now - last >= WEEK_MS;
}

export function dumpKey(now = new Date()) {
  return `dumps/jobwatch-${now.toISOString().slice(0, 16).replace(/[:T]/g, "-")}.dump`;
}

/** @returns {Promise<{ key: string, bytes: number, ms: number }>} */
export async function runDump(cfg, db) {
  const t0 = Date.now();
  const cred = await dbCredentials(cfg, "app");
  const key = dumpKey();
  const env = {
    ...process.env, PGPASSWORD: cred.password,
    ...(cfg.db.ssl ? { PGSSLMODE: "verify-full", PGSSLROOTCERT: cfg.db.caFile } : {}),
  };
  const child = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "-h", cfg.db.host, "-p", String(cfg.db.port), "-U", cred.username, "-d", cfg.db.name], { env, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "", bytes = 0;
  child.stderr.on("data", (d) => { stderr += d; });
  child.stdout.on("data", (d) => { bytes += d.length; });
  const exited = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump exited ${code}: ${stderr.slice(0, 500)}`))));
  });
  const upload = new Upload({ client: new S3Client({ region: cfg.region }), params: { Bucket: cfg.backupsBucket, Key: key, Body: child.stdout, ContentType: "application/octet-stream" } });
  await Promise.all([upload.done(), exited]);
  await db.query(
    `insert into kv (key, value) values ('dump.last', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify({ at: Date.now(), key, bytes })],
  );
  return { key, bytes, ms: Date.now() - t0 };
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const cfg = readConfig();
  const db = await makePool(cfg, { max: 2, name: "jobwatch-dump" });
  try { log("dump.done", await runDump(cfg, db)); } finally { await db.end(); }
}
