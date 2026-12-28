import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { ADMIN_UID, canRead, canReadFile, canWriteFile, checkWrite, Denied } from "../lib/rules.mjs";

const require = createRequire(import.meta.url);
const { Timestamp } = require("../compat/firestore.cjs");
const me = { uid: "me" }, other = { uid: "other" }, admin = { uid: ADMIN_UID }, tool = { uid: "x", admin: true };
const A = ADMIN_UID;

test("reading: the lines of firestore.rules", () => {
  const cases = [
    // [who, path, list?, allowed]
    [me, "users/me", false, true], [other, "users/me", false, false], [admin, "users/me", false, true], [null, "users/me", false, false],
    [admin, "users", true, true], [me, "users", true, false],
    [me, "users/me/applications/a1", false, true], [me, "users/me/applications", true, true], [me, "users/me/applications/a1/records/r", false, true],
    [other, "users/me/applications/a1", false, false], [other, "users/me/applications", true, false],
    [admin, "users/me/applications/a1", false, false], // the admin reads profiles, not other people's data
    [me, `users/${A}/jobs/j1`, false, true], [me, `users/${A}/jobs`, true, true], [null, `users/${A}/jobs/j1`, false, false],
    [me, `users/${A}/aggregations/allJobs`, false, true], [me, `users/${A}/aggregations/recentJobs`, false, true],
    [me, `users/${A}/aggregations/companyStats`, false, true], [me, `users/${A}/aggregations/secret`, false, false],
    [me, `users/${A}/aggregations`, true, false], [admin, `users/${A}/aggregations`, true, true],
    [null, `users/${A}/aggregations/mapClusters`, false, true], [null, `users/${A}/aggregations/allJobs`, false, false],
    [null, "users/me/aggregations/mapClusters", false, false],
    [me, `users/${A}/feeds/f1`, false, false], [me, `users/${A}/settings/preferences`, false, false], [me, `users/${A}/jobScores/j`, false, false],
    [null, "invites/CODE", false, true], [me, "invites", true, false], [admin, "invites", true, true],
    [me, "system/syncLock", false, false], [admin, "system/syncLock", false, false], [me, "anything/else", false, false],
    [tool, "system/syncLock", false, true],
  ];
  for (const [who, path, list, ok] of cases) assert.equal(canRead(who, path, { list }), ok, `${who?.uid || "nobody"} ${list ? "lists" : "reads"} ${path}`);
});

test("writing: own data yes, anyone else's no", async () => {
  const none = async () => null;
  await checkWrite(me, "users/me/settings/preferences", null, { a: 1 }, none);
  await checkWrite(me, "users/me/applications/a1", { s: 1 }, null, none);
  await assert.rejects(checkWrite(other, "users/me/settings/preferences", null, { a: 1 }, none), Denied);
  await assert.rejects(checkWrite(admin, "users/me/settings/preferences", null, { a: 1 }, none), Denied);
  await assert.rejects(checkWrite(null, "users/me/settings/preferences", null, { a: 1 }, none), Denied);
  await assert.rejects(checkWrite(me, `users/${A}/jobs/j1`, null, { a: 1 }, none), Denied);
  await assert.rejects(checkWrite(me, "system/x", null, { a: 1 }, none), Denied);
  await checkWrite(tool, "system/x", null, { a: 1 }, none);
});

test("a profile: the guarded fields are not the person's to change", async () => {
  const none = async () => null;
  const p = { name: "Me", aiAccess: false, accountStatus: "trial", accountType: "trial", inviteCode: "C" };
  await checkWrite(me, "users/me", p, { ...p, name: "New", phone: "1" }, none);
  for (const change of [{ aiAccess: true }, { accountStatus: "active" }, { accountType: "paid" }, { trialDays: 99 }, { trialEndsAt: null, x: 1 }, { inviteCode: "OTHER" }])
    await assert.rejects(checkWrite(me, "users/me", p, { ...p, ...change }, none), Denied, JSON.stringify(change));
  await checkWrite(me, "users/me", p, { ...p, accountStatus: "deactivated" }, none); // switching oneself off
  await checkWrite(me, "users/me", { ...p, aiAccess: true }, { ...p, aiAccess: false, accountStatus: "deactivated" }, none);
  await assert.rejects(checkWrite(me, "users/me", p, { ...p, accountStatus: "deactivated", accountType: "paid" }, none), Denied);
  await assert.rejects(checkWrite(me, "users/me", p, null, none), Denied); // delete: admin only
  await checkWrite(admin, "users/me", p, { ...p, aiAccess: true, accountStatus: "active" }, none);
  await checkWrite(admin, "users/me", p, null, none);
  await assert.rejects(checkWrite(other, "users/me", p, { ...p, name: "x" }, none), Denied);
});

