import assert from "node:assert/strict";
import test from "node:test";
import { contentSecurityPolicy, describe, esc, span, statusHtml, SYNC_STALE_S, wantsHtml, WORKER_STALE_S } from "../lib/status-page.mjs";

const OK = { ok: true, draining: false, version: "adc6aa3a2424f6025add87e0d006a002f57568e5", region: "us-west-2", uptimeSeconds: 4380, database: { ok: true, ms: 1.4 }, worker: { lastSeenSeconds: 22 }, sync: { on: true, lastRunSeconds: 40, jobsWritten: 2 }, tasks: { oldestWaitingSeconds: 0 }, sockets: 3 };
const say = (s) => describe(s, span, WORKER_STALE_S, SYNC_STALE_S);

test("a browser gets the page, a program gets JSON", () => {
  const u = (q = "") => new URL(`http://x/health${q}`);
  assert.equal(wantsHtml("text/html,application/xhtml+xml,*/*;q=0.8", u()), true);
  assert.equal(wantsHtml("*/*", u()), false); // curl
  assert.equal(wantsHtml(undefined, u()), false);
  assert.equal(wantsHtml("application/json", u()), false);
  assert.equal(wantsHtml("text/html", u("?format=json")), false); // the page's own refresh, and the link on it
  assert.equal(wantsHtml("*/*", u("?format=html")), true);
});

test("durations read as a person would say them", () => {
  assert.deepEqual([0, 42, 60, 660, 4380, 3 * 3600 + 5 * 60, 2 * 86400 + 4 * 3600].map(span), ["0 s", "42 s", "1 min", "11 min", "1 h 13 min", "3 h 05 min", "2 d 4 h"]);
});

test("what the page says in each state", () => {
  assert.deepEqual([say(OK).heading, say(OK).tag, say(OK).tone], ["All systems working", "Operational", "positive"]);
  assert.equal(say(OK).rows.database.value, "1.4 ms");
  assert.equal(say(OK).rows.worker.value, "seen 22 s ago");
  assert.equal(say(OK).rows.tasks.value, "none waiting");

  const quiet = say({ ...OK, worker: { lastSeenSeconds: 412 } });
  assert.deepEqual([quiet.heading, quiet.tag, quiet.rows.worker.tag, quiet.rows.worker.tone], ["The worker has gone quiet", "Degraded", "Silent", "negative"]);
  assert.equal(say({ ...OK, worker: { lastSeenSeconds: null } }).rows.worker.value, "never seen");

  const down = say({ ...OK, ok: false, database: { ok: false, ms: 0 } });
  assert.deepEqual([down.heading, down.tag, down.rows.database.tag], ["The database is not answering", "Outage", "Down"]);

  const behind = say({ ...OK, tasks: { oldestWaitingSeconds: 95 } });
  assert.deepEqual([behind.heading, behind.rows.tasks.value, behind.rows.tasks.tag], ["Background work is behind", "oldest has waited 1 min", "Behind"]);

  assert.equal(say(OK).rows.boards.value, "read 40 s ago, 2 new jobs");
  assert.equal(say({ ...OK, sync: { on: true, lastRunSeconds: 75, jobsWritten: 1 } }).rows.boards.value, "read 1 min ago, 1 new job");
  assert.equal(say({ ...OK, sync: { on: true, lastRunSeconds: 20, jobsWritten: 0 } }).rows.boards.value, "read 20 s ago");
  const stale = say({ ...OK, sync: { on: true, lastRunSeconds: 1500, jobsWritten: 0 } });
  assert.deepEqual([stale.heading, stale.tag, stale.rows.boards.tag], ["The job boards have not been read lately", "Degraded", "Behind"]);
  assert.deepEqual([say({ ...OK, sync: { on: true, lastRunSeconds: null } }).rows.boards.value, say({ ...OK, sync: { on: true, lastRunSeconds: null } }).tag], ["no run yet", "Degraded"]);
  const standby = say({ ...OK, sync: { on: false } });
  assert.deepEqual([standby.heading, standby.rows.boards.tag, standby.rows.boards.value], ["All systems working", "Standby", "not reading (standby)"]);
  assert.equal(say({ ...OK, draining: true }).heading, "A new version is starting");
  assert.deepEqual([say(null).heading, say(null).tone], ["The API is not answering", "negative"]);
});

test("the document: first state written in, the script parses, nothing unescaped", () => {
  const html = statusHtml({ ...OK, version: 'abc"><script>alert(1)</script>' }, "n0nce");
  assert.ok(html.startsWith("<!doctype html>"));
  assert.ok(html.includes("<h1 id=\"heading\">All systems working</h1>"));
  assert.ok(!html.includes("<script>alert(1)</script>"), "a value from the state never becomes markup");
  assert.ok(!/<script[^>]*id="first">[^<]*<\/script>\s*<script>alert/.test(html));
  const script = html.match(/<script nonce="n0nce">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script), "the page's script is valid JavaScript");
  const first = JSON.parse(html.match(/<script type="application\/json" id="first">([\s\S]*?)<\/script>/)[1]);
  assert.equal(first.sockets, 3);
  assert.equal(esc(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  assert.ok(statusHtml(null, "n").includes("The API is not answering"));
});

test("the page may run only its own script and load only from itself", () => {
  const csp = contentSecurityPolicy("abc");
  assert.ok(csp.includes("default-src 'none'") && csp.includes("script-src 'nonce-abc'") && csp.includes("frame-ancestors 'none'"));
});
