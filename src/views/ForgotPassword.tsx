"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { confirmPasswordReset, sendPasswordResetEmail } from "firebase/auth";
import { useRouter } from "next/navigation";
import { ON_AWS } from "../lib/backend";
import { auth } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider"; 
import { TextInput, labelCls } from "../components/kit";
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
  // On AWS the email carries a six-digit code, not a link: the second step takes the code and the new password.
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const router = useRouter();
  const { showToast } = useToast(); 

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      if (ON_AWS && codeSent) {
        await confirmPasswordReset(auth, code.trim(), newPassword);
        showToast("Password changed. Sign in with the new one.", "success");
        router.push("/login");
        return;
      }
      await sendPasswordResetEmail(auth, email.trim());
      if (ON_AWS) setCodeSent(true);
      showToast(ON_AWS ? "We sent a 6-digit code to your email." : "Reset link sent! Please check your inbox.", "success");
    } catch (err) {
      showToast(errorMessage(err) || "Failed to send reset email.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex w-full flex-col justify-center px-4 py-12 lg:w-[45%] lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center gap-2 mb-8">
            <LogoMark size={40} />
            <span className="text-xl font-bold tracking-tight text-gray-900">JobWatch</span>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-gray-900">Reset Password</h2>
          <p className="mt-2 text-sm text-gray-500">{ON_AWS ? (codeSent ? "Enter the code from the email and choose a new password." : "We'll send a 6-digit code to your email.") : "We'll send a link to your email."}</p>

          <form onSubmit={onSubmit} className="mt-10 space-y-6">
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
                disabled={codeSent}
                className="mt-2"
              />
            </div>
            {codeSent && (
              <>
                <div>
                  <label htmlFor="reset-code" className={labelCls}>Code from the email</label>
                  <TextInput id="reset-code" inputMode="numeric" autoComplete="one-time-code" required placeholder="123456" value={code} onChange={(e) => setCode(e.target.value)} className="mt-2" />
                </div>
                <div>
                  <label htmlFor="reset-new-password" className={labelCls}>New password</label>
                  <TextInput id="reset-new-password" type="password" autoComplete="new-password" required minLength={8} placeholder="At least 8 characters, a letter and a digit" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-2" />
                </div>
              </>
            )}

            <button 
              type="submit" 
              disabled={busy} 
              className="btn-primary w-full py-2.5"
            >
              {busy ? (codeSent ? "Saving..." : "Sending...") : ON_AWS ? (codeSent ? "Set new password" : "Send code") : "Send Link"}
            </button>

            <Link 
              href="/login"
              className="block w-full text-center text-sm font-semibold text-neutral-900 mt-4 hover:text-neutral-900"
            >
              &larr; Back to login
            </Link>
          </form>
        </div>
      </div>
    </>
  );
}