// Firestore's server API on PostgreSQL (docs/aws-migration-plan.md, "the move first").
//
// The functions were written against firebase-admin's Firestore: db.collection("users").doc(uid)..., queries,
// transactions, FieldValue. This file gives the same objects over one table, `docs` (a row per document: its
// path, its collection, its id, its fields as jsonb), so that code runs on AWS unchanged, on the same documents,
// while the tables are remodelled later one collection at a time.
//
// Only what the code uses is here (counted 2026-12-27): where == < <= > >= != in array-contains, orderBy, limit,
// startAfter, select, count, get/getAll, set (plain, merge, mergeFields), update, create, delete, add, batches,
// bulk writers, transactions, listDocuments, recursiveDelete, and the FieldValue transforms. Behaviour is held to
// Firestore's by server/test/compat-parity.mjs, which runs one script against both and compares.
//
// Values that JSON has no type for are stored tagged: a time as {"$ts": microseconds}, bytes as {"$bytes": base64}.
// CommonJS, because functions/ is.
"use strict";
const crypto = require("node:crypto");

// ── Types ────────────────────────────────────────────────────────────────────
class Timestamp {
  constructor(seconds, nanoseconds = 0) { this._seconds = Number(seconds); this._nanoseconds = Number(nanoseconds); }
  get seconds() { return this._seconds; }
  get nanoseconds() { return this._nanoseconds; }
  toDate() { return new Date(this.toMillis()); }
  toMillis() { return this._seconds * 1000 + Math.floor(this._nanoseconds / 1e6); }
  isEqual(o) { return o instanceof Timestamp && o._seconds === this._seconds && o._nanoseconds === this._nanoseconds; }
  valueOf() { return `${String(this._seconds + 62135596800).padStart(12, "0")}.${String(this._nanoseconds).padStart(9, "0")}`; }
  toString() { return `Timestamp(seconds=${this._seconds}, nanoseconds=${this._nanoseconds})`; }
  static now() { return Timestamp.fromMillis(Date.now()); }
  static fromDate(d) { return Timestamp.fromMillis(d.getTime()); }
  static fromMillis(ms) { const s = Math.floor(ms / 1000); return new Timestamp(s, Math.round((ms - s * 1000) * 1e6)); }
  static _fromMicros(us) { const s = Math.floor(us / 1e6); return new Timestamp(s, Math.round(us - s * 1e6) * 1000); }
  _micros() { return this._seconds * 1e6 + Math.floor(this._nanoseconds / 1000); }
}

class Transform { constructor(kind, arg) { this.kind = kind; this.arg = arg; } isEqual(o) { return o instanceof Transform && o.kind === this.kind; } }
const FieldValue = {
  serverTimestamp: () => new Transform("serverTimestamp"),
  increment: (n) => new Transform("increment", Number(n)),
  delete: () => new Transform("delete"),
  arrayUnion: (...els) => new Transform("arrayUnion", els),
  arrayRemove: (...els) => new Transform("arrayRemove", els),
};

class FieldPath {
  constructor(...segments) { this.segments = segments; }
  static documentId() { return DOCUMENT_ID; }
  toString() { return this.segments.join("."); }
}
const DOCUMENT_ID = new FieldPath("__name__");
const segmentsOf = (f) => (f instanceof FieldPath ? f.segments : String(f).split("."));
const isId = (f) => { const s = segmentsOf(f); return s.length === 1 && s[0] === "__name__"; };

class FirestoreError extends Error {
  constructor(code, message) { super(message); this.code = code; this.details = message; }
}
const NOT_FOUND = 5, ALREADY_EXISTS = 6, INVALID = 3;

// ── Values to and from jsonb ─────────────────────────────────────────────────
const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Timestamp) && !(v instanceof Date) && !(v instanceof Transform) && !Buffer.isBuffer(v) && !(v instanceof Uint8Array);

