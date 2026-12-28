// firestore.mjs — Firebase Admin access for the maintenance scripts in scripts/.
// Uses worker/service-account.json (git-ignored): Firestore (db), Storage (bucket),
// and the owner's Profile and resume as the server reads them.

import { readFile } from "node:fs/promises";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

const KEY_PATH = new URL("../service-account.json", import.meta.url);
const STORAGE_BUCKET = "greenhouse-jobs-scrapper.firebasestorage.app";

// Which backend the scripts open: AWS since the switch on 2026-12-28 (start scripts/aws/tunnel.sh first).
// JOBWATCH_BACKEND=firebase opens the old Firestore for one run (it is no longer written to).
// Read when the database is first opened, so a script that must read Firebase can say so in its first line.
export const backend = () => process.env.JOBWATCH_BACKEND || "aws";
export const BACKEND = backend();

// On AWS the database is private: it is reached through the tunnel `scripts/aws/tunnel.sh` opens (AWS Session
// Manager, port 15432 on this machine), signed in as the application's role with the password AWS keeps, read
// with the owner's CLI profile. The same layer the server uses (server/compat) then gives the scripts the
// Firestore and Storage objects they were written for.
let _aws;
async function aws() {
  if (_aws) return _aws;
  process.env.AWS_PROFILE ||= "nimesh";
  const { createRequire } = await import("node:module");
  const require = createRequire(new URL("../../server/package.json", import.meta.url));
  const pg = require("pg");
  const { SecretsManagerClient, GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");
  const region = process.env.AWS_REGION || "us-west-2";
  const admin = JSON.parse((await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: "jobwatch/prod/db-admin" }))).SecretString);
  const cred = JSON.parse((await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: "jobwatch/prod/db-app" }))).SecretString);
  const { readFile: read } = await import("node:fs/promises");
  const caFile = new URL("../rds-global-bundle.pem", import.meta.url);
  let ca = await read(caFile, "utf8").catch(() => "");
  if (!ca) { ca = await (await fetch("https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem")).text(); await (await import("node:fs/promises")).writeFile(caFile, ca); }
  const pool = new pg.Pool({
    host: "127.0.0.1", port: Number(process.env.JOBWATCH_DB_PORT || 15432), database: "jobwatch", user: cred.username, password: cred.password, max: 6,
    ssl: { ca, servername: admin.host, rejectUnauthorized: true }, // the certificate is the database's own, checked by its name
    application_name: "jobwatch-scripts", connectionTimeoutMillis: 8000,
  });
  await pool.query("select 1").catch((e) => { throw new Error(`The AWS database is not reachable on port ${process.env.JOBWATCH_DB_PORT || 15432}: start the tunnel with scripts/aws/tunnel.sh (${e.message})`); });
  const { pgDriver } = require("./compat/firestore.cjs");
  const runtime = require("./compat/runtime.cjs");
  const cfg = { region, filesBucket: "jobwatch-files-413790913288-usw2", publicUrl: "https://api.jobwatch.akashramasani.com", cognito: {} };
  _aws = runtime.attach({ driver: pgDriver(pool), cfg });
  return _aws;
}

let _app;
async function app() {
  if (_app) return _app;
  if (getApps().length) return (_app = getApps()[0]);
  const sa = JSON.parse(await readFile(KEY_PATH, "utf8"));
  _app = initializeApp({ credential: cert(sa), storageBucket: STORAGE_BUCKET });
  return _app;
}

export async function db() {
  if (backend() === "aws") return (await aws()).db;
  return getFirestore(await app());
}
export async function bucket() {
  if (backend() === "aws") return (await aws()).bucket;
  return getStorage(await app()).bucket();
}

/** The single user of this personal tool. */
export const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

/** Read the user profile doc (identity, links, compliance settings). */
export async function getProfile(uid = ADMIN_UID) {
  const snap = await (await db()).collection("users").doc(uid).get();
  return snap.exists ? snap.data() : null;
}

/** Read the parsed resume subdoc (summary, skills, roles, education, ...). */
export async function getResume(uid = ADMIN_UID) {
  const snap = await (await db()).collection("users").doc(uid).collection("resume").doc("profile").get();
  return snap.exists ? snap.data() : null;
}
