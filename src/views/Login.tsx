"use client";

import { useState, useEffect, type FormEvent } from "react";
import { signInWithEmailAndPassword, signInWithPhoneNumber, RecaptchaVerifier, type ConfirmationResult } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import { formatUSPhone } from "../components/PhoneInput";
import { track } from "../lib/analytics";
import { LogoMark } from "@/components/brand/Logo";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Link } from "@astryxdesign/core/Link";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Button } from "@astryxdesign/core/Button";
import { Banner } from "@astryxdesign/core/Banner";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";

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
const OTP_LENGTH = 6;

/** The typed phone number in E.164 form (+1XXXXXXXXXX), or "" when empty: US numbers only. */
function toE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  const local = (digits.startsWith("1") ? digits.slice(1) : digits).slice(0, 10);
  return local.length > 0 ? `+1${local}` : "";
}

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

  async function onSubmit(e: FormEvent<HTMLElement>) {
    e.preventDefault();
    if (busy) return;
    if (!email.trim() || !password) {
      setErr("Enter your email address and password.");
      return;
    }
    setErr("");
    setBusy(true);
    try {
      // Sign in — useSessionGuard (in App.jsx) handles registerSession automatically
      // after the user object becomes available. DO NOT call registerSession here;
      // a duplicate call would race and eject the device we just logged in on.
      await signInWithEmailAndPassword(auth, email.trim(), password);
      track("login_completed", { method: "email" });
      showToast("Logged in successfully.", "success");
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

  async function onSendOTP(e: FormEvent<HTMLElement>) {
    e.preventDefault();
    if (busy) return;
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
      showToast("Code sent by SMS.", "success");
    } catch (error) {
      destroyRecaptcha();
      const msg = errorInfo(error).message || "Failed to send OTP";
      setErr(msg);
      showToast("Failed to send OTP", "error");
    } finally {
      setBusy(false);
    }
  }

  async function onVerifyOTP(e: FormEvent<HTMLElement>) {
    e.preventDefault();
    if (busy) return;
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
      showToast("Logged in successfully.", "success");
    } catch (error) {
      const notLinked = errorInfo(error).message === PHONE_NOT_LINKED;
      setErr(notLinked ? PHONE_NOT_LINKED : "Invalid or expired OTP");
      showToast(notLinked ? PHONE_NOT_LINKED : "Invalid OTP. Please try again.", "error");
    } finally {
      setBusy(false);
    }
  }

  function chooseMethod(value: string) {
    setLoginMethod(value === "phone" ? "phone" : "email");
    setErr("");
  }

  return (
    <Center role="main" axis="both" padding={6} minHeight="100dvh" className="bg-body">
      <VStack gap={6} width="100%" maxWidth={400}>
        <HStack gap={2} align="center" justify="center">
          <LogoMark size={32} />
          <Text weight="semibold" size="lg">JobWatch</Text>
        </HStack>

        <Card padding={6} width="100%">
          <VStack gap={5}>
            <VStack gap={1}>
              <Heading level={1}>Sign in</Heading>
              <Text type="supporting" color="secondary">
                New here? <Link href="/signup">Create account</Link>
              </Text>
            </VStack>

            <SegmentedControl label="Sign-in method" value={loginMethod} onChange={chooseMethod} layout="fill">
              <SegmentedControlItem value="email" label="Email" />
              <SegmentedControlItem value="phone" label="Phone number" />
            </SegmentedControl>

            {err && <Banner status="error" title={err} />}

            {loginMethod === "email" && (
              <VStack as="form" gap={4} onSubmit={onSubmit}>
                <TextInput
                  label="Email address"
                  type="email"
                  autoComplete="username"
                  inputMode="email"
                  value={email}
                  onChange={setEmail}
                />
                <VStack gap={1}>
                  <TextInput
                    label="Password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={setPassword}
                  />
                  <HStack justify="end">
                    <Link href="/forgot-password" type="supporting">Forgot password?</Link>
                  </HStack>
                </VStack>
                <Button type="submit" variant="primary" label="Sign in" width="100%" isLoading={busy} />
              </VStack>
            )}

            {loginMethod === "phone" && !confirmationResult && (
              <VStack as="form" gap={4} onSubmit={onSendOTP}>
                <TextInput
                  label="Phone number"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  htmlName="tel"
                  placeholder="(555) 555-5555"
                  description="US numbers (+1). We'll send you an SMS with a verification code."
                  value={formatUSPhone(phone)}
                  onChange={(v) => setPhone(toE164(v))}
                  isDisabled={busy}
                />
                <Button type="submit" variant="primary" label="Send verification code" width="100%" isLoading={busy} />
              </VStack>
            )}

            {loginMethod === "phone" && confirmationResult && (
              <VStack as="form" gap={4} onSubmit={onVerifyOTP}>
                <TextInput
                  label="Verification code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  description={`Enter the code sent to ${phone}.`}
                  value={otp}
                  onChange={(v) => setOtp(v.replace(/\D/g, "").slice(0, OTP_LENGTH))}
                  isDisabled={busy}
                  controlClassName="tabular-nums"
                />
                <VStack gap={2}>
                  <Button type="submit" variant="primary" label="Verify and sign in" width="100%" isLoading={busy} />
                  <Button variant="ghost" label="Use a different number" width="100%" isDisabled={busy} onClick={() => setConfirmationResult(null)} />
                </VStack>
              </VStack>
            )}
          </VStack>
        </Card>
      </VStack>
      {/* Firebase mounts the invisible reCAPTCHA here (see onSendOTP). */}
      <div id="login-recaptcha-container" />
    </Center>
  );
}