function encode(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Timestamp) return { $ts: v._micros() };
  if (v instanceof Date) return { $ts: v.getTime() * 1000 };
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return { $bytes: Buffer.from(v).toString("base64") };
  if (typeof v === "number" && !Number.isFinite(v)) return { $num: String(v) };
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : encode(x)));
  if (v instanceof Transform) throw new FirestoreError(INVALID, `FieldValue.${v.kind}() cannot be used here`);
  if (typeof v === "object") {
    if (typeof v.toMillis === "function" && typeof v.toDate === "function") return { $ts: v.toMillis() * 1000 + (Math.floor((v.nanoseconds || 0) / 1000) % 1000) };
    const out = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = encode(x);
    return out;
  }
  return v;
}
function decode(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(decode);
  const keys = Object.keys(v);
  if (keys.length === 1) {
    if (keys[0] === "$ts") return Timestamp._fromMicros(v.$ts);
    if (keys[0] === "$bytes") return Buffer.from(v.$bytes, "base64");
    if (keys[0] === "$num") return Number(v.$num);
  }
  const out = {};
  for (const k of keys) out[k] = decode(v[k]);
  return out;
}
const sameValue = (a, b) => JSON.stringify(encode(a)) === JSON.stringify(encode(b));
/** Values as a client sends them: the stored form, plus {"$fv": "serverTimestamp" | "increment" | ...} for transforms. */
function fromWire(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(fromWire);
  const keys = Object.keys(v);
  if (typeof v.$fv === "string") {
    switch (v.$fv) {
      case "serverTimestamp": return FieldValue.serverTimestamp();
      case "delete": return FieldValue.delete();
      case "increment": return FieldValue.increment(Number(v.n) || 0);
      case "arrayUnion": return FieldValue.arrayUnion(...(Array.isArray(v.els) ? v.els.map(fromWire) : []));
      case "arrayRemove": return FieldValue.arrayRemove(...(Array.isArray(v.els) ? v.els.map(fromWire) : []));
      default: throw new FirestoreError(INVALID, `unknown transform ${v.$fv}`);
    }
  }
  if (keys.length === 1 && (keys[0] === "$ts" || keys[0] === "$bytes" || keys[0] === "$num")) return decode(v);
  const out = {};
  for (const k of keys) out[k] = fromWire(v[k]);
  return out;
}

