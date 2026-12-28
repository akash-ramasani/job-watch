// What the website needs besides documents and functions: files (storage.rules, on S3) and making an account.
//   GET  /files/<path>[?token=...]   an avatar (public), a file whose download token is given, or one's own file
//   PUT  /files/<path>               upload one's own avatar or resume (10 MB at most)
//   POST /files/url { path }         a link to one's own file that works in a plain <a> or <img>
//   POST /auth/signup { email, password }   a sign-in for a new person (the profile and the invite are then
//                                           written by the site through /db/write, under the same rules as before)
import crypto from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { AdminCreateUserCommand, AdminDeleteUserCommand, AdminSetUserPasswordCommand, AdminUserGlobalSignOutCommand, CognitoIdentityProviderClient, ListUsersCommand } from "@aws-sdk/client-cognito-identity-provider";
import { log } from "./config.mjs";
import { canReadFile, canWriteFile } from "./rules.mjs";

const MAX_UPLOAD = 10 * 1024 * 1024;
const keyOf = (pathname) => decodeURIComponent(pathname.replace(/^\/files\//, "")).split("/").filter((s) => s && s !== "." && s !== "..").join("/");

export function siteApi(cfg, runtime = null) {
  const s3 = new S3Client({ region: cfg.region });
  const idp = new CognitoIdentityProviderClient({ region: cfg.region });
  const Bucket = cfg.filesBucket;
  const fileUrl = (key, token) => `${cfg.publicUrl}/files/${key.split("/").map(encodeURIComponent).join("/")}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  const tokenOf = (head) => decodeURIComponent(head?.Metadata?.firebasestoragedownloadtokens || "");

  async function getFile(auth, url, res) {
    const Key = keyOf(url.pathname);
    let allowed = canReadFile(auth, Key);
    const given = url.searchParams.get("token") || "";
    if (!allowed && given) {
      const head = await s3.send(new HeadObjectCommand({ Bucket, Key })).catch(() => null);
      const want = tokenOf(head);
      allowed = !!want && want.split(",").some((t) => t.length === given.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(given)));
    }
    if (!allowed) { res.writeHead(auth ? 403 : 401, { "content-type": "text/plain" }); res.end("Not allowed"); return auth ? 403 : 401; }
    try {
      const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
      res.writeHead(200, {
        "content-type": obj.ContentType || "application/octet-stream", ...(obj.ContentEncoding ? { "content-encoding": obj.ContentEncoding } : {}),
        ...(obj.ContentLength != null ? { "content-length": obj.ContentLength } : {}),
        "cache-control": Key.startsWith("avatars/") ? "public, max-age=300" : "private, max-age=0, no-store", "x-content-type-options": "nosniff",
        // An SVG avatar is shown as an image, never run as a page.
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
      obj.Body.pipe(res);
      return 200;
    } catch (e) {
      const status = e?.$metadata?.httpStatusCode === 404 ? 404 : 500;
      if (status === 500) log("files.error", { key: Key, error: e.message });
      res.writeHead(status, { "content-type": "text/plain" }); res.end(status === 404 ? "Not found" : "Error");
      return status;
    }
  }
  async function putFile(auth, url, req, body, send) {
    const Key = keyOf(url.pathname);
    if (!auth) return send(401, { error: { code: "unauthenticated", message: "Sign in first." } });
    if (!canWriteFile(auth, Key)) return send(403, { error: { code: "permission-denied", message: "Not allowed." } });
    if (body.length > MAX_UPLOAD) return send(413, { error: { code: "invalid-argument", message: "The file is too large." } });
    const token = crypto.randomUUID();
    await s3.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType: String(req.headers["content-type"] || "application/octet-stream").slice(0, 100), Metadata: { firebasestoragedownloadtokens: token, uid: auth.uid } }));
    return send(200, { path: Key, url: Key.startsWith("avatars/") ? `${fileUrl(Key)}?v=${Date.now()}` : fileUrl(Key, token) });
  }
  async function linkFile(auth, body, send) {
    const Key = keyOf(`/files/${String(body.path || "")}`);
    if (!canReadFile(auth, Key)) return send(auth ? 403 : 401, { error: { code: auth ? "permission-denied" : "unauthenticated", message: "Not allowed." } });
    const head = await s3.send(new HeadObjectCommand({ Bucket, Key })).catch(() => null);
    if (!head) return send(404, { error: { code: "not-found", message: "No such file." } });
    return send(200, { url: Key.startsWith("avatars/") ? fileUrl(Key) : fileUrl(Key, tokenOf(head).split(",")[0]) });
  }

  // ── Accounts ───────────────────────────────────────────────────────────────
  const tries = new Map(); // sign-ups per address per hour
  const tooMany = (ip) => { const now = Date.now(), list = (tries.get(ip) || []).filter((t) => now - t < 3600000); list.push(now); tries.set(ip, list); return list.length > 10; };
  const newUid = () => Array.from(crypto.randomBytes(28), (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
  const authError = (status, code, message) => ({ status, body: { error: { code, message } } });

  async function signup(ip, body) {
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return authError(400, "auth/invalid-email", "That email address is not valid.");
    if (password.length < 8 || password.length > 200) return authError(400, "auth/weak-password", "The password must be at least 8 characters.");
    if (tooMany(ip)) return authError(429, "auth/too-many-requests", "Too many tries. Wait a while and try again.");
    const UserPoolId = cfg.cognito.poolId;
    const found = await idp.send(new ListUsersCommand({ UserPoolId, Filter: `email = "${email.replace(/["\\]/g, "")}"`, Limit: 1 }));
    if (found.Users?.length) return authError(409, "auth/email-already-in-use", "An account with this email already exists.");
    const uid = newUid();
    // The address is taken as the person's own: an invite from the owner is what lets an account do anything,
    // and a sign-in by email needs the address marked verified.
    await idp.send(new AdminCreateUserCommand({ UserPoolId, Username: uid, MessageAction: "SUPPRESS", UserAttributes: [{ Name: "email", Value: email }, { Name: "email_verified", Value: "true" }, { Name: "custom:uid", Value: uid }] }));
    try {
      await idp.send(new AdminSetUserPasswordCommand({ UserPoolId, Username: uid, Password: password, Permanent: true }));
    } catch (e) {
      await idp.send(new AdminDeleteUserCommand({ UserPoolId, Username: uid })).catch(() => {});
      if (e.name === "InvalidPasswordException") return authError(400, "auth/password-does-not-meet-requirements", "The password needs at least 8 characters, with a lower-case letter and a digit.");
      throw e;
    }
    log("auth.signup", { uid });
    return { status: 200, body: { uid, email } };
  }

  // ── The extension's own sign-in ────────────────────────────────────────────
  // Pairing ends with a one-hour token from exchangeExtensionCode. /ext/session turns it into a sign-in that
  // lasts: a short token for requests and a long one to renew it with, kept only as a hash under the person's
  // own documents (users/<uid>/extensionSessions), so deleting the account ends it.
  const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
  const sessionRef = (db, uid, secret) => db.doc(`users/${uid}/extensionSessions/${sha(secret)}`);
  async function extSession(body, userAgent) {
    if (!runtime) return authError(503, "unavailable", "Not ready.");
    let claims;
    try { claims = await runtime.verifyToken(String(body.customToken || "")); } catch { return authError(401, "unauthenticated", "The pairing has expired. Pair the extension again."); }
    if (claims.source !== "extension") return authError(401, "unauthenticated", "That token is not a pairing token.");
    const db = runtime.state.db, uid = claims.uid, secret = crypto.randomBytes(32).toString("base64url");
    const now = new Date();
    await sessionRef(db, uid, secret).set({ createdAt: now, lastUsedAt: now, userAgent: String(userAgent || "").slice(0, 300) });
    // The ten newest are kept: an old browser's sign-in ends by itself.
    const all = (await db.collection(`users/${uid}/extensionSessions`).orderBy("createdAt", "desc").get()).docs;
    for (const old of all.slice(10)) await old.ref.delete();
    return { status: 200, body: { idToken: runtime.mintToken(uid, { ttlSeconds: 3600, claims: { source: "extension" } }), refreshToken: `jwx_${uid}.${secret}`, uid, expiresIn: 3600 } };
  }
  async function extRefresh(body) {
    if (!runtime) return authError(503, "unavailable", "Not ready.");
    const m = /^jwx_([A-Za-z0-9]{1,64})\.([A-Za-z0-9_-]{20,})$/.exec(String(body.refreshToken || ""));
    if (!m) return authError(401, "unauthenticated", "Sign in again.");
    const ref = sessionRef(runtime.state.db, m[1], m[2]);
    const snap = await ref.get();
    if (!snap.exists) return authError(401, "unauthenticated", "This sign-in has ended. Pair the extension again.");
    const last = snap.get("lastUsedAt");
    if (!last || Date.now() - last.toMillis() > 3600000) await ref.update({ lastUsedAt: new Date() });
    return { status: 200, body: { idToken: runtime.mintToken(m[1], { ttlSeconds: 3600, claims: { source: "extension" } }), refreshToken: body.refreshToken, uid: m[1], expiresIn: 3600 } };
  }

  /** For the functions' account deletion (compat/runtime.cjs auth()). */
  const admin = {
    deleteUser: (uid) => idp.send(new AdminDeleteUserCommand({ UserPoolId: cfg.cognito.poolId, Username: String(uid).toLowerCase() })).catch((e) => { if (e.name === "UserNotFoundException") throw Object.assign(new Error("no such user"), { code: "auth/user-not-found" }); throw e; }),
    revokeRefreshTokens: (uid) => idp.send(new AdminUserGlobalSignOutCommand({ UserPoolId: cfg.cognito.poolId, Username: String(uid).toLowerCase() })),
    deleteFile: (Key) => s3.send(new DeleteObjectCommand({ Bucket, Key })),
  };
  return { getFile, putFile, linkFile, signup, extSession, extRefresh, admin, fileUrl };
}
