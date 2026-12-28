// Who may read and write which document from outside the server: firestore.rules and storage.rules, as code.
// The functions themselves are not held to these (as on Firebase, where the Admin SDK was not): they are for
// what the website and the extension ask for directly. Every rule below names the line of the rules it stands for.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Timestamp } = require("../compat/firestore.cjs");

export const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";
const SHARED_AGGREGATIONS = new Set(["recentJobs", "allJobs", "companyStats", "mapClusters"]);
const GUARDED = ["aiAccess", "accountStatus", "accountType", "trialEndsAt", "trialDays", "inviteCode"];
const MIN = 60000, HOUR = 3600000;

export class Denied extends Error {
  constructor(what) { super(`Missing or insufficient permissions: ${what}`); this.code = "permission-denied"; }
}
const seg = (path) => String(path).split("/").filter(Boolean);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const get = (d, k, fallback) => (d && d[k] !== undefined ? d[k] : fallback);
const isTime = (v) => v instanceof Timestamp;

/**
 * May `auth` ({ uid, admin? } or null) read this document? `list` is a query over the collection `path`: it is
 * allowed only where every document in it would be.
 */
export function canRead(auth, path, { list = false } = {}) {
  if (auth?.admin === true) return true; // the server's own tools (a token only the server's key can sign)
  const p = seg(path);
  const uid = auth?.uid || null;
  const docLen = list ? p.length + 1 : p.length; // a collection's documents are one segment longer
  if (p[0] === "users") {
    if (docLen === 2) return list ? uid === ADMIN_UID : !!uid && (uid === p[1] || uid === ADMIN_UID); // match /users/{userId}: owner or admin
    const owner = p[1];
    if (uid && uid === owner) return true; // match /{subcollection}/{rest=**}: the owner, everything under them
    if (owner === ADMIN_UID) {
      if (!list && docLen === 4 && p[2] === "aggregations" && p[3] === "mapClusters") return true; // the landing page's map: public
      if (!uid) return false;
      if (p[2] === "jobs" && docLen === 4) return true; // the shared job list: anyone signed in
      if (!list && docLen === 4 && p[2] === "aggregations" && SHARED_AGGREGATIONS.has(p[3])) return true;
    }
    return false;
  }
  if (p[0] === "invites" && docLen === 2) return list ? uid === ADMIN_UID : true; // get: anyone; list: admin
  return false;
}

function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return [...keys].filter((k) => !same(before?.[k], after?.[k]));
}

/** createWithInvite(): the new profile must carry an invite this account used in the last 15 minutes, and its terms. */
function createWithInvite(uid, d, invite, now) {
  if (typeof d.inviteCode !== "string" || !invite) return false;
  const days = get(invite, "trialDays", 0);
  const paid = get(invite, "accountType", "trial") === "paid";
  return invite.usedBy === uid
    && isTime(get(invite, "usedAt", null)) && invite.usedAt.toMillis() > now - 15 * MIN
    && get(d, "aiAccess", false) === false
    && get(d, "accountType", "trial") === get(invite, "accountType", "trial")
    && get(d, "accountStatus", "") === (paid ? "active" : "trial")
    && get(d, "trialDays", 0) === days
    && (days > 0
      ? isTime(get(d, "trialEndsAt", null)) && d.trialEndsAt.toMillis() <= now + (Math.trunc(days) * 24 + 1) * HOUR
      : get(d, "trialEndsAt", null) === null);
}
/** ownerUpdateOk(): none of the guarded fields, or only switching one's own account off. */
function ownerUpdateOk(before, after) {
  const changed = changedKeys(before, after);
  if (!changed.some((k) => GUARDED.includes(k))) return true;
  return changed.every((k) => k === "accountStatus" || k === "aiAccess") && after.accountStatus === "deactivated" && get(after, "aiAccess", false) === false;
}

/**
 * May `auth` make this write? `before` and `after` are the document's fields as they are and as they would be
 * (null: no document). `getDoc(path)` reads another document inside the same transaction (the invite).
 * Throws Denied.
 */
export async function checkWrite(auth, path, before, after, getDoc, now = Date.now()) {
  if (auth?.admin === true) return;
  const p = seg(path);
  const uid = auth?.uid || null;
  const deny = () => { throw new Denied(path); };
  if (!uid) deny();
  if (p[0] === "users" && p.length === 2) {
    if (uid === ADMIN_UID) return; // create, update, delete: admin
    if (uid !== p[1] || after === null) deny(); // delete: admin only
    const withInvite = async () => createWithInvite(uid, after, typeof after.inviteCode === "string" && after.inviteCode && !after.inviteCode.includes("/") ? await getDoc(`invites/${after.inviteCode}`) : null, now);
    if (before === null) { if (!(await withInvite())) deny(); return; }
    if (ownerUpdateOk(before, after)) return;
    if (!("inviteCode" in before) && (await withInvite())) return;
    deny();
  }
  if (p[0] === "users" && p.length >= 4) { if (uid === p[1]) return; deny(); } // the owner writes anything under them
  if (p[0] === "invites" && p.length === 2) {
    if (uid === ADMIN_UID && (before === null || after === null)) return; // create, delete: admin
    if (before !== null && after !== null) { // update: marking an unused, unexpired invite as used by oneself
      const open = get(before, "expiresAt", null) === null || (isTime(before.expiresAt) && before.expiresAt.toMillis() > now);
      if (before.used === false && after.used === true && after.usedBy === uid && open) return;
    }
    deny();
  }
  deny();
}

/** storage.rules: which file paths may be read or written by whom. */
export function canReadFile(auth, key) {
  if (auth?.admin === true) return true;
  const p = seg(key);
  if (p[0] === "avatars" && p.length === 2) return true;
  if ((p[0] === "resumes" || p[0] === "applicationRecords") && p.length >= 3) return !!auth?.uid && auth.uid === p[1];
  return false;
}
export function canWriteFile(auth, key) {
  if (auth?.admin === true) return true;
  const p = seg(key);
  if (!auth?.uid) return false;
  if (p[0] === "avatars" && p.length === 2) return p[1] === `${auth.uid}.svg`;
  if (p[0] === "resumes" && p.length >= 3) return auth.uid === p[1];
  return false;
}