// A script may hand over values made by the real firebase-admin (it imports FieldValue from there): its
// transforms and times are taken for what they are, by their class names, never stored as plain maps.
const FOREIGN = { ServerTimestampTransform: () => FieldValue.serverTimestamp(), DeleteTransform: () => FieldValue.delete(), NumericIncrementTransform: (v) => FieldValue.increment(v.operand), ArrayUnionTransform: (v) => FieldValue.arrayUnion(...(v.elements || []).map(own)), ArrayRemoveTransform: (v) => FieldValue.arrayRemove(...(v.elements || []).map(own)) };
function own(v) {
  if (v === null || typeof v !== "object" || v instanceof Transform || v instanceof Timestamp || v instanceof Date || Buffer.isBuffer(v) || v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return v.map(own);
  const kind = v.constructor && v.constructor.name;
  if (kind && Object.prototype.hasOwnProperty.call(FOREIGN, kind)) return FOREIGN[kind](v);
  if (typeof v.toMillis === "function" && typeof v.toDate === "function") return new Timestamp(Math.floor(v.toMillis() / 1000), Number.isFinite(v.nanoseconds) ? v.nanoseconds : (v.toMillis() % 1000) * 1e6);
  if (kind && kind !== "Object" && /Transform$|^FieldValue$/.test(kind)) throw new FirestoreError(INVALID, `a ${kind} from another library cannot be stored`);
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = own(x);
  return out;
}
/** A write as given, with every value in this module's own types. */
const ownOp = (op) => (op.data !== undefined ? { ...op, data: own(op.data) } : op.fields ? { ...op, fields: op.fields.map(([f, v]) => [f, own(v)]) } : op);

// ── Applying a write to a document's fields (plain JS values, before encoding) ──
const hasTransform = (v) => v instanceof Transform || (Array.isArray(v) ? v.some(hasTransform) : isMap(v) && Object.values(v).some(hasTransform));

function transformed(t, old, now) {
  switch (t.kind) {
    case "serverTimestamp": return now;
    case "increment": return (typeof old === "number" ? old : 0) + t.arg;
    case "arrayUnion": { const arr = Array.isArray(old) ? [...old] : []; for (const e of t.arg) if (!arr.some((x) => sameValue(x, e))) arr.push(e); return arr; }
    case "arrayRemove": return (Array.isArray(old) ? old : []).filter((x) => !t.arg.some((e) => sameValue(x, e)));
    default: return undefined; // delete
  }
}
/** A value as it will be stored: transforms worked out against what is there now. */
function settle(v, old, now) {
  if (v instanceof Transform) return transformed(v, old, now);
  if (isMap(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) { const s = settle(x, isMap(old) ? old[k] : undefined, now); if (s !== undefined) out[k] = s; }
    return out;
  }
  return v;
}
/** set(..., { merge: true }): maps merge field by field, everything else replaces. */
function mergeInto(old, add, now) {
  const out = { ...(isMap(old) ? old : {}) };
  for (const [k, v] of Object.entries(add)) {
    if (v === undefined) continue;
    if (v instanceof Transform) { const s = transformed(v, out[k], now); if (s === undefined) delete out[k]; else out[k] = s; }
    else if (isMap(v) && Object.keys(v).length) out[k] = mergeInto(out[k], v, now);
    else out[k] = v;
  }
  return out;
}
const getAt = (obj, segs) => segs.reduce((o, s) => (isMap(o) ? o[s] : undefined), obj);
function setAt(obj, segs, value, now) {
  const out = { ...(isMap(obj) ? obj : {}) };
  const [head, ...rest] = segs;
  if (rest.length) { out[head] = setAt(out[head], rest, value, now); return out; }
  const s = settle(value, out[head], now);
  if (s === undefined) delete out[head]; else out[head] = s;
  return out;
}

/** What the document holds after `op`, or null when it is gone. `old` is null when there is no document. */
function applyOp(op, old, now) {
  switch (op.type) {
    case "delete": return null;
    case "create":
      if (old) throw new FirestoreError(ALREADY_EXISTS, `Document already exists: ${op.path}`);
      return settle(op.data, undefined, now);
    case "set": {
      const o = op.options || {};
      if (o.mergeFields) {
        let out = old || {};
        for (const f of o.mergeFields) { const segs = segmentsOf(f); const v = getAt(op.data, segs); if (v !== undefined) out = setAt(out, segs, v, now); }
        return out;
      }
      return o.merge ? mergeInto(old || {}, op.data, now) : settle(op.data, undefined, now);
    }
    case "update": {
      if (!old) throw new FirestoreError(NOT_FOUND, `No document to update: ${op.path}`);
      let out = old;
      for (const [f, v] of op.fields) out = setAt(out, segmentsOf(f), v, now);
      return out;
    }
    default: throw new Error(`unknown write ${op.type}`);
  }
}
/** update(obj) or update(field, value, field, value, ...) */
function updateFields(args) {
  if (args.length === 1 || (isMap(args[0]) && !(args[0] instanceof FieldPath))) return Object.entries(args[0]);
  const out = [];
  for (let i = 0; i + 1 < args.length; i += 2) out.push([args[i], args[i + 1]]);
  return out;
}

// ── Paths ────────────────────────────────────────────────────────────────────
const AUTO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const autoId = () => Array.from(crypto.randomBytes(20), (b) => AUTO[b % AUTO.length]).join("");
const clean = (p) => String(p).split("/").filter(Boolean).join("/");
const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));
const idOf = (path) => path.slice(path.lastIndexOf("/") + 1);

// ── Snapshots ────────────────────────────────────────────────────────────────
class DocumentSnapshot {
  constructor(ref, row) {
    this.ref = ref; this.id = ref.id; this.exists = !!row;
    this._data = row ? decode(row.data) : undefined;
    this.createTime = row?.created_at ? Timestamp.fromDate(row.created_at) : undefined;
    this.updateTime = row?.updated_at ? Timestamp.fromDate(row.updated_at) : undefined;
    this.readTime = Timestamp.now();
  }
  data() { return this._data; }
  get(field) { return this._data === undefined ? undefined : getAt(this._data, segmentsOf(field)); }
}
class QuerySnapshot {
  constructor(query, docs) { this.query = query; this.docs = docs; this.size = docs.length; this.empty = docs.length === 0; this.readTime = Timestamp.now(); }
  forEach(fn, thisArg) { this.docs.forEach(fn, thisArg); }
}

