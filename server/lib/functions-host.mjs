// Serves functions/index.js on this server (server/compat/runtime.cjs gives it its Firebase): callables and HTTP
// functions from `api`, at the paths Cloud Functions gave them (/<name>), in the callable protocol the Firebase
// SDKs speak ({ data } in, { result } or { error } out); schedules and document triggers from `worker`.
import { createRequire } from "node:module";
import { GetParametersByPathCommand, SSMClient } from "@aws-sdk/client-ssm";
import { log } from "./config.mjs";

const require = createRequire(import.meta.url);
const runtime = require("../compat/runtime.cjs");
const { pgDriver } = require("../compat/firestore.cjs");

async function readSecrets(cfg) {
  const ssm = new SSMClient({ region: cfg.region });
  const out = {};
  let NextToken;
  do {
    const r = await ssm.send(new GetParametersByPathCommand({ Path: cfg.paramPrefix, Recursive: false, WithDecryption: true, NextToken }));
    for (const p of r.Parameters || []) out[p.Name.slice(cfg.paramPrefix.length)] = p.Value;
    NextToken = r.NextToken;
  } while (NextToken);
  return out;
}

/** @returns {Promise<{ functions: Map<string, object>, runtime: object } | null>} null when they could not be loaded */
export async function loadFunctions(cfg, pool, { secrets = null, driver = null } = {}) {
  try {
    const all = secrets || await readSecrets(cfg);
    const tokenKey = all.EXT_TOKEN_KEY;
    const given = { ...all };
    delete given.EXT_TOKEN_KEY;
    if (!cfg.push) delete given.JW_PUSH_VAPID_PRIVATE; // no pushes to the extension from here before the switch
    const functions = runtime.start({ driver: driver || pgDriver(pool), cfg, secrets: given, tokenKey, functionsDir: cfg.functionsDir, triggers: cfg.triggers });
    const kinds = {};
    for (const d of functions.values()) kinds[d.kind] = (kinds[d.kind] || 0) + 1;
    log("functions.loaded", { count: functions.size, kinds, schedules: cfg.schedules, triggers: cfg.triggers });
    return { functions, runtime };
  } catch (e) {
    log("functions.load-failed", { error: e.message, stack: String(e.stack || "").split("\n").slice(0, 6).join(" | ") });
    return null;
  }
}

const MAX_BODY = 15 * 1024 * 1024;
export function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error("request body too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}
export function cors(req, res, allow) {
  const origin = req.headers.origin;
  if (!origin) return;
  const ok = allow === true || (Array.isArray(allow) && allow.some((a) => (a instanceof RegExp ? a.test(origin) : a === origin)));
  if (!ok) return;
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "origin");
  res.setHeader("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader("access-control-allow-headers", req.headers["access-control-request-headers"] || "authorization, content-type, x-session-token");
  res.setHeader("access-control-max-age", "3600");
}
const sendJson = (res, status, body) => { const text = JSON.stringify(body); res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text), "cache-control": "no-store" }); res.end(text); return status; };

