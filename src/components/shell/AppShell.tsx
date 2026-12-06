"use client";

import { Suspense, useEffect, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { AppShell as AstryxAppShell } from "@astryxdesign/core/AppShell";
import { VStack } from "@astryxdesign/core/VStack";
import { auth } from "../../firebase";
import { ADMIN_UID } from "../../lib/constants";
import { trackPageView } from "../../lib/analytics";
import { useAuth } from "../../contexts/AuthContext";
import { liftRestoringCover } from "../../contexts/signedInHint";
import { useSessionGuard } from "../../hooks/useSessionGuard";
import TopBar from "../TopBar";
import Footer from "../Footer";
import SessionEjectedModal from "../SessionEjectedModal";
import { PageFallback } from "../auth/guards";
import { accountGate } from "./AccountGate";

// The assistant loads only for signed-in users who have it switched on.
const ChatAssistant = dynamic(() => import("../ChatAssistant/ChatAssistant"), { ssr: false });

/**
 * Fire a page_view event whenever the route changes. Client-side navigation
 * doesn't trigger these automatically — auto-capture in GA4/PostHog only fires
 * on hard nav. Kept in its own component because useSearchParams needs a
 * Suspense boundary, which must not wrap (and so de-prerender) the pages.
 */
function PageViewTracker() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => {
    trackPageView(pathname + (search ? `?${search}` : ""));
  }, [pathname, search]);
  return null;
}

export default function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, userMeta, preferences, extInstalled } = useAuth();
  const router = useRouter();

  // The session is known: whatever renders now is the right page, so the
  // pre-hydration cover (see signedInHint.ts) must not outlive this point.
  useEffect(() => {
    if (!loading) liftRestoringCover();
  }, [loading]);

  // ── Single-session enforcement ──
  const { ejected, ejectedDeviceInfo, handleEjectedSignOut } = useSessionGuard(user);

  // ── Account status gate (skip for admin) ──
  const gate = user && user.uid !== ADMIN_UID && userMeta ? accountGate(user, userMeta) : null;
  const content = gate ?? children;

  const tracker = (
    <Suspense fallback={null}>
      <PageViewTracker />
    </Suspense>
  );

  // Single-session enforcement modal — shown when ejected by another login.
  const ejectedModal = (
    <SessionEjectedModal
      open={ejected}
      deviceInfo={ejectedDeviceInfo}
      onSignInAgain={() => {
        // Sign out first: /login sends a signed-in user back to `/`.
        handleEjectedSignOut().finally(() => router.push("/login"));
      }}
    />
  );

  return (
    <>
      {tracker}
      {!user ? (
        // Signed out: the page owns the whole viewport (landing, login, signup).
        <VStack minHeight="100dvh">
          <VStack className="flex-1">
            <Suspense fallback={<PageFallback />}>{content}</Suspense>
          </VStack>
        </VStack>
      ) : (
        <AstryxAppShell
          height="auto"
          topNav={<TopBar user={user} userMeta={userMeta} onLogout={() => signOut(auth)} extInstalled={extInstalled} />}
        >
          <VStack className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
            <VStack paddingBlock={6} className="flex-1">
              <Suspense fallback={<PageFallback />}>{content}</Suspense>
            </VStack>
            <Footer />
          </VStack>
          {preferences.aiScoringEnabled && userMeta?.aiAccess !== false && (
            <ChatAssistant user={user} firstName={userMeta?.preferredName || userMeta?.firstName || ""} />
          )}
        </AstryxAppShell>
      )}
      {ejectedModal}
    </>
  );
}