// ── References ───────────────────────────────────────────────────────────────
class DocumentReference {
  constructor(db, path) { this.firestore = db; this.path = clean(path); this.id = idOf(this.path); }
  get parent() { return new CollectionReference(this.firestore, parentOf(this.path)); }
  collection(name) { return new CollectionReference(this.firestore, `${this.path}/${clean(name)}`); }
  isEqual(o) { return o instanceof DocumentReference && o.path === this.path; }
  async get() { return (await this.firestore._getDocs(this.firestore._driver.query, [this]))[0]; }
  set(data, options) { return this.firestore._write([{ type: "set", path: this.path, data, options }]); }
  update(...args) { return this.firestore._write([{ type: "update", path: this.path, fields: updateFields(args) }]); }
  create(data) { return this.firestore._write([{ type: "create", path: this.path, data }]); }
  delete() { return this.firestore._write([{ type: "delete", path: this.path }]); }
  async listCollections() {
    const r = await this.firestore._driver.query("select distinct parent from docs where starts_with(parent, $1) and position('/' in substr(parent, $2)) = 0", [`${this.path}/`, this.path.length + 2]);
    return r.rows.map((x) => new CollectionReference(this.firestore, x.parent));
  }
}

// One sort or compare key of a stored value: its type's rank, then its number or its text.
const RANK = (v) => (v === null ? 0 : typeof v === "boolean" ? 1 : typeof v === "number" ? 2 : v instanceof Timestamp || v instanceof Date ? 3 : typeof v === "string" ? 4 : Buffer.isBuffer(v) ? 5 : Array.isArray(v) ? 9 : 10);
const NUM = (v) => (typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : v instanceof Timestamp ? v._micros() : v instanceof Date ? v.getTime() * 1000 : null);

class Query {
  constructor(db, path, q = {}) { this.firestore = db; this.path = clean(path); this._q = { filters: [], orders: [], limit: null, cursor: null, select: null, ...q }; }
  _with(patch) { return new Query(this.firestore, this.path, { ...this._q, ...patch }); }
  where(field, op, value) { return this._with({ filters: [...this._q.filters, { field, op, value }] }); }
  orderBy(field, dir = "asc") { return this._with({ orders: [...this._q.orders, { field, dir: String(dir).toLowerCase() === "desc" ? "desc" : "asc" }] }); }
  limit(n) { return this._with({ limit: Number(n) }); }
  select(...fields) { return this._with({ select: fields }); }
  startAfter(...values) { return this._with({ cursor: { values, after: true } }); }
  startAt(...values) { return this._with({ cursor: { values, after: false } }); }
  count() { const self = this; return { async get() { const n = await self._count(self.firestore._driver.query); return { data: () => ({ count: n }) }; } }; }
  async get() { return this._run(this.firestore._driver.query); }