test("a new profile needs an invite this account used in the last 15 minutes, on the invite's terms", async () => {
  const now = Date.parse("2026-12-28T12:00:00Z");
  const ts = (ms) => Timestamp.fromMillis(ms);
  const invite = { used: true, usedBy: "me", usedAt: ts(now - 60000), accountType: "trial", trialDays: 7 };
  const getDoc = (inv) => async (path) => (path === "invites/CODE" ? inv : null);
  const profile = { email: "me@example.com", inviteCode: "CODE", aiAccess: false, accountType: "trial", accountStatus: "trial", trialDays: 7, trialEndsAt: ts(now + 7 * 86400000) };
  await checkWrite(me, "users/me", null, profile, getDoc(invite), now);
  const refuse = (p, inv = invite) => assert.rejects(checkWrite(me, "users/me", null, p, getDoc(inv), now), Denied);
  await refuse({ ...profile, inviteCode: undefined });
  await refuse({ ...profile, inviteCode: "NOPE" });
  await refuse({ ...profile, aiAccess: true });
  await refuse({ ...profile, accountStatus: "active" });
  await refuse({ ...profile, accountType: "paid" });
  await refuse({ ...profile, trialDays: 30 });
  await refuse({ ...profile, trialEndsAt: ts(now + 30 * 86400000) });
  await refuse({ ...profile, trialEndsAt: null });
  await refuse(profile, { ...invite, usedBy: "other" });
  await refuse(profile, { ...invite, usedAt: ts(now - 16 * 60000) });
  await refuse({ ...profile, inviteCode: "../users/x" });
  // A paid invite with no trial.
  const paid = { used: true, usedBy: "me", usedAt: ts(now - 1000), accountType: "paid" };
  await checkWrite(me, "users/me", null, { inviteCode: "CODE", accountType: "paid", accountStatus: "active" }, getDoc(paid), now);
  await assert.rejects(checkWrite(me, "users/me", null, { inviteCode: "CODE", accountType: "paid", accountStatus: "active", trialEndsAt: ts(now) }, getDoc(paid), now), Denied);
  // An older profile without an invite code may add one, on the same terms.
  await checkWrite(me, "users/me", { email: "me@example.com" }, profile, getDoc(invite), now);
});

test("invites: anyone signed in may mark an open one as used by themselves; the rest is the admin's", async () => {
  const now = Date.parse("2026-12-28T12:00:00Z"), none = async () => null;
  const open = { used: false, expiresAt: null, accountType: "trial" };
  await checkWrite(me, "invites/C", open, { ...open, used: true, usedBy: "me" }, none, now);
  await checkWrite(me, "invites/C", { ...open, expiresAt: Timestamp.fromMillis(now + 1000) }, { used: true, usedBy: "me" }, none, now);
  await assert.rejects(checkWrite(me, "invites/C", open, { ...open, used: true, usedBy: "other" }, none, now), Denied);
  await assert.rejects(checkWrite(me, "invites/C", { ...open, used: true }, { used: true, usedBy: "me" }, none, now), Denied);
  await assert.rejects(checkWrite(me, "invites/C", { ...open, expiresAt: Timestamp.fromMillis(now - 1000) }, { used: true, usedBy: "me" }, none, now), Denied);
  await assert.rejects(checkWrite(me, "invites/C", null, open, none, now), Denied);
  await assert.rejects(checkWrite(me, "invites/C", open, null, none, now), Denied);
  await checkWrite(admin, "invites/C", null, open, none, now);
  await checkWrite(admin, "invites/C", open, null, none, now);
});

test("files: storage.rules", () => {
  assert.equal(canReadFile(null, "avatars/me.svg"), true);
  assert.equal(canWriteFile(me, "avatars/me.svg"), true);
  assert.equal(canWriteFile(me, "avatars/other.svg"), false);
  assert.equal(canWriteFile(null, "avatars/me.svg"), false);
  assert.equal(canReadFile(me, "resumes/me/resume.pdf"), true);
  assert.equal(canWriteFile(me, "resumes/me/resume.pdf"), true);
  assert.equal(canReadFile(other, "resumes/me/resume.pdf"), false);
  assert.equal(canReadFile(me, "applicationRecords/me/2026-12-01/a.json.gz"), true);
  assert.equal(canWriteFile(me, "applicationRecords/me/2026-12-01/a.json.gz"), false);
  assert.equal(canReadFile(me, "anything/else"), false);
  assert.equal(canWriteFile(me, "anything/else"), false);
});
