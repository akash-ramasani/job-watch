// The functions' runtime on AWS: what `firebase-admin` and `firebase-functions` give functions/index.js, on
// PostgreSQL, S3 and this server's own tokens, so that file and everything under functions/lib run unchanged.
//
// start() installs a hook on require(): the names in SHIMS answer from here instead of from node_modules. Then
// functions/index.js is loaded and each of its exports is a description ({ kind, options, handler }) that
// server/lib/functions-host.mjs serves: callables and HTTP functions from `api`, schedules and triggers from
// `worker`.
"use strict";
const crypto = require("node:crypto");
const Module = require("node:module");
const util = require("node:util");
const fsx = require("./firestore.cjs");

const state = { db: null, cfg: null, secrets: {}, s3: null, tokenKey: null, authAdmin: null, functions: new Map(), triggers: [] };

// ── Logging: one JSON line, as Cloud Logging took it ─────────────────────────
const line = (severity) => (...args) => {
  const objs = args.filter((a) => a && typeof a === "object" && !(a instanceof Error));
  const text = args.filter((a) => !objs.includes(a)).map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : util.inspect(a))).join(" ");
  const extra = objs.length === 1 ? objs[0] : objs.length ? { data: objs } : {};
  (severity === "ERROR" ? console.error : console.log)(JSON.stringify({ at: new Date().toISOString(), severity, message: text || extra.message || "", ...extra }));
};
const logger = { debug: line("DEBUG"), log: line("INFO"), info: line("INFO"), warn: line("WARNING"), error: line("ERROR"), write: (e) => line(e?.severity || "INFO")(e) };

// ── Callable errors ──────────────────────────────────────────────────────────
const HTTP_OF = { ok: 200, cancelled: 499, unknown: 500, "invalid-argument": 400, "deadline-exceeded": 504, "not-found": 404, "already-exists": 409, "permission-denied": 403, "resource-exhausted": 429, "failed-precondition": 400, aborted: 409, "out-of-range": 400, unimplemented: 501, internal: 500, unavailable: 503, "data-loss": 500, unauthenticated: 401 };
class HttpsError extends Error {
  constructor(code, message, details) { super(message); this.code = code; this.details = details; this.httpErrorCode = { status: HTTP_OF[code] || 500, canonicalName: String(code).toUpperCase().replace(/-/g, "_") }; }
  toJSON() { return { status: this.httpErrorCode.canonicalName, message: this.message, ...(this.details === undefined ? {} : { details: this.details }) }; }
}

// ── This server's own tokens (HS256): the extension's, and test calls. Cognito's are added with sign-in. ──
const b64u = (b) => Buffer.from(b).toString("base64url");
function mintToken(uid, { ttlSeconds = 3600, claims = {} } = {}) {
  if (!state.tokenKey) throw new Error("no token key is loaded");
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ ...claims, uid, sub: uid, iat: now, exp: now + ttlSeconds, iss: "jobwatch" }));
  return `${head}.${body}.${b64u(crypto.createHmac("sha256", state.tokenKey).update(`${head}.${body}`).digest())}`;
}
// ── Cognito's ID tokens (RS256), checked against the pool's published keys ──
const cognito = { keys: new Map(), fetchedAt: 0, users: new Map() };
async function cognitoKey(kid) {
  if (!cognito.keys.has(kid) && Date.now() - cognito.fetchedAt > 60000) {
    const { region, cognito: c } = state.cfg;
    const res = await fetch(`https://cognito-idp.${region}.amazonaws.com/${c.poolId}/.well-known/jwks.json`);
    const { keys } = await res.json();
    cognito.keys = new Map(keys.map((k) => [k.kid, crypto.createPublicKey({ key: k, format: "jwk" })]));
    cognito.fetchedAt = Date.now();
  }
  return cognito.keys.get(kid) || null;
}
/** The pool keeps user names in lower case; a person's id is the users/<id> document's, as it always was. */
async function uidOf(name) {
  const lower = String(name || "").toLowerCase();
  if (!cognito.users.has(lower)) {
    const refs = await state.db.collection("users").listDocuments();
    cognito.users = new Map(refs.map((r) => [r.id.toLowerCase(), r.id]));
  }
  return cognito.users.get(lower) || lower; // someone who has just signed up has no document yet: their id is the name
}
async function verifyCognito(token, head, body, sig, bad) {
  const h = JSON.parse(Buffer.from(head, "base64url").toString("utf8"));
  const key = await cognitoKey(h.kid);
  if (!key) throw bad("The token was not signed by this user pool.");
  if (!crypto.verify("RSA-SHA256", Buffer.from(`${head}.${body}`), key, Buffer.from(sig, "base64url"))) throw bad("The token's signature is not valid.");
  const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  const { region, cognito: c } = state.cfg;
  if (claims.iss !== `https://cognito-idp.${region}.amazonaws.com/${c.poolId}` || claims.token_use !== "id" || claims.aud !== c.webClientId) throw bad("The token is not for this site.");
  if (claims.exp < Date.now() / 1000) throw Object.assign(new Error("The token has expired."), { code: "auth/id-token-expired" });
  // `admin` is this server's own claim (the tools' tokens): a pool token never carries it, whatever it says.
  // custom:uid is the person's id exactly as their data has it; the server sets it when it makes the account and
  // the pool lets nobody change it. (An account from before it existed falls back to the users/<id> documents.)
  return { ...claims, admin: undefined, uid: claims["custom:uid"] || await uidOf(claims["cognito:username"]), email_verified: claims.email_verified === true || claims.email_verified === "true" };
}

