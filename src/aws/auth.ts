/* eslint-disable @typescript-eslint/no-unused-vars -- these files stand in for the Firebase SDK: a parameter the SDK took and this build does not need keeps its place */
// "firebase/auth" for the AWS build: the same functions the site imports, on Amazon Cognito.
//
// The browser talks to Cognito directly (its JSON API, no SDK): email and password, an authenticator-app code as
// the second step, password reset by a code sent by email. A new account is made by the JobWatch API
// (POST /auth/signup), because a person's id is chosen there. Sign-in by text message is not offered here yet
// (lib/backend.ts PHONE_SIGN_IN): the phone functions exist so the pages compile, and refuse.
//
// The ID token is what the API takes as "Bearer". Its `custom:uid` is the person's JobWatch id, the same id their
// data has always been under; it is set once when the account is made and nobody can change it.
import { api, ApiError, setTokenSource, tokenChanged } from "./core";

const REGION = process.env.NEXT_PUBLIC_COGNITO_REGION || "us-west-2";
const CLIENT_ID = process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID || "32rm9t09c5mfjqda0ulccsggan";
const STORE_KEY = "jw_aws_auth";

// ── Cognito's API ────────────────────────────────────────────────────────────
const CODES: Record<string, string> = {
  NotAuthorizedException: "auth/invalid-credential", UserNotFoundException: "auth/invalid-credential",
  CodeMismatchException: "auth/invalid-verification-code", EnableSoftwareTokenMFAException: "auth/invalid-verification-code",
  ExpiredCodeException: "auth/code-expired", LimitExceededException: "auth/too-many-requests", TooManyRequestsException: "auth/too-many-requests",
  TooManyFailedAttemptsException: "auth/too-many-requests", InvalidPasswordException: "auth/password-does-not-meet-requirements",
  PasswordResetRequiredException: "auth/requires-recent-login", UserNotConfirmedException: "auth/unverified-email",
  InvalidParameterException: "auth/invalid-credential",
};
const TEXT: Record<string, string> = {
  "auth/invalid-credential": "The email or password is not right.",
  "auth/invalid-verification-code": "That code is not right. Check it and try again.",
  "auth/code-expired": "That code has expired. Ask for a new one.",
  "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
  "auth/password-does-not-meet-requirements": "The password needs at least 8 characters, with a lower-case letter and a digit.",
};
const fail = (code: string, message?: string) => new ApiError(code, message || TEXT[code] || "Sign-in failed.");

