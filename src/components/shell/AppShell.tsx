"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ADMIN_UID } from "../../lib/constants";
import { trackPageView } from "../../lib/analytics";
import { useAuth } from "../../contexts/AuthContext";
import { liftRestoringCover } from "../../contexts/signedInHint";
import { signOutThisDevice, useSessionGuard } from "../../hooks/useSessionGuard";
import { usePresence } from "../../hooks/usePresence";
import TopBar from "../TopBar";
import Footer from "../Footer";
import { PageFallback } from "../auth/guards";
import { accountGate } from "./AccountGate";

// This file is part of every page, so what it imports at the top is downloaded by every visitor. The two below are
// loaded when they are first shown instead (each brings Framer Motion with it, about 40 KB compressed).
// The assistant loads only for signed-in users who have it switched on.
const ChatAssistant = dynamic(() => import("../ChatAssistant/ChatAssistant"), { ssr: false });
// The "signed in somewhere else" window loads when another sign-in has taken the session over.
const SessionEjectedModal = dynamic(() => import("../SessionEjectedModal"), { ssr: false });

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

// False on the server and until the first page of a visit has hydrated. That
// page is server-rendered and must be visible before JavaScript runs, so it
// skips the entrance animation; every page after it animates.
let firstPageShown = false;

/** The page transition: each route fades and slides in (10px up, over 0.2s: .page-in in src/index.css; a CSS
 *  animation, where it was Framer Motion's until 2026-12-09, so that library is not part of every page). */
// Sign in, sign up and forgot password are one frame (src/app/(auth)/layout.tsx) with the form swapped inside it:
// one key for the three, so the frame and its picture stay mounted instead of loading again on each move.
const AUTH_PAGES = new Set(["/login", "/signup", "/forgot-password"]);
function PageTransition({ className, children }: { className?: string; children: ReactNode }) {
  const pathname = usePathname();
  return <PageIn key={AUTH_PAGES.has(pathname) ? "auth" : pathname} className={className}>{children}</PageIn>;
}

/** One page of the transition, mounted afresh for each route. */
function PageIn({ className, children }: { className?: string; children: ReactNode }) {
  // Decided once, as this page mounts: the first page of a visit is not animated (see firstPageShown), and must not
  // start to be when something above it renders again.
  const [animated] = useState(firstPageShown);
  return (
    <div className={[className, animated ? "page-in" : ""].filter(Boolean).join(" ") || undefined}>
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
    </div>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, userMeta, preferences, extInstalled } = useAuth();
  const router = useRouter();

  useEffect(() => {
    firstPageShown = true;
  }, []);

  // The session is known: whatever renders now is the right page, so the
  // pre-hydration cover (see signedInHint.ts) must not outlive this point.
  useEffect(() => {
    if (!loading) liftRestoringCover();
  }, [loading]);

  // ── Single-session enforcement ──
  const { ejected, ejectedDeviceInfo, handleEjectedSignOut } = useSessionGuard(user);
  // "Online" on the Users page: a beat while a page is open and in view (not once this device was signed out).
  usePresence(user?.uid, !!userMeta && !ejected);
  // The modal's code is fetched the first time it is needed, and it then stays mounted, so it can fade out.
  const [modalNeeded, setModalNeeded] = useState(false);
  if (ejected && !modalNeeded) setModalNeeded(true);

  // ── Account status gate (skip for admin) ──
  const gate = user && user.uid !== ADMIN_UID && userMeta ? accountGate(user, userMeta) : null;
  const content = gate ?? children;

  return (
    <div className="flex flex-col min-h-screen">
      <Suspense fallback={null}>
        <PageViewTracker />
      </Suspense>

      {user && (
        <TopBar
          user={user}
          userMeta={userMeta}
          onLogout={() => signOutThisDevice()}
          extInstalled={extInstalled}
        />
      )}

      {!user ? (
        <div className="flex-1">
          <PageTransition className="h-full">{content}</PageTransition>
        </div>
      ) : (
        <>
          {/* At least a window tall: the footer starts below the fold, so the page arriving under it never pushes it
              down the screen (it showed for a moment on every reload and moved: a layout shift of 1.00). */}
          <main className="min-h-[100svh] flex-1">
            <div className="ramp-container">
              <PageTransition>{content}</PageTransition>
            </div>
          </main>
          <Footer isAdmin={user.uid === ADMIN_UID} />
          {preferences.aiScoringEnabled && userMeta?.aiAccess !== false && (
            <ChatAssistant user={user} firstName={userMeta?.preferredName || userMeta?.firstName || ""} />
          )}
        </>
      )}

      {/* Single-session enforcement modal — shown when ejected by another login */}
      {modalNeeded && (
        <SessionEjectedModal
          open={ejected}
          deviceInfo={ejectedDeviceInfo}
          onSignInAgain={() => {
            // Sign out first: /login sends a signed-in user back to `/`.
            handleEjectedSignOut().finally(() => router.push("/login"));
          }}
        />
      )}
    </div>
  );
}