async function verifyToken(token) {
  const [head, body, sig] = String(token || "").split(".");
  const bad = (m) => Object.assign(new Error(m), { code: "auth/argument-error" });
  if (!head || !body || !sig) throw bad("The token is not valid.");
  let alg = "";
  try { alg = JSON.parse(Buffer.from(head, "base64url").toString("utf8")).alg; } catch { throw bad("The token is not valid."); }
  if (alg === "RS256" && state.cfg?.cognito?.poolId) return verifyCognito(token, head, body, sig, bad);
  if (alg !== "HS256" || !state.tokenKey) throw bad("The token is not valid.");
  const want = crypto.createHmac("sha256", state.tokenKey).update(`${head}.${body}`).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw bad("The token's signature is not valid.");
  const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (claims.iss !== "jobwatch" || !claims.uid) throw bad("The token is not one of JobWatch's.");
  if (claims.exp < Date.now() / 1000) throw Object.assign(new Error("The token has expired."), { code: "auth/id-token-expired" });
  return claims;
}

// ── firebase-admin ───────────────────────────────────────────────────────────
const firestore = Object.assign(() => state.db, { Timestamp: fsx.Timestamp, FieldValue: fsx.FieldValue, FieldPath: fsx.FieldPath });

const notFound = () => Object.assign(new Error("There is no user record for that identifier."), { code: "auth/user-not-found" });
const userRecord = (snap) => {
  const d = snap.data() || {};
  const iso = (v) => (v && typeof v.toDate === "function" ? v.toDate().toUTCString() : v ? new Date(v).toUTCString() : undefined);
  return { uid: snap.id, email: d.email || undefined, phoneNumber: d.phone || d.phoneNumber || undefined, displayName: d.displayName || d.name || undefined, disabled: false, metadata: { creationTime: iso(d.createdAt), lastSignInTime: iso(d.lastLogin) } };
};
// Until sign-in moves (Phase 4) a person is their users/<uid> document. The calls that change sign-in itself do nothing yet.
const auth = () => ({
  verifyIdToken: verifyToken,
  createCustomToken: async (uid, claims) => mintToken(uid, { ttlSeconds: 3600, claims }),
  async getUser(uid) { const s = await state.db.collection("users").doc(uid).get(); if (!s.exists) throw notFound(); return userRecord(s); },
  async getUserByPhoneNumber(phone) { const s = await state.db.collection("users").where("phone", "==", phone).limit(1).get(); if (s.empty) throw notFound(); return userRecord(s.docs[0]); },
  async listUsers() { const s = await state.db.collection("users").get(); return { users: s.docs.map(userRecord), pageToken: undefined }; },
  // Sign-in itself is Cognito's: these two reach it through what the api set up (server/lib/site-api.mjs).
  async revokeRefreshTokens(uid) { if (state.authAdmin) await state.authAdmin.revokeRefreshTokens(uid); },
  async deleteUser(uid) { if (state.authAdmin) await state.authAdmin.deleteUser(uid); },
});

