/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/firestore" for the AWS build: the same functions the site imports, answered by the JobWatch API
// (POST /db/get, /db/query, /db/write and live reads over the WebSocket; server/lib/data-api.mjs), under the same
// access rules as before (server/lib/rules.mjs). Only what the site uses is here (counted 2026-12-27): doc,
// collection, query, where, orderBy, limit, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, writeBatch,
// onSnapshot, serverTimestamp, deleteField, arrayUnion, arrayRemove.
import { api, ApiError, FieldTransform, fromWire, subscribe, Timestamp, toWire, type WireDoc } from "./core";

export { Timestamp };
export type DocumentData = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Unsubscribe = () => void;
export type FirestoreError = ApiError;

export interface Firestore { readonly type: "firestore"; readonly app: { options: { projectId: string } } }
const DB: Firestore = { type: "firestore", app: { options: { projectId: "jobwatch-aws" } } };
export function getFirestore(_app?: unknown): Firestore { return DB; }

const clean = (...parts: string[]) => parts.join("/").split("/").filter(Boolean).join("/");
const AUTO = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const autoId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => AUTO[b % AUTO.length]).join("");

export class DocumentReference<T = DocumentData> {
  readonly type = "document"; readonly firestore = DB;
  declare readonly _t?: T;
  constructor(readonly path: string) {}
  get id(): string { return this.path.slice(this.path.lastIndexOf("/") + 1); }
  get parent(): CollectionReference<T> { return new CollectionReference<T>(this.path.slice(0, this.path.lastIndexOf("/"))); }
}
type Constraint = { kind: "where"; field: string; op: string; value: unknown } | { kind: "orderBy"; field: string; dir: "asc" | "desc" } | { kind: "limit"; n: number };
export type QueryConstraint = Constraint;
export class Query<T = DocumentData> {
  readonly type: "query" | "collection" = "query"; readonly firestore = DB;
  declare readonly _t?: T;
  constructor(readonly path: string, readonly constraints: Constraint[] = []) {}
  /** The query as the server takes it. */
  _spec() {
    const spec: Record<string, unknown> = { parent: this.path };
    const filters = this.constraints.filter((c) => c.kind === "where").map((c) => (c.kind === "where" ? { field: c.field, op: c.op, value: toWire(c.value) } : c));
    const orders = this.constraints.filter((c) => c.kind === "orderBy").map((c) => (c.kind === "orderBy" ? { field: c.field, dir: c.dir } : c));
    const lim = this.constraints.find((c) => c.kind === "limit");
    if (filters.length) spec.filters = filters;
    if (orders.length) spec.orders = orders;
    if (lim && lim.kind === "limit") spec.limit = lim.n;
    return spec;
  }
}
export class CollectionReference<T = DocumentData> extends Query<T> {
  override readonly type = "collection";
  get id(): string { return this.path.slice(this.path.lastIndexOf("/") + 1); }
}

export function doc<T = DocumentData>(parent: Firestore | CollectionReference<T> | DocumentReference, ...segments: string[]): DocumentReference<T> {
  if (parent instanceof CollectionReference) return new DocumentReference<T>(clean(parent.path, segments.length ? segments.join("/") : autoId()));
  if (parent instanceof DocumentReference) return new DocumentReference<T>(clean(parent.path, ...segments));
  return new DocumentReference<T>(clean(...segments));
}
export function collection<T = DocumentData>(parent: Firestore | DocumentReference, ...segments: string[]): CollectionReference<T> {
  return new CollectionReference<T>(parent instanceof DocumentReference ? clean(parent.path, ...segments) : clean(...segments));
}
export function query<T = DocumentData>(base: Query<T>, ...constraints: QueryConstraint[]): Query<T> { return new Query<T>(base.path, [...base.constraints, ...constraints]); }
export const where = (field: string, op: string, value: unknown): QueryConstraint => ({ kind: "where", field, op, value });
export const orderBy = (field: string, dir: "asc" | "desc" = "asc"): QueryConstraint => ({ kind: "orderBy", field, dir });
export const limit = (n: number): QueryConstraint => ({ kind: "limit", n });

