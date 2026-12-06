"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider"; 
import { TextInput, labelCls } from "../components/kit";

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
  const { showToast } = useToast(); 

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      showToast("Reset link sent! Please check your inbox.", "success");
    } catch (err) {
      showToast(errorMessage(err) || "Failed to send reset email.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-screen w-full">
      <div className="flex w-full flex-col justify-center px-4 py-12 lg:w-[45%] lg:px-20 xl:px-24">
        <div className="mx-auto w-full max-w-sm">
          <div className="flex items-center gap-2 mb-8">
            <div className="h-8 w-8 rounded-lg bg-indigo-600 flex items-center justify-center">
              <span className="text-white font-bold text-lg">J</span>
            </div>
            <span className="text-xl font-bold tracking-tight text-gray-900">JobWatch</span>
          </div>
          <h2 className="text-3xl font-bold tracking-tight text-gray-900">Reset Password</h2>
          <p className="mt-2 text-sm text-gray-500">We&apos;ll send a link to your email.</p>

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
                className="mt-2"
              />
            </div>

            <button 
              type="submit" 
              disabled={busy} 
              className="btn-primary w-full py-2.5"
            >
              {busy ? "Sending..." : "Send Link"}
            </button>

            <Link 
              href="/login"
              className="block w-full text-center text-sm font-semibold text-indigo-600 mt-4 hover:text-indigo-500"
            >
              &larr; Back to login
            </Link>
          </form>
        </div>
      </div>
      <div className="relative hidden w-0 flex-1 lg:block">
        <img 
          className="absolute inset-0 size-full object-cover" 
          src="https://images.unsplash.com/photo-1496917756835-20cb06e75b4e?auto=format&fit=crop&w=1908&q=80" 
          alt="Workspace" 
        />
        <div className="absolute inset-y-0 left-0 w-32 bg-gradient-to-r from-white to-transparent" />
      </div>
    </div>
  );
}