// ── Sentry error tracking (gated on VITE_SENTRY_DSN / NEXT_PUBLIC_SENTRY_DSN) ─────────────────────────
// Initializes Sentry only when a DSN is provided so dev / preview builds
// without the env var stay quiet. Captures unhandled errors, promise
// rejections, console errors, and (optionally) tracing for slow operations.
//
// To enable in production:
//   1. Sign up at https://sentry.io (free tier: 5k errors/mo).
//   2. Create a React project, copy its DSN.
//   3. Add VITE_SENTRY_DSN=https://...@sentry.io/... in Vercel env vars.
//   4. Redeploy. That's it — no further code changes needed.
//
// The SDK itself (with tracing and session replay, about 145 KB compressed) is not
// part of the page's own JavaScript: it is downloaded once the page has loaded and
// the browser is idle. Until it has arrived, errors are kept here (the page's
// uncaught errors and rejections, and anything passed to reportError) and are sent
// as soon as it has, so an error during the first render is still reported. A
// session replay starts when the SDK does, a few seconds into the visit.
// (Until 2026-12-09 the SDK was started before the page hydrated, on every page.)
// ─────────────────────────────────────────────────────────────────────────────

import { whenIdle } from "./whenIdle";

type SentrySdk = typeof import("@sentry/react");

/** An error seen before the SDK had loaded. */
interface EarlyError {
  error: unknown;
  context?: Record<string, unknown>;
}

// At most this many errors wait for the SDK (a page in an error loop must not fill the memory).
const MAX_EARLY = 30;

let sentry: SentrySdk | null = null;
let started = false;
const early: EarlyError[] = [];
/** The user to attach once the SDK has loaded: undefined = nothing asked, null = cleared. */
let pendingUser: { id: string; [key: string]: unknown } | null | undefined;

function keep(entry: EarlyError): void {
  if (early.length < MAX_EARLY) early.push(entry);
}

export function initErrorTracking(): void {
  // Browser only: this module is also evaluated on the server during prerendering.
  if (typeof window === "undefined") return;
  if (started) return;
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  started = true;

  // What goes wrong before the SDK is here.
  const onError = (event: ErrorEvent) => keep({ error: event.error ?? new Error(event.message) });
  const onRejection = (event: PromiseRejectionEvent) => keep({ error: event.reason });
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  whenIdle(() => {
    import("@sentry/react")
      .then((Sentry) => {
        Sentry.init({
          dsn,
          environment: process.env.NODE_ENV || "production",
          // Capture 10% of transactions for performance monitoring in prod,
          // 100% in dev so you can see traces locally.
          tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1.0,
          // Capture 10% of sessions for replay, 100% of sessions with errors.
          replaysSessionSampleRate: 0.1,
          replaysOnErrorSampleRate: 1.0,
          integrations: [
            Sentry.browserTracingIntegration(),
            Sentry.replayIntegration({
              maskAllText: false,
              maskAllInputs: true,
              blockAllMedia: false,
            }),
          ],
          // Don't ship local-only noise.
          ignoreErrors: [
            "ResizeObserver loop limit exceeded",
            "ResizeObserver loop completed with undelivered notifications",
            /^Non-Error promise rejection captured/,
          ],
        });
        // From here the SDK listens for itself.
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
        sentry = Sentry;
        if (pendingUser !== undefined) Sentry.setUser(pendingUser);
        for (const { error, context } of early.splice(0)) {
          Sentry.captureException(error, context ? { extra: context } : undefined);
        }
      })
      .catch((err) => {
        console.warn("[errorTracking] Sentry init failed:", (err as Error)?.message);
      });
  });
}

export function identifyUserForErrors(uid: string | null | undefined, props: Record<string, unknown> = {}): void {
  if (!started || !uid) return;
  const user = { id: uid, ...props };
  if (!sentry) { pendingUser = user; return; }
  try {
    sentry.setUser(user);
  } catch { /* noop */ }
}

export function clearUserForErrors(): void {
  if (!started) return;
  if (!sentry) { pendingUser = null; return; }
  try { sentry.setUser(null); } catch { /* noop */ }
}

export function reportError(error: unknown, context: Record<string, unknown> = {}): void {
  if (sentry) {
    try { sentry.captureException(error, { extra: context }); } catch { /* noop */ }
  } else if (started) {
    keep({ error, context });
  }
  // Always log to console too so dev sees it.
  console.error("[reportError]", error, context);
}