// Storage on S3: the same paths in the files bucket.
function bucket() {
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command } = require("@aws-sdk/client-s3");
  state.s3 ||= new S3Client({ region: state.cfg.region });
  const Bucket = state.cfg.filesBucket;
  const file = (Key) => ({
    name: Key,
    async save(body, opts = {}) {
      const m = opts.metadata || {};
      await state.s3.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType: opts.contentType || m.contentType || "application/octet-stream", ContentEncoding: m.contentEncoding, Metadata: Object.fromEntries(Object.entries(m.metadata || {}).map(([k, v]) => [k.toLowerCase(), encodeURIComponent(String(v)).slice(0, 1000)])) }));
    },
    async download() { const r = await state.s3.send(new GetObjectCommand({ Bucket, Key })); return [Buffer.from(await r.Body.transformToByteArray())]; },
    async exists() { try { await state.s3.send(new HeadObjectCommand({ Bucket, Key })); return [true]; } catch (e) { if (e?.$metadata?.httpStatusCode === 404) return [false]; throw e; } },
    async delete() { await state.s3.send(new DeleteObjectCommand({ Bucket, Key })); },
  });
  return {
    name: Bucket, file,
    // The address a stored file is fetched from (functions/index.js parseResume), with its download token.
    downloadUrl: (Key, token) => `${state.cfg.publicUrl}/files/${Key.split("/").map(encodeURIComponent).join("/")}${token ? `?token=${encodeURIComponent(token)}` : ""}`,
    async getFiles({ prefix = "" } = {}) {
      const out = []; let ContinuationToken;
      do { const r = await state.s3.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken })); for (const o of r.Contents || []) out.push(file(o.Key)); ContinuationToken = r.NextContinuationToken; } while (ContinuationToken);
      return [out];
    },
  };
}
// Site notifications went through Firebase Cloud Messaging. Nothing is sent from here yet, and every token is
// reported delivered so none is cleaned away as dead.
const messaging = () => ({ async sendEachForMulticast(payload) { const n = (payload.tokens || []).length; return { successCount: n, failureCount: 0, responses: Array.from({ length: n }, () => ({ success: true })) }; } });

const apps = [];
const admin = {
  apps, initializeApp() { const a = { name: "[DEFAULT]" }; apps.push(a); return a; },
  firestore, auth, messaging, storage: () => ({ bucket }),
  credential: { cert: () => ({}), applicationDefault: () => ({}) },
};

// ── firebase-functions ───────────────────────────────────────────────────────
const describe = (kind) => (a, b) => ({ __jobwatch: true, kind, options: typeof a === "function" ? {} : a || {}, handler: typeof a === "function" ? a : b });
const onSchedule = (a, b) => ({ __jobwatch: true, kind: "schedule", options: typeof a === "string" ? { schedule: a } : a || {}, handler: b });
const defineSecret = (name) => ({ name, value: () => { const v = process.env[name] || state.secrets[name]; if (!v) throw new Error(`secret ${name} is not available here`); return v; } });
const defineString = (name, o = {}) => ({ name, value: () => process.env[name] ?? o.default ?? "" });

const SHIMS = {
  "firebase-admin": admin,
  "firebase-admin/app": { initializeApp: admin.initializeApp, getApps: () => apps, cert: admin.credential.cert },
  "firebase-admin/firestore": { getFirestore: () => state.db, Timestamp: fsx.Timestamp, FieldValue: fsx.FieldValue, FieldPath: fsx.FieldPath },
  "firebase-admin/auth": { getAuth: auth },
  "firebase-admin/storage": { getStorage: () => ({ bucket }) },
  "firebase-functions": { logger },
  "firebase-functions/logger": logger,
  "firebase-functions/params": { defineSecret, defineString },
  "firebase-functions/v2": { setGlobalOptions() {}, logger },
  "firebase-functions/v2/https": { onCall: describe("call"), onRequest: describe("request"), HttpsError },
  "firebase-functions/v2/scheduler": { onSchedule },
  "firebase-functions/v2/firestore": { onDocumentCreated: describe("created"), onDocumentWritten: describe("written"), onDocumentUpdated: describe("updated"), onDocumentDeleted: describe("deleted") },
  "@google-cloud/firestore": fsx,
};

