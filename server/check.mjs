// The setup's deep checks, run inside an api container on the server (docs/aws-setup-plan.md, section 3):
//   docker exec jobwatch-api-a node server/check.mjs
// Prints one JSON document; exits 1 when any check fails. Values of secrets are never printed.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetParametersByPathCommand, SSMClient } from "@aws-sdk/client-ssm";
import WebSocket from "ws";
import { readConfig } from "./lib/config.mjs";
import { listen, makePool } from "./lib/db.mjs";
import { enqueue } from "./lib/tasks.mjs";

const run = promisify(execFile);
const cfg = readConfig();
const out = { version: cfg.gitSha, checks: {} };
const ms = (t0) => Math.round((performance.now() - t0) * 10) / 10;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
async function check(name, fn) {
  const t0 = performance.now();
  try { const got = await fn(); out.checks[name] = { ok: true, ms: ms(t0), ...got }; }
  catch (e) { out.checks[name] = { ok: false, ms: ms(t0), error: e.message }; }
}

const db = await makePool(cfg, { max: 3, name: "jobwatch-check" });

await check("database", async () => {
  const v = (await db.query("select version() as v, current_user as u")).rows[0];
  const tls = (await db.query("select ssl, version from pg_stat_ssl where pid = pg_backend_pid()")).rows[0];
  const w = (await db.query("insert into setup_check (note) values ($1) returning id", [`check ${cfg.gitSha}`])).rows[0];
  const r = (await db.query("select note from setup_check where id = $1", [w.id])).rows[0];
  await db.query("delete from setup_check where id < $1", [w.id]);
  const ext = (await db.query("select extname from pg_extension order by 1")).rows.map((x) => x.extname);
  const owner = (await db.query("select tableowner from pg_tables where tablename = 'tasks'")).rows[0]?.tableowner;
  if (!tls?.ssl) throw new Error("the connection is not encrypted");
  if (r?.note !== `check ${cfg.gitSha}`) throw new Error("the row read back is not the row written");
  return { server: v.v.split(" ").slice(0, 2).join(" "), user: v.u, tls: tls.version, extensions: ext, tasksOwner: owner };
});

await check("files", async () => {
  const s3 = new S3Client({ region: cfg.region });
  const res = {};
  for (const [label, Bucket] of [["files", cfg.filesBucket], ["backups", cfg.backupsBucket]]) {
    const Key = `setup-check/${crypto.randomUUID()}.txt`, body = `hello ${Date.now()}`;
    await s3.send(new PutObjectCommand({ Bucket, Key, Body: body }));
    const got = await (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToString();
    await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    if (got !== body) throw new Error(`${label}: the object read back differs`);
    res[label] = "put, get, delete";
  }
  return res;
});

await check("parameters", async () => {
  const ssm = new SSMClient({ region: cfg.region });
  const names = [];
  let NextToken;
  do {
    const r = await ssm.send(new GetParametersByPathCommand({ Path: cfg.paramPrefix, Recursive: true, WithDecryption: true, NextToken }));
    for (const p of r.Parameters || []) names.push(`${p.Name.replace(cfg.paramPrefix, "")} (${p.Type}, ${String(p.Value || "").length} characters)`);
    NextToken = r.NextToken;
  } while (NextToken);
  return { readable: names.sort() };
});

await check("tasks", async () => {
  // api's side of the path: insert a task, hear "task_done" from the worker. Ten times; the median is the number.
  const waiting = new Map();
  const l = await listen(cfg, ["task_done"], (_ch, payload) => { const m = JSON.parse(payload); waiting.get(m.key)?.(m); }, { name: "jobwatch-check-listen" });
  const times = [];
  try {
    for (let i = 0; i < 10; i++) {
      const key = crypto.randomUUID();
      const heard = new Promise((resolve, reject) => { waiting.set(key, resolve); setTimeout(() => reject(new Error("the worker did not finish a task within 5 s")), 5000); });
      const t0 = performance.now();
      await enqueue(db, "setup_check", key, { n: i });
      await heard;
      times.push(ms(t0));
      await new Promise((r) => setTimeout(r, 100));
    }
  } finally { await l.close(); }
  const left = (await db.query("select count(*)::int as n from tasks where kind = 'setup_check'")).rows[0].n;
  return { roundTripMs: { median: median(times), max: Math.max(...times) }, left };
});

await check("worker", async () => {
  const r = (await db.query("select value, extract(epoch from now() - updated_at)::int as age from kv where key = 'worker.heartbeat'")).rows[0];
  if (!r) throw new Error("the worker has never reported");
  if (r.age > 130) throw new Error(`the worker last reported ${r.age} s ago`);
  return { lastHeartbeatSecondsAgo: r.age, version: r.value.version };
});

await check("socket", async () => {
  const t0 = performance.now();
  const ws = new WebSocket(`ws://127.0.0.1:${cfg.port}/live`);
  const got = await new Promise((resolve, reject) => {
    const msgs = [];
    ws.on("message", (d) => { const m = JSON.parse(String(d)); msgs.push(m.kind); if (m.kind === "hello") ws.send("ping from check"); if (m.kind === "echo") resolve({ msgs, text: m.text }); });
    ws.on("error", reject);
    setTimeout(() => reject(new Error("no echo within 3 s")), 3000);
  });
  ws.close();
  if (got.text !== "ping from check") throw new Error("the echo differs");
  return { messages: got.msgs, echoMs: ms(t0) };
});

await check("tectonic", async () => {
  const bin = path.join(cfg.tectonicDir, "bin", "tectonic");
  const tex = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "functions", "scripts", "tectonic-warmup.tex");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tex-"));
  const env = { ...process.env, TECTONIC_CACHE_DIR: path.join(cfg.tectonicDir, "cache") };
  const version = (await run(bin, ["--version"])).stdout.trim();
  const times = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await run(bin, ["--untrusted", "--only-cached", "--chatter", "minimal", "-o", dir, tex], { env, maxBuffer: 16 << 20 });
    times.push(Math.round(performance.now() - t0));
  }
  const bytes = fs.statSync(path.join(dir, "tectonic-warmup.pdf")).size;
  fs.rmSync(dir, { recursive: true, force: true });
  return { version, offlineCompileMs: times, pdfBytes: bytes, cpus: os.cpus().length };
});

await db.end();
out.ok = Object.values(out.checks).every((c) => c.ok);
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
