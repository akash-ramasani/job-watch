// The extension's AWS code path against the live API, with the very functions extension/background.js uses
// (read out of that file and run here with ON_AWS on):  AWS_PROFILE=nimesh node server/test/e2e-extension.mjs
// pairing token -> lasting sign-in -> renewal -> fsPatch / fsGet / fsAdd / fsQuery under the rules. A throwaway
// id; everything it writes is removed.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

const require = createRequire(import.meta.url);
const runtime = require("../compat/runtime.cjs");
runtime.state.tokenKey = (await new SSMClient({ region: "us-west-2" }).send(new GetParameterCommand({ Name: "/jobwatch/prod/EXT_TOKEN_KEY", WithDecryption: true }))).Parameter.Value;
const src = fs.readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");
// A top-level function of background.js: from its first line to the closing brace at the start of a line.
const grab = (name) => { const i = src.indexOf(`function ${name}(`); assert.ok(i >= 0, name); const start = src.lastIndexOf("\n", i) + 1; return src.slice(start, src.indexOf("\n}\n", i) + 2); };
const AWSLINE = src.match(/const AWS = \{[^\n]+\};/)[0];
// The two lines fsAdd reads (which collections are traces, and how long a trace is kept).
const TRACE_LINES = src.match(/const TRACE_COLLECTIONS = [^\n]+;\nconst TRACE_KEEP_MS = [^\n]+;/)[0];
const code = `const ON_AWS = true; ${AWSLINE} const projectId = "x", apiKey = "x";
${TRACE_LINES}
${["awsPlain", "awsWire", "awsDb", "awsFilter", "awsRefresh", "fsValue", "parseFs", "fsGet", "fsPatch", "fsQuery", "fsAdd"].map(grab).join("\n")}
const AWS_ID = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const awsNewId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => AWS_ID[b % AWS_ID.length]).join("");
return { AWS, awsRefresh, fsGet, fsPatch, fsQuery, fsAdd };`;
const ext = new Function(code)();
const post = async (path, body, token) => { const r = await fetch(`${ext.AWS.api}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); return [r.status, await r.json().catch(() => ({}))]; };
const uid = `e2eext${Date.now().toString(36)}`, tool = runtime.mintToken("e2e-tool", { ttlSeconds: 600, claims: { admin: true } });
try {
  const pairing = runtime.mintToken(uid, { ttlSeconds: 300, claims: { source: "extension" } }); // what exchangeExtensionCode returns
  const [s, session] = await post("/ext/session", { customToken: pairing });
  assert.equal(s, 200, JSON.stringify(session));
  assert.ok(session.refreshToken.startsWith(`jwx_${uid}.`) && session.uid === uid);
  assert.equal((await post("/ext/session", { customToken: runtime.mintToken(uid, { ttlSeconds: 300 }) }))[0], 401, "only a pairing token starts a sign-in");
  console.log("ok  a pairing token becomes the extension's lasting sign-in");

  const fresh = await ext.awsRefresh(session.refreshToken);
  assert.equal(fresh.uid, uid); assert.ok(fresh.idToken.split(".").length === 3);
  await assert.rejects(ext.awsRefresh(`jwx_${uid}.${"x".repeat(43)}`), /ended|again/);
  console.log("ok  the token renews; a made-up one does not");

  const t = fresh.idToken, at = new Date("2026-12-27T10:00:00.000Z");
  assert.equal(await ext.fsPatch(`users/${uid}/settings/orcControl`, { push: "{\"a\":1}", version: "1.12.190", n: 3 }, t), true);
  assert.equal(await ext.fsPatch(`users/${uid}/settings/orcControl`, { ackAt: at.toISOString(), when: at, n: 4 }, t), true);
  assert.deepEqual(await ext.fsGet(`users/${uid}/settings/orcControl`, t), { push: "{\"a\":1}", version: "1.12.190", n: 4, ackAt: "2026-12-27T10:00:00.000Z", when: "2026-12-27T10:00:00.000Z" });
  assert.deepEqual(await ext.fsGet(`users/${uid}/settings/none`, t), {});
  console.log("ok  fsPatch sets the named fields and keeps the rest; fsGet reads them back, a time as its ISO text");

  const a = await ext.fsAdd(`users/${uid}`, "workdayTraces", { kind: "result", tenant: "acme", test: true, steps: [{ n: 1 }, { n: 2 }] }, t);
  await ext.fsAdd(`users/${uid}`, "workdayTraces", { kind: "init", tenant: "beta", test: false }, t);
  assert.match(a.name, new RegExp(`^users/${uid}/workdayTraces/[A-Za-z0-9]{20}$`));
  const all = await ext.fsQuery(`users/${uid}`, "workdayTraces", [], t);
  const some = await ext.fsQuery(`users/${uid}`, "workdayTraces", [{ fieldFilter: { field: { fieldPath: "tenant" }, op: "EQUAL", value: { stringValue: "acme" } } }], t);
  assert.equal(all.length, 2);
  assert.deepEqual(some.map((d) => [d.id.length, d.kind, d.test, d.steps]), [[20, "result", true, [{ n: 1 }, { n: 2 }]]]);
  assert.equal((await ext.fsQuery(`users/${uid}`, "workdayTraces", [], t, 1)).length, 1);
  console.log("ok  fsAdd makes documents; fsQuery lists and filters them");

  assert.deepEqual(await ext.fsQuery("users/7Tojjo8l5PZIYctPmdwncf7PC133", "feeds", [], t), [], "another person's feeds: nothing, as the rules always answered");
  await assert.rejects(ext.fsGet("users/7Tojjo8l5PZIYctPmdwncf7PC133", t), /failed: 403/);
  await assert.rejects(ext.fsAdd("users/7Tojjo8l5PZIYctPmdwncf7PC133", "feeds", { x: 1 }, t), /failed: 403/);
  assert.equal(await ext.fsPatch("users/7Tojjo8l5PZIYctPmdwncf7PC133/settings/orcControl", { x: 1 }, t), false);
  const [sc] = await post("/applicationCounts", { data: {} }, t);
  assert.equal(sc, 200);
  console.log("ok  someone else's data is refused; a function takes the extension's token");
  console.log("\nALL 5 STEPS PASSED");
} finally {
  const docs = (await post("/db/query", { query: { parent: `users/${uid}/workdayTraces` } }, tool))[1].docs || [];
  const sess = (await post("/db/query", { query: { parent: `users/${uid}/extensionSessions` } }, tool))[1].docs || [];
  await post("/db/write", { ops: [...docs, ...sess].map((d) => ({ type: "delete", path: d.path })).concat([{ type: "delete", path: `users/${uid}/settings/orcControl` }]) }, tool);
  console.log("cleaned up");
}
