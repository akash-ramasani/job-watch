"use client";

import { useState, useEffect, type FormEvent } from "react";
import Link from "next/link";
import { signInWithEmailAndPassword, signInWithPhoneNumber, RecaptchaVerifier, type ConfirmationResult } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import OtpInput from "../components/OtpInput";
import PhoneInput from "../components/PhoneInput";
import { track } from "../lib/analytics";

/** The `code` and `message` of a thrown value (Firebase errors carry both). */
function errorInfo(err: unknown): { code: string; message: string } {
  const e = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  return {
    code: typeof e.code === "string" ? e.code : "",
    message: typeof e.message === "string" ? e.message : "",
  };
}

type LoginMethod = "email" | "phone";

/** `window` with the reCAPTCHA verifier this page (and the Profile page) keeps on it. */
type RecaptchaWindow = Window & { recaptchaVerifier?: RecaptchaVerifier | null };

/** Request and response of the `checkPhoneRegistered` callable. */
interface CheckPhoneRequest {
  phone: string;
}
interface CheckPhoneResponse {
  registered?: boolean;
}

const PHONE_NOT_LINKED = "This phone number is not linked to any account.";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const { showToast } = useToast();

  const [loginMethod, setLoginMethod] = useState<LoginMethod>("email");
  
  // Phone Auth State
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      // Sign in — useSessionGuard (in App.jsx) handles registerSession automatically
      // after the user object becomes available. DO NOT call registerSession here;
      // a duplicate call would race and eject the device we just logged in on.
      await signInWithEmailAndPassword(auth, email.trim(), password);
      track("login_completed", { method: "email" });
      showToast("Logged in successfully!", "success");
    } catch (e2) {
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
      showToast("Logged in successfully!", "success");
    } catch (error) {
      const notLinked = errorInfo(error).message === PHONE_NOT_LINKED;
      setErr(notLinked ? PHONE_NOT_LINKED : "Invalid or expired OTP");
      showToast(notLinked ? PHONE_NOT_LINKED : "Invalid OTP. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-screen w-full">
      <div className="flex w-full flex-col justify-center px-4 py-12 sm:px-6 lg:w-[45%] lg:flex-none lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center gap-2 mb-8">
            <div className="h-8 w-8 rounded-lg bg-indigo-600 flex items-center justify-center">
              <span className="text-white font-bold text-lg">J</span>
            </div>
            <span className="text-xl font-bold tracking-tight text-gray-900">JobWatch</span>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-gray-900">Sign in</h2>
          <p className="mt-2 text-sm text-gray-500">
            New here? <Link href="/signup" className="font-semibold text-indigo-600 hover:text-indigo-500">Create account</Link>
          </p>

          <div className="mt-8 flex rounded-lg p-1 bg-gray-100/80">
            <button type="button" onClick={() => { setLoginMethod("email"); setErr(""); }} className={`flex-1 rounded-md py-2 text-sm font-semibold transition-all ${loginMethod === "email" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-900"}`}>Email</button>
            <button type="button" onClick={() => { setLoginMethod("phone"); setErr(""); }} className={`flex-1 rounded-md py-2 text-sm font-semibold transition-all ${loginMethod === "phone" ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-900"}`}>Phone Number</button>
          </div>

          {loginMethod === "email" && (
            <form onSubmit={onSubmit} className="mt-8 space-y-6">
              <div>
                <label className="block text-sm font-medium text-gray-900">Email address</label>
                <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className="input-standard mt-2" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-900">Password</label>
                <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="input-standard mt-2" />
              </div>
              <div className="flex items-center justify-between">
                <div className="flex gap-2">
                  <input id="remember" type="checkbox" className="size-4 rounded border-gray-300 text-indigo-600" />
                  <label htmlFor="remember" className="text-sm text-gray-900">Remember me</label>
                </div>
                <Link href="/forgot-password" className="text-sm font-semibold text-indigo-600">Forgot password?</Link>
              </div>
              {err && <div className="text-red-500 text-sm">{err}</div>}
              <button type="submit" disabled={busy} className="btn-primary py-2.5">{busy ? "Signing in..." : "Sign in"}</button>
            </form>
          )}

          {loginMethod === "phone" && (
            <div className="mt-8 space-y-6">
              {!confirmationResult ? (
                <form onSubmit={onSendOTP} className="space-y-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-900 mb-2">Phone number</label>
                    <PhoneInput value={phone} onChange={setPhone} disabled={busy} />
                    <p className="mt-2 text-xs text-gray-500">Must include country code. We&apos;ll send you an SMS with a verification code.</p>
                  </div>
                  {err && <div className="text-red-500 text-sm">{err}</div>}
                  <button type="submit" disabled={busy} className="btn-primary py-2.5">{busy ? "Sending Code..." : "Send Verification Code"}</button>

                </form>
              ) : (
                <form onSubmit={onVerifyOTP} className="space-y-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-900 mb-4 text-center">Verification Code</label>
                    <OtpInput value={otp} onChange={setOtp} disabled={busy} />
                    <p className="mt-4 text-xs text-gray-500 text-center">Enter the code sent to {phone}.</p>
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
      <div className="relative hidden w-0 flex-1 lg:block">
        <img className="absolute inset-0 size-full object-cover" src="https://images.unsplash.com/photo-1496917756835-20cb06e75b4e?auto=format&fit=crop&w=1908&q=80" alt="Workspace" />
        <div className="absolute inset-y-0 left-0 w-32 bg-gradient-to-r from-white to-transparent" />
      </div>
      <div id="login-recaptcha-container"></div>
    </div>
  );
}
