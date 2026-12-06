// Pure relevance check (no Firebase), shared by the app and scripts. See jobRelevance.js.

import type { Job, JobScoreEntry } from "../types";

export interface RelevanceOptions {
  /** From the user's profile: hide jobs that can't sponsor a visa. */
  needsSponsorship?: boolean;
}

/**
 * @param job  entry from recentJobs/allJobs
 * @param score  the user's rollup entry for this job (myJobScores.scores[id])
 * @param jobTypes  the user's job types; null/empty = unknown (show everything)
 * @param opts  from the user's profile
 */
export function isRelatedJob(
  job: Pick<Job, "fam" | "el"> | null | undefined,
  score: JobScoreEntry | null | undefined,
  jobTypes: string[] | null | undefined,
  { needsSponsorship = false }: RelevanceOptions = {},
): boolean {
  // Needs visa sponsorship: jobs that require US citizenship or a security
  // clearance, or say they won't sponsor (flags `el`, see functions/lib/eligibility.cjs).
  if (needsSponsorship && Array.isArray(job?.el) && job.el.length) return false;
  if (score?.o) return false;
  if (score && score.t !== undefined && score.m !== "r") return false; // skipped as another type
  if (score?.k) return true; // scored by the current AI or rule method: judged related
  if (!jobTypes || jobTypes.length === 0) return true;
  const fam = Array.isArray(job?.fam) ? job.fam : null;
  if (!fam || fam.length === 0) return true; // type can't be told from the title
  return fam.some((f) => jobTypes.includes(f));
}

