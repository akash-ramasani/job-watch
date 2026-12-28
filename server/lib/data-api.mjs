// Documents for the website and the extension, in place of talking to Firestore from the browser:
//   POST /db/get    { paths: [...] }                         -> { docs: [...] }
//   POST /db/query  { parent, filters, orders, limit }       -> { docs: [...] }
//   POST /db/write  { ops: [{ type, path, data, ... }] }     -> { ok: true }   (all of them or none)
// and, over the WebSocket at /live, the same reads kept up to date (LiveHub).
// Every request is checked against lib/rules.mjs, which is firestore.rules as code. Values travel in the stored
// form (a time is {"$ts": microseconds}); a write may also carry transforms ({"$fv": "serverTimestamp"}).
import { createRequire } from "node:module";
import { log } from "./config.mjs";
import { listen } from "./db.mjs";
import { canRead, checkWrite, Denied } from "./rules.mjs";

const require = createRequire(import.meta.url);
const { fromWire, updateFields, decode, encode, DocumentReference } = require("../compat/firestore.cjs");

const OPS = new Set(["==", "!=", "<", "<=", ">", ">=", "in", "array-contains"]);
const clean = (p) => String(p || "").split("/").filter(Boolean).join("/");
const isDocPath = (p) => p.split("/").length % 2 === 0;
const isColPath = (p) => p.split("/").length % 2 === 1;
const bad = (message) => Object.assign(new Error(message), { code: "invalid-argument" });
const STATUS = { "invalid-argument": 400, "permission-denied": 403, unauthenticated: 401, "not-found": 404, "already-exists": 409 };

const docOut = (snap) => ({ path: snap.ref.path, id: snap.id, exists: snap.exists, data: snap.exists ? encode(snap.data()) : null, createTime: snap.createTime?.toMillis() ?? null, updateTime: snap.updateTime?.toMillis() ?? null });

function buildQuery(db, spec) {
  const parent = clean(spec?.parent);
  if (!parent || !isColPath(parent)) throw bad("query.parent must be a collection path");
  let q = db.collection(parent);
  for (const f of spec.filters || []) {
    if (!OPS.has(f.op)) throw bad(`where operator ${f.op} is not supported`);
    q = q.where(String(f.field), f.op, fromWire(f.value));
  }
  for (const o of spec.orders || []) q = q.orderBy(String(o.field), o.dir === "desc" ? "desc" : "asc");
  if (spec.limit != null) q = q.limit(Math.min(Math.max(0, Number(spec.limit) | 0), 10000));
  return { parent, q };
}

export function dataApi(db) {
  // `fields`: only these fields come back (the extension asks a 0.6 MB list document for its `updatedAt` alone).
  const getDocs = async (auth, paths, fields = null) => {
    const list = (Array.isArray(paths) ? paths : []).map(clean);
    if (!list.length || list.length > 100 || !list.every(isDocPath)) throw bad("paths must be 1 to 100 document paths");
    for (const p of list) if (!canRead(auth, p)) throw new Denied(p);
    const mask = Array.isArray(fields) && fields.length ? { fieldMask: fields.slice(0, 50).map(String) } : null;
    return (await db.getAll(...list.map((p) => db.doc(p)), ...(mask ? [mask] : []))).map(docOut);
  };
  const runQuery = async (auth, spec) => {
    const { parent, q } = buildQuery(db, spec);
    if (!canRead(auth, parent, { list: true })) throw new Denied(parent);
    return (await q.get()).docs.map(docOut);
  };
  const write = async (auth, ops) => {
    if (!Array.isArray(ops) || !ops.length || ops.length > 500) throw bad("ops must be 1 to 500 writes");
    const real = ops.map((o) => {
      const path = clean(o.path);
      if (!isDocPath(path)) throw bad(`not a document path: ${o.path}`);
      switch (o.type) {
        case "set": return { type: "set", path, data: fromWire(o.data || {}), options: o.options?.merge ? { merge: true } : o.options?.mergeFields ? { mergeFields: o.options.mergeFields.map(String) } : undefined };
        case "create": return { type: "create", path, data: fromWire(o.data || {}) };
        case "update": return { type: "update", path, fields: updateFields([fromWire(o.data || {})]) };
        case "delete": return { type: "delete", path };
        default: throw bad(`unknown write ${o.type}`);
      }
    });
    await db.writeGuarded(real, async ({ path, before, after, query, now }) => {
      const getDoc = async (p) => { const r = await query("select data from docs where path = $1", [p]); return r.rows[0] ? decode(r.rows[0].data) : null; };
      await checkWrite(auth, path, before, after, getDoc, now.toMillis());
    });
  };

  /** Serve POST /db/<verb>. `auth` is { uid } or null. @returns the response's status. */
  async function http(verb, auth, body, send) {
    try {
      if (verb === "get") return send(200, { docs: await getDocs(auth, body.paths, body.fields) });
      if (verb === "query") return send(200, { docs: await runQuery(auth, body.query || body) });
      if (verb === "write") { await write(auth, body.ops); return send(200, { ok: true }); }
      return send(404, { error: { code: "not-found", message: "no such call" } });
    } catch (e) {
      const code = e instanceof Denied ? (auth ? "permission-denied" : "unauthenticated") : e.code === 5 ? "not-found" : e.code === 6 ? "already-exists" : STATUS[e.code] ? e.code : "internal";
      if (code === "internal") log("db.error", { verb, error: e.message });
      return send(STATUS[code] || 500, { error: { code, message: code === "internal" ? "internal" : e.message } });
    }
  }
  return { http, getDocs, runQuery, write };
}

