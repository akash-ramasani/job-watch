"use client";

import { useState, type FormEvent } from "react";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import { ArrowLeft } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Button } from "@astryxdesign/core/Button";
import { Banner } from "@astryxdesign/core/Banner";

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
  const [err, setErr] = useState("");
  const { showToast } = useToast();

  async function onSubmit(e: FormEvent<HTMLElement>) {
    e.preventDefault();
    if (busy) return;
    if (!email.trim()) {
      setErr("Enter your email address.");
      return;
    }
    setErr("");
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      showToast("Reset link sent. Please check your inbox.", "success");
    } catch (err) {
      showToast(errorMessage(err) || "Failed to send reset email.", "error");
    } finally {
      setBusy(false);
    }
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
              <Heading level={1}>Reset password</Heading>
              <Text type="supporting" color="secondary">We&apos;ll send a link to your email.</Text>
            </VStack>

            {err && <Banner status="error" title={err} />}

            <VStack as="form" gap={4} onSubmit={onSubmit}>
              <TextInput
                label="Email address"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                onChange={setEmail}
              />
              <Button type="submit" variant="primary" label="Send link" width="100%" isLoading={busy} />
            </VStack>

            <Button href="/login" variant="ghost" label="Back to sign in" icon={<ArrowLeft size={16} aria-hidden />} width="100%" />
          </VStack>
        </Card>
      </VStack>
    </Center>
  );
}
