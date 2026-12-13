/**
 * accountDeletion.cjs — "Delete my account" on the Settings page (the owner, 2026-12-11: like app.runnsmart.com's,
 * and deleted right away, not after a grace period).
 *
 * Everything the account holds goes, in this order:
 *   1. its sign-ins are revoked, so no open tab or the extension writes anything new meanwhile;
 *   2. users/{uid} with every collection under it (profile, jobs, applications, saved answers, resumes, sessions,
 *      settings, traces…);
 *   3. what is kept elsewhere under its uid: scoreQueue (ownerUid) and extensionAuthCodes (uid);
 *   4. its files in Storage: resumes/{uid}/, avatars/{uid}…, users/{uid}/;
 *   5. the Firebase Auth user itself, last, so a failure part way leaves an account that can try again;
 *   6. users/{uid} once more, for anything a device wrote between 2 and 5.
 */

const STORAGE_PREFIXES = (uid) => [`resumes/${uid}/`, `avatars/${uid}`, `users/${uid}/`];

/** The text the person types to confirm: their email, else their phone number. */
function confirmTextOf(user) {
  return String(user?.email || user?.phoneNumber || "").trim();
}

function confirmed(user, typed) {
  const want = confirmTextOf(user).toLowerCase();
  return !!want && String(typed || "").trim().toLowerCase() === want;
}

async function deleteWhere(db, collection, field, uid) {
  const snap = await db.collection(collection).where(field, "==", uid).get();
  await Promise.all(snap.docs.map((d) => d.ref.delete()));
  return snap.size;
}

/** Deletes the account's data and the account. Returns what was removed, for the log. */
async function deleteAccount({ db, auth, bucket, uid, log = () => {} }) {
  if (!uid) throw new Error("no account");
  const done = { files: 0, scoreQueue: 0, extensionCodes: 0 };
  await auth.revokeRefreshTokens(uid).catch((e) => log("revoke failed", e?.message));
  const userRef = db.collection("users").doc(uid);
  await db.recursiveDelete(userRef);
  done.scoreQueue = await deleteWhere(db, "scoreQueue", "ownerUid", uid).catch(() => 0);
  done.extensionCodes = await deleteWhere(db, "extensionAuthCodes", "uid", uid).catch(() => 0);
  for (const prefix of STORAGE_PREFIXES(uid)) {
    const [files] = await bucket.getFiles({ prefix }).catch(() => [[]]);
    await Promise.all(files.map((f) => f.delete().catch(() => {})));
    done.files += files.length;
  }
  await auth.deleteUser(uid).catch((e) => { if (e?.code !== "auth/user-not-found") throw e; });
  await db.recursiveDelete(userRef).catch(() => {});
  return done;
}

module.exports = { deleteAccount, confirmTextOf, confirmed, STORAGE_PREFIXES };
