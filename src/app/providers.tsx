"use client";

import type { ReactNode } from "react";
import ErrorBoundary from "../components/ErrorBoundary";
import { ToastProvider } from "../components/Toast/ToastProvider";
import { DataCacheProvider } from "../contexts/DataCacheContext";
import { AuthProvider } from "../contexts/AuthContext";
import AppShell from "../components/shell/AppShell";

/** Everything the old `main.jsx` + `App.jsx` wrapped around the routes. */
export default function Providers({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <DataCacheProvider>
        <ToastProvider>
          <AuthProvider>
            <AppShell>{children}</AppShell>
          </AuthProvider>
        </ToastProvider>
      </DataCacheProvider>
    </ErrorBoundary>
  );
}