let hooked = false;
function hook() {
  if (hooked) return;
  hooked = true;
  const load = Module._load;
  Module._load = function (request, ...rest) { return Object.prototype.hasOwnProperty.call(SHIMS, request) ? SHIMS[request] : load.call(this, request, ...rest); };
}

/** users/{uid}/scoreQueue/{id} -> a test for paths and the names of its wildcards */
function pathPattern(document) {
  const names = [];
  const re = new RegExp(`^${clean(document).split("/").map((seg) => { const m = seg.match(/^\{(\w+)\}$/); if (m) { names.push(m[1]); return "([^/]+)"; } return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("/")}$`);
  return { test: (path) => re.test(path), params: (path) => { const m = path.match(re); return m ? Object.fromEntries(names.map((n, i) => [n, m[i + 1]])) : null; } };
}
const clean = (p) => String(p).split("/").filter(Boolean).join("/");

/**
 * @param o.driver       the database (firestore.cjs pgDriver, or a test's)
 * @param o.cfg          server/lib/config.mjs readConfig()
 * @param o.secrets      { OPENAI_API_KEY, ... } already read from the parameter store
 * @param o.tokenKey     the key this server signs its own tokens with
 * @param o.functionsDir where functions/index.js is
 * @param o.triggers     true: document triggers put a task in the table (worker runs it). Off until the switch.
 */
function start(o) {
  state.cfg = o.cfg; state.secrets = o.secrets || {}; state.tokenKey = o.tokenKey || null;
  for (const k of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) if (state.secrets[k] && !process.env[k]) process.env[k] = state.secrets[k]; // some libraries read these two from the environment
  hook();
  state.db = new fsx.Firestore(o.driver, {
    notify: true, // every changed document is announced on "docs": the live updates hang on this
    wantsBefore: (path) => o.triggers && state.triggers.some((t) => t.kind !== "created" && t.pattern.test(path)),
    onWrite: !o.triggers ? null : async (query, e) => {
      for (const t of state.triggers) {
        if (!t.pattern.test(e.path)) continue;
        if (t.kind === "created" && !(e.after && !e.before)) continue;
        if (t.kind === "created" && !e.knowsBefore) { // a plain set cannot tell a new document from a rewrite without looking
          const was = await query("select created_at = updated_at as fresh from docs where path = $1", [e.path]);
          if (!was.rows[0]?.fresh) continue;
        }
        await query("insert into tasks (kind, key, payload) values ('trigger', $1, $2::jsonb)", [crypto.randomUUID(), JSON.stringify({ fn: t.name, path: e.path, before: e.before, after: e.after })]);
      }
    },
  });
  const exported = require(require("node:path").join(o.functionsDir, "index.js"));
  state.functions.clear(); state.triggers.length = 0;
  for (const [name, d] of Object.entries(exported)) {
    if (!d || !d.__jobwatch) continue;
    d.name = name;
    state.functions.set(name, d);
    if (["created", "written", "updated", "deleted"].includes(d.kind)) state.triggers.push({ name, kind: d.kind, pattern: pathPattern(d.options.document) });
  }
  return state.functions;
}

/**
 * For the maintenance scripts (worker/lib/firestore.mjs): the database and the files as functions/lib expects
 * them, without loading functions/index.js. A library that requires "firebase-admin" gets this runtime's.
 */
function attach(o) {
  state.cfg = o.cfg;
  hook();
  state.db = new fsx.Firestore(o.driver, { notify: true });
  return { db: state.db, bucket: bucket() };
}

/** The event a trigger's handler gets, from a task's payload. */
function triggerEvent(payload) {
  const d = state.functions.get(payload.fn);
  if (!d) throw new Error(`no function ${payload.fn}`);
  const ref = state.db.doc(payload.path);
  const snap = (data) => new fsx.DocumentSnapshot(ref, data ? { data } : null);
  const params = pathPattern(d.options.document).params(payload.path) || {};
  return { handler: d.handler, event: { params, document: payload.path, data: d.kind === "created" ? snap(payload.after) : d.kind === "deleted" ? snap(payload.before) : { before: snap(payload.before), after: snap(payload.after) } } };
}

module.exports = { start, attach, state, logger, HttpsError, mintToken, verifyToken, triggerEvent, pathPattern, SHIMS };