  /** { where, order, params } for this query. `p(value)` adds a parameter and returns its placeholder. */
  _sql() {
    const params = [this.path];
    const p = (v) => { params.push(v); return `$${params.length}`; };
    // One expression per field, however often it is used (a parameter PostgreSQL never sees used has no type).
    const exprs = new Map();
    const expr = (field) => {
      if (isId(field)) return null;
      const k = segmentsOf(field).join("\u0000");
      if (!exprs.has(k)) {
        // The top-level field comes from the row's small `meta` where it fits (migration 003), so a filter does
        // not read whole documents.
        const [top, ...rest] = segmentsOf(field);
        const base = `fs_top(meta, data, ${p(top)}::text)`;
        exprs.set(k, rest.length ? `jsonb_extract_path(${base}, ${rest.map((s) => `${p(s)}::text`).join(", ")})` : base);
      }
      return exprs.get(k);
    };
    const key = (field) => { const e = expr(field); return e ? [`fs_rank(${e})`, `coalesce(fs_num(${e}), 0)`, `coalesce(fs_str(${e}), '') collate "C"`] : [`id collate "C"`]; };
    const lit = (field, v) => (isId(field) ? [`${p(v && v.id ? v.id : String(v))}::text collate "C"`] : [`${p(RANK(v))}::int`, `${p(String(NUM(v) ?? 0))}::numeric`, `${p(typeof v === "string" ? v : Buffer.isBuffer(v) ? v.toString("base64") : "")}::text collate "C"`]);
    const same = (field, v) => {
      if (isId(field)) return `id = ${p(v && v.id ? v.id : String(v))}::text`;
      const e = expr(field);
      if (v === null) return `${e} = 'null'::jsonb`;
      if (RANK(v) >= 9) return `${e} = ${p(JSON.stringify(encode(v)))}::jsonb`;
      const [r, n, s] = lit(field, v);
      const strict = `(fs_rank(${e}) = ${r} and coalesce(fs_num(${e}), 0) = ${n} and coalesce(fs_str(${e}), '') collate "C" = ${s})`;
      // The strict form above is a function of the row and no index can answer it: a lookup by one of these
      // fields read every document of the collection (a job by its board id: 35,000 rows, one to four times an
      // application; 2026-12-29). For the fields that have an index (migrations 004 and 005: parent, meta ->> field,
      // on the rows that have the field) the same condition is said once more in the index's own words. It can
      // only narrow: a short text equal to the stored value is in `meta` as it is (the marker replaces values
      // over 256 bytes, and those cannot equal a short text), and the strict form still decides.
      if (INDEXED_EQ.has(field) && typeof v === "string" && Buffer.byteLength(v) <= 200) return `(meta ? '${field}' and meta ->> '${field}' = ${p(v)}::text and ${strict})`;
      return strict;
    };
    const where = ["parent = $1"];
    let ranged = null;
    for (const f of this._q.filters) {
      const e = f.op === "==" || f.op === "in" || isId(f.field) ? null : expr(f.field);
      switch (f.op) {
        case "==": where.push(same(f.field, f.value)); break;
        case "!=": where.push(f.value === null ? `(${e} is not null and ${e} <> 'null'::jsonb)` : `(${e} is not null and not ${same(f.field, f.value)})`); ranged ||= f.field; break;
        case "in": where.push(`(${(f.value || []).map((v) => same(f.field, v)).join(" or ") || "false"})`); break;
        case "array-contains": where.push(`(jsonb_typeof(${e}) = 'array' and ${e} @> jsonb_build_array(${p(JSON.stringify(encode(f.value)))}::jsonb))`); break;
        case "<": case "<=": case ">": case ">=": {
          // Firestore compares within one type: a number is never below a string.
          const k = key(f.field), l = lit(f.field, f.value);
          where.push(isId(f.field) ? `${k[0]} ${f.op} ${l[0]}` : `(${k[0]} = ${l[0]} and (${k[1]}, ${k[2]}) ${f.op} (${l[1]}, ${l[2]}))`);
          ranged ||= f.field;
          break;
        }
        default: throw new FirestoreError(INVALID, `where operator ${f.op} is not supported`);
      }
    }
    // A range filter orders by its field first; every ordered field must exist; ties go by id, the last direction.
    const orders = [...this._q.orders];
    if (ranged && !orders.length) orders.push({ field: ranged, dir: "asc" });
    for (const o of orders) if (!isId(o.field)) where.push(`${expr(o.field)} is not null`);
    const lastDir = orders.length ? orders[orders.length - 1].dir : "asc";
    if (!orders.some((o) => isId(o.field))) orders.push({ field: DOCUMENT_ID, dir: lastDir });

    if (this._q.cursor) {
      const { values, after } = this._q.cursor;
      const snap = values.length === 1 && values[0] instanceof DocumentSnapshot ? values[0] : null;
      const at = orders.map((o, i) => (snap ? (isId(o.field) ? snap.id : snap.get(o.field)) : values[i])).filter((v, i) => snap || i < values.length);
      // (k1, k2, ...) beyond (c1, c2, ...), each field in its own direction.
      const ors = [];
      for (let i = 0; i < at.length; i++) {
        const eq = at.slice(0, i).map((v, j) => `(${key(orders[j].field).join(", ")}) = (${lit(orders[j].field, v).join(", ")})`);
        const last = i === at.length - 1;
        const op = (orders[i].dir === "desc" ? "<" : ">") + (last && !after ? "=" : "");
        ors.push(`(${[...eq, `(${key(orders[i].field).join(", ")}) ${op} (${lit(orders[i].field, at[i]).join(", ")})`].join(" and ")})`);
      }
      if (ors.length) where.push(`(${ors.join(" or ")})`);
    }
    const order = orders.map((o) => key(o.field).map((k) => `${k} ${o.dir}`).join(", ")).join(", ");
    return { where: where.join(" and "), order, params, p };
  }
  async _run(query) {
    const { where, order, params, p } = this._sql();
    const sel = this._q.select;
    const flat = sel && sel.every((f) => segmentsOf(f).length === 1);
    // select() with only top-level fields is cut down in the database, so a job's long text is not read to list titles.
    const data = !sel ? "data" : !sel.length ? "'{}'::jsonb" : flat
      ? `(select coalesce(jsonb_object_agg(k, fs_top(meta, data, k)), '{}'::jsonb) from jsonb_array_elements_text(${p(JSON.stringify(sel.map((f) => segmentsOf(f)[0])))}::jsonb) k where meta ? k)` : "data";
    const r = await query(`select path, ${data} as data, created_at, updated_at from docs where ${where} order by ${order}${this._q.limit != null ? ` limit ${Math.max(0, this._q.limit | 0)}` : ""}`, params);
    const docs = r.rows.map((row) => {
      if (sel && sel.length && !flat) { const full = decode(row.data); let out = {}; for (const f of sel) { const v = getAt(full, segmentsOf(f)); if (v !== undefined) out = setAt(out, segmentsOf(f), v); } row = { ...row, data: encode(out) }; }
      return new DocumentSnapshot(new DocumentReference(this.firestore, row.path), row);
    });
    return new QuerySnapshot(this, docs);
  }
  async _count(query) {
    const { where, params } = this._sql();
    return Number((await query(`select count(*)::int as n from docs where ${where}`, params)).rows[0].n);
  }
}

