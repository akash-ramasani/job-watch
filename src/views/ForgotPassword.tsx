"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { confirmPasswordReset, sendPasswordResetEmail, verifyPasswordResetCode } from "firebase/auth";
import { useRouter } from "next/navigation";
import { ON_AWS } from "../lib/backend";
import { auth } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider"; 
import { TextInput, VerificationCodeInput, hintCls, labelCls } from "../components/kit";
import { LogoMark } from "../components/brand/Logo";

/** The message of a thrown value, or "" when it has none. */
function errorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err) {
    const { message } = err as { message?: unknown };
    return typeof message === "string" ? message : "";
  }
  return "";
}

const RESET_EMAIL_KEY = "jw_reset_email"; // the same key src/aws/auth.ts reads

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  // On AWS the email carries a six-digit code, not a link, and the page has three steps: the address, the code
  // (checked before anything else is asked), then the new password. On Firebase it is the one step it always was.
  const [step, setStep] = useState<"email" | "code" | "password">("email");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [again, setAgain] = useState("");
  // The code came with the page's address (the email's "Copy code" button): it is filled in and can be copied.
  const [fromLink, setFromLink] = useState(false);
  const [copied, setCopied] = useState(false);
  const router = useRouter();
  const { showToast } = useToast();

  const remember = (address: string) => { try { localStorage.setItem(RESET_EMAIL_KEY, JSON.stringify({ email: address.trim().toLowerCase(), at: Date.now() })); } catch { /* private mode */ } };
  async function copyCode(value = code) {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 2000); return true; } catch { return false; }
  }

  // Opened from the email: .../forgot-password#code=123456. The code is taken from the address (and removed from
  // it), copied where the browser allows that without a click, and filled in. If this browser asked for the
  // code, it knows whose it is and goes straight to checking it; otherwise the address is asked for first.
  useEffect(() => {
    if (!ON_AWS) return;
    const m = /(?:^#|&)code=(\d{6})\b/.exec(window.location.hash);
    if (!m) return;
    window.history.replaceState(null, "", window.location.pathname);
    let known = "";
    try { const v = JSON.parse(localStorage.getItem(RESET_EMAIL_KEY) || "null"); if (v?.email && Date.now() - Number(v.at || 0) < 3600000) known = String(v.email); } catch { /* none */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address the page was opened with
    setCode(m[1]); setFromLink(true);
    if (known) { setEmail(known); setStep("code"); }
    void copyCode(m[1]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function sendCode() {
    await sendPasswordResetEmail(auth, email.trim());
    remember(email);
    if (ON_AWS) { setCode(""); setStep("code"); }
    showToast(ON_AWS ? "We sent a 6-digit code to your email." : "Reset link sent! Please check your inbox.", "success");
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      if (step === "email" && fromLink && code.length === 6) {
        remember(email); // a code is already in hand: no new one is asked for (that would cancel this one)
        setStep("code");
      } else if (step === "email") {
        await sendCode();
      } else if (step === "code") {
        if (code.trim().length !== 6) throw new Error("Enter the 6-digit code from the email.");
        await verifyPasswordResetCode(auth, code.trim()); // throws when the code is wrong or has expired
        setStep("password");
      } else {
        if (newPassword !== again) throw new Error("The two passwords are not the same.");
        await confirmPasswordReset(auth, code.trim(), newPassword);
        showToast("Password changed. Sign in with the new one.", "success");
        router.push("/login");
      }
    } catch (err) {
      showToast(errorMessage(err) || (step === "email" ? "Failed to send reset email." : "That did not work. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    try { await sendCode(); } catch (err) { showToast(errorMessage(err) || "Could not send a new code.", "error"); } finally { setBusy(false); }
  }

  const intro = !ON_AWS
    ? "We'll send a link to your email."
    : step === "email" ? (fromLink ? "Your code is ready. Enter the email address it was sent to." : "We'll send a 6-digit code to your email.")
    : step === "code" ? `Enter the code we sent to ${email.trim()}.`
    : "The code is right. Choose a new password.";
  const button = !ON_AWS
    ? (busy ? "Sending..." : "Send Link")
    : step === "email" ? (fromLink ? "Continue" : busy ? "Sending..." : "Send code")
    : step === "code" ? (busy ? "Checking..." : "Verify code")
    : (busy ? "Saving..." : "Set new password");

  return (
    <>
      <div className="flex w-full flex-col justify-center px-4 py-12 lg:w-[45%] lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center gap-2 mb-8">
            <LogoMark size={40} />
            <span className="text-xl font-bold tracking-tight text-gray-900">JobWatch</span>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-gray-900">Reset Password</h2>
          <p className="mt-2 text-sm text-gray-500">{intro}</p>
          {ON_AWS && <p className="mt-6 font-mono text-xs uppercase tracking-widest text-gray-500">Step {step === "email" ? 1 : step === "code" ? 2 : 3} of 3</p>}

          <form onSubmit={onSubmit} className={ON_AWS ? "mt-4 space-y-6" : "mt-10 space-y-6"}>
            {step === "email" && (
              <div>
                <label htmlFor="reset-email" className={labelCls}>Email address</label>
                <TextInput
                  id="reset-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="email@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-2"
                />
              </div>
            )}

            {step === "code" && (
              <div>
                <label htmlFor="reset-code" className={labelCls}>Code from the email</label>
                <VerificationCodeInput id="reset-code" value={code} onChange={setCode} disabled={busy} autoFocus className="mt-2" />
                {fromLink && code.length === 6 && (
                  <button type="button" onClick={() => copyCode()} className="mt-3 inline-flex items-center gap-2 rounded-full border border-gray-900/15 px-4 py-1.5 text-sm font-medium text-gray-900 transition-colors duration-120 ease-out hover:border-gray-900/40" aria-live="polite">
                    {copied ? "Copied" : "Copy code"}
                  </button>
                )}
                <p className={`${hintCls} mt-3`}>
                  No email? Check spam, or{" "}
                  <button type="button" onClick={resend} disabled={busy} className="font-medium text-gray-900 underline underline-offset-2 disabled:opacity-50">send a new code</button>.
                </p>
              </div>
            )}

            {step === "password" && (
              <>
                <div>
                  <label htmlFor="reset-new-password" className={labelCls}>New password</label>
                  <TextInput id="reset-new-password" type="password" autoComplete="new-password" required minLength={8} autoFocus value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-2" />
                  <p className={`${hintCls} mt-2`}>At least 8 characters, with a lower-case letter and a digit.</p>
                </div>
                <div>
                  <label htmlFor="reset-new-password-again" className={labelCls}>New password again</label>
                  <TextInput id="reset-new-password-again" type="password" autoComplete="new-password" required minLength={8} value={again} onChange={(e) => setAgain(e.target.value)} className="mt-2" />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={busy || (step === "code" && code.trim().length !== 6)}
              className="btn-primary w-full py-2.5"
            >
              {button}
            </button>

            {step === "email" ? (
              <Link
                href="/login"
                className="block w-full text-center text-sm font-semibold text-neutral-900 mt-4 hover:text-neutral-900"
              >
                &larr; Back to login
              </Link>
            ) : (
              <button type="button" disabled={busy} onClick={() => setStep(step === "password" ? "code" : "email")} className="block w-full text-center text-sm font-semibold text-neutral-900 mt-4 disabled:opacity-50">
                &larr; Back
              </button>
            )}
          </form>
        </div>
      </div>
    </>
  );
}