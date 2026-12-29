// api: every request from the site and the extension, and the WebSocket (docs/aws-migration-plan.md, 3.2).
//
// Today it is the setup's skeleton: health (a status page for a browser, JSON for a program), version, and an
// echo socket. The application's routes arrive with
// Phase 3; what is here already is what they will stand on: the database pool, the drain on deploy, the
// heartbeat, one JSON log line per request.
//
// Deploys run two of these for a few seconds (api-a and api-b behind Caddy). On SIGTERM the old one answers
// /health/live with 503 so Caddy stops choosing it, keeps serving for DRAIN_MS, then closes.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { log, readConfig } from "./lib/config.mjs";
import { makePool } from "./lib/db.mjs";
import { dataApi, LiveHub } from "./lib/data-api.mjs";
import { cors, loadFunctions, readBody, serveFunction } from "./lib/functions-host.mjs";
import { siteApi } from "./lib/site-api.mjs";
import { putMetrics } from "./lib/metrics.mjs";
import { contentSecurityPolicy, statusHtml, wantsHtml } from "./lib/status-page.mjs";
import { oldestWaitingSeconds } from "./lib/tasks.mjs";

const cfg = readConfig();
const DRAIN_MS = 6000;
const startedAt = Date.now();
let draining = false;

// 30 connections (it was 10, shared by every request and every live read; the database allows about 400 and
// the two processes held 24). A statement may run 60 s and a transaction may sit open 60 s; then the database
// ends it and the request fails instead of holding a connection for good.
const db = await makePool(cfg, { name: `jobwatch-api${cfg.color ? "-" + cfg.color : ""}`, max: cfg.apiPool, statementMs: 60000, idleInTxMs: 60000 });

// The application: functions/index.js, served at the paths Cloud Functions gave it (/<name>, and /fn/<name>).
// If it cannot be loaded the server still answers its health page, which says so.
const app = await loadFunctions(cfg, db);
const served = (path) => { const d = app?.functions.get(path.replace(/^\/(fn\/)?/, "")); return d && (d.kind === "call" || d.kind === "request") ? d : null; };

// What the website and the extension ask for directly: documents (under lib/rules.mjs), live reads, files, sign-up.
const data = app ? dataApi(app.runtime.state.db) : null;
const site = siteApi(cfg, app?.runtime || null);
if (app) app.runtime.state.authAdmin = site.admin;
const hub = app ? new LiveHub(cfg, data, app.runtime.verifyToken) : null;
await hub?.start();
/** { uid, admin } for the request's bearer token, null without one; throws when the token is not good. */
async function authOf(req) {
  const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization || "");
  if (!bearer || !app) return null;
  const c = await app.runtime.verifyToken(bearer[1]);
  return { uid: c.uid, admin: c.admin === true };
}

// The backend's state, looked at once every 2 s at most however often /health is asked: one timed round trip
// to the database, then the worker's last heartbeat and the oldest waiting task.
let seen = { at: 0, database: { ok: false, ms: 0 }, worker: { lastSeenSeconds: null }, tasks: { oldestWaitingSeconds: 0 } };
async function look() {
  if (Date.now() - seen.at < 2000) return seen;
  const next = { at: Date.now(), database: { ok: false, ms: 0 }, worker: { lastSeenSeconds: null }, tasks: { oldestWaitingSeconds: 0 } };
  const t0 = performance.now();
  try {
    await db.query("select 1");
    next.database = { ok: true, ms: Math.round((performance.now() - t0) * 10) / 10 };
    const beat = await db.query("select extract(epoch from now() - updated_at)::int as age from kv where key = 'worker.heartbeat'");
    next.worker = { lastSeenSeconds: beat.rows[0]?.age ?? null };
    next.tasks = { oldestWaitingSeconds: Math.round(await oldestWaitingSeconds(db)) };
  } catch (e) {
    log("api.health-error", { error: e.message });
  }
  seen = next;
  return seen;
}
// When the job boards were last read: the newest sync run (its id is its start time), looked at every 15 s at
// most. Not asked for on a server that is standing by.
const OWNER = "7Tojjo8l5PZIYctPmdwncf7PC133";
let lastSync = { at: 0, value: { on: cfg.schedules, lastRunSeconds: null, jobsWritten: 0 } };
async function syncState() {
  if (!app || !cfg.schedules || Date.now() - lastSync.at < 15000) return { ...lastSync.value, lastRunSeconds: lastSync.value.startedMs ? Math.round((Date.now() - lastSync.value.startedMs) / 1000) : lastSync.value.lastRunSeconds };
  try {
    const snap = await app.runtime.state.db.collection(`users/${OWNER}/syncRuns`).orderBy("__name__", "desc").limit(3).select("startedAt", "finishedAt", "jobsWritten", "status").get();
    const done = snap.docs.find((d) => d.get("finishedAt")) || snap.docs[0];
    const startedMs = done?.get("startedAt")?.toMillis?.() || 0;
    lastSync = { at: Date.now(), value: { on: true, startedMs, lastRunSeconds: startedMs ? Math.round((Date.now() - startedMs) / 1000) : null, jobsWritten: Number(done?.get("jobsWritten") || 0) } };
  } catch (e) {
    log("api.sync-state-error", { error: e.message });
    lastSync = { ...lastSync, at: Date.now() };
  }
  const { startedMs: _s, ...value } = lastSync.value;
  return value;
}
async function healthState() {
  const s = await look();
  const { startedMs: _started, ...sync } = await syncState();
  return {
    ok: s.database.ok && !draining, draining, version: cfg.gitSha, color: cfg.color, region: cfg.region,
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    database: s.database, worker: s.worker, sync, tasks: s.tasks, sockets: wss.clients.size,
    functions: app ? app.functions.size : 0,
  };
}

