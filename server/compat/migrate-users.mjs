// Give every person in users/ a sign-in on Cognito, under the id they have always had:
//   node server/compat/migrate-users.mjs [--dry]
// Passwords cannot be brought from Firebase, so each account gets a random one nobody knows; the person sets
// their own with "Forgot password" on the login page (the code goes to their email). An account that already
// exists is left as it is, so this can be run again.
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { AdminCreateUserCommand, AdminGetUserCommand, AdminSetUserPasswordCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { readConfig } from "../lib/config.mjs";
import { makePool } from "../lib/db.mjs";

const require = createRequire(import.meta.url);
const { Firestore, pgDriver } = require("./firestore.cjs");
const dry = process.argv.includes("--dry");
const cfg = readConfig();
const pool = await makePool(cfg, { max: 2, name: "jobwatch-migrate-users" });
const db = new Firestore(pgDriver(pool));
const idp = new CognitoIdentityProviderClient({ region: cfg.region });
const UserPoolId = cfg.cognito.poolId;
const mask = (e) => String(e).replace(/^(.).*(@.*)$/, "$1***$2");

const out = [];
for (const doc of (await db.collection("users").get()).docs) {
  const uid = doc.id, email = String(doc.get("email") || "").trim().toLowerCase();
  if (!email) { out.push({ uid, result: "no email on the profile: skipped" }); continue; }
  const exists = await idp.send(new AdminGetUserCommand({ UserPoolId, Username: uid.toLowerCase() })).then(() => true, (e) => (e.name === "UserNotFoundException" ? false : Promise.reject(e)));
  if (exists) { out.push({ uid, email: mask(email), result: "already there" }); continue; }
  if (dry) { out.push({ uid, email: mask(email), result: "would be made" }); continue; }
  await idp.send(new AdminCreateUserCommand({ UserPoolId, Username: uid, MessageAction: "SUPPRESS", UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }, { Name: "custom:uid", Value: uid }] }));
  await idp.send(new AdminSetUserPasswordCommand({ UserPoolId, Username: uid.toLowerCase(), Password: `${crypto.randomBytes(24).toString("base64url")}a1`, Permanent: true }));
  out.push({ uid, email: mask(email), result: "made" });
}
console.log(JSON.stringify(out, null, 1));
await pool.end();
