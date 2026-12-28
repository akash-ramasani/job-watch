// Records what real Firestore answers to test/compat-scenario.mjs, into test/fixtures/firestore-transcript.json:
//   node server/test/compat-record.mjs
// It works under one scratch document (awsCompatTests/<run>) in the Firebase project and deletes it at the end.
// Needs worker/service-account.json, so it runs on the owner's machine only; the fixture is what CI compares with.
process.env.JOBWATCH_BACKEND = "firebase"; // this script reads Firebase itself, whatever the scripts' default is
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { scenario } from "./compat-scenario.mjs";

const require = createRequire(new URL("../../worker/package.json", import.meta.url));
const { Timestamp, FieldValue, FieldPath } = require("firebase-admin/firestore");
const { db } = await import(new URL("../../worker/lib/firestore.mjs", import.meta.url).href);

const firestore = await db();
const root = `awsCompatTests/run-${Date.now()}`;
const out = await scenario(firestore, { Timestamp, FieldValue, FieldPath }, root);
const file = fileURLToPath(new URL("./fixtures/firestore-transcript.json", import.meta.url));
fs.writeFileSync(file, JSON.stringify(out, null, 1) + "\n");
console.log(`recorded ${Object.keys(out).length} steps from Firestore into ${file}`);
process.exit(0);