/** Run one callable or HTTP function for a request. @returns the response's status. */
export async function serveFunction(d, req, res, url) {
  if (d.kind === "call") {
    cors(req, res, true); // the SDK calls from the site and from the extension's own origin
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return 204; }
    if (req.method !== "POST") return sendJson(res, 405, { error: { status: "INVALID_ARGUMENT", message: "Callable functions take POST." } });
    try {
      const raw = await readBody(req);
      const body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
      let auth;
      const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization || "");
      if (bearer) {
        try { const token = await runtime.verifyToken(bearer[1]); auth = { uid: token.uid, token }; }
        catch { return sendJson(res, 401, { error: { status: "UNAUTHENTICATED", message: "Unauthenticated" } }); }
      }
      const result = await d.handler({ data: body.data ?? null, auth, rawRequest: req, acceptsStreaming: false });
      return sendJson(res, 200, { result: result === undefined ? null : result });
    } catch (e) {
      if (e instanceof runtime.HttpsError) return sendJson(res, e.httpErrorCode.status, { error: e.toJSON() });
      if (e instanceof SyntaxError || e.status === 413) return sendJson(res, e.status || 400, { error: { status: "INVALID_ARGUMENT", message: "Bad request body." } });
      log("functions.error", { fn: d.name, error: e.message, stack: String(e.stack || "").split("\n").slice(0, 5).join(" | ") });
      return sendJson(res, 500, { error: { status: "INTERNAL", message: "INTERNAL" } });
    }
  }
  // An HTTP function: Express's request and response, as far as index.js uses them.
  cors(req, res, d.options.cors);
  if (req.method === "OPTIONS" && d.options.cors) { res.writeHead(204); res.end(); return 204; }
  req.rawBody = await readBody(req);
  const type = String(req.headers["content-type"] || "");
  req.body = {};
  if (req.rawBody.length) {
    if (type.includes("json")) { try { req.body = JSON.parse(req.rawBody.toString("utf8")); } catch { return sendJson(res, 400, { error: "Bad JSON." }); } }
    else if (type.includes("x-www-form-urlencoded")) req.body = Object.fromEntries(new URLSearchParams(req.rawBody.toString("utf8")));
    else req.body = req.rawBody;
  }
  req.query = Object.fromEntries(url.searchParams);
  req.path = url.pathname;
  req.get = req.header = (name) => req.headers[String(name).toLowerCase()];
  req.ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  res.status = (code) => { res.statusCode = code; return res; };
  res.set = res.header = (k, v) => { if (k && typeof k === "object") for (const [a, b] of Object.entries(k)) res.setHeader(a, b); else res.setHeader(k, v); return res; };
  res.json = (body) => { if (!res.getHeader("content-type")) res.setHeader("content-type", "application/json; charset=utf-8"); res.end(JSON.stringify(body)); return res; };
  res.send = (body) => {
    if (body !== null && typeof body === "object" && !Buffer.isBuffer(body)) return res.json(body);
    if (!res.getHeader("content-type")) res.setHeader("content-type", Buffer.isBuffer(body) ? "application/octet-stream" : "text/html; charset=utf-8");
    res.end(body === undefined ? "" : body);
    return res;
  };
  res.sendStatus = (code) => { res.statusCode = code; res.end(String(code)); return res; };
  res.redirect = (a, b) => { res.statusCode = typeof a === "number" ? a : 302; res.setHeader("location", typeof a === "number" ? b : a); res.end(); return res; };
  try {
    await d.handler(req, res);
  } catch (e) {
    log("functions.error", { fn: d.name, error: e.message, stack: String(e.stack || "").split("\n").slice(0, 5).join(" | ") });
    if (!res.headersSent) sendJson(res, 500, { error: "internal" });
  }
  return res.statusCode;
}

/** "every 5 minutes", "every day 03:00" (in the schedule's own time zone) -> has its moment come since `lastMs`? */
export function scheduleDue(schedule, timeZone, lastMs, nowMs) {
  const every = /^every (\d+) minutes?$/i.exec(schedule);
  if (every) return nowMs - lastMs >= Number(every[1]) * 60000 - 1500;
  const daily = /^every day (\d{1,2}):(\d{2})$/i.exec(schedule);
  if (daily) {
    const local = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone || "UTC", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(nowMs));
    return local === `${daily[1].padStart(2, "0")}:${daily[2]}` && nowMs - lastMs > 120000;
  }
  throw new Error(`schedule not understood: ${schedule}`);
}

/** Run the schedules from this process (the worker). Each function runs alone: a tick while one is running is skipped. */
export function startSchedules(functions) {
  const jobs = [...functions.values()].filter((d) => d.kind === "schedule").map((d) => ({ d, last: Date.now(), running: false }));
  const timer = setInterval(() => {
    const now = Date.now();
    for (const j of jobs) {
      if (j.running || !scheduleDue(j.d.options.schedule, j.d.options.timeZone, j.last, now)) continue;
      j.running = true; j.last = now;
      const t0 = Date.now();
      Promise.resolve().then(() => j.d.handler({ scheduleTime: new Date(now).toISOString(), jobName: j.d.name }))
        .then(() => log("schedule.done", { fn: j.d.name, ms: Date.now() - t0 }), (e) => log("schedule.failed", { fn: j.d.name, ms: Date.now() - t0, error: e.message }))
        .finally(() => { j.running = false; });
    }
  }, 5000);
  log("schedules.started", { functions: jobs.map((j) => `${j.d.name}: ${j.d.options.schedule}`) });
  return { stop: () => clearInterval(timer), running: () => jobs.filter((j) => j.running).length };
}

/** The task handler for document triggers (the task was written by the write itself). */
export async function runTrigger(task) {
  const { handler, event } = runtime.triggerEvent(task.payload);
  await handler(event);
  return { fn: task.payload.fn };
}

export { runtime };
