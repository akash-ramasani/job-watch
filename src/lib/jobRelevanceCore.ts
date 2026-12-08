// Pure relevance check (no Firebase), shared by the app and scripts. See jobRelevance.js.

import type { Job, JobScoreEntry } from "../types";

/** Who the user is for the posting flags (functions/lib/eligibility.cjs standingOf). */
export interface Standing {
  needsSponsorship: boolean;
  usCitizen: boolean;
  /** Citizen, green-card holder, asylee or refugee (ITAR). */
  usPerson: boolean;
}

export interface RelevanceOptions {
  /** From the user's profile: true = hide every flagged job (needs sponsorship), or the user's standing. */
  needsSponsorship?: boolean | Standing;
}

/** Does a posting flag rule the job out for this user? Citizenship and clearance: not a U.S. citizen; ITAR: not a
 *  U.S. person; "no sponsorship": needs it. A flag this code does not know counts as citizenship. */
export function flagsBlock(flags: string[], who: boolean | Standing): boolean {
  if (!flags.length) return false;
  if (typeof who === "boolean") return who;
  const bars: Record<string, boolean> = { citizen: !who.usCitizen, clearance: !who.usCitizen, us_person: !who.usPerson, no_sponsorship: who.needsSponsorship };
  return flags.some((f) => (f in bars ? bars[f] : who.needsSponsorship || !who.usCitizen));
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
  if (Array.isArray(job?.el) && flagsBlock(job.el, needsSponsorship)) return false;
  if (score?.o) return false;
  if (score && score.t !== undefined && score.m !== "r") return false; // skipped as another type
  if (score?.k) return true; // scored by the current AI or rule method: judged related
  if (!jobTypes || jobTypes.length === 0) return true;
  const fam = Array.isArray(job?.fam) ? job.fam : null;
  if (!fam || fam.length === 0) return true; // type can't be told from the title
  return fam.some((f) => jobTypes.includes(f));
}

