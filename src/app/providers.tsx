"use client";

import type { ReactNode } from "react";
import { MotionConfig } from "framer-motion";
import ErrorBoundary from "../components/ErrorBoundary";
import { ToastProvider } from "../components/Toast/ToastProvider";
import { DataCacheProvider } from "../contexts/DataCacheContext";
import { AuthProvider } from "../contexts/AuthContext";
import AppShell from "../components/shell/AppShell";

/** What wraps every route: error boundary, data cache, toasts, sign-in state, and the app shell. MotionConfig makes
 *  every Framer Motion animation honour the system's "reduce motion": the fade stays, the movement goes. */
export default function Providers({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <DataCacheProvider>
          <ToastProvider>
            <AuthProvider>
              <AppShell>{children}</AppShell>
            </AuthProvider>
          </ToastProvider>
        </DataCacheProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
