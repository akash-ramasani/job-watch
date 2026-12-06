"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Theme } from "@astryxdesign/core/theme";
import { LinkProvider } from "@astryxdesign/core/Link";
import { jobwatchTheme } from "../themes/jobwatch/jobwatch";
import ErrorBoundary from "../components/ErrorBoundary";
import { ToastProvider } from "../components/Toast/ToastProvider";
import { DataCacheProvider } from "../contexts/DataCacheContext";
import { AuthProvider } from "../contexts/AuthContext";
import { ColorModeProvider } from "../contexts/ColorModeContext";
import AppShell from "../components/shell/AppShell";

/** The theme, routing for Astryx links, and the app's own contexts around every page. */
export default function Providers({ children }: { children: ReactNode }) {
  return (
    <ColorModeProvider>
      {(mode) => (
        <Theme theme={jobwatchTheme} mode={mode}>
          <LinkProvider component={Link}>
            <ErrorBoundary>
              <DataCacheProvider>
                <ToastProvider>
                  <AuthProvider>
                    <AppShell>{children}</AppShell>
                  </AuthProvider>
                </ToastProvider>
              </DataCacheProvider>
            </ErrorBoundary>
          </LinkProvider>
        </Theme>
      )}
    </ColorModeProvider>
  );
}
