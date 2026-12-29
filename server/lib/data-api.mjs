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
  // For the live hub: a document read once for everyone who watches it, and the rule for each of them apart.
  const readDocs = async (paths) => (await db.getAll(...paths.map((p) => db.doc(clean(p))))).map(docOut);
  const mayRead = (auth, path) => canRead(auth, clean(path));
  return { http, getDocs, runQuery, write, readDocs, mayRead };
}

/**
 * Live reads over the WebSocket. A client says who it is, then subscribes to documents and queries; it gets each
 * one's result at once and again whenever a document it covers changes. Changes arrive from PostgreSQL ("docs",
 * the path of every written document, sent by the write's own transaction), so writes made by the worker or by
 * the other api container reach every socket.
 *   -> { t: "auth", token }                      <- { t: "ready", uid }
 *   -> { t: "sub", id, doc: path }               <- { t: "snap", id, doc }
 *   -> { t: "sub", id, query: {...} }            <- { t: "snap", id, docs }  the whole result, once
 *                                                <- { t: "delta", id, set: [docs], del: [paths], order? }  afterwards:
 *                                                   only the documents that changed (measured 2026-12-28: the
 *                                                   Applications page's list is 3.2 MB, and every application
 *                                                   event sent all of it again to every open tab)
 *   -> { t: "unsub", id }                        <- { t: "err", id, code }
 */
// How the hub holds up with many sockets (2026-12-29):
//  - A written document is looked up in two maps (by its path, by its collection). Every write used to walk every
//    subscription of every socket.
//  - A watched document is read ONCE per change and that one text goes to everyone who watches it. The shared job
//    list (0.3 to 0.6 MB, rewritten about every minute, watched by every signed-in page) used to be read from the
//    database, encoded and kept in memory once per socket. A subscription now keeps a short mark of what it was
//    last sent, not the text.
//  - A subscription has one run at a time; a change during a run makes one more run after it.
//  - A run that fails for a reason of the server's (the pool was full, the database blinked) is tried again by
//    itself. It used to end the subscription, and the page showed an empty list until it was reloaded.
//  - After the database's notices come back (and so after every deploy) the catch-up is spread over a few seconds.
const DOC_SHARE_MS = 1500;     // a read of a watched document serves everyone who asks within this long
const REFRESH_SPREAD_MS = 4000;
const RETRY_MAX_MS = 30000;
const RETRY_TIMES = 6; // 1 + 2 + 4 + 8 + 16 + 30 s: about a minute
export class LiveHub {
  constructor(cfg, api, verifyToken) {
    this.cfg = cfg; this.api = api; this.verifyToken = verifyToken; this.sockets = new Set(); this.listener = null;
    this.docSubs = new Map(); // document path -> Set of [socket, subscription]
    this.colSubs = new Map(); // collection path -> Set of [socket, subscription]
    this.docTimers = new Map(); // document path -> the timer of its next shared read
    this.docReads = new Map(); // document path -> { at, p } the read in hand or just made
    this.spreadMs = cfg?.liveSpreadMs ?? REFRESH_SPREAD_MS;
  }
  async start() { this.listener = await listen(this.cfg, ["docs"], (_ch, path) => this.changed(path), { name: "jobwatch-live", onUp: () => this.refreshAll() }); }
  async stop() { await this.listener?.close(); }

  attach(ws) {
    const s = { ws, auth: null, subs: new Map() };
    this.sockets.add(s);
    ws.on("close", () => { for (const sub of s.subs.values()) this.drop(s, sub); s.subs.clear(); this.sockets.delete(s); });
    return (msg) => this.message(s, msg).catch((e) => log("live.error", { error: e.message }));
  }
  send(s, m) { if (s.ws.readyState === 1) s.ws.send(JSON.stringify(m)); }
  keep(s, sub) {
    const [map, key] = sub.doc ? [this.docSubs, sub.doc] : [this.colSubs, sub.parent];
    if (!map.has(key)) map.set(key, new Set());
    sub.link = [s, sub];
    map.get(key).add(sub.link);
  }
  drop(s, sub) {
    clearTimeout(sub.timer); sub.timer = null; sub.gone = true;
    const [map, key] = sub.doc ? [this.docSubs, sub.doc] : [this.colSubs, sub.parent];
    const set = map.get(key);
    if (set && sub.link) { set.delete(sub.link); if (!set.size) { map.delete(key); if (sub.doc) this.docReads.delete(key); } }
  }

