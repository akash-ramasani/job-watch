// The website's whole path against the live AWS API, as a throwaway person:
//   AWS_PROFILE=nimesh node server/test/e2e-site.mjs
// invite -> sign-up -> sign-in at Cognito -> profile under the rules -> reads, refusals -> a live read seeing a
// write -> a function call -> a file. Everything it makes is removed at the end. Needs AWS credentials that can
// read the server's token key and delete the test account (the owner's CLI profile).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { AdminDeleteUserCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import WebSocket from "ws";

const require = createRequire(import.meta.url);
const runtime = require("../compat/runtime.cjs");
const API = process.env.API_URL || "https://api.jobwatch.akashramasani.com";
const REGION = "us-west-2", POOL = "us-west-2_zPMCAEde3", CLIENT = "32rm9t09c5mfjqda0ulccsggan", ADMIN = "7Tojjo8l5PZIYctPmdwncf7PC133";
runtime.state.tokenKey = (await new SSMClient({ region: REGION }).send(new GetParameterCommand({ Name: "/jobwatch/prod/EXT_TOKEN_KEY", WithDecryption: true }))).Parameter.Value;
const tool = runtime.mintToken("e2e-tool", { ttlSeconds: 600, claims: { admin: true } });

const call = async (path, body, token, init = {}) => {
  const res = await fetch(`${API}${path}`, { method: init.method || "POST", headers: { ...(init.raw === undefined ? { "content-type": "application/json" } : init.headers), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: init.method === "GET" ? undefined : init.raw !== undefined ? init.raw : JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return [res.status, json];
};
const cognito = async (action, body) => (await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, { method: "POST", headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${action}` }, body: JSON.stringify(body) })).json();

const stamp = Date.now().toString(36), code = `E2E${stamp}`.toUpperCase(), email = `e2e-${stamp}@example.com`, password = `e2e-${stamp}-Passw0rd`;
const done = []; let uid = "";
const step = (name, extra = "") => { done.push(name); console.log(`ok  ${name}${extra ? `  (${extra})` : ""}`); };
try {
  assert.deepEqual(await call("/db/write", { ops: [{ type: "set", path: `invites/${code}`, data: { used: false, expiresAt: null, accountType: "trial", trialDays: 0 } }] }, tool), [200, { ok: true }]);
  step("the owner's tools make an invite");
  assert.equal((await call("/db/get", { paths: [`invites/${code}`] }))[1].docs[0].data.used, false);
  step("anyone may look an invite up by its code");

  const [s1, made] = await call("/auth/signup", { email, password });
  assert.equal(s1, 200, JSON.stringify(made)); uid = made.uid;
  assert.equal((await call("/auth/signup", { email, password }))[0], 409);
  assert.equal((await call("/auth/signup", { email: "nope", password }))[0], 400);
  step("sign-up makes the account once", `id ${uid.slice(0, 6)}…`);

  const t0 = Date.now();
  const auth = await cognito("InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", ClientId: CLIENT, AuthParameters: { USERNAME: email, PASSWORD: password } });
  const token = auth.AuthenticationResult?.IdToken;
  assert.ok(token, JSON.stringify(auth).slice(0, 200));
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  assert.equal(claims["custom:uid"], uid);
  assert.equal((await cognito("InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", ClientId: CLIENT, AuthParameters: { USERNAME: email, PASSWORD: "wrong-password-1" } })).__type, "NotAuthorizedException");
  step("sign-in at Cognito by email and password; a wrong password is refused", `${Date.now() - t0} ms`);

  const profile = { email, fullName: "E2E Test", inviteCode: code, accountType: "trial", accountStatus: "trial", aiAccess: false, trialDays: 0, trialEndsAt: null, createdAt: { $fv: "serverTimestamp" } };
  assert.equal((await call("/db/write", { ops: [{ type: "set", path: `users/${uid}`, data: profile }] }, token))[0], 403);
  assert.equal((await call("/db/write", { ops: [{ type: "set", path: `invites/${code}`, data: { used: true, usedBy: uid, usedAt: { $fv: "serverTimestamp" } }, options: { merge: true } }] }, token))[0], 200);
  assert.equal((await call("/db/write", { ops: [{ type: "set", path: `users/${uid}`, data: { ...profile, aiAccess: true } }] }, token))[0], 403);
  assert.equal((await call("/db/write", { ops: [{ type: "set", path: `users/${uid}`, data: profile }] }, token))[0], 200);
  step("the profile is refused before the invite is used and with AI switched on, then made on the invite's terms");

  assert.equal((await call("/db/get", { paths: [`users/${uid}`] }, token))[1].docs[0].data.fullName, "E2E Test");
  assert.equal((await call("/db/get", { paths: [`users/${ADMIN}`] }, token))[0], 403);
  assert.equal((await call("/db/get", { paths: [`users/${uid}`] }))[0], 401);
  assert.equal((await call("/db/query", { query: { parent: `users/${ADMIN}/applications` } }, token))[0], 403);
  assert.equal((await call("/db/query", { query: { parent: "users" } }, token))[0], 403);
  assert.equal((await call("/db/write", { ops: [{ type: "update", path: `users/${uid}`, data: { aiAccess: true } }] }, token))[0], 403);
  assert.equal((await call("/db/write", { ops: [{ type: "set", path: `users/${ADMIN}/settings/e2e`, data: { x: 1 } }] }, token))[0], 403);
  const [sj, jobs] = await call("/db/query", { query: { parent: `users/${ADMIN}/jobs`, orders: [{ field: "sourceUpdatedTs", dir: "desc" }], limit: 3 } }, token);
  assert.equal(sj, 200); assert.equal(jobs.docs.length, 3);
  assert.equal((await call("/db/get", { paths: [`users/${ADMIN}/aggregations/recentJobs`] }, token))[0], 200);
  step("own data is readable; the owner's profile, applications, settings and the user list are refused; the shared job list is open");

  // A live read: the profile, then a change to it arriving by itself.
  const ws = new WebSocket(`${API.replace(/^http/, "ws")}/live`);
  const seen = []; let wake = () => {};
  ws.on("message", (d) => { seen.push(JSON.parse(String(d))); wake(); });
  const until = async (test, ms = 5000) => { const end = Date.now() + ms; for (;;) { const m = seen.find(test); if (m) return m; if (Date.now() > end) throw new Error(`no such message; got ${JSON.stringify(seen).slice(0, 300)}`); await new Promise((r) => { wake = r; setTimeout(r, 200); }); } };
  await new Promise((r, j) => { ws.on("open", r); ws.on("error", j); });
  ws.send(JSON.stringify({ t: "auth", token }));
  await until((m) => m.t === "ready" && m.uid === uid);
  ws.send(JSON.stringify({ t: "sub", id: 1, doc: `users/${uid}` }));
  ws.send(JSON.stringify({ t: "sub", id: 2, doc: `users/${ADMIN}` }));
  ws.send(JSON.stringify({ t: "sub", id: 3, delta: true, query: { parent: `users/${uid}/settings` } }));
  assert.equal((await until((m) => m.t === "snap" && m.id === 1)).doc.data.fullName, "E2E Test");
  assert.equal((await until((m) => m.id === 2)).code, "permission-denied");
  assert.deepEqual((await until((m) => m.t === "snap" && m.id === 3)).docs, []);
  seen.length = 0;
  const w0 = Date.now();
  await call("/db/write", { ops: [{ type: "update", path: `users/${uid}`, data: { fullName: "E2E Changed" } }, { type: "set", path: `users/${uid}/settings/preferences`, data: { theme: "light" } }] }, token);
  assert.equal((await until((m) => m.t === "snap" && m.id === 1)).doc.data.fullName, "E2E Changed");
  const live = Date.now() - w0;
  assert.deepEqual((await until((m) => m.t === "delta" && m.id === 3)).set.map((d) => d.id), ["preferences"]); // a query gets only what changed
  ws.close();
  step("a live read gets the document at once and the change when it is written; another person's is refused", `write to screen ${live} ms`);

  const [sc, counts] = await call("/applicationCounts", { data: {} }, token);
  assert.equal(sc, 200, JSON.stringify(counts)); assert.equal(typeof counts.result.submitted24h, "number");
  assert.equal((await call("/applicationCounts", { data: {} }))[0], 401);
  step("a function takes the Cognito token");

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#5683d2"/></svg>');
  const [sp, put] = await call(`/files/avatars/${uid}.svg`, null, token, { method: "PUT", raw: svg, headers: { "content-type": "image/svg+xml" } });
  assert.equal(sp, 200, JSON.stringify(put));
  assert.equal((await call(`/files/avatars/${ADMIN}.svg`, null, token, { method: "PUT", raw: svg, headers: { "content-type": "image/svg+xml" } }))[0], 403);
  const got = await fetch(put.url); assert.equal(got.status, 200); assert.equal(got.headers.get("content-type"), "image/svg+xml"); assert.equal((await got.text()).length, svg.length);
  assert.equal((await fetch(`${API}/files/resumes/${ADMIN}/resume.pdf`)).status, 401);
  assert.equal((await fetch(`${API}/files/resumes/${ADMIN}/resume.pdf`, { headers: { authorization: `Bearer ${token}` } })).status, 403);
  step("an avatar uploads and is public; someone else's avatar and resume are refused");
  console.log(`\nALL ${done.length} STEPS PASSED`);
} finally {
  // Remove everything this run made.
  await call("/db/write", { ops: [{ type: "delete", path: `invites/${code}` }, ...(uid ? [{ type: "delete", path: `users/${uid}/settings/preferences` }, { type: "delete", path: `users/${uid}` }] : [])] }, tool).catch(() => {});
  if (uid) {
    await new CognitoIdentityProviderClient({ region: REGION }).send(new AdminDeleteUserCommand({ UserPoolId: POOL, Username: uid })).catch((e) => console.warn("could not delete the test account:", e.message));
    await new S3Client({ region: REGION }).send(new DeleteObjectCommand({ Bucket: "jobwatch-files-413790913288-usw2", Key: `avatars/${uid}.svg` })).catch(() => {});
  }
  console.log("cleaned up");
}
