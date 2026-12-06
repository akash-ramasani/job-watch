// Shapes the Jobs and Applications pages add on top of the shared types (./index).

import type { Application, FirestoreDate, Job, JobScoreEntry } from "./index";

export type { AnswerLogEntry, AttentionItem, LocationToken } from "./index";

// ── Applications page (`users/{uid}/applications/{id}`) ──────────────────────

export type ApplicationStatus = "needs_attention" | "error" | "in_progress" | "ready" | "submitted" | "dismissed";

/** An application as the Applications page reads it. */
export type ApplicationRow = Application;

// ── Jobs page ────────────────────────────────────────────────────────────────

/**
 * A job as stored in the job lists (`users/{ADMIN_UID}/aggregations/recentJobs`
 * and `allJobs`, field `jobs`), before the Jobs page fills in its defaults.
 */
export type StoredJob = Pick<
  Job,
  | "id" | "title" | "companyName" | "companyKey" | "source" | "locationName" | "locationTokens" | "stateCodes" | "isRemote"
  | "jobUrl" | "applyUrl" | "firstSeenAt" | "fetchedAt" | "sourceUpdatedTs" | "fam" | "el"
>;

/** A job as the Jobs page lists it: defaults filled in, the user's score merged in. */
export interface JobRow extends StoredJob, Pick<Job, "relevanceScore" | "scoreReason" | "scoreMethod" | "stretch"> {
  companyName: string;
  locationName: string;
  absolute_url: string;
  firstSeenAt: FirestoreDate | null;
  /** How long ago the board last updated the job ("3h"), or "N/A". */
  _updatedShort: string;
}

/** `myJobScores.scores[jobId]`. */
export type JobScore = JobScoreEntry;

/** One company in `aggregations/companyStats.companies`. */
export interface CompanyStat {
  name: string;
  count: number;
}

/** A company in the Jobs page's company filter. */
export interface CompanyOption {
  id: string;
  companyKey: string;
  companyName: string;
  jobCount: number;
}