export const serverTimestamp = (): FieldTransform => new FieldTransform({ $fv: "serverTimestamp" });
export const deleteField = (): FieldTransform => new FieldTransform({ $fv: "delete" });
export const increment = (n: number): FieldTransform => new FieldTransform({ $fv: "increment", n });
export const arrayUnion = (...els: unknown[]): FieldTransform => new FieldTransform({ $fv: "arrayUnion", els: els.map(toWire) });
export const arrayRemove = (...els: unknown[]): FieldTransform => new FieldTransform({ $fv: "arrayRemove", els: els.map(toWire) });

// ── Snapshots ────────────────────────────────────────────────────────────────
const META = { fromCache: false, hasPendingWrites: false };
export class DocumentSnapshot<T = DocumentData> {
  readonly metadata = META; readonly ref: DocumentReference<T>; readonly id: string;
  private readonly _data: T | undefined;
  constructor(readonly _wire: WireDoc) { this.ref = new DocumentReference<T>(_wire.path); this.id = _wire.id; this._data = _wire.exists ? (fromWire(_wire.data) as T) : undefined; }
  exists(): this is QueryDocumentSnapshot<T> { return this._data !== undefined; }
  data(): T | undefined { return this._data; }
  get(field: string): unknown { return field.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), this._data); }
}
export class QueryDocumentSnapshot<T = DocumentData> extends DocumentSnapshot<T> { override data(): T { return super.data() as T; } }
export interface DocumentChange<T = DocumentData> { type: "added" | "modified" | "removed"; doc: QueryDocumentSnapshot<T>; oldIndex: number; newIndex: number }
export class QuerySnapshot<T = DocumentData> {
  readonly metadata = META; readonly docs: QueryDocumentSnapshot<T>[]; readonly size: number; readonly empty: boolean;
  constructor(readonly query: Query<T>, wire: WireDoc[], private readonly _before: WireDoc[] | null = null) { this.docs = wire.map((w) => new QueryDocumentSnapshot<T>(w)); this.size = wire.length; this.empty = !wire.length; }
  forEach(fn: (d: QueryDocumentSnapshot<T>) => void): void { this.docs.forEach(fn); }
  /** What differs from the result before this one (everything is "added" the first time). */
  docChanges(): DocumentChange<T>[] {
    const before = this._before || [];
    const old = new Map(before.map((w, i) => [w.path, { w, i }]));
    const now = new Map(this.docs.map((d, i) => [d.ref.path, i]));
    const out: DocumentChange<T>[] = [];
    for (const { w, i } of old.values()) if (!now.has(w.path)) out.push({ type: "removed", doc: new QueryDocumentSnapshot<T>(w), oldIndex: i, newIndex: -1 });
    this.docs.forEach((d, i) => {
      const was = old.get(d.ref.path);
      if (!was) out.push({ type: "added", doc: d, oldIndex: -1, newIndex: i });
      // An unchanged document is the very object it was (core.ts keeps it), so nothing has to be compared field by field.
      else if (was.w !== d._wire && (was.w.updateTime !== d._wire.updateTime || JSON.stringify(was.w.data) !== JSON.stringify(d._wire.data))) out.push({ type: "modified", doc: d, oldIndex: was.i, newIndex: i });
    });
    return out;
  }
}

// ── Reads ────────────────────────────────────────────────────────────────────
export async function getDoc<T = DocumentData>(ref: DocumentReference<T>): Promise<DocumentSnapshot<T>> {
  const r = await api<{ docs: WireDoc[] }>("/db/get", { paths: [ref.path] });
  return new DocumentSnapshot<T>(r.docs[0]);
}
export async function getDocs<T = DocumentData>(q: Query<T>): Promise<QuerySnapshot<T>> {
  const r = await api<{ docs: WireDoc[] }>("/db/query", { query: q._spec() });
  return new QuerySnapshot<T>(q, r.docs);
}
export const getDocFromServer = getDoc;
export const getDocsFromServer = getDocs;

