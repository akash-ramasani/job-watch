"use client";

import BootSplash from "./BootSplash";
import { useBootTask } from "../../lib/bootGate";
import { Suspense, useEffect, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { motion } from "framer-motion";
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

// False on the server and until the first page of a visit has hydrated. That
// page is server-rendered and must be visible before JavaScript runs, so it
// skips the entrance animation; every page after it animates.
let firstPageShown = false;

/** The page transition: each route fades and slides in. */
function PageTransition({ className, children }: { className?: string; children: ReactNode }) {
  const pathname = usePathname();
  return (
    <motion.div
      key={pathname}
      initial={firstPageShown ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className={className}
    >
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
    </motion.div>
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

  // The boot splash waits for the account's record (the page under it reads it).
  useBootTask("account", !!user && !userMeta);

  // ── Single-session enforcement ──
  const { ejected, ejectedDeviceInfo, handleEjectedSignOut } = useSessionGuard(user);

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
          onLogout={() => signOut(auth)}
          extInstalled={extInstalled}
        />
      )}

      {!user ? (
        <div className="flex-1">
          <PageTransition className="h-full">{content}</PageTransition>
        </div>
      ) : (
        <>
          <main className="flex-1">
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

      {/* After sign-in or a reload: the globe until the first page and its data are in (lib/bootGate). */}
      {user && <BootSplash ready={!loading} />}

      {/* Single-session enforcement modal — shown when ejected by another login */}
      <SessionEjectedModal
        open={ejected}
        deviceInfo={ejectedDeviceInfo}
        onSignInAgain={() => {
          // Sign out first: /login sends a signed-in user back to `/`.
          handleEjectedSignOut().finally(() => router.push("/login"));
        }}
      />
    </div>
  );
}