// The status page's fonts and icon: the website's own files, copied into the image (Dockerfile). Read once.
const ASSET_DIR = nodePath.join(nodePath.dirname(fileURLToPath(import.meta.url)), "assets");
const ASSETS = new Map();
for (const [name, type] of [["instrument-sans.woff2", "font/woff2"], ["jetbrains-mono.woff2", "font/woff2"], ["favicon.svg", "image/svg+xml"]]) {
  try { ASSETS.set(`/assets/${name}`, { type, body: fs.readFileSync(nodePath.join(ASSET_DIR, name)) }); } catch { /* the page falls back to system fonts */ }
}

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text), "cache-control": "no-store" });
  res.end(text);
};

const server = http.createServer(async (req, res) => {
  const t0 = performance.now();
  const url = new URL(req.url || "/", "http://x");
  const path = url.pathname;
  let status = 200;
  try {
    if (path === "/health/live") {
      // Not healthy without the application either (functions/index.js did not load, or its settings could not be
      // read): the deploy waits on this answer before it retires the api that is serving, and it used to say
      // "ok" for a server that would answer 404 to every call.
      status = draining || !app ? 503 : 200;
      return send(res, status, { ok: status === 200, ...(app ? {} : { functions: false }) });
    }
    if (path === "/health") {
      const state = await healthState();
      status = state.ok ? 200 : 503;
      if (!wantsHtml(req.headers.accept, url)) return send(res, status, state);
      const nonce = crypto.randomBytes(16).toString("base64");
      const html = statusHtml(state, nonce);
      res.writeHead(status, {
        "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(html), "cache-control": "no-store",
        "content-security-policy": contentSecurityPolicy(nonce), "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      });
      return res.end(html);
    }
    if (ASSETS.has(path)) {
      const a = ASSETS.get(path);
      res.writeHead(200, { "content-type": a.type, "content-length": a.body.length, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" });
      return res.end(a.body);
    }
    if (path === "/version") return send(res, 200, { version: cfg.gitSha, stage: cfg.stage });
    if (/^\/(db|files|auth|ext)\//.test(path)) {
      cors(req, res, true); // signed with a token in a header, never a cookie: any origin may ask, only a token gets data
      if (req.method === "OPTIONS") { status = 204; res.writeHead(204); return res.end(); }
      const reply = (s, b) => { status = s; send(res, s, b); return s; };
      let who;
      try { who = await authOf(req); } catch { return reply(401, { error: { code: "unauthenticated", message: "Sign in again." } }); }
      if (path.startsWith("/files/") && req.method === "GET") { status = await site.getFile(who, url, res); return; }
      const raw = await readBody(req);
      if (path.startsWith("/files/") && req.method === "PUT") return await site.putFile(who, url, req, raw, reply);
      if (req.method !== "POST") return reply(405, { error: { code: "invalid-argument", message: "POST only." } });
      let body;
      try { body = raw.length ? JSON.parse(raw.toString("utf8")) : {}; } catch { return reply(400, { error: { code: "invalid-argument", message: "Bad JSON." } }); }
      if (path === "/files/url") return await site.linkFile(who, body, reply);
      if (path === "/auth/signup") { const r = await site.signup(String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim(), body); return reply(r.status, r.body); }
      if (path === "/ext/session") { const r = await site.extSession(body, req.headers["user-agent"]); return reply(r.status, r.body); }
      if (path === "/ext/refresh") { const r = await site.extRefresh(body); return reply(r.status, r.body); }
      if (path.startsWith("/db/") && data) return await data.http(path.slice(4), who, body, reply);
      return reply(404, { error: { code: "not-found", message: "not found" } });
    }
    const fn = served(path);
    if (fn) { status = await serveFunction(fn, req, res, url); return; }
    status = 404;
    return send(res, 404, { error: "not found" });
  } catch (e) {
    status = 500;
    log("api.error", { path, error: e.message });
    if (!res.headersSent) send(res, 500, { error: "internal" });
  } finally {
    if (path !== "/health/live") log("api.request", { method: req.method, path, status, ms: Math.round((performance.now() - t0) * 10) / 10 });
  }
});
server.keepAliveTimeout = 65000;

// ── WebSocket at /live ───────────────────────────────────────────────────────
// Phase 5 puts sign-in and topics on it. For now it answers what it is sent, which is what the setup checks
// and the 24-hour extension test need. A ping every 20 s keeps the line (and an extension's service worker) alive.
// Compressed: the lists the pages keep live are JSON with the same keys in every row (3.2 MB for the Applications
// list, about a tenth of that on the wire).
// No compression state kept between messages (a context per socket is memory outside the heap: about 150 MB at
// 500 sockets); each message is compressed by itself, which for these JSON lists costs little.
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: { threshold: 1024, zlibDeflateOptions: { level: 6 }, serverNoContextTakeover: true, clientNoContextTakeover: true } });
server.on("upgrade", (req, socket, head) => {
  const path = new URL(req.url || "/", "http://x").pathname;
  // The most pages one process holds (cfg.liveMaxSockets; it was 500 in the code). Past it the page is told so in
  // HTTP's own words, which a client can tell from a server that is down.
  if (path === "/live" && !draining && wss.clients.size >= cfg.liveMaxSockets) { log("live.full", { sockets: wss.clients.size }); socket.end("HTTP/1.1 503 Service Unavailable\r\nRetry-After: 30\r\nConnection: close\r\n\r\n"); return; }
  if (path !== "/live" || draining) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
    // Live reads (lib/data-api.mjs LiveHub) speak JSON with a "t"; anything else is echoed (the setup's check).
    const live = hub ? hub.attach(ws) : null;
    ws.on("message", (raw) => {
      const text = String(raw);
      if (live && text[0] === "{") { try { const m = JSON.parse(text); if (m && typeof m.t === "string") return live(m); } catch { /* echoed below */ } }
      ws.send(JSON.stringify({ kind: "echo", at: Date.now(), text: text.slice(0, 2000) }));
    });
    ws.on("error", () => {});
    ws.send(JSON.stringify({ kind: "hello", version: cfg.gitSha, at: Date.now() }));
  });
});
const pinger = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 20000);

const beat = setInterval(() => { if (!draining) putMetrics(cfg, { ApiHeartbeat: 1 }); }, 60000);

// Open the first database connection before taking requests, so the first number the status page shows is a
// round trip and not a TLS handshake (44 ms against 1.4 ms, 2026-12-27).
await db.query("select 1").catch((e) => log("api.db-not-ready", { error: e.message }));

server.listen(cfg.port, () => {
  log("api.started", { port: cfg.port, version: cfg.gitSha, color: cfg.color });
  putMetrics(cfg, { ApiHeartbeat: 1 });
});

async function shutdown(signal) {
  if (draining) return;
  draining = true;
  log("api.draining", { signal, sockets: wss.clients.size });
  clearInterval(beat);
  await new Promise((r) => setTimeout(r, DRAIN_MS)); // Caddy has moved to the other one by now
  clearInterval(pinger);
  for (const ws of wss.clients) ws.close(1001, "restarting"); // clients reconnect and land on the new one
  server.close();
  server.closeIdleConnections();
  const hardStop = setTimeout(() => process.exit(0), 20000);
  hardStop.unref();
  await new Promise((r) => server.once("close", r));
  await hub?.stop().catch(() => {});
  await db.end().catch(() => {});
  log("api.stopped", {});
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
