// The site's live connection (src/aws/core.ts), run against a stand-in for the browser. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

type Sent = { t: string; id?: number; token?: string | null; delta?: boolean };
class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Sent[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  url: string;
  constructor(url: string) { this.url = url; FakeSocket.all.push(this); }
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); }
  // the server's side
  accept() { this.readyState = 1; this.onopen?.(); }
  say(m: unknown) { this.onmessage?.({ data: JSON.stringify(m) }); }
  subs() { return this.sent.filter((m) => m.t === "sub").map((m) => m.id); }
}

const tick = () => new Promise<void>((r) => setImmediate(r));

test("live connection: a renewed sign-in asks for nothing again; a hidden tab lets go; a drop comes back", async (t) => {
  // The module as the browser gets it: TypeScript taken out, its one import given here.
  const source = readFileSync(new URL("./core.ts", import.meta.url), "utf8").replace('import { API_URL } from "../lib/backend";', 'const API_URL = "https://api.example.test";');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const file = join(mkdtempSync(join(tmpdir(), "jw-live-")), "core.mjs");
  writeFileSync(file, js);

  const listeners: Record<string, (() => void)[]> = {};
  const doc = { visibilityState: "visible", addEventListener: (ev: string, fn: () => void) => { (listeners[ev] ||= []).push(fn); } };
  const g = globalThis as Record<string, unknown>;
  g.window = { addEventListener: () => {} };
  g.document = doc;
  g.WebSocket = FakeSocket;
  const see = (state: "visible" | "hidden") => { doc.visibilityState = state; for (const fn of listeners.visibilitychange || []) fn(); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(Math, "random", () => 0.5);

  const core = await import(pathToFileURL(file).href);
  let token = "tok-1";
  core.setTokenSource(async () => token);

  const got: Record<string, unknown[]> = { a: [], b: [] };
  const offA = core.subscribe({ doc: "users/u1" }, (m: unknown) => got.a.push(m));
  core.subscribe({ query: { parent: "users/u1/applications" } }, (m: unknown) => got.b.push(m));
  assert.equal(FakeSocket.all.length, 1, "one connection for both");
  let s = FakeSocket.all[0];
  s.accept(); await tick();
  assert.deepEqual(s.sent, [{ t: "auth", token: "tok-1" }]);
  s.say({ t: "ready", uid: "u1" });
  assert.deepEqual(s.subs(), [1, 2]);
  s.say({ t: "snap", id: 1, doc: { path: "users/u1", id: "u1", exists: true, data: { n: 1 } } });
  assert.equal(got.a.length, 1);

  // The sign-in is renewed (once an hour): the server is told who this is, and nothing is asked for again.
  token = "tok-2"; core.tokenChanged(); await tick();
  assert.deepEqual(s.sent.at(-1), { t: "auth", token: "tok-2" });
  s.say({ t: "ready", uid: "u1" });
  assert.deepEqual(s.subs(), [1, 2], "no subscription sent twice");
  // One added later goes once; one the server refused is asked for again at the next renewal, alone.
  core.subscribe({ doc: "users/u1/settings/preferences" }, () => {});
  assert.deepEqual(s.subs(), [1, 2, 3]);
  s.say({ t: "err", id: 2, code: "permission-denied" });
  core.tokenChanged(); await tick(); s.say({ t: "ready", uid: "u1" });
  assert.deepEqual(s.subs(), [1, 2, 3, 2]);
  // Another account on the same page: everything is asked for as that account.
  core.tokenChanged(); await tick(); s.say({ t: "ready", uid: "u2" });
  assert.deepEqual(s.subs(), [1, 2, 3, 2, 1, 2, 3]);

  // The connection drops (the server was restarted): back after 0.3 to 0.9 s (0.6 here), and everything is asked for.
  s.close();
  t.mock.timers.tick(599); assert.equal(FakeSocket.all.length, 1);
  t.mock.timers.tick(2); assert.equal(FakeSocket.all.length, 2);
  s = FakeSocket.all[1]; s.accept(); await tick(); s.say({ t: "ready", uid: "u2" });
  assert.deepEqual(s.subs(), [1, 2, 3]);

  // Hidden for under ten minutes: nothing changes. Ten minutes: the connection is let go and not taken up again.
  see("hidden"); t.mock.timers.tick(9 * 60000); see("visible");
  assert.equal(s.readyState, 1);
  see("hidden"); t.mock.timers.tick(10 * 60000 + 1);
  assert.equal(s.readyState, 3, "closed while nobody looks");
  t.mock.timers.tick(60000); core.tokenChanged(); await tick();
  assert.equal(FakeSocket.all.length, 2, "no new connection while hidden, not for a renewed sign-in either");
  // What it showed is still there for a new listener; looking at the tab brings the connection and fresh results.
  const again: unknown[] = [];
  core.subscribe({ doc: "users/u1" }, (m: unknown) => again.push(m)); await tick();
  assert.equal(again.length, 1, "the last result in memory");
  see("visible");
  assert.equal(FakeSocket.all.length, 3);
  s = FakeSocket.all[2]; s.accept(); await tick(); s.say({ t: "ready", uid: "u2" });
  assert.deepEqual(s.subs(), [1, 2, 3]);

  // Leaving a subscription tells the server once, two seconds later.
  offA(); t.mock.timers.tick(2001);
  assert.deepEqual(s.sent.filter((m) => m.t === "unsub"), [], "another listener still has it");
});