  async message(s, m) {
    if (m.t === "auth") {
      if (!m.token) { s.auth = null; return this.send(s, { t: "ready", uid: null }); }
      try { const c = await this.verifyToken(m.token); s.auth = { uid: c.uid, admin: c.admin === true, exp: c.exp }; this.send(s, { t: "ready", uid: c.uid }); }
      catch { s.auth = null; this.send(s, { t: "err", code: "unauthenticated" }); }
      return;
    }
    if (m.t === "unsub") { const sub = s.subs.get(m.id); if (sub) { this.drop(s, sub); s.subs.delete(m.id); } return; }
    if (m.t === "sub") {
      if (s.subs.size >= 200 || m.id == null) return this.send(s, { t: "err", id: m.id, code: "invalid-argument" });
      const was = s.subs.get(m.id);
      if (was) this.drop(s, was); // the same id asked again: the new one takes its place
      const q = m.query || {};
      const sub = m.doc ? { id: m.id, doc: clean(m.doc), last: null, timer: null }
        // `whole`: every document of the collection in id order, so a changed document can be fetched by itself.
        : { id: m.id, query: q, parent: clean(q.parent), sent: null, order: null, pending: new Set(), timer: null, whole: !(q.filters?.length) && !(q.orders?.length) && q.limit == null,
          // A page loaded before 2026-12-28 does not know "delta" and does not ask for it: it gets whole results.
          delta: m.delta === true };
      s.subs.set(m.id, sub);
      this.keep(s, sub);
      return this.run(s, sub);
    }
  }
  /** A sign-in that has run out stops getting data; the client signs in again with a fresh token. */
  authOf(s) { return s.auth && (!s.auth.exp || s.auth.exp * 1000 > Date.now() - 300000) ? s.auth : null; }
  /** A watched document, read once for everyone who asks within DOC_SHARE_MS (`fresh`: read now, it has changed). */
  docNow(path, fresh = false) {
    const hit = this.docReads.get(path);
    if (!fresh && hit && Date.now() - hit.at < DOC_SHARE_MS) return hit.p;
    const p = this.api.readDocs([path]).then(([doc]) => { const body = JSON.stringify(doc); return { body, mark: `${doc.updateTime}:${doc.exists ? body.length : -1}` }; });
    const entry = { at: Date.now(), p };
    this.docReads.set(path, entry);
    const forget = () => { if (this.docReads.get(path) === entry) this.docReads.delete(path); };
    p.then(() => { const t = setTimeout(forget, DOC_SHARE_MS); t.unref?.(); }, forget);
    return p;
  }
  /** One document's text to one subscription, unless it already has it. */
  sendDoc(s, sub, r) {
    if (r.mark === sub.last) return; // nothing this subscription sees has changed
    sub.last = r.mark;
    if (s.subs.get(sub.id) === sub && s.ws.readyState === 1) s.ws.send(`{"t":"snap","id":${JSON.stringify(sub.id)},"doc":${r.body}}`);
  }
  schedule(s, sub) {
    if (sub.timer || sub.gone) return; // several writes in a moment are one refresh
    sub.timer = setTimeout(() => { sub.timer = null; this.run(s, sub); }, 60);
  }
  async run(s, sub) {
    if (sub.gone) return;
    if (sub.running) { sub.again = true; return; }
    sub.running = true;
    try {
      await this.runNow(s, sub);
      sub.fails = 0;
    } catch (e) {
      const refused = e instanceof Denied || e.code === "invalid-argument";
      if (refused) {
        if (s.subs.get(sub.id) === sub) { this.drop(s, sub); s.subs.delete(sub.id); } // a refused subscription is over; the client may ask again
        this.send(s, { t: "err", id: sub.id, code: e instanceof Denied ? "permission-denied" : "invalid-argument" });
      } else if ((sub.fails = (sub.fails || 0) + 1) > RETRY_TIMES) {
        // It has failed for about a minute: the page is told, as it was at the first failure before.
        log("live.run-error", { error: e.message, gaveUp: true });
        if (s.subs.get(sub.id) === sub) { this.drop(s, sub); s.subs.delete(sub.id); }
        this.send(s, { t: "err", id: sub.id, code: "internal" });
      } else {
        // The server's own trouble: the subscription stays and is tried again, later each time.
        log("live.run-error", { error: e.message });
        if (!sub.gone && s.ws.readyState === 1) { const t = setTimeout(() => this.run(s, sub), Math.min(RETRY_MAX_MS, 500 * 2 ** sub.fails)); t.unref?.(); }
      }
    } finally {
      sub.running = false;
      if (sub.again) { sub.again = false; this.schedule(s, sub); }
    }
  }
  async runNow(s, sub) {
    const auth = this.authOf(s);
    const mine = () => s.subs.get(sub.id) === sub && s.ws.readyState === 1;
    if (sub.doc) {
      if (!isDocPath(sub.doc)) throw bad("doc must be a document path");
      if (!this.api.mayRead(auth, sub.doc)) throw new Denied(sub.doc);
      this.sendDoc(s, sub, await this.docNow(sub.doc));
      return;
    }
    const sig = (d) => `${d.updateTime}:${d.exists ? JSON.stringify(d.data).length : -1}`;
    const changed = [...sub.pending]; sub.pending.clear();
    if (sub.delta && sub.sent && sub.whole && changed.length && changed.length <= 100) {
      // Only the documents that were written are read again.
      const set = [], del = [];
      for (const d of await this.api.getDocs(auth, changed)) {
        if (!d.exists) { if (sub.sent.delete(d.path)) del.push(d.path); }
        else if (sub.sent.get(d.path) !== sig(d)) { sub.sent.set(d.path, sig(d)); set.push(d); }
      }
      if (!set.length && !del.length) return;
      const order = [...sub.sent.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); // id order, as the query gives it
      const moved = order.length !== sub.order.length || order.some((p, i) => p !== sub.order[i]);
      sub.order = order;
      if (mine()) s.ws.send(JSON.stringify({ t: "delta", id: sub.id, set, del, ...(moved ? { order } : {}) }));
      return;
    }
    const docs = await this.api.runQuery(auth, sub.query);
    const now = new Map(docs.map((d) => [d.path, sig(d)]));
    const order = docs.map((d) => d.path);
    if (!sub.sent) {
      sub.sent = now; sub.order = order;
      if (mine()) s.ws.send(JSON.stringify({ t: "snap", id: sub.id, docs }));
      return;
    }
    const set = docs.filter((d) => sub.sent.get(d.path) !== now.get(d.path));
    const del = [...sub.sent.keys()].filter((p) => !now.has(p));
    const moved = order.length !== sub.order.length || order.some((p, i) => p !== sub.order[i]);
    sub.sent = now; sub.order = order;
    if (!set.length && !del.length && !moved) return;
    if (mine()) s.ws.send(JSON.stringify(sub.delta ? { t: "delta", id: sub.id, set, del, ...(moved ? { order } : {}) } : { t: "snap", id: sub.id, docs }));
  }
  /** A watched document changed: one read, then to each of its subscriptions under that subscription's own rule. */
  async refreshDoc(path) {
    const subs = this.docSubs.get(path);
    if (!subs?.size) return;
    let r;
    try { r = await this.docNow(path, true); }
    catch (e) { log("live.run-error", { error: e.message }); for (const [s, sub] of [...subs]) this.schedule(s, sub); return; } // each tries again by itself
    for (const [s, sub] of [...(this.docSubs.get(path) || [])]) {
      if (sub.gone || sub.running) { if (sub.running) sub.again = true; continue; }
      try {
        if (!this.api.mayRead(this.authOf(s), sub.doc)) throw new Denied(sub.doc);
        this.sendDoc(s, sub, r);
      } catch (e) {
        if (s.subs.get(sub.id) === sub) { this.drop(s, sub); s.subs.delete(sub.id); }
        this.send(s, { t: "err", id: sub.id, code: "permission-denied" });
      }
    }
  }
  changed(path) {
    if (this.docSubs.has(path) && !this.docTimers.has(path)) {
      this.docTimers.set(path, setTimeout(() => { this.docTimers.delete(path); this.refreshDoc(path); }, 60)); // several writes in a moment are one read
    }
    const watchers = this.colSubs.get(path.slice(0, path.lastIndexOf("/")));
    if (watchers) for (const [s, sub] of watchers) { sub.pending.add(path); this.schedule(s, sub); }
  }
  /** Every subscription again (the database's notices were away for a moment), spread out so they do not all ask at once. */
  refreshAll() {
    for (const s of this.sockets) for (const sub of s.subs.values()) {
      if (!this.spreadMs) { this.run(s, sub); continue; }
      const t = setTimeout(() => this.run(s, sub), Math.random() * this.spreadMs); t.unref?.();
    }
  }
}

export { DocumentReference };