type Observer<S> = { next?: (snap: S) => void; error?: (err: FirestoreError) => void };
export function onSnapshot<T = DocumentData>(ref: DocumentReference<T>, next: ((snap: DocumentSnapshot<T>) => void) | Observer<DocumentSnapshot<T>>, error?: (err: FirestoreError) => void): Unsubscribe;
export function onSnapshot<T = DocumentData>(q: Query<T>, next: ((snap: QuerySnapshot<T>) => void) | Observer<QuerySnapshot<T>>, error?: (err: FirestoreError) => void): Unsubscribe;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function onSnapshot(target: any, a: any, b?: any, c?: any): Unsubscribe {
  // onSnapshot(target, options, next, error) is also allowed by the SDK: the options are skipped.
  if (a && typeof a === "object" && !a.next && !a.error && typeof b === "function") { a = b; b = c; }
  const next: ((s: unknown) => void) | undefined = typeof a === "function" ? a : a?.next;
  const fail: ((e: FirestoreError) => void) | undefined = typeof a === "function" ? b : a?.error;
  let before: WireDoc[] | null = null;
  const isDoc = target instanceof DocumentReference;
  return subscribe(isDoc ? { doc: target.path } : { query: (target as Query)._spec() }, (m) => {
    if (m.t === "err") { fail?.(new ApiError(m.code || "unknown", m.code === "permission-denied" ? "Missing or insufficient permissions." : "The live read failed.")); return; }
    if (m.t !== "snap") return;
    try {
      if (isDoc && m.doc) next?.(new DocumentSnapshot(m.doc));
      else if (m.docs) { next?.(new QuerySnapshot(target as Query, m.docs, before)); before = m.docs; }
    } catch (e) { console.error("onSnapshot listener:", e); }
  });
}

// ── Writes ───────────────────────────────────────────────────────────────────
export interface SetOptions { merge?: boolean; mergeFields?: string[] }
type Op = { type: "set" | "update" | "create" | "delete"; path: string; data?: unknown; options?: SetOptions };
const send = (ops: Op[]) => api("/db/write", { ops }).then(() => undefined);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRef = DocumentReference<any>;
const setOp = (ref: AnyRef, data: unknown, options?: SetOptions): Op => ({ type: "set", path: ref.path, data: toWire(data), ...(options?.merge || options?.mergeFields ? { options } : {}) });
/** updateDoc(ref, { a: 1 }) or updateDoc(ref, "a", 1, "b.c", 2) */
function updateOp(ref: AnyRef, args: unknown[]): Op {
  let data: Record<string, unknown> = {};
  if (typeof args[0] === "string") for (let i = 0; i + 1 < args.length; i += 2) data[String(args[i])] = args[i + 1];
  else data = (args[0] || {}) as Record<string, unknown>;
  return { type: "update", path: ref.path, data: toWire(data) };
}
export function setDoc<T = DocumentData>(ref: DocumentReference<T>, data: Partial<T> | DocumentData, options?: SetOptions): Promise<void> { return send([setOp(ref, data, options)]); }
export function updateDoc(ref: AnyRef, ...args: unknown[]): Promise<void> { return send([updateOp(ref, args)]); }
export function deleteDoc(ref: AnyRef): Promise<void> { return send([{ type: "delete", path: ref.path }]); }
export async function addDoc<T = DocumentData>(col: CollectionReference<T>, data: T | DocumentData): Promise<DocumentReference<T>> {
  const ref = doc(col);
  await send([{ type: "create", path: ref.path, data: toWire(data) }]);
  return ref;
}
export class WriteBatch {
  private ops: Op[] = [];
  set(ref: AnyRef, data: DocumentData, options?: SetOptions): this { this.ops.push(setOp(ref, data, options)); return this; }
  update(ref: AnyRef, ...args: unknown[]): this { this.ops.push(updateOp(ref, args)); return this; }
  delete(ref: AnyRef): this { this.ops.push({ type: "delete", path: ref.path }); return this; }
  commit(): Promise<void> { const ops = this.ops; this.ops = []; return ops.length ? send(ops) : Promise.resolve(); }
}
export function writeBatch(_db?: Firestore): WriteBatch { return new WriteBatch(); }
