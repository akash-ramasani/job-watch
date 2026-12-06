// Shapes used by the signed-out pages (landing, login, signup, extension auth)
// and by the hero map shown on the landing page and the dashboard.

import type { ReactNode } from "react";
import type { Timestamp } from "firebase/firestore";
import type { AccountType, FirestoreDate, Job } from "./index";

// ── Hero map ─────────────────────────────────────────────────────────────────

/** One city on the hero map, with its number of open jobs. */
export interface MapCluster {
  city: string;
  state: string;
  lat: number;
  lng: number;
  count: number;
}

/** A cluster as stored in `aggregations/mapClusters.clusters["City|ST"]`. */
export interface MapClusterEntry {
  lat?: number;
  lng?: number;
  count?: number;
  [field: string]: unknown;
}

/** `users/{ADMIN_UID}/aggregations/mapClusters`. */
export interface MapClustersDoc {
  clusters?: Record<string, MapClusterEntry>;
  totalJobs?: number;
  [field: string]: unknown;
}

/** `users/{ADMIN_UID}/aggregations/companyStats` (only what the hero reads). */
export interface CompanyStatsDoc {
  totalCompanies?: number;
  [field: string]: unknown;
}

/** A bubble drawn on the map: one city, or several nearby cities merged. */
export interface MergedBubble {
  key: string;
  city: string;
  state: string;
  /** Position in pixels inside the map container. */
  x: number;
  y: number;
  count: number;
  /** How many cities this bubble stands for. */
  mergedCount: number;
}

/** Where a bubble sits on screen, reported to overlays that pin themselves to it. */
export interface BubblePosition {
  x: number;
  y: number;
  r: number;
  city: string;
  state: string;
  count: number;
}

/** Bubble positions keyed by "City|ST". */
export type BubblePositions = Record<string, BubblePosition>;

// ── Dashboard hero overlays ──────────────────────────────────────────────────

/**
 * A job in the shared `recentJobs` list. `sourceUpdatedTs` is a Firestore
 * Timestamp in the documents the sync writes (functions/lib/recentJobs.cjs);
 * epoch millis are accepted too.
 */
export type RecentJob = Pick<Job, "id" | "title" | "companyName" | "locationName" | "fam" | "el"> & {
  sourceUpdatedTs?: number | Timestamp | null;
};

/** `users/{ADMIN_UID}/aggregations/recentJobs`. */
export interface RecentJobsDoc {
  jobs?: RecentJob[];
  [field: string]: unknown;
}

// ── Signup ───────────────────────────────────────────────────────────────────

/** `invites/{code}`. */
export interface InviteDoc {
  used?: boolean;
  usedBy?: string;
  usedAt?: FirestoreDate;
  expiresAt?: FirestoreDate | null;
  /** Older invites were bound to one email address. */
  email?: string;
  accountType?: AccountType;
  trialDays?: number;
  [field: string]: unknown;
}

// ── Extension auth ───────────────────────────────────────────────────────────

/** Steps of the extension sign-in page. */
export type ExtensionAuthStatus = "checking" | "authorizing" | "done" | "no-session" | "error";

/** Response of the `createExtensionCode` Cloud Function. */
export interface CreateExtensionCodeResponse {
  ok?: boolean;
  code?: string;
  error?: string;
}

// ── Landing page content ─────────────────────────────────────────────────────

export interface LandingFeature {
  icon: ReactNode;
  title: string;
  desc: string;
}

export interface LandingStep {
  step: string;
  title: string;
  desc: string;
  icon?: ReactNode;
}

export interface LandingPlan {
  name: string;
  price: string;
  period: string;
  desc: string;
  features: string[];
  cta: string;
  highlight: boolean;
}

export interface LandingStat {
  value: string;
  label: string;
}

export interface FeaturedCompany {
  name: string;
  domain: string;
}

export interface DemoChartPoint {
  label: string;
  written: number;
}
