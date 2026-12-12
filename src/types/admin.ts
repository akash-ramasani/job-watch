// Shapes used only by the admin screens (Feeds, Sync History, Users).

import type { BoardProbe } from "../lib/jobBoards";
import type { ActiveSession, AdminUserRow, FirestoreDate, UserMeta } from "./index";

/** A Firestore Timestamp-like value: anything that can give its Date. */
export interface HasToDate {
  toDate: () => Date;
}

export function hasToDate(value: unknown): value is HasToDate {
  return value != null && typeof (value as { toDate?: unknown }).toDate === "function";
}

/** Epoch millis of a Firestore Timestamp; null for anything else. */
export function timestampMillis(value: unknown): number | null {
  if (value == null) return null;
  const toMillis = (value as { toMillis?: unknown }).toMillis;
  return typeof toMillis === "function" ? (toMillis.call(value) as number) : null;
}

/** The message of a caught value, when it carries one. */
export function errorMessage(err: unknown): string | undefined {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
}

// ── Feeds ────────────────────────────────────────────────────────────────────

/** What the Feeds form shows and checks for one job-board platform. */
export interface UrlRule {
  label: string;
  placeholder: string;
  isValid: (url: string) => boolean;
  normalize: (url: string) => string;
}

/** A pasted career-site URL reduced to its canonical form (Workday, Oracle or a board from lib/jobBoards). */
export interface ParsedCareerUrl {
  careerUrl: string;
  /** null when the backend derives the listing endpoint itself. */
  apiUrl: string | null;
  probe?: BoardProbe;
}

export interface WorkdayCareerUrl extends ParsedCareerUrl {
  tenant: string;
  site: string;
  apiUrl: string;
}

export interface OracleCareerUrl extends ParsedCareerUrl {
  site: string;
  apiUrl: string;
}

/** Live probe of the endpoint built from the Feeds form. */
export interface EndpointCheck {
  status: "idle" | "checking" | "valid" | "invalid";
  jobCount: number;
}

export type UrlValidation = { ok: false; error: string } | { ok: true; normalizedUrl: string };

/** `users/{ADMIN_UID}/syncState/greenhouse`, written by functions/lib/hostBudget.cjs. */
export interface GreenhouseSyncState {
  last?: {
    read?: number;
    boards?: number;
    refused?: number;
    matched?: number;
    turnMin?: number;
  };
  fresh?: {
    n?: number;
    in2?: number;
    in10?: number;
    maxMin?: number;
  };
  coolUntil?: number;
  budget?: number;
  ceil?: number;
  [field: string]: unknown;
}

/** What runSyncNow answers. */
export interface RunSyncResponse {
  error?: string;
  scanned?: number;
  updated?: number;
}

// ── Sync History ─────────────────────────────────────────────────────────────

/** One point of the "Jobs Added per Sync" chart. */
export interface SyncChartPoint {
  label: string;
  written: number;
  scanned: number;
  fetched: number;
}

/** The props recharts gives a custom tooltip (the part this page reads). */
export interface ChartTooltipProps {
  active?: boolean;
  label?: string | number;
  payload?: ReadonlyArray<{ name?: string | number; value?: string | number; color?: string }>;
}

// ── Users ────────────────────────────────────────────────────────────────────

export type InviteAccountType = "trial" | "paid";

/** `invites/{code}`. */
export interface Invite {
  id: string;
  used?: boolean;
  accountType?: InviteAccountType | (string & {});
  trialDays?: number;
  expiresAt?: FirestoreDate | null;
  createdAt?: FirestoreDate;
  createdBy?: string;
  [field: string]: unknown;
}

/** `users/{uid}` as the Users page reads it: UserMeta plus the fields it lacks. */
export type AdminUserDoc = UserMeta & {
  lastFetchAt?: FirestoreDate | null;
  activeSession?: (ActiveSession & { registeredAt?: FirestoreDate | null; location?: string | null }) | null;
  /** One signed-in computer and one phone or tablet at most, by kind. Empty when signed out everywhere. */
  activeSessions?: Record<string, { token?: string; location?: string | null; registeredAt?: FirestoreDate | null } | null> | null;
  /** When a page of JobWatch was last open and in view (hooks/usePresence). */
  lastSeenAt?: FirestoreDate | null;
  /** The last sign-in, kept after signing out (registerSession). */
  lastLogin?: { at?: FirestoreDate | null; location?: string | null; label?: string | null; deviceType?: string | null } | null;
};

/** Who is around, for the Users page: read live from the user documents. */
export interface UserPresence {
  /** Last seen or last signed in, epoch millis; null when never. */
  lastSeenAt: number | null;
  /** Still signed in somewhere. */
  hasLiveSession: boolean;
  /** Where they last signed in ("San Francisco, California"). */
  location: string | null;
}

/**
 * A row of the Users list. Not AdminUserRow itself: the page reduces the user
 * document to these fields, with dates as epoch millis and null for "none".
 */
export type AdminUserListRow = Pick<AdminUserRow, "id" | "accountStatus" | "avatarUrl"> & {
  email: string | null;
  fullName: string | null;
  aiAccess: boolean;
  lastFetchAt: number | null;
  createdAt: number | null;
  lastSignInTime: number | null;
};

/** A user as the getAdminUsersList callable returns it (Firebase Auth merged with Firestore). */
export interface AdminAuthUser {
  id: string;
  email: string | null;
  fullName: string | null;
  aiAccess?: boolean;
  lastFetchAt?: number | null;
  createdAt?: number | null;
  lastSignInTime: number | null;
}

export interface AdminUsersListResponse {
  users?: AdminAuthUser[];
}
