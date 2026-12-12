// Delete my account (2026-12-11): everything goes at once, the Auth user last.
const test = require("node:test");
const assert = require("node:assert/strict");
const { deleteAccount, confirmed, confirmTextOf } = require("../lib/accountDeletion.cjs");

test("confirming takes the account's own email (any case), else its phone number", () => {
  assert.equal(confirmed({ email: "Me@Example.com" }, " me@example.com "), true);
  assert.equal(confirmed({ email: "me@example.com" }, "you@example.com"), false);
  assert.equal(confirmed({ email: "" }, ""), false);
  assert.equal(confirmTextOf({ phoneNumber: "+14155550123" }), "+14155550123");
  assert.equal(confirmed({ phoneNumber: "+14155550123" }, "+14155550123"), true);
});

test("deletes the user's tree, its queue entries, its codes, its files, then the Auth user", async () => {
  const calls = [];
  const where = (coll) => (field, op, uid) => ({ get: async () => ({ size: 1, docs: [{ ref: { delete: async () => calls.push(`del ${coll} ${field}=${uid}`) } }] }) });
  const db = {
    collection: (c) => ({ doc: (id) => ({ path: `${c}/${id}` }), where: where(c) }),
    recursiveDelete: async (ref) => calls.push(`tree ${ref.path}`),
  };
  const auth = { revokeRefreshTokens: async (u) => calls.push(`revoke ${u}`), deleteUser: async (u) => calls.push(`auth ${u}`) };
  const bucket = { getFiles: async ({ prefix }) => [[{ delete: async () => calls.push(`file ${prefix}`) }]] };
  const done = await deleteAccount({ db, auth, bucket, uid: "U1" });
  assert.deepEqual(calls, [
    "revoke U1", "tree users/U1", "del scoreQueue ownerUid=U1", "del extensionAuthCodes uid=U1",
    "file resumes/U1/", "file avatars/U1", "file users/U1/", "auth U1", "tree users/U1",
  ]);
  assert.deepEqual(done, { files: 3, scoreQueue: 1, extensionCodes: 1 });
});

test("the owner's account cannot be deleted from the page", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../index.js"), "utf8");
  assert.match(src, /if \(uid === ADMIN_UID\) throw new HttpsError\("failed-precondition"/);
  assert.match(src, /if \(!accountDeletion\.confirmed\(user, request\.data\?\.confirm\)\)/);
});
