/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// The site's line to the JobWatch API on AWS: requests with the person's token, values in the stored form, and
// one WebSocket for live reads. src/aws/firestore.ts, functions.ts and storage.ts are built on it.
import { API_URL } from "../lib/backend";

export { API_URL };

// ── Who is signed in (set by src/aws/auth.ts) ────────────────────────────────
type TokenSource = () => Promise<string | null>;
let tokenSource: TokenSource = async () => null;
const tokenListeners = new Set<() => void>();
export function setTokenSource(fn: TokenSource) { tokenSource = fn; }
export const currentToken = () => tokenSource();
/** Called by auth when the person signs in or out, or the token is renewed: the socket says who it is again. */
export function tokenChanged() { for (const fn of tokenListeners) fn(); }

export class ApiError extends Error {
  code: string; status: number; details?: unknown;
  constructor(code: string, message: string, status = 0, details?: unknown) { super(message); this.name = "FirebaseError"; this.code = code; this.status = status; this.details = details; }
}

/** POST JSON to the API as the signed-in person. Throws ApiError with the server's code. */
export async function api<T = unknown>(path: string, body: unknown, init: { method?: string; raw?: BodyInit; headers?: Record<string, string> } = {}): Promise<T> {
  const token = await currentToken();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method || "POST",
      headers: { ...(init.raw === undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
      body: init.raw !== undefined ? init.raw : JSON.stringify(body),
    });
  } catch (e) {
    throw new ApiError("unavailable", (e as Error)?.message || "The server could not be reached.");
  }
  const text = await res.text();
  let json: { error?: { code?: string; status?: string; message?: string; details?: unknown } } & Record<string, unknown> = {};
  try { json = text ? JSON.parse(text) : {}; } catch { /* not JSON: an error below */ }
  if (!res.ok || json.error) {
    const e = json.error || {};
    throw new ApiError(String(e.code || e.status || (res.status === 401 ? "unauthenticated" : "internal")).toLowerCase().replace(/_/g, "-"), e.message || `Request failed (${res.status}).`, res.status, e.details);
  }
  return json as T;
}

// ── Values ───────────────────────────────────────────────────────────────────
export class Timestamp {
  readonly seconds: number; readonly nanoseconds: number;
  constructor(seconds: number, nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
  toDate(): Date { return new Date(this.toMillis()); }
  toMillis(): number { return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6); }
  isEqual(o: Timestamp): boolean { return !!o && o.seconds === this.seconds && o.nanoseconds === this.nanoseconds; }
  valueOf(): string { return `${String(this.seconds + 62135596800).padStart(12, "0")}.${String(this.nanoseconds).padStart(9, "0")}`; }
  toJSON() { return { seconds: this.seconds, nanoseconds: this.nanoseconds }; }
  static now(): Timestamp { return Timestamp.fromMillis(Date.now()); }
  static fromDate(d: Date): Timestamp { return Timestamp.fromMillis(d.getTime()); }
  static fromMillis(ms: number): Timestamp { const s = Math.floor(ms / 1000); return new Timestamp(s, Math.round((ms - s * 1000) * 1e6)); }
}
/** serverTimestamp(), increment(), arrayUnion() ...: said to the server, worked out there. */
export class FieldTransform { constructor(readonly wire: Record<string, unknown>) {} }

export function toWire(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof FieldTransform) return v.wire;
  if (v instanceof Timestamp) return { $ts: v.seconds * 1e6 + Math.floor(v.nanoseconds / 1000) };
  if (v instanceof Date) return { $ts: v.getTime() * 1000 };
  if (typeof v === "number" && !Number.isFinite(v)) return { $num: String(v) };
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : toWire(x)));
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.toMillis === "function" && typeof o.toDate === "function") return { $ts: (o.toMillis as () => number)() * 1000 };
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) if (x !== undefined) out[k] = toWire(x);
    return out;
  }
  return v;
}
export function fromWire(v: unknown): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(fromWire);
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length === 1) {
    if (keys[0] === "$ts") { const us = Number(o.$ts); const s = Math.floor(us / 1e6); return new Timestamp(s, Math.round(us - s * 1e6) * 1000); }
    if (keys[0] === "$num") return Number(o.$num);
    if (keys[0] === "$bytes") return o.$bytes; // base64 text; nothing on the site reads stored bytes
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = fromWire(o[k]);
  return out;
}

// ── Live reads: one WebSocket, every subscription on it, back by itself after a drop ──
export interface WireDoc { path: string; id: string; exists: boolean; data: Record<string, unknown> | null; createTime: number | null; updateTime: number | null }
export type LiveSpec = { doc: string } | { query: Record<string, unknown> };
type LiveMessage = { t: string; id?: number; uid?: string | null; doc?: WireDoc; docs?: WireDoc[]; code?: string; set?: WireDoc[]; del?: string[]; order?: string[] };
interface Sub { spec: LiveSpec; listeners: Set<(m: LiveMessage) => void>; last: LiveMessage | null; docs: Map<string, WireDoc> | null; order: string[] }

/**
 * A query's result arrives whole once ("snap"), then as changes ("delta": the documents that changed, the paths
 * that went, and the new order when it moved). The result is kept here and listeners always get it whole; a
 * document that did not change is the same object as before, which is how firestore.ts tells what changed.
 */
function applyQueryMessage(s: Sub, m: LiveMessage): LiveMessage | null {
  if (m.t === "snap" && m.docs) {
    s.docs = new Map(m.docs.map((d) => [d.path, d]));
    s.order = m.docs.map((d) => d.path);
    return m;
  }
  if (m.t !== "delta" || !s.docs) return null;
  for (const p of m.del || []) s.docs.delete(p);
  for (const d of m.set || []) s.docs.set(d.path, d);
  if (m.order) s.order = m.order;
  else {
    const known = new Set(s.order);
    s.order = [...s.order.filter((p) => s.docs!.has(p)), ...(m.set || []).map((d) => d.path).filter((p) => !known.has(p))];
  }
  return { t: "snap", id: m.id, docs: s.order.map((p) => s.docs!.get(p)).filter((d): d is WireDoc => !!d) };
}

