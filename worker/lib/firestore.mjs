// firestore.mjs — Firebase Admin access for the maintenance scripts in scripts/.
// Uses worker/service-account.json (git-ignored): Firestore (db), Storage (bucket),
// and the owner's Profile and resume as the server reads them.

import { readFile } from "node:fs/promises";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

const KEY_PATH = new URL("../service-account.json", import.meta.url);
const STORAGE_BUCKET = "greenhouse-jobs-scrapper.firebasestorage.app";

let _app;
async function app() {
  if (_app) return _app;
  if (getApps().length) return (_app = getApps()[0]);
  const sa = JSON.parse(await readFile(KEY_PATH, "utf8"));
  _app = initializeApp({ credential: cert(sa), storageBucket: STORAGE_BUCKET });
  return _app;
}

export async function db() {
  return getFirestore(await app());
}
export async function bucket() {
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
