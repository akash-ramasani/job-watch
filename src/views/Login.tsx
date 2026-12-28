"use client";

import { useState, useEffect, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { signInWithEmailAndPassword, signInWithPhoneNumber, RecaptchaVerifier, setPersistence, browserLocalPersistence, browserSessionPersistence, type ConfirmationResult } from "firebase/auth";
import { PHONE_SIGN_IN } from "../lib/backend";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import { Checkbox, PhoneInput, SegmentedControl, TextInput, VerificationCodeInput, hintCls, labelCls } from "../components/kit";
import { track } from "../lib/analytics";
import { LogoMark } from "../components/brand/Logo";
import { authErrorText, mfaResolver, resolveWithTotp } from "../lib/mfa";
import type { MultiFactorResolver } from "firebase/auth";

/** The `code` and `message` of a thrown value (Firebase errors carry both). */
function errorInfo(err: unknown): { code: string; message: string } {
  const e = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  return {
    code: typeof e.code === "string" ? e.code : "",
    message: typeof e.message === "string" ? e.message : "",
  };
}

type LoginMethod = "email" | "phone";

/** `window` with the reCAPTCHA verifier this page (and the Settings page) keeps on it. */
type RecaptchaWindow = Window & { recaptchaVerifier?: RecaptchaVerifier | null };

/** Request and response of the `checkPhoneRegistered` callable. */
interface CheckPhoneRequest {
  phone: string;
}
interface CheckPhoneResponse {
  registered?: boolean;
}

const PHONE_NOT_LINKED = "This phone number is not linked to any account.";

/** localStorage: how this browser signed in last ("email" or "phone"), for the "Last used" tag. */
const LAST_METHOD_KEY = "jw_last_login_method";
const readLastMethod = (): LoginMethod | null => {
  try { const v = localStorage.getItem(LAST_METHOD_KEY); return v === "email" || v === "phone" ? v : null; } catch { return null; }
};
const noopSubscribe = () => () => {};
const saveLastMethod = (m: LoginMethod) => { try { localStorage.setItem(LAST_METHOD_KEY, m); } catch { /* private mode */ } };

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const { showToast } = useToast();

  // The method used last time: tagged, and opened first (null on the server and while hydrating).
  const lastMethod = useSyncExternalStore(noopSubscribe, readLastMethod, () => null);
  const [picked, setLoginMethod] = useState<LoginMethod | null>(null);
  // On AWS there is no sign-in by text message yet (lib/backend.ts): email only, and the switch is not shown.
  const loginMethod: LoginMethod = PHONE_SIGN_IN ? (picked ?? lastMethod ?? "email") : "email";
  // Remember me (on unless unticked): stay signed in after the browser closes; off, only for this tab's session.
  const [remember, setRemember] = useState(true);
  const persist = () => setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  
  // Phone Auth State
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  // Two-factor: a sign-in of an account with an authenticator app stops here until the app's code is given.
  const [mfa, setMfa] = useState<{ resolver: MultiFactorResolver; method: LoginMethod } | null>(null);
  const [mfaCode, setMfaCode] = useState("");

  async function onMfa(e?: FormEvent<HTMLFormElement>, typed?: string) {
    e?.preventDefault();
    if (!mfa) return;
    setErr("");
    setBusy(true);
    try {
      const cred = await resolveWithTotp(mfa.resolver, typed ?? mfaCode);
      if (mfa.method === "phone" && !cred.user.email) throw new Error(PHONE_NOT_LINKED);
      destroyRecaptcha();
      saveLastMethod(mfa.method);
      track("login_completed", { method: mfa.method, twoFactor: true });
      showToast("Logged in successfully!", "success");
      setMfa(null);
    } catch (e2) {
      setErr(authErrorText(e2, "That code is not right."));
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      // Sign in — useSessionGuard (in components/shell/AppShell.tsx) handles registerSession automatically
      // after the user object becomes available. DO NOT call registerSession here;
      // a duplicate call would race and eject the device we just logged in on.
      await persist();
      await signInWithEmailAndPassword(auth, email.trim(), password);
      saveLastMethod("email");
      track("login_completed", { method: "email" });
      showToast("Logged in successfully!", "success");
    } catch (e2) {
      const resolver = mfaResolver(auth, e2);
      if (resolver) { setMfa({ resolver, method: "email" }); setMfaCode(""); return; }
      const { code, message } = errorInfo(e2);
      track("login_failed", { method: "email", reason: code || "unknown" });
      setErr(message || "Login failed");
      showToast("Login failed. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  function destroyRecaptcha() {
    try {
      const w = window as RecaptchaWindow;
      if (w.recaptchaVerifier) {
        w.recaptchaVerifier.clear();
        w.recaptchaVerifier = null;
      }
    } catch {}
    // Also remove any leftover reCAPTCHA iframes injected into body
    document.querySelectorAll("iframe[src*='recaptcha']").forEach(el => el.closest("div[style]")?.remove());
  }

  useEffect(() => {
    return () => destroyRecaptcha();
  }, []);

  async function onSendOTP(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    setBusy(true);

    // Always start with a clean slate
    destroyRecaptcha();

    try {
      // Only registered numbers get an OTP: an unknown number must not create an account.
      const { data } = await httpsCallable<CheckPhoneRequest, CheckPhoneResponse | null>(functions, "checkPhoneRegistered")({ phone });
      if (!data?.registered) {
        track("login_failed", { method: "phone", reason: "phone_not_registered" });
        const msg = PHONE_NOT_LINKED;
        setErr(msg);
        showToast(msg, "error");
        return;
      }
      const verifier = new RecaptchaVerifier(auth, "login-recaptcha-container", {
        size: "invisible",
        callback: () => {},
      });
      (window as RecaptchaWindow).recaptchaVerifier = verifier;

      await persist();
      const confirmation = await signInWithPhoneNumber(auth, phone, verifier);
      setConfirmationResult(confirmation);
      showToast("OTP sent via SMS!", "success");
    } catch (error) {
      destroyRecaptcha();
      const msg = errorInfo(error).message || "Failed to send OTP";
      setErr(msg);
      showToast("Failed to send OTP", "error");
    } finally {
      setBusy(false);
    }
  }

  async function onVerifyOTP(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      // No code was requested: handled below like a wrong code.
      if (!confirmationResult) throw new Error("No verification code was requested.");
      const cred = await confirmationResult.confirm(otp);
      
      if (!cred.user.email) {
        await cred.user.delete();
        throw new Error(PHONE_NOT_LINKED);
      }
      
      destroyRecaptcha();
      saveLastMethod("phone");
      showToast("Logged in successfully!", "success");
    } catch (error) {
      const resolver = mfaResolver(auth, error);
      if (resolver) { setMfa({ resolver, method: "phone" }); setMfaCode(""); return; }
      const notLinked = errorInfo(error).message === PHONE_NOT_LINKED;
      setErr(notLinked ? PHONE_NOT_LINKED : "Invalid or expired OTP");
      showToast(notLinked ? PHONE_NOT_LINKED : "Invalid OTP. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex w-full flex-col justify-center px-4 py-12 sm:px-6 lg:w-[45%] lg:flex-none lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center gap-2 mb-8">
            <LogoMark size={40} />
            <span className="text-xl font-bold tracking-tight text-gray-900">JobWatch</span>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-gray-900">Sign in</h2>
          <p className="mt-2 text-sm text-gray-500">
            New here? <Link href="/signup" className="font-semibold text-neutral-900 hover:text-neutral-900">Create account</Link>
          </p>

          {!PHONE_SIGN_IN && <div className="mt-8" />}
          {PHONE_SIGN_IN && <SegmentedControl
            label="Sign in with"
            fullWidth
            scrollable={false}
            className="mt-8"
            value={loginMethod}
            onChange={(m) => { setLoginMethod(m); setErr(""); }}
            options={(["email", "phone"] as const).map((m) => ({
              value: m,
              label: (
                <>
                  {m === "email" ? "Email" : "Phone Number"}
                  {lastMethod === m && (
                    <span className="pointer-events-none absolute -top-2.5 right-2 rounded-full bg-spring px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-white">Last used</span>
                  )}
                </>
              ),
            }))}
          />}

          {/* Both methods in one box as tall as the email form, so switching tabs never moves the page: the column is
              centred, and the shorter phone form pulled everything down by half the difference (52px). */}
          <div className="mt-8 min-h-[18.5rem]">
          {mfa && (
            <form onSubmit={onMfa} className="space-y-6">
              <div>
                <label htmlFor="login-mfa" className={`${labelCls} text-center`}>Authenticator code</label>
                <VerificationCodeInput id="login-mfa" value={mfaCode} onChange={(v) => { setMfaCode(v); if (v.length === 6 && !busy) onMfa(undefined, v); }} disabled={busy} autoFocus className="mx-auto mt-3" />
                <p className={`${hintCls} mt-3 text-center`}>Two-factor authentication is on. Enter the 6-digit code from your authenticator app.</p>
              </div>
              {err && <div className="text-red-500 text-sm">{err}</div>}
              <button type="submit" disabled={busy || mfaCode.length !== 6} className="btn-primary py-2.5">{busy ? "Verifying..." : "Verify & Sign In"}</button>
              <button type="button" disabled={busy} onClick={() => { setMfa(null); setErr(""); }} className="w-full text-sm font-semibold text-gray-500 hover:text-gray-700 py-2">Back</button>
            </form>
          )}
          {!mfa && loginMethod === "email" && (
            <form onSubmit={onSubmit} className="space-y-6">
              <div>
                <label htmlFor="login-email" className={labelCls}>Email address</label>
                <TextInput id="login-email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className="mt-2" />
              </div>
              <div>
                <label htmlFor="login-password" className={labelCls}>Password</label>
                <TextInput id="login-password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="mt-2" />
              </div>
              <div className="flex items-center justify-between">
                <Checkbox id="remember" label="Remember me" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <Link href="/forgot-password" className="text-sm font-semibold text-neutral-900">Forgot password?</Link>
              </div>
              {err && <div className="text-red-500 text-sm">{err}</div>}
              <button type="submit" disabled={busy} className="btn-primary py-2.5">{busy ? "Signing in..." : "Sign in"}</button>
            </form>
          )}

          {!mfa && loginMethod === "phone" && (
            <div className="space-y-6">
              {!confirmationResult ? (
                <form onSubmit={onSendOTP} className="space-y-6">
                  <div>
                    <label htmlFor="login-phone" className={labelCls}>Phone number</label>
                    <PhoneInput id="login-phone" value={phone} onChange={setPhone} disabled={busy} className="mt-2" />
                    <p className={hintCls}>Must include country code. We&apos;ll send you an SMS with a verification code.</p>
                  </div>
                  {err && <div className="text-red-500 text-sm">{err}</div>}
                  <button type="submit" disabled={busy} className="btn-primary py-2.5">{busy ? "Sending Code..." : "Send Verification Code"}</button>

                </form>
              ) : (
                <form onSubmit={onVerifyOTP} className="space-y-6">
                  <div>
                    <label htmlFor="login-otp" className={`${labelCls} text-center`}>Verification code</label>
                    <VerificationCodeInput id="login-otp" value={otp} onChange={setOtp} disabled={busy} className="mx-auto mt-3" />
                    <p className={`${hintCls} mt-3 text-center`}>Enter the code sent to {phone}.</p>
                  </div>
                  {err && <div className="text-red-500 text-sm">{err}</div>}
                  <button type="submit" disabled={busy} className="btn-primary py-2.5">{busy ? "Verifying..." : "Verify & Sign In"}</button>
                  <button type="button" disabled={busy} onClick={() => setConfirmationResult(null)} className="w-full text-sm font-semibold text-gray-500 hover:text-gray-700 py-2">Use a different number</button>
                </form>
              )}
            </div>
          )}
          </div>
        </div>
      </div>
      <div id="login-recaptcha-container"></div>
    </>
  );
}
