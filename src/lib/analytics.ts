// ── Analytics façade ──────────────────────────────────────────────────────────
// Single entry point for product analytics so call sites don't import three
// SDKs. Currently fans out to:
//   • Firebase Analytics (GA4)  — always on if measurementId is configured
//   • PostHog                    — if VITE_POSTHOG_KEY is set
//
// Design notes:
//   • Neither SDK is part of the page's own JavaScript. Both are downloaded
//     once the page has loaded and the browser is idle (whenIdle below), so
//     they never compete with the page for the first paint: together they are
//     about 330 KB compressed (PostHog 165, Google's tag 163), and until
//     2026-12-09 every page downloaded and started them before it could be used.
//   • Events fired before an SDK is ready are queued and sent once it is, in
//     order, so early signals (signup, first page_view) are never dropped.
//   • Every call is wrapped in a try/catch — analytics MUST NEVER break the
//     app. Failures are logged once and swallowed.
//   • PII (emails, names, raw resume text, job descriptions) must never be
//     passed as event parameters. Identifiers should be opaque UIDs.
// ─────────────────────────────────────────────────────────────────────────────

import type { Analytics } from "firebase/analytics";
import type { PostHog } from "posthog-js";
import { app } from "../firebase";
import { whenIdle } from "./whenIdle";

/** Flat event parameters: analytics events never carry nested objects. */
export type AnalyticsParams = Record<string, string | number | boolean>;

type FirebaseAnalyticsSdk = typeof import("firebase/analytics");

/** What a caller asked for while an SDK was still loading, in the order asked. */
type Pending =
  | { kind: "event"; name: string; params: AnalyticsParams }
  | { kind: "identify"; uid: string; props: AnalyticsParams }
  | { kind: "reset" };

// At most this many calls wait for an SDK that is slow (or blocked) to arrive.
const MAX_PENDING = 200;

// ── Firebase Analytics (GA4) ──────────────────────────────────────────────────
let firebase: { sdk: FirebaseAnalyticsSdk; analytics: Analytics } | null = null;
let firebaseOff = false; // not supported in this browser, or failed to load
const firebasePending: Pending[] = [];

function toFirebase(call: Pending): void {
  if (firebaseOff) return;
  if (!firebase) {
    if (firebasePending.length < MAX_PENDING) firebasePending.push(call);
    return;
  }
  const { sdk, analytics } = firebase;
  try {
    if (call.kind === "event") sdk.logEvent(analytics, call.name, call.params);
    else if (call.kind === "identify") {
      sdk.setUserId(analytics, call.uid);
      if (Object.keys(call.props).length) sdk.setUserProperties(analytics, call.props);
    } else sdk.setUserId(analytics, null); // Firebase Analytics has no real "reset" — clear the userId.
  } catch { /* noop */ }
}

// ── PostHog ───────────────────────────────────────────────────────────────────
const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;
const POSTHOG_HOST = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com";
let posthog: PostHog | null = null;
let posthogOff = !POSTHOG_KEY;
// Session recordings only for visitors who are not signed in. A signed-in page shows the person's applications
// (work authorization, address, phone), and a recording of it would send that text to PostHog; it also slowed every
// redraw of a long list (2026-12-10). null until the sign-in state is known: nothing is recorded before that.
let replayOk: boolean | null = null;
function applyReplay(): void {
  if (!posthog || replayOk === null) return;
  try { if (replayOk) posthog.startSessionRecording(); else posthog.stopSessionRecording(); } catch { /* noop */ }
}
const posthogPending: Pending[] = [];

function toPosthog(call: Pending): void {
  if (posthogOff) return;
  if (!posthog) {
    if (posthogPending.length < MAX_PENDING) posthogPending.push(call);
    return;
  }
  try {
    if (call.kind === "event") posthog.capture(call.name, call.params);
    else if (call.kind === "identify") posthog.identify(call.uid, call.props);
    else posthog.reset();
  } catch { /* noop */ }
}

// ── Start: once the page has loaded and the browser is idle ───────────────────
if (typeof window !== "undefined") {
  whenIdle(() => {
    import("firebase/analytics")
      .then(async (sdk) => {
        if (!(await sdk.isSupported())) { firebaseOff = true; firebasePending.length = 0; return; }
        firebase = { sdk, analytics: sdk.getAnalytics(app) };
        for (const call of firebasePending.splice(0)) toFirebase(call);
      })
      .catch(() => { firebaseOff = true; firebasePending.length = 0; });

    if (POSTHOG_KEY) {
      import("posthog-js")
        .then(({ default: sdk }) => {
          sdk.init(POSTHOG_KEY, {
            api_host: POSTHOG_HOST,
            // Capture pageviews manually via trackPageView() so SPA route changes
            // are recorded (PostHog's auto-capture only fires on hard nav).
            capture_pageview: false,
            capture_pageleave: true,
            person_profiles: "identified_only",
            // Mask all input fields in session recordings by default. We only need
            // the visual flow, not what users type.
            session_recording: {
              maskAllInputs: true,
            },
            // Off until applyReplay() turns it on for a visitor who is not signed in.
            disable_session_recording: true,
            loaded: () => {
              posthog = sdk;
              for (const call of posthogPending.splice(0)) toPosthog(call);
              applyReplay();
            },
          });
        })
        .catch((err) => {
          posthogOff = true;
          posthogPending.length = 0;
          console.warn("[analytics] PostHog init failed:", (err as Error)?.message);
        });
    }
  });
}

// ── Public API ────────────────────────────────────────────────────────────────

export function track(eventName: string, params: Record<string, unknown> = {}): void {
  if (!eventName) return;
  const call: Pending = { kind: "event", name: eventName, params: sanitize(params) };
  toFirebase(call);
  toPosthog(call);
}

export function identify(uid: string | null | undefined, properties: Record<string, unknown> = {}): void {
  if (!uid) return;
  replayOk = false;
  applyReplay();
  const call: Pending = { kind: "identify", uid, props: sanitize(properties) };
  toFirebase(call);
  toPosthog(call);
}

export function reset(): void {
  replayOk = true;
  applyReplay();
  toFirebase({ kind: "reset" });
  toPosthog({ kind: "reset" });
}

export function trackPageView(path: string, title?: string): void {
  track("page_view", {
    page_path: path,
    page_title: title || (typeof document !== "undefined" ? document.title : undefined),
  });
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const PII_KEYS = new Set(["email", "password", "phone", "ssn", "address", "name", "firstName", "lastName", "fullName", "resume", "jobDescription", "coverLetter"]);
function sanitize(obj: Record<string, unknown> | null | undefined): AnalyticsParams {
  if (!obj || typeof obj !== "object") return {};
  const out: AnalyticsParams = {};
  for (const [k, v] of Object.entries(obj)) {
    if (PII_KEYS.has(k)) continue;
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.length > 200) {
      out[k] = v.slice(0, 200);
    } else if (typeof v === "object") {
      // Don't try to deep-sanitize — analytics events should be flat.
      continue;
    } else {
      out[k] = v as string | number | boolean;
    }
  }
  return out;
}