class CollectionReference extends Query {
  constructor(db, path) { super(db, path); this.id = idOf(this.path); }
  get parent() { const p = parentOf(this.path); return p ? new DocumentReference(this.firestore, p) : null; }
  doc(id) { return new DocumentReference(this.firestore, `${this.path}/${id === undefined ? autoId() : clean(id)}`); }
  async add(data) { const ref = this.doc(); await ref.create(data); return ref; }
  async listDocuments() {
    const r = await this.firestore._driver.query(`select id from docs where parent = $1 order by id collate "C"`, [this.path]);
    return r.rows.map((x) => this.doc(x.id));
  }
}

// ── Batches, bulk writers, transactions ──────────────────────────────────────
class WriteBatch {
  constructor(db) { this._db = db; this._ops = []; }
  set(ref, data, options) { this._ops.push({ type: "set", path: ref.path, data, options }); return this; }
  update(ref, ...args) { this._ops.push({ type: "update", path: ref.path, fields: updateFields(args) }); return this; }
  create(ref, data) { this._ops.push({ type: "create", path: ref.path, data }); return this; }
  delete(ref) { this._ops.push({ type: "delete", path: ref.path }); return this; }
  async commit() { const ops = this._ops; this._ops = []; return ops.length ? this._db._write(ops) : []; }
}
/** Writes that do not need each other: sent in groups, each write succeeding or failing on its own. */
// Top-level fields with an index for equality (server/db/migrations/004 and 005). A name here goes into the SQL as
// written, so only plain names belong in this list.
const INDEXED_EQ = new Set(["externalId", "formKey", "jobId", "companyName", "status", "sig"]);
// A write that fails for good is told to onWriteError's handler (it may ask for another try, as firebase-admin's
// does) and its promise is rejected. Until 2026-12-29 the handler was stored and never called, so the sync never
// learned that a job's write had failed (its "read up to here" mark moved past the job), and a rejected promise
// nobody awaited is, to Node, an unhandled rejection: the worker would have exited on the first failed write.
const BULK_TRIES = 5;
class BulkWriter {
  constructor(db) { this._db = db; this._queue = []; this._running = Promise.resolve(); this._onError = null; }
  _push(op) {
    const done = new Promise((resolve, reject) => { this._queue.push({ op, resolve, reject }); if (this._queue.length >= 200) this.flush(); });
    done.catch(() => {}); // the caller may await it or not: a failure is the handler's to hear
    return done;
  }
  /** One write on its own, tried again while the handler says so. */
  async _one(i) {
    for (let attempt = 1; ; attempt++) {
      try { await this._db._write([i.op]); i.resolve({ writeTime: Timestamp.now() }); return; }
      catch (e) {
        let again = false;
        try { again = !!this._onError && attempt < BULK_TRIES && !!this._onError(Object.assign(e, { documentRef: { path: i.op.path }, operationType: i.op.type, failedAttempts: attempt })); } catch (_) { again = false; }
        if (!again) { i.reject(e); return; }
        await new Promise((r) => setTimeout(r, 100 * attempt));
      }
    }
  }
  set(ref, data, options) { return this._push({ type: "set", path: ref.path, data, options }); }
  update(ref, ...args) { return this._push({ type: "update", path: ref.path, fields: updateFields(args) }); }
  create(ref, data) { return this._push({ type: "create", path: ref.path, data }); }
  delete(ref) { return this._push({ type: "delete", path: ref.path }); }
  onWriteError(fn) { this._onError = fn; }
  onWriteResult() {}
  flush() {
    const items = this._queue; this._queue = [];
    this._running = this._running.then(async () => {
      try { await this._db._write(items.map((i) => i.op)); for (const i of items) i.resolve({ writeTime: Timestamp.now() }); }
      catch { // one bad write must not sink the rest: each on its own
        for (const i of items) await this._one(i);
      }
    });
    return this._running;
  }
  async close() { await this.flush(); await this._running; }
}
class Transaction {
  constructor(db, query) { this._db = db; this._query = query; this._ops = []; }
  async get(target) {
    if (target instanceof DocumentReference) return (await this._db._getDocs(this._query, [target], { lock: true }))[0];
    return target._run(this._query);
  }
  getAll(...args) { const { refs } = splitGetAll(args); return this._db._getDocs(this._query, refs, { lock: true }); }
  set(ref, data, options) { this._ops.push({ type: "set", path: ref.path, data, options }); return this; }
  update(ref, ...args) { this._ops.push({ type: "update", path: ref.path, fields: updateFields(args) }); return this; }
  create(ref, data) { this._ops.push({ type: "create", path: ref.path, data }); return this; }
  delete(ref) { this._ops.push({ type: "delete", path: ref.path }); return this; }
}
const splitGetAll = (args) => {
  const last = args[args.length - 1];
  const opts = last && !(last instanceof DocumentReference) ? last : null;
  return { refs: opts ? args.slice(0, -1) : args, opts };
};

