"use client";

import { useState, type FormEvent } from "react";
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

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  // On AWS the email carries a six-digit code, not a link, and the page has three steps: the address, the code
  // (checked before anything else is asked), then the new password. On Firebase it is the one step it always was.
  const [step, setStep] = useState<"email" | "code" | "password">("email");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [again, setAgain] = useState("");
  const router = useRouter();
  const { showToast } = useToast();

  async function sendCode() {
    await sendPasswordResetEmail(auth, email.trim());
    if (ON_AWS) { setCode(""); setStep("code"); }
    showToast(ON_AWS ? "We sent a 6-digit code to your email." : "Reset link sent! Please check your inbox.", "success");
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      if (step === "email") {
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
    : step === "email" ? "We'll send a 6-digit code to your email."
    : step === "code" ? `Enter the code we sent to ${email.trim()}.`
    : "The code is right. Choose a new password.";
  const button = !ON_AWS
    ? (busy ? "Sending..." : "Send Link")
    : step === "email" ? (busy ? "Sending..." : "Send code")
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