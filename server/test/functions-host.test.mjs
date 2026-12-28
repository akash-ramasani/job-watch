import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { readConfig } from "../lib/config.mjs";
import { loadFunctions, runTrigger, scheduleDue, serveFunction } from "../lib/functions-host.mjs";

const functionsDir = fileURLToPath(new URL("../../functions", import.meta.url));
const installed = fs.existsSync(`${functionsDir}/node_modules/openai`);
const cfg = readConfig({ DB_HOST: "x", DB_NAME: "jobwatch", DB_APP_SECRET: "s", FILES_BUCKET: "f", BACKUPS_BUCKET: "b", FUNCTIONS_DIR: functionsDir, TRIGGERS: "on" });

test("schedules: every N minutes, and once a day at a local time", () => {
  const t = Date.parse("2026-12-28T11:00:20Z"); // 03:00 in Los Angeles
  assert.equal(scheduleDue("every 1 minutes", "", t - 60000, t), true);
  assert.equal(scheduleDue("every 5 minutes", "", t - 120000, t), false);
  assert.equal(scheduleDue("every day 03:00", "America/Los_Angeles", t - 3600000, t), true);
  assert.equal(scheduleDue("every day 03:00", "America/Los_Angeles", t - 30000, t), false, "not twice in its minute");
  assert.equal(scheduleDue("every day 03:00", "America/Los_Angeles", t - 3600000, t + 3600000), false);
  assert.throws(() => scheduleDue("0 3 * * *", "", 0, t), /not understood/);
});

test("functions/index.js loads on this server and its functions answer", { skip: !installed && "functions/node_modules is not installed" }, async () => {
  const pg = new PGlite();
  for (const f of ["001_setup.sql", "002_docs.sql", "003_docs_meta.sql"]) await pg.exec(fs.readFileSync(new URL(`../db/migrations/${f}`, import.meta.url), "utf8"));
  const driver = { query: (sql, params) => pg.query(sql, params), tx: (fn) => pg.transaction((tx) => fn((sql, params) => tx.query(sql, params))) };
  const app = await loadFunctions(cfg, null, { driver, secrets: { EXT_TOKEN_KEY: "test-key", OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-ant-test", JW_PUSH_VAPID_PRIVATE: "never-given" } });
  assert.ok(app, "loaded");
  const kinds = {};
  for (const d of app.functions.values()) kinds[d.kind] = (kinds[d.kind] || 0) + 1;
  assert.ok(app.functions.size >= 37, `${app.functions.size} functions`);
  assert.deepEqual([kinds.schedule, kinds.created, kinds.written], [4, 2, 2]);
  assert.ok(kinds.call >= 20 && kinds.request >= 8);
  assert.throws(() => app.runtime.SHIMS["firebase-functions/params"].defineSecret("JW_PUSH_VAPID_PRIVATE").value(), /not available/, "no push key before the switch");

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const d = app.functions.get(url.pathname.slice(1));
    if (!d) { res.writeHead(404); return res.end(); }
    serveFunction(d, req, res, url);
  });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (name, data, token) => fetch(`${base}/${name}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ data }) }).then(async (r) => [r.status, await r.json()]);
  try {
    // A callable with no sign-in is refused in the callable protocol's own words.
    const [s1, b1] = await call("applicationCounts", {});
    assert.equal(s1, 401);
    assert.equal(b1.error.status, "UNAUTHENTICATED");
    assert.equal((await call("applicationCounts", {}, "not.a.token"))[0], 401);

    // Signed in: the function runs against the documents and answers { result }.
    const db = app.runtime.state.db;
    await db.doc("users/u1").set({ email: "u1@example.com", status: "active" });
    await db.doc("users/u1/applications/a1").set({ status: "submitted", submittedAt: "2026-12-27T10:00:00.000Z", source: "ashby", companyName: "Acme", jobTitle: "Engineer" });
    await db.doc("users/u1/applications/a2").set({ status: "needs_attention", source: "greenhouse", companyName: "Beta", jobTitle: "Engineer" });
    const token = app.runtime.mintToken("u1", { ttlSeconds: 60 });
    const [s2, b2] = await call("applicationCounts", {}, token);
    assert.equal(s2, 200, JSON.stringify(b2));
    assert.ok(b2.result && typeof b2.result === "object", "a result object");
    const expired = app.runtime.mintToken("u1", { ttlSeconds: -10 });
    assert.equal((await call("applicationCounts", {}, expired))[0], 401);

    // CORS for the SDK's preflight.
    const pre = await fetch(`${base}/applicationCounts`, { method: "OPTIONS", headers: { origin: "https://jobwatch.akashramasani.com", "access-control-request-headers": "authorization,content-type" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "https://jobwatch.akashramasani.com");

    // A document trigger: the write itself leaves a task; the worker's handler runs the function with its event.
    await db.doc("users/u1/resumeWarm/w1").create({ jobId: "", at: Date.now() });
    const tasks = (await pg.query("select kind, payload from tasks")).rows;
    assert.ok(tasks.some((t) => t.kind === "trigger" && t.payload.fn === "warmTailoredResume" && t.payload.path === "users/u1/resumeWarm/w1"), JSON.stringify(tasks.map((t) => t.payload.fn)));
    await runTrigger(tasks.find((t) => t.payload.fn === "warmTailoredResume")); // no job id: it only removes its marker
    assert.equal((await db.doc("users/u1/resumeWarm/w1").get()).exists, false);
  } finally {
    server.close();
  }
});