// ── The database ─────────────────────────────────────────────────────────────
/**
 * @param driver { query(sql, params) -> { rows }, tx(fn) }: fn gets a `query` bound to one transaction.
 *               See pgDriver() below for node-postgres.
 * @param opts.onWrite  async (query, { path, before, after }) for every document changed, inside the write's own
 *                      transaction (before/after are stored jsonb or null). The triggers hang on this.
 */
class Firestore {
  constructor(driver, opts = {}) { this._driver = driver; this._onWrite = opts.onWrite || null; this._wantsBefore = opts.wantsBefore || (() => false); this._notify = !!opts.notify; }
  /**
   * Writes from outside the server (the website, the extension): `guard({ op, path, before, after })` sees each
   * document as it is and as it would become, inside the write's transaction, and throws to refuse it.
   */
  writeGuarded(ops, guard) { return this._driver.tx((query) => this._apply(query, ops, guard)); }
  collection(path) { return new CollectionReference(this, path); }
  doc(path) { return new DocumentReference(this, path); }
  batch() { return new WriteBatch(this); }
  bulkWriter() { return new BulkWriter(this); }
  settings() {}
  async getAll(...args) {
    const { refs, opts } = splitGetAll(args);
    const snaps = await this._getDocs(this._driver.query, refs);
    if (!opts?.fieldMask) return snaps;
    for (const s of snaps) if (s.exists) { let out = {}; for (const f of opts.fieldMask) { const v = getAt(s._data, segmentsOf(f)); if (v !== undefined) out = setAt(out, segmentsOf(f), v); } s._data = out; }
    return snaps;
  }
  async recursiveDelete(ref) {
    if (ref instanceof DocumentReference) await this._driver.query("delete from docs where path = $1 or starts_with(path, $2)", [ref.path, `${ref.path}/`]);
    else await this._driver.query("delete from docs where parent = $1 or starts_with(parent, $2)", [ref.path, `${ref.path}/`]);
  }
  async runTransaction(fn, { maxAttempts = 5 } = {}) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this._driver.tx(async (query) => {
          const t = new Transaction(this, query);
          const result = await fn(t);
          await this._apply(query, t._ops);
          return result;
        });
      } catch (e) {
        if (attempt >= maxAttempts || !["40001", "40P01"].includes(e?.code)) throw e;
        await new Promise((r) => setTimeout(r, 20 * attempt * (1 + Math.random())));
      }
    }
  }

  async _getDocs(query, refs, { lock = false } = {}) {
    if (!refs.length) return [];
    const paths = [...new Set(refs.map((r) => r.path))];
    // A transaction's reads hold their documents (also ones that do not exist yet) until it ends.
    if (lock) for (const path of [...paths].sort()) await query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [path]);
    const r = await query(`select path, data, created_at, updated_at from docs where path in (${paths.map((_, i) => `$${i + 1}`).join(", ")})`, paths);
    const byPath = new Map(r.rows.map((row) => [row.path, row]));
    return refs.map((ref) => new DocumentSnapshot(ref, byPath.get(ref.path)));
  }
  /** Writes outside a transaction: one write alone, or several together or not at all. */
  async _write(ops) {
    ops = ops.map(ownOp);
    const plain = ops.length === 1 && ops[0].type === "set" && !ops[0].options?.merge && !ops[0].options?.mergeFields && !hasTransform(ops[0].data) && !this._wantsBefore(ops[0].path);
    if (plain) { // the common case in one statement
      const op = ops[0], data = JSON.stringify(encode(op.data));
      if (!this._onWrite) { await this._driver.query(this._notify ? `with w as (${UPSERT} returning path) select pg_notify('docs', path) from w` : UPSERT, [op.path, parentOf(op.path), idOf(op.path), data]); return [{ writeTime: Timestamp.now() }]; }
    }
    await this._driver.tx((query) => this._apply(query, ops));
    return ops.map(() => ({ writeTime: Timestamp.now() }));
  }
  async _apply(query, ops, guard = null) {
    const now = Timestamp.now();
    for (const given of ops) {
      const op = ownOp(given);
      const needsOld = !!guard || (op.type !== "delete" && (op.type !== "set" || op.options?.merge || op.options?.mergeFields || hasTransform(op.data)));
      const wantsBefore = !!this._onWrite && this._wantsBefore(op.path);
      let oldRow = null;
      if (needsOld || wantsBefore) oldRow = (await query("select data from docs where path = $1 for update", [op.path])).rows[0] || null;
      const before = oldRow ? decode(oldRow.data) : null;
      const next = applyOp(op, before, now);
      if (guard) await guard({ op, path: op.path, before, after: next, query, now });
      const stored = next === null ? null : encode(next);
      if (stored === null) {
        const gone = await query("delete from docs where path = $1 returning data", [op.path]);
        oldRow ||= gone.rows[0] || null;
      } else if (op.type === "create") {
        const made = await query("insert into docs (path, parent, id, data) values ($1, $2, $3, $4::jsonb) on conflict (path) do nothing returning path", [op.path, parentOf(op.path), idOf(op.path), JSON.stringify(stored)]);
        if (!made.rows.length) throw new FirestoreError(ALREADY_EXISTS, `Document already exists: ${op.path}`);
      } else {
        await query(UPSERT, [op.path, parentOf(op.path), idOf(op.path), JSON.stringify(stored)]);
      }
      if (this._notify) await query("select pg_notify('docs', $1)", [op.path]); // delivered when the transaction commits
      if (this._onWrite) await this._onWrite(query, { path: op.path, before: oldRow ? oldRow.data : null, after: stored, knowsBefore: needsOld || wantsBefore || stored === null });
    }
  }
}
const UPSERT = "insert into docs (path, parent, id, data) values ($1, $2, $3, $4::jsonb) on conflict (path) do update set data = excluded.data, updated_at = now()";

/** node-postgres (a Pool) as the driver. */
function pgDriver(pool) {
  return {
    query: (sql, params) => pool.query(sql, params),
    async tx(fn) {
      const c = await pool.connect();
      // A connection the database ends while a transaction holds it (its time limit, a restart) says so with an
      // "error" event; with nobody listening that event ends the whole process. It is noted here, the next
      // statement fails as it should, and the connection is thrown away instead of going back to the pool.
      let broken = null;
      const onError = (e) => { broken = e || new Error("connection lost"); };
      c.on?.("error", onError);
      try {
        await c.query("begin");
        const out = await fn((sql, params) => c.query(sql, params));
        await c.query("commit");
        return out;
      } catch (e) { await c.query("rollback").catch(() => {}); throw e; }
      finally { c.removeListener?.("error", onError); c.release(broken || undefined); }
    },
  };
}

module.exports = { Firestore, pgDriver, Timestamp, FieldValue, FieldPath, Query, Transaction, WriteBatch, DocumentReference, CollectionReference, DocumentSnapshot, QuerySnapshot, FirestoreError, encode, decode, fromWire, updateFields, autoId };
