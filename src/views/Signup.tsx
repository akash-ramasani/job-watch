"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createUserWithEmailAndPassword } from "firebase/auth";
import { auth, db } from "../firebase";
import { doc, setDoc, getDoc, serverTimestamp } from "firebase/firestore";
import { useToast } from "../components/Toast/ToastProvider";
import { generateAndUploadAvatar } from "../utils/avatar";
import { track } from "../lib/analytics";
import type { AccountStatus, FirestoreDate } from "../types";
import type { InviteDoc } from "../types/landing";
import { LogoMark } from "@/components/brand/Logo";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Grid } from "@astryxdesign/core/Grid";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Link } from "@astryxdesign/core/Link";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Button } from "@astryxdesign/core/Button";
import { Banner } from "@astryxdesign/core/Banner";

const MIN_PASSWORD_LENGTH = 6;

/** The `code` and `message` of a thrown value (Firebase errors carry both). */
function errorInfo(err: unknown): { code: string; message: string } {
  const e = (typeof err === "object" && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  return {
    code: typeof e.code === "string" ? e.code : "",
    message: typeof e.message === "string" ? e.message : "",
  };
}

/** An invite's expiry as a Date (documents hold a Timestamp, older ones a string or millis). */
function toDate(value: FirestoreDate): Date {
  if (value instanceof Date) return value;
  if (typeof value === "object" && typeof value.toDate === "function") return value.toDate();
  return new Date(value as string | number);
}

export default function Signup() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [busy, setBusy] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [prefilledInvite, setPrefilledInvite] = useState("");
  const [err, setErr] = useState("");

  const { showToast } = useToast();

  // An invite link (?invite=CODE) fills the field once, after load. Read from
  // the address bar in an effect, not with useSearchParams, so the server can
  // send the whole form as HTML (this page is public and indexed).
  useEffect(() => {
    const code = (new URLSearchParams(window.location.search).get("invite") || "").trim().toUpperCase();
    if (!code) return;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time prefill from the URL after hydration */
    setInviteCode(code);
    setPrefilledInvite(code);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  async function onSubmit(e: FormEvent<HTMLElement>) {
    e.preventDefault();
    if (busy) return;
    // Every field is required; the password needs at least 6 characters.
    if (!firstName.trim() || !lastName.trim() || !email.trim() || !password || !inviteCode.trim()) {
      setErr("Fill in every field.");
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErr(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    setErr("");
    setBusy(true);
    try {
      // Validate invite code BEFORE creating auth user
      const inviteRef = doc(db, "invites", inviteCode.trim().toUpperCase());
      const inviteSnap = await getDoc(inviteRef);

      if (!inviteSnap.exists()) {
        throw new Error("Invalid invite code.");
      }

      const inviteData = inviteSnap.data() as InviteDoc;

      if (inviteData.used) {
        throw new Error("This invite link has already been used.");
      }

      // Check 24-hour expiry
      if (inviteData.expiresAt) {
        const expiresAt = toDate(inviteData.expiresAt);
        if (new Date() > expiresAt) {
          throw new Error("This invite link has expired.");
        }
      }

      // Legacy invites may still carry an email binding — honor it if present.
      if (inviteData.email && inviteData.email.toLowerCase() !== email.trim().toLowerCase()) {
        throw new Error("This invite code is linked to a different email address.");
      }

      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);

      // Mark invite as used
      await setDoc(inviteRef, {
        used: true,
        usedBy: cred.user.uid,
        usedAt: serverTimestamp()
      }, { merge: true });

      // Determine account status based on invite type
      const accountType = inviteData.accountType || "trial";
      const trialDays = inviteData.trialDays || 0;
      const trialEndsAt = trialDays > 0
        ? new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
        : null;

      // trial → trial status; paid → active status (both are active right away)
      const accountStatus: AccountStatus = accountType === "paid" ? "active" : "trial";

      await setDoc(doc(db, "users", cred.user.uid), {
        email: cred.user.email,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        fullName: `${firstName.trim()} ${lastName.trim()}`,
        createdAt: serverTimestamp(),
        lastFetchAt: null,
        aiAccess: false,     // AI always off until admin enables it
        inviteCode: inviteRef.id, // the database rules allow creating this record only with an invite this account used
        accountStatus,
        accountType,
        trialDays,
        trialEndsAt,
      }, { merge: true });

      // Generate + upload avatar to Storage (best-effort, non-blocking for UX).
      try {
        await generateAndUploadAvatar(cred.user.uid);
      } catch (avatarErr) {
        console.warn("[signup] avatar generation failed:", (avatarErr as { message?: unknown } | null | undefined)?.message);
      }

      showToast("Account created successfully.", "success");
      track("signup_completed", {
        account_type: accountType,
        trial_days: trialDays,
        had_invite_code: !!inviteCode,
      });
      track("invite_redeemed", {
        account_type: accountType,
        trial_days: trialDays,
      });
    } catch (e2) {
      // Map Firestore permission-denied (rule rejected the read or the
      // mark-as-used update) to a user-facing message rather than the raw
      // Firebase error string.
      const info = errorInfo(e2);
      const code = info.code;
      let errorMessage = info.message || "Signup failed";
      if (code === "permission-denied" || /insufficient permissions/i.test(errorMessage)) {
        errorMessage = "This invite code is invalid, expired, or already used.";
      }
      track("signup_failed", { reason: code || "unknown" });
      setErr(errorMessage);
      showToast(errorMessage, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Center role="main" axis="both" padding={6} minHeight="100dvh" className="bg-body">
      <VStack gap={6} width="100%" maxWidth={440}>
        <HStack gap={2} align="center" justify="center">
          <LogoMark size={32} />
          <Text weight="semibold" size="lg">JobWatch</Text>
        </HStack>

        <Card padding={6} width="100%">
          <VStack gap={5}>
            <VStack gap={1}>
              <Heading level={1}>Create account</Heading>
              <Text type="supporting" color="secondary">
                Already have an account? <Link href="/login">Sign in instead</Link>
              </Text>
            </VStack>

            {err && <Banner status="error" title={err} />}

            <VStack as="form" gap={4} onSubmit={onSubmit}>
              <Grid columns={{ minWidth: 140, max: 2, repeat: "fit" }} gap={4}>
                <TextInput label="First name" autoComplete="given-name" value={firstName} onChange={setFirstName} />
                <TextInput label="Last name" autoComplete="family-name" value={lastName} onChange={setLastName} />
              </Grid>
              <TextInput label="Email address" type="email" autoComplete="username" inputMode="email" value={email} onChange={setEmail} />
              <TextInput
                label="Password"
                type="password"
                autoComplete="new-password"
                description={`At least ${MIN_PASSWORD_LENGTH} characters.`}
                value={password}
                onChange={setPassword}
              />
              <TextInput
                label="Invite code"
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="Enter your unique invite code"
                isReadOnly={!!prefilledInvite}
                status={prefilledInvite ? { type: "success", message: "Invite link detected. Code applied automatically." } : undefined}
                value={inviteCode}
                onChange={setInviteCode}
              />
              <Button type="submit" variant="primary" label="Create account" width="100%" isLoading={busy} />
            </VStack>
          </VStack>
        </Card>
      </VStack>
    </Center>
  );
}
