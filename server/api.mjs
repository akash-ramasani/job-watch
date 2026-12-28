// api: every request from the site and the extension, and the WebSocket (docs/aws-migration-plan.md, 3.2).
//
// Today it is the setup's skeleton: health, version, and an echo socket. The application's routes arrive with
// Phase 3; what is here already is what they will stand on: the database pool, the drain on deploy, the
// heartbeat, one JSON log line per request.
//
// Deploys run two of these for a few seconds (api-a and api-b behind Caddy). On SIGTERM the old one answers
// /health/live with 503 so Caddy stops choosing it, keeps serving for DRAIN_MS, then closes.
import http from "node:http";
import { WebSocketServer } from "ws";
import { log, readConfig } from "./lib/config.mjs";
import { makePool } from "./lib/db.mjs";
import { putMetrics } from "./lib/metrics.mjs";

const cfg = readConfig();
const DRAIN_MS = 6000;
const startedAt = Date.now();
let draining = false;

const db = await makePool(cfg, { name: `jobwatch-api${cfg.color ? "-" + cfg.color : ""}` });

// The database's state, looked at once every 2 s at most however often /health is asked.
let dbState = { ok: false, ms: 0, at: 0 };
async function dbHealth() {
  if (Date.now() - dbState.at < 2000) return dbState;
  const t0 = performance.now();
  try { await db.query("select 1"); dbState = { ok: true, ms: Math.round((performance.now() - t0) * 10) / 10, at: Date.now() }; }
  catch (e) { dbState = { ok: false, ms: 0, at: Date.now(), error: e.message }; }
  return dbState;
}

const send = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text), "cache-control": "no-store" });
  res.end(text);
};

const server = http.createServer(async (req, res) => {
  const t0 = performance.now();
  const path = new URL(req.url || "/", "http://x").pathname;
  let status = 200;
  try {
    if (path === "/health/live") {
      status = draining ? 503 : 200;
      return send(res, status, { ok: !draining });
    }
    if (path === "/health") {
      const d = await dbHealth();
      status = d.ok && !draining ? 200 : 503;
      return send(res, status, { ok: status === 200, version: cfg.gitSha, color: cfg.color, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), database: { ok: d.ok, ms: d.ms }, sockets: wss.clients.size });
    }
    if (path === "/version") return send(res, 200, { version: cfg.gitSha, stage: cfg.stage });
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
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on("upgrade", (req, socket, head) => {
  const path = new URL(req.url || "/", "http://x").pathname;
  if (path !== "/live" || draining || wss.clients.size >= 500) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
    ws.on("message", (data) => { ws.send(JSON.stringify({ kind: "echo", at: Date.now(), text: String(data).slice(0, 2000) })); });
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
  await db.end().catch(() => {});
  log("api.stopped", {});
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
