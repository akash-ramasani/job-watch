"use client";

import React, { type ErrorInfo, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { VStack } from "@astryxdesign/core/VStack";
import { reportError } from "../lib/errorTracking";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

// Global React error boundary. Catches render-time errors in any descendant
// component, reports them to Sentry (if configured), and shows a clean
// fallback instead of a white screen. Recovery is via a hard reload so we
// don't try to re-render a busted tree.
export default class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportError(error, { componentStack: info?.componentStack });
  }

  handleReload = () => {
    window.location.reload();
  };
  render() {
    if (this.state.hasError) {
      return (
        <VStack minHeight="100dvh" hAlign="center" vAlign="center" padding={4} className="bg-body">
          <EmptyState
            headingLevel={1}
            icon={<TriangleAlert size={32} aria-hidden />}
            title="Something went wrong"
            description="The page hit an unexpected error. We've been notified and will look into it."
            actions={<Button variant="primary" label="Reload page" onClick={this.handleReload} />}
          />
        </VStack>
      );
    }
    return this.props.children;
  }
}
