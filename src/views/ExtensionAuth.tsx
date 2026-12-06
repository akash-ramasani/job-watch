"use client";

/**
 * ExtensionAuth.tsx
 *
 * Handles the enterprise extension authentication flow.
 *
 * How it works:
 *  1. Extension opens this page via chrome.identity.launchWebAuthFlow.
 *  2. If the user is already logged in on the web app, this page automatically:
 *     a. Calls createExtensionCode Cloud Function to get a one-time code.
 *     b. Redirects to https://<ext-id>.chromiumapp.org/callback?code=<code>
 *  3. If not logged in, shows a sign-in prompt.
 *  4. chrome.identity intercepts the chromiumapp.org redirect — the popup closes
 *     and the extension background script receives the final redirect URL.
 */

import { useEffect, useState } from "react";
import { auth } from "../firebase";
import { onAuthStateChanged } from "firebase/auth";
import { LogoMark } from "@/components/brand/Logo";
import { Center } from "@astryxdesign/core/Center";
import { VStack } from "@astryxdesign/core/VStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Banner } from "@astryxdesign/core/Banner";
import { Spinner } from "@astryxdesign/core/Spinner";
import type { CreateExtensionCodeResponse, ExtensionAuthStatus } from "../types/landing";

const FUNCTIONS_BASE = "https://us-central1-greenhouse-jobs-scrapper.cloudfunctions.net";

export default function ExtensionAuth() {
  const [status, setStatus] = useState<ExtensionAuthStatus>("checking"); // checking | authorizing | done | no-session | error
  const [errorMsg, setErrorMsg] = useState("");

  // Get the redirect URI from the query string (sent by chrome.identity)
  const params = new URLSearchParams(window.location.search);
  const redirectUri = params.get("redirect_uri") || "";

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setStatus("no-session");
        return;
      }

      // User is already logged in — mint a one-time code and redirect
      setStatus("authorizing");
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(`${FUNCTIONS_BASE}/createExtensionCode`, {
          method: "POST",
          headers: {
          "X-Session-Token": localStorage.getItem("jw_session_token") || "",
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
        });
        const data = (await res.json()) as CreateExtensionCodeResponse;
        if (!data.ok) throw new Error(data.error || "Failed to create code.");

        // Build the callback URL for the extension
        // redirectUri is: https://<ext-id>.chromiumapp.org/callback
        const callbackUrl = `${redirectUri}?code=${data.code}`;
        setStatus("done");

        // Small visual delay so user sees the "Authorizing…" state
        setTimeout(() => {
          window.location.href = callbackUrl;
        }, 400);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String((err as { message?: unknown } | null)?.message ?? ""));
        setStatus("error");
      }
    });
    return () => unsub();
  }, [redirectUri]);

  return (
    <Center axis="both" padding={6} minHeight="100dvh" className="bg-body">
      <VStack gap={6} width="100%" maxWidth={400} hAlign="center">
        <VStack gap={3} hAlign="center">
          <LogoMark size={40} />
          <VStack gap={1} hAlign="center">
            <Heading level={1} justify="center">JobWatch extension</Heading>
            <Text type="supporting" color="secondary" justify="center">
              Connecting your account to the browser extension.
            </Text>
          </VStack>
        </VStack>

        <VStack gap={4} width="100%" hAlign="center" aria-live="polite">
          {status === "checking" && <Spinner size="lg" label="Checking session…" />}

          {status === "authorizing" && (
            <VStack gap={2} hAlign="center">
              <Spinner size="lg" label="Authorizing extension…" />
              <Text type="supporting" color="secondary">You&apos;ll be redirected in a moment.</Text>
            </VStack>
          )}

          {status === "done" && (
            <VStack gap={2} width="100%">
              <Banner status="success" title="Authorized. Redirecting…" />
            </VStack>
          )}

          {status === "no-session" && (
            <VStack gap={4} width="100%">
              <Banner
                status="warning"
                title="Not signed in"
                description="Sign in to JobWatch first, then click the extension again."
              />
              <Button href="/login" variant="primary" label="Sign in to JobWatch" width="100%" />
            </VStack>
          )}

          {status === "error" && (
            <VStack gap={4} width="100%">
              <Banner status="error" title="Authorization failed" description={errorMsg || undefined} />
              <Button variant="secondary" label="Try again" width="100%" onClick={() => window.location.reload()} />
            </VStack>
          )}
        </VStack>
      </VStack>
    </Center>
  );
}