async function idp<T = Record<string, unknown>>(action: string, body: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`https://cognito-idp.${REGION}.amazonaws.com/`, {
      method: "POST",
      headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${action}` },
      body: JSON.stringify(body),
    });
  } catch { throw fail("auth/network-request-failed", "The sign-in service could not be reached."); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const type = String(json.__type || "").split("#").pop() || "";
    const code = CODES[type] || "auth/internal-error";
    // Cognito's own sentence is used where it says more than ours (a password rule that was not met).
    throw fail(code, type === "InvalidPasswordException" || !TEXT[code] ? String(json.message || "") || undefined : undefined);
  }
  return json as T;
}

// ── The session ──────────────────────────────────────────────────────────────
interface Tokens { IdToken: string; AccessToken: string; RefreshToken?: string; ExpiresIn: number }
interface Session { idToken: string; accessToken: string; refreshToken: string; exp: number; emailVerified: boolean; totp: boolean; created?: string }
const claimsOf = (jwt: string): Record<string, unknown> => { try { return JSON.parse(decodeURIComponent(escape(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))))); } catch { return {}; } };

export interface Persistence { type: "LOCAL" | "SESSION" }
export const browserLocalPersistence: Persistence = { type: "LOCAL" };
export const browserSessionPersistence: Persistence = { type: "SESSION" };
let persistence: Persistence = browserLocalPersistence;
const stores = (): Storage[] => (typeof window === "undefined" ? [] : [window.localStorage, window.sessionStorage]);
function readStored(): Session | null {
  for (const s of stores()) { try { const v = s.getItem(STORE_KEY); if (v) { persistence = s === window.sessionStorage ? browserSessionPersistence : browserLocalPersistence; return JSON.parse(v) as Session; } } catch { /* unreadable: signed out */ } }
  return null;
}
function writeStored(session: Session | null) {
  for (const s of stores()) { try { s.removeItem(STORE_KEY); } catch { /* private mode */ } }
  if (!session || typeof window === "undefined") return;
  try { (persistence.type === "SESSION" ? window.sessionStorage : window.localStorage).setItem(STORE_KEY, JSON.stringify(session)); } catch { /* private mode: this tab only */ }
}

export interface IdTokenResult { token: string; claims: Record<string, unknown>; expirationTime: string; issuedAtTime: string; authTime: string; signInProvider: string | null; signInSecondFactor: string | null }
export interface MultiFactorInfo { uid: string; factorId: string; displayName?: string | null; enrollmentTime: string }
export class User {
  readonly isAnonymous = false; readonly displayName: string | null = null; readonly photoURL: string | null = null; readonly phoneNumber: string | null = null;
  readonly providerId = "firebase"; readonly tenantId: string | null = null;
  constructor(public _s: Session) {}
  private get c() { return claimsOf(this._s.idToken); }
  get uid(): string { return String(this.c["custom:uid"] || this.c["cognito:username"] || ""); }
  get email(): string | null { return (this.c.email as string) || null; }
  get emailVerified(): boolean { return this._s.emailVerified; }
  get refreshToken(): string { return this._s.refreshToken; }
  get providerData() { return [{ providerId: "password", uid: this.email || "", email: this.email, displayName: null, phoneNumber: null, photoURL: null }]; }
  get metadata() { return { creationTime: this._s.created, lastSignInTime: new Date(Number(this.c.auth_time || 0) * 1000).toUTCString() }; }
  getIdToken(forceRefresh = false): Promise<string> { return freshToken(forceRefresh); }
  async getIdTokenResult(forceRefresh = false): Promise<IdTokenResult> {
    const token = await freshToken(forceRefresh), c = claimsOf(token);
    const at = (k: string) => new Date(Number(c[k] || 0) * 1000).toUTCString();
    return { token, claims: c, expirationTime: at("exp"), issuedAtTime: at("iat"), authTime: at("auth_time"), signInProvider: "password", signInSecondFactor: this._s.totp ? "totp" : null };
  }
  async reload(): Promise<void> { await describe(this._s); writeStored(this._s); notify(true); }
  toJSON() { return { uid: this.uid, email: this.email, emailVerified: this.emailVerified }; }
}
export interface UserCredential { user: User; providerId: string | null; operationType: "signIn" | "link" | "reauthenticate" }

type Listener = (user: User | null) => void;
const stateListeners = new Set<Listener>(), tokenListeners = new Set<Listener>();
let current: User | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshing: Promise<string> | null = null;
/** The password just proved, kept in memory for five minutes: Cognito changes a password only against the old one. */
let recent: { password: string; at: number } | null = null;

export interface Auth { readonly currentUser: User | null; readonly app: unknown; readonly name: string; authStateReady(): Promise<void> }
const AUTH: Auth = { get currentUser() { return current; }, app: {}, name: "[DEFAULT]", authStateReady: () => Promise.resolve() };
export function getAuth(_app?: unknown): Auth { return AUTH; }

function notify(tokenOnly: boolean) {
  tokenChanged();
  for (const fn of [...tokenListeners]) { try { fn(current); } catch (e) { console.error(e); } }
  if (!tokenOnly) for (const fn of [...stateListeners]) { try { fn(current); } catch (e) { console.error(e); } }
}
function schedule() {
  if (refreshTimer) clearTimeout(refreshTimer);
  if (!current) return;
  // Five minutes before the token runs out, as the Firebase SDK renewed its own.
  refreshTimer = setTimeout(() => { void freshToken(true).catch(() => {}); }, Math.max(5000, current._s.exp - Date.now() - 5 * 60000));
}
/** Email verified, authenticator app on, when the account was made: from Cognito's record of the person. */
async function describe(s: Session) {
  const u = await idp<{ UserAttributes?: { Name: string; Value: string }[]; UserMFASettingList?: string[]; PreferredMfaSetting?: string }>("GetUser", { AccessToken: s.accessToken });
  const attr = (n: string) => u.UserAttributes?.find((a) => a.Name === n)?.Value;
  s.emailVerified = attr("email_verified") === "true";
  s.totp = !!u.UserMFASettingList?.includes("SOFTWARE_TOKEN_MFA");
}
async function startSession(t: Tokens, refreshToken?: string): Promise<User> {
  const s: Session = { idToken: t.IdToken, accessToken: t.AccessToken, refreshToken: t.RefreshToken || refreshToken || "", exp: Date.now() + t.ExpiresIn * 1000, emailVerified: true, totp: false, created: current?._s.created };
  await describe(s).catch(() => {});
  current = new User(s);
  writeStored(s);
  schedule();
  return current;
}
function endSession() {
  current = null; recent = null;
  if (refreshTimer) clearTimeout(refreshTimer);
  writeStored(null);
}
async function freshToken(force: boolean): Promise<string> {
  const u = current;
  if (!u) throw fail("auth/no-current-user", "Nobody is signed in.");
  if (!force && u._s.exp - Date.now() > 60000) return u._s.idToken;
  refreshing ||= (async () => {
    try {
      const r = await idp<{ AuthenticationResult: Tokens }>("InitiateAuth", { AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: CLIENT_ID, AuthParameters: { REFRESH_TOKEN: u._s.refreshToken } });
      if (current !== u) return current ? current._s.idToken : "";
      Object.assign(u._s, { idToken: r.AuthenticationResult.IdToken, accessToken: r.AuthenticationResult.AccessToken, exp: Date.now() + r.AuthenticationResult.ExpiresIn * 1000 });
      writeStored(u._s);
      schedule();
      notify(true);
      return u._s.idToken;
    } catch (e) {
      // The sign-in is over (revoked, or thirty days old): signed out here too. A network failure is not that.
      if ((e as ApiError).code === "auth/invalid-credential" && current === u) { endSession(); notify(false); }
      throw e;
    } finally { refreshing = null; }
  })();
  return refreshing;
}

setTokenSource(async () => (current ? freshToken(false).catch(() => null) : null));
if (typeof window !== "undefined") {
  const stored = readStored();
  if (stored?.idToken && stored.refreshToken) { current = new User(stored); schedule(); }
  // Another tab signed in or out.
  window.addEventListener("storage", (ev) => {
    if (ev.key !== STORE_KEY) return;
    const s = readStored();
    const was = current?.uid || null;
    current = s?.idToken ? new User(s) : null;
    schedule();
    notify((current?.uid || null) === was);
  });
}

function listen(set: Set<Listener>, next: Listener): () => void {
  set.add(next);
  queueMicrotask(() => { if (set.has(next)) next(current); }); // the state as it is now, as Firebase's first call
  return () => { set.delete(next); };
}
type Next = Listener | { next?: Listener };
const fnOf = (n: Next): Listener => (typeof n === "function" ? n : n.next || (() => {}));
export function onAuthStateChanged(_auth: Auth, next: Next): () => void { return listen(stateListeners, fnOf(next)); }
export function onIdTokenChanged(_auth: Auth, next: Next): () => void { return listen(tokenListeners, fnOf(next)); }
export function getIdToken(user: User, forceRefresh = false): Promise<string> { return user.getIdToken(forceRefresh); }
export async function setPersistence(_auth: Auth, p: Persistence): Promise<void> { persistence = p; if (current) writeStored(current._s); }

// ── Signing in ───────────────────────────────────────────────────────────────
interface Challenge { ChallengeName?: string; Session?: string; ChallengeParameters?: Record<string, string>; AuthenticationResult?: Tokens }
class MultiFactorError extends ApiError {
  constructor(readonly _session: string, readonly _username: string, readonly _operation: "signIn" | "reauthenticate") { super("auth/multi-factor-auth-required", "Enter the code from your authenticator app."); }
}
async function passwordSignIn(email: string, password: string, operation: "signIn" | "reauthenticate"): Promise<UserCredential> {
  const r = await idp<Challenge>("InitiateAuth", { AuthFlow: "USER_PASSWORD_AUTH", ClientId: CLIENT_ID, AuthParameters: { USERNAME: email.trim().toLowerCase(), PASSWORD: password } });
  recent = { password, at: Date.now() };
  if (r.ChallengeName === "SOFTWARE_TOKEN_MFA") throw new MultiFactorError(r.Session || "", r.ChallengeParameters?.USER_ID_FOR_SRP || email, operation);
  if (!r.AuthenticationResult) throw fail("auth/operation-not-allowed", r.ChallengeName === "NEW_PASSWORD_REQUIRED" ? "Set a new password with \"Forgot password\" first." : "This sign-in needs a step this site does not offer.");
  const user = await startSession(r.AuthenticationResult);
  notify(false);
  return { user, providerId: "password", operationType: operation };
}
export function signInWithEmailAndPassword(_auth: Auth, email: string, password: string): Promise<UserCredential> { return passwordSignIn(email, password, "signIn"); }
export async function createUserWithEmailAndPassword(_auth: Auth, email: string, password: string): Promise<UserCredential> {
  try { await api("/auth/signup", { email: email.trim(), password }); }
  catch (e) { const err = e as ApiError; throw fail(err.code?.startsWith("auth/") ? err.code : "auth/internal-error", err.message); }
  return passwordSignIn(email, password, "signIn");
}
export async function signOut(_auth: Auth): Promise<void> {
  const token = current?._s.refreshToken;
  endSession();
  notify(false);
  if (token) await idp("RevokeToken", { ClientId: CLIENT_ID, Token: token }).catch(() => {}); // other tabs of this sign-in end with it
}

// ── Passwords ────────────────────────────────────────────────────────────────
let resetFor = "";
// The address a reset code was asked for, also kept in this browser for an hour: the email's "Copy code" button
// opens the reset page in a new tab, which must know whose code it has been given.
const RESET_KEY = "jw_reset_email";
function pendingReset(): string {
  if (resetFor) return resetFor;
  try {
    const v = JSON.parse(localStorage.getItem(RESET_KEY) || "null") as { email?: string; at?: number } | null;
    if (v?.email && Date.now() - Number(v.at || 0) < 3600000) resetFor = String(v.email).trim().toLowerCase();
  } catch { /* nothing kept */ }
  return resetFor;
}
/** Sends a six-digit code to the address (Cognito has no reset link). confirmPasswordReset() finishes it. */
export async function sendPasswordResetEmail(_auth: Auth, email: string): Promise<void> {
  resetFor = email.trim().toLowerCase();
  await idp("ForgotPassword", { ClientId: CLIENT_ID, Username: resetFor });
}
/**
 * Is this the code that was emailed? Resolves with the address when it is; throws "auth/invalid-verification-code"
 * (or "auth/code-expired") when it is not. Cognito has no call that only checks a code, so the code is offered
 * with a password no policy can accept (five characters; a pool's minimum is never below six): a wrong code is
 * refused for the code, a right one for the password, and a right code is not used up by being refused.
 * Tried on a throwaway account on 2026-12-28: wrong code -> CodeMismatch; right code -> InvalidPassword, twice;
 * then the same code with a real password changed it.
 */
export async function verifyPasswordResetCode(_auth: Auth, code: string): Promise<string> {
  if (!pendingReset()) throw fail("auth/invalid-verification-code", "Ask for a new code first.");
  try {
    await idp("ConfirmForgotPassword", { ClientId: CLIENT_ID, Username: resetFor, ConfirmationCode: code.trim(), Password: "AAAAA" });
  } catch (e) {
    if ((e as ApiError).code === "auth/password-does-not-meet-requirements") return resetFor; // the code was right
    throw e;
  }
  throw fail("auth/internal-error", "The code could not be checked. Ask for a new one.");
}
export async function confirmPasswordReset(_auth: Auth, code: string, newPassword: string): Promise<void> {
  if (!pendingReset()) throw fail("auth/invalid-verification-code", "Ask for a new code first.");
  await idp("ConfirmForgotPassword", { ClientId: CLIENT_ID, Username: resetFor, ConfirmationCode: code.trim(), Password: newPassword });
  try { localStorage.removeItem(RESET_KEY); } catch { /* nothing kept */ }
}
export interface AuthCredential { providerId: string; email: string; password: string }
export const EmailAuthProvider = { PROVIDER_ID: "password", credential: (email: string, password: string): AuthCredential => ({ providerId: "password", email, password }) };
export function reauthenticateWithCredential(_user: User, cred: AuthCredential): Promise<UserCredential> { return passwordSignIn(cred.email, cred.password, "reauthenticate"); }
export async function updatePassword(user: User, newPassword: string): Promise<void> {
  if (!recent || Date.now() - recent.at > 5 * 60000) throw fail("auth/requires-recent-login", "For your security, enter your current password again.");
  await idp("ChangePassword", { AccessToken: user._s.accessToken, PreviousPassword: recent.password, ProposedPassword: newPassword });
  recent = { password: newPassword, at: Date.now() };
}
export async function linkWithCredential(_user: User, _cred: AuthCredential): Promise<UserCredential> { throw fail("auth/operation-not-allowed", "This account already signs in with a password."); }
export async function sendEmailVerification(user: User): Promise<void> { await idp("GetUserAttributeVerificationCode", { AccessToken: user._s.accessToken, AttributeName: "email" }); }
/** The code from sendEmailVerification(). */
export async function applyActionCode(_auth: Auth, code: string): Promise<void> {
  if (!current) throw fail("auth/no-current-user", "Nobody is signed in.");
  await idp("VerifyUserAttribute", { AccessToken: current._s.accessToken, AttributeName: "email", Code: code.trim() });
  await current.reload();
}

// ── The second step: an authenticator app ────────────────────────────────────
export class TotpSecret {
  readonly hashingAlgorithm = "SHA1"; readonly codeLength = 6; readonly codeIntervalSeconds = 30; readonly enrollmentCompletionDeadline = "";
  constructor(readonly secretKey: string) {}
  generateQrCodeUrl(accountName?: string | null, issuer?: string): string {
    const who = encodeURIComponent(`${issuer || "JobWatch"}:${accountName || "account"}`);
    return `otpauth://totp/${who}?secret=${this.secretKey}&issuer=${encodeURIComponent(issuer || "JobWatch")}&algorithm=SHA1&digits=6&period=30`;
  }
}
export interface MultiFactorSession { accessToken: string }
export interface MultiFactorAssertion { factorId: "totp"; code: string; secret?: TotpSecret }
export const TotpMultiFactorGenerator = {
  FACTOR_ID: "totp" as const,
  async generateSecret(session: MultiFactorSession): Promise<TotpSecret> {
    const r = await idp<{ SecretCode: string }>("AssociateSoftwareToken", { AccessToken: session.accessToken });
    return new TotpSecret(r.SecretCode);
  },
  assertionForEnrollment: (secret: TotpSecret, code: string): MultiFactorAssertion => ({ factorId: "totp", code, secret }),
  assertionForSignIn: (_enrollmentId: string, code: string): MultiFactorAssertion => ({ factorId: "totp", code }),
};
export interface MultiFactorUser { enrolledFactors: MultiFactorInfo[]; getSession(): Promise<MultiFactorSession>; enroll(assertion: MultiFactorAssertion, displayName?: string | null): Promise<void>; unenroll(option: MultiFactorInfo | string): Promise<void> }
export function multiFactor(user: User): MultiFactorUser {
  const set = async (on: boolean) => {
    await idp("SetUserMFAPreference", { AccessToken: user._s.accessToken, SoftwareTokenMfaSettings: { Enabled: on, PreferredMfa: on } });
    user._s.totp = on;
    writeStored(user._s);
    notify(true);
  };
  return {
    enrolledFactors: user._s.totp ? [{ uid: "totp", factorId: "totp", displayName: "Authenticator app", enrollmentTime: "" }] : [],
    getSession: async () => ({ accessToken: await freshToken(false).then(() => user._s.accessToken) }),
    async enroll(assertion, displayName) {
      const r = await idp<{ Status?: string }>("VerifySoftwareToken", { AccessToken: user._s.accessToken, UserCode: assertion.code.trim(), FriendlyDeviceName: displayName || "Authenticator app" });
      if (r.Status !== "SUCCESS") throw fail("auth/invalid-verification-code");
      await set(true);
    },
    unenroll: () => set(false),
  };
}
export interface MultiFactorResolver { hints: MultiFactorInfo[]; session: MultiFactorSession; resolveSignIn(assertion: MultiFactorAssertion): Promise<UserCredential> }
export function getMultiFactorResolver(_auth: Auth, error: unknown): MultiFactorResolver {
  if (!(error instanceof MultiFactorError)) throw fail("auth/argument-error", "This error does not ask for a second step.");
  return {
    hints: [{ uid: "totp", factorId: "totp", displayName: "Authenticator app", enrollmentTime: "" }],
    session: { accessToken: "" },
    async resolveSignIn(assertion) {
      const r = await idp<Challenge>("RespondToAuthChallenge", { ClientId: CLIENT_ID, ChallengeName: "SOFTWARE_TOKEN_MFA", Session: error._session, ChallengeResponses: { USERNAME: error._username, SOFTWARE_TOKEN_MFA_CODE: assertion.code.trim() } });
      if (!r.AuthenticationResult) throw fail("auth/invalid-verification-code");
      const user = await startSession(r.AuthenticationResult);
      notify(false);
      return { user, providerId: "password", operationType: error._operation };
    },
  };
}

// ── Sign-in by text message: not on AWS yet ──────────────────────────────────
const noPhone = () => fail("auth/operation-not-allowed", "Sign-in by text message is not available right now. Use your email and password.");
export interface ConfirmationResult { verificationId: string; confirm(code: string): Promise<UserCredential> }
export class RecaptchaVerifier { readonly type = "recaptcha"; constructor(_auth?: unknown, _container?: unknown, _params?: unknown) {} clear(): void {} render(): Promise<number> { return Promise.resolve(0); } verify(): Promise<string> { return Promise.resolve(""); } }
export async function signInWithPhoneNumber(_auth: Auth, _phone: string, _verifier?: unknown): Promise<ConfirmationResult> { throw noPhone(); }
export async function linkWithPhoneNumber(_user: User, _phone: string, _verifier?: unknown): Promise<ConfirmationResult> { throw noPhone(); }