/**
 * Live reads over the WebSocket. A client says who it is, then subscribes to documents and queries; it gets each
 * one's result at once and again whenever a document it covers changes. Changes arrive from PostgreSQL ("docs",
 * the path of every written document, sent by the write's own transaction), so writes made by the worker or by
 * the other api container reach every socket.
 *   -> { t: "auth", token }                      <- { t: "ready", uid }
 *   -> { t: "sub", id, doc: path }               <- { t: "snap", id, doc }
 *   -> { t: "sub", id, query: {...} }            <- { t: "snap", id, docs }
 *   -> { t: "unsub", id }                        <- { t: "err", id, code }
 */
export class LiveHub {
  constructor(cfg, api, verifyToken) { this.cfg = cfg; this.api = api; this.verifyToken = verifyToken; this.sockets = new Set(); this.listener = null; }
  async start() { this.listener = await listen(this.cfg, ["docs"], (_ch, path) => this.changed(path), { name: "jobwatch-live", onUp: () => this.refreshAll() }); }
  async stop() { await this.listener?.close(); }

  attach(ws) {
    const s = { ws, auth: null, subs: new Map() };
    this.sockets.add(s);
    ws.on("close", () => { for (const sub of s.subs.values()) clearTimeout(sub.timer); this.sockets.delete(s); });
    return (msg) => this.message(s, msg).catch((e) => log("live.error", { error: e.message }));
  }
  send(s, m) { if (s.ws.readyState === 1) s.ws.send(JSON.stringify(m)); }

  async message(s, m) {
    if (m.t === "auth") {
      if (!m.token) { s.auth = null; return this.send(s, { t: "ready", uid: null }); }
      try { const c = await this.verifyToken(m.token); s.auth = { uid: c.uid, admin: c.admin === true, exp: c.exp }; this.send(s, { t: "ready", uid: c.uid }); }
      catch { s.auth = null; this.send(s, { t: "err", code: "unauthenticated" }); }
      return;
    }
    if (m.t === "unsub") { const sub = s.subs.get(m.id); if (sub) { clearTimeout(sub.timer); s.subs.delete(m.id); } return; }
    if (m.t === "sub") {
      if (s.subs.size >= 200 || m.id == null) return this.send(s, { t: "err", id: m.id, code: "invalid-argument" });
      const sub = m.doc ? { id: m.id, doc: clean(m.doc), last: null, timer: null } : { id: m.id, query: m.query, parent: clean(m.query?.parent), last: null, timer: null };
      s.subs.set(m.id, sub);
      return this.run(s, sub);
    }
  }
  async run(s, sub) {
    try {
      // A sign-in that has run out stops getting data; the client signs in again with a fresh token.
      const auth = s.auth && (!s.auth.exp || s.auth.exp * 1000 > Date.now() - 300000) ? s.auth : null;
      const out = sub.doc ? { t: "snap", id: sub.id, doc: (await this.api.getDocs(auth, [sub.doc]))[0] } : { t: "snap", id: sub.id, docs: await this.api.runQuery(auth, sub.query) };
      const text = JSON.stringify(out);
      if (text === sub.last) return; // nothing this subscription sees has changed
      sub.last = text;
      if (s.subs.get(sub.id) === sub && s.ws.readyState === 1) s.ws.send(text);
    } catch (e) {
      if (s.subs.get(sub.id) === sub) s.subs.delete(sub.id); // a refused subscription is over; the client may ask again
      this.send(s, { t: "err", id: sub.id, code: e instanceof Denied ? "permission-denied" : e.code === "invalid-argument" ? "invalid-argument" : "internal" });
      if (!(e instanceof Denied) && e.code !== "invalid-argument") log("live.run-error", { error: e.message });
    }
  }
  changed(path) {
    const parent = path.slice(0, path.lastIndexOf("/"));
    for (const s of this.sockets) for (const sub of s.subs.values()) {
      if (sub.doc ? sub.doc !== path : sub.parent !== parent) continue;
      if (sub.timer) continue; // several writes in a moment are one refresh
      sub.timer = setTimeout(() => { sub.timer = null; this.run(s, sub); }, 60);
    }
  }
  refreshAll() { for (const s of this.sockets) for (const sub of s.subs.values()) this.run(s, sub); }
}

export { DocumentReference };