const subs = new Map<number, Sub>();
const byKey = new Map<string, number>();
let ws: WebSocket | null = null, ready = false, nextId = 1, retry = 0, opening = false;
let reconnect: ReturnType<typeof setTimeout> | null = null;
// How this holds up with many pages open (2026-12-29):
//  - The subscriptions the server holds on this connection are remembered (`asked`). A renewed sign-in for the
//    same account, once an hour, used to ask for every one of them again, and the server sent every result whole
//    again (the Applications list is 3 MB).
//  - A page nobody has looked at for ten minutes lets its connection go and takes it up again when it is looked
//    at (what it showed stays on screen meanwhile, then the fresh result replaces it). A tab left open in the
//    background was sent the job list every minute, all day, and held one of the server's places.
//  - The wait before a new connection has chance in it: after the server restarts, the open pages come back
//    over a second or two, not all in the same instant.
const asked = new Set<number>();
let askedAs: string | null | undefined;
let parked = false;
const HIDDEN_CLOSE_MS = 10 * 60 * 1000;
let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

function sendRaw(m: unknown) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }
async function sayWho() { sendRaw({ t: "auth", token: await currentToken() }); }
function open() {
  if (typeof window === "undefined" || opening || (ws && ws.readyState <= WebSocket.OPEN)) return;
  if (parked) { if (hidden()) return; parked = false; }
  opening = true; ready = false; asked.clear(); askedAs = undefined;
  const sock = new WebSocket(`${API_URL.replace(/^http/, "ws")}/live`);
  ws = sock;
  sock.onopen = () => { opening = false; void sayWho(); };
  sock.onmessage = (ev) => {
    let m: LiveMessage;
    try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (m.t === "ready" || (m.t === "err" && m.id == null)) {
      // Signed in (or told we are not). On a new connection, or as another account, every subscription is asked
      // for, so nothing is stale after a drop. The same account saying who it is again (its sign-in was renewed)
      // asks only for the ones the server does not hold.
      const who = m.t === "ready" ? m.uid ?? null : null;
      if (!ready || who !== askedAs) asked.clear();
      ready = true; retry = 0; askedAs = who;
      for (const [id, s] of subs) if (!asked.has(id)) { asked.add(id); sendRaw({ t: "sub", id, delta: true, ...s.spec }); }
      return;
    }
    if (m.id == null) return;
    if (m.t === "err") asked.delete(m.id); // refused: the server no longer holds it, and the next sign-in asks again
    const s = subs.get(m.id);
    if (!s) return;
    let out: LiveMessage | null = m;
    if ("query" in s.spec && (m.t === "snap" || m.t === "delta")) out = applyQueryMessage(s, m);
    if (!out) return;
    if (out.t === "snap") s.last = out;
    for (const fn of [...s.listeners]) fn(out);
  };
  sock.onclose = () => {
    opening = false; ready = false;
    if (ws === sock) ws = null;
    if (subs.size && !reconnect && !parked) reconnect = setTimeout(() => { reconnect = null; open(); }, Math.min(15000, 600 * 2 ** retry++) * (0.5 + Math.random()));
  };
  sock.onerror = () => { try { sock.close(); } catch { /* closing */ } };
}
tokenListeners.add(() => { if (ws && ws.readyState === WebSocket.OPEN) void sayWho(); else if (subs.size) open(); });
if (typeof window !== "undefined") {
  window.addEventListener("online", () => { if (subs.size) open(); });
  document.addEventListener("visibilitychange", () => {
    if (!hidden()) {
      if (hiddenTimer) { clearTimeout(hiddenTimer); hiddenTimer = null; }
      if (subs.size) open();
    } else if (!hiddenTimer) {
      hiddenTimer = setTimeout(() => {
        hiddenTimer = null;
        if (!hidden() || !ws) return;
        parked = true;
        try { ws.close(); } catch { /* closing */ }
      }, HIDDEN_CLOSE_MS);
    }
  });
}

/**
 * Keep a document or a query's result up to date. Two callers asking for the same thing share one subscription,
 * and the second gets the result already in memory at once (as the Firebase SDK's cache did).
 */
export function subscribe(spec: LiveSpec, onMessage: (m: LiveMessage) => void): () => void {
  const key = JSON.stringify(spec);
  let id = byKey.get(key);
  if (id === undefined) {
    id = nextId++;
    byKey.set(key, id);
    subs.set(id, { spec, listeners: new Set(), last: null, docs: null, order: [] });
    if (ready) { asked.add(id); sendRaw({ t: "sub", id, delta: true, ...spec }); } else open();
  }
  const s = subs.get(id)!;
  s.listeners.add(onMessage);
  if (s.last) { const last = s.last; queueMicrotask(() => { if (s.listeners.has(onMessage)) onMessage(last); }); }
  const subId = id;
  return () => {
    s.listeners.delete(onMessage);
    if (s.listeners.size) return;
    // Kept a moment: a page that leaves and comes straight back does not ask the server twice.
    setTimeout(() => {
      if (s.listeners.size || subs.get(subId) !== s) return;
      subs.delete(subId); byKey.delete(key); asked.delete(subId);
      sendRaw({ t: "unsub", id: subId });
      if (!subs.size && ws) { try { ws.close(); } catch { /* closing */ } }
    }, 2000);
  };
}
