#!/usr/bin/env node
process.env.JOBWATCH_BACKEND = "firebase"; // this script reads Firebase's own sign-in records
// Give each Cognito account the email its person signed in with on Firebase.
//   AWS_PROFILE=nimesh node scripts/aws/sync-signin-emails.mjs [--write]
// server/compat/migrate-users.mjs made the accounts from the email on each profile. For one person (the owner,
// found on 2026-12-28) that is not the address they sign in with, so "Forgot password" for their sign-in address
// found no account and, as it should for an unknown address, sent nothing. Addresses are printed masked.
import { createRequire } from "node:module";
const { db } = await import("../../worker/lib/firestore.mjs");
await db(); // starts the Firebase app
const workerRequire = createRequire(new URL("../../worker/package.json", import.meta.url));
const { getAuth } = workerRequire("firebase-admin/auth");
const require = createRequire(new URL("../../server/package.json", import.meta.url));
const { CognitoIdentityProviderClient, AdminGetUserCommand, AdminUpdateUserAttributesCommand } = require("@aws-sdk/client-cognito-identity-provider");
const idp = new CognitoIdentityProviderClient({ region: "us-west-2" });
const UserPoolId = "us-west-2_zPMCAEde3";
const write = process.argv.includes("--write");
const mask = (e) => (e ? String(e).replace(/^(.)[^@]*(.)@(.)[^.]*(\..+)$/, "$1***$2@$3***$4") : "(none)");

for (const u of (await getAuth().listUsers(1000)).users) {
  const signIn = String(u.email || "").trim().toLowerCase();
  const account = await idp.send(new AdminGetUserCommand({ UserPoolId, Username: u.uid.toLowerCase() })).catch(() => null);
  if (!account) { console.log(`${u.uid.slice(0, 6)}…  no Cognito account (sign-in email ${mask(signIn)})`); continue; }
  const has = String(account.UserAttributes.find((a) => a.Name === "email")?.Value || "").toLowerCase();
  if (!signIn) { console.log(`${u.uid.slice(0, 6)}…  signs in without an email on Firebase; the account keeps ${mask(has)}`); continue; }
  if (has === signIn) { console.log(`${u.uid.slice(0, 6)}…  already ${mask(has)}`); continue; }
  if (write) await idp.send(new AdminUpdateUserAttributesCommand({ UserPoolId, Username: u.uid.toLowerCase(), UserAttributes: [{ Name: "email", Value: signIn }, { Name: "email_verified", Value: "true" }] }));
  console.log(`${u.uid.slice(0, 6)}…  ${mask(has)} -> ${mask(signIn)}${write ? "  (changed)" : "  (would change; add --write)"}`);
}
process.exit(0);
