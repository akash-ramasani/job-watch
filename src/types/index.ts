// Shared domain types, inferred from how the app reads its Firestore documents.
// They are deliberately permissive (most fields optional): the documents are
// written by several places (web app, Cloud Functions, extension) and older
// ones miss newer fields.

import type { User } from "firebase/auth";
import type { Timestamp } from "firebase/firestore";

/** The signed-in Firebase user. */
export type AuthUser = User;

/** A date as Firestore documents hold it: a Timestamp, or an ISO string / epoch millis in older documents. */
export type FirestoreDate = Timestamp | Date | string | number;

export type AccountStatus = "pending" | "trial" | "active" | "deactivated";
export type AccountType = "trial" | "paid" | (string & {});

/** Device details of the session that currently owns the account (single-session enforcement). */
export interface SessionDeviceInfo {
  browser?: string | null;
  os?: string | null;
  deviceType?: string | null;
  ip?: string | null;
}

export interface ActiveSession extends SessionDeviceInfo {
  token?: string;
  /** Its row in users/{uid}/sessionHistory. */
  historyId?: string;
  deviceId?: string | null;
  label?: string;
}

/** `users/{uid}`: account state plus the Personal Information form. */
export interface UserMeta {
  // Account
  email?: string;
  accountStatus?: AccountStatus | (string & {});
  accountType?: AccountType;
  trialEndsAt?: FirestoreDate | null;
  aiAccess?: boolean;
  avatarUrl?: string;
  activeSession?: ActiveSession;
  /** One live session per kind of device (desktop, mobile, extension). */
  activeSessions?: Record<string, ActiveSession | undefined>;
  createdAt?: FirestoreDate;
  lastSignInTime?: FirestoreDate | string;
  /** When the user's jobs were last fetched; null until the first fetch. */
  lastFetchAt?: FirestoreDate | null;

  // Name and contact
  fullName?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  preferredName?: string;
  otherNames?: string;
  namePronunciation?: string;
  pronouns?: string;
  phone?: string;
  addressLine?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
  linkedin?: string;
  github?: string;
  portfolio?: string;

  // Work authorization
  workAuthorized?: string;
  requiresSponsorship?: string;
  visaType?: string;
  /** Text in newer documents; older ones hold an object ({ student: true }). */
  visaStatus?: string | { student?: boolean; [field: string]: unknown };
  citizenshipCountry?: string;
  currentlyH1B?: string;
  onStudentVisa?: string;
  optStage?: string;
  currentVisaStatus?: string;
  visaExpiration?: string;
  stemEligible?: string;
  usPersonExportControl?: string;
  clearanceStatus?: string;
  clearanceLevel?: string;

  // Application defaults (the Profile page's form; all saved as text)
  availability?: string;
  hourlyRate?: string;
  salaryExpectation?: string;
  startupCompanies?: string;
  gpa?: string;
  satScore?: string;
  actScore?: string;
  smsConsent?: string;
  willingToRelocate?: string;
  willingToWorkHybrid?: string;
  willingToTravel?: string;
  driversLicense?: string;
  employmentAgreements?: string;
  priorGovernmentEmployment?: string;
  everTerminated?: string;
  criminalHistory?: string;
  aiUsageDisclosure?: string;
  hsMath?: string;
  hsLanguage?: string;
  hsEvidence?: string;
  outsideActivities?: string;
  aiConsent?: string;
  futureRolesConsent?: string;
  eeoGender?: string;
  eeoEthnicity?: string;
  eeoVeteran?: string;
  eeoDisability?: string;
  /** Schools for application forms (older rows say school / major). */
  applicationEducation?: EducationSource[];
  certifications?: string[];
  /** The first school's name, for forms that ask "University" on its own. */
  university?: string;

  // Anything else on the document (saved answers, resume mirror …).
  [field: string]: unknown;
}

/** A school row as stored: a saved one (older ones say school / major) or one from the resume. */
export interface EducationSource {
  institution?: string;
  school?: string;
  degree?: string;
  field?: string;
  major?: string;
  startDate?: string;
  endDate?: string;
  gpa?: string;
}

/** `users/{uid}/settings/preferences`. */
export interface Preferences {
  /** Missing in the document means on. */
  aiScoringEnabled: boolean;
  /** Job type ids the user picked on the Profile page (see lib/jobTypes). */
  jobTypes?: string[];
  /** Company names the user never wants to apply to (see lib/companyExclude). */
  excludedCompanies?: string[];
  /** Company names unattended auto-apply is kept to; empty or missing means every company (see AutoApplyCompaniesCard). */
  autoApplyOnlyCompanies?: string[];
  [field: string]: unknown;
}

/** One place on a job: a plain string, or an object naming it. */
export type LocationToken = string | { name?: string; city?: string } | null | undefined;

/** A job as listed in the shared job lists (recentJobs / allJobs) and on the Jobs page. */
export interface Job {
  id: string;
  title?: string;
  companyName?: string;
  companyKey?: string;
  source?: string;
  locationName?: string;
  /** Raw places from the board (recentJobs only; allJobs leaves them out). */
  locationTokens?: LocationToken[] | string;
  stateCodes?: string[];
  isRemote?: boolean;
  jobUrl?: string;
  applyUrl?: string;
  /** Filled in by the Jobs page from jobUrl / applyUrl. */
  absolute_url?: string;
  firstSeenAt?: FirestoreDate | null;
  fetchedAt?: FirestoreDate | null;
  /** When the board last updated the job: a Firestore Timestamp as the sync writes it (epoch millis accepted). */
  sourceUpdatedTs?: Timestamp | number | null;
  /** Job types read from the title (ids from lib/jobTypes). */
  fam?: string[];
  /** Eligibility flags: citizenship / clearance required, or no sponsorship. */
  el?: string[];
  // Merged in from the user's scores on the Jobs page:
  relevanceScore?: number;
  scoreReason?: string;
  scoreMethod?: string;
  stretch?: boolean;
  [field: string]: unknown;
}

/** The user's rollup entry for one job (`myJobScores.scores[jobId]`), with its short keys. */
export interface JobScoreEntry {
  /** Match score, 0 to 100. */
  score?: number;
  /** One line on why. */
  reason?: string;
  /** 1 = asks a few more years than the resume shows. */
  s?: number;
  /** Judged a different field: hide. */
  o?: boolean | number;
  /** Skipped as another job type (older skips). */
  t?: unknown;
  /** Scoring method ("r" = rules). */
  m?: string;
  /** Scored by the current AI or rule method. */
  k?: unknown;
  [field: string]: unknown;
}

/** A company job board the admin follows (`users/{ADMIN_UID}/feeds/{id}`). */
export interface Feed {
  id: string;
  company?: string;
  source?: string;
  url?: string;
  website?: string;
  createdAt?: FirestoreDate;
  archivedAt?: FirestoreDate | null;
  capExempt?: boolean;
  lastError?: string | null;
  lastErrorAt?: FirestoreDate | null;
  [field: string]: unknown;
}

/** One thing on an application form still left for the person. */
export interface AttentionItem {
  path?: string;
  label?: string;
  note?: string;
  /** Its place on the form, one sequence with the answers' (newer records). */
  order?: number;
}

/** One answer the extension filled in on an application form. */
export interface AnswerLogEntry {
  label?: string;
  answer?: unknown;
  /** Where the answer came from (profile, saved answer, AI …). */
  source?: string;
  /** "text", "select", "file" … */
  type?: string;
  /** Its place on the form, one sequence with the open items' (newer records). */
  order?: number;
}

/** One auto-apply application record (`users/{uid}/applications/{id}`). */
export interface Application {
  id: string;
  jobTitle?: string;
  companyName?: string;
  jobUrl?: string;
  source?: string;
  org?: string;
  status?: string;
  attempts?: number;
  /** What is left for the person on the form. */
  needsAttention?: AttentionItem[];
  /** ISO time a retry was asked for. */
  retryRequested?: string;
  gateReasons?: string[];
  lastError?: string | null;
  filledCount?: number;
  totalFields?: number;
  /** What was filled in, keyed by field. */
  answersLog?: Record<string, AnswerLogEntry> | AnswerLogEntry[];
  extensionVersion?: string;
  startedAt?: FirestoreDate;
  lastStartedAt?: FirestoreDate;
  filledAt?: FirestoreDate;
  /** The person read and approved the resume and every answer before this fill (the extension's "Review first"). */
  reviewedAt?: FirestoreDate;
  submittedAt?: FirestoreDate;
  appliedAt?: FirestoreDate;
  updatedAt?: FirestoreDate;
  dismissedAt?: FirestoreDate;
  attentionResolvedAt?: FirestoreDate;
  /** When the job was posted (ISO), copied from the job at the first attempt. */
  postedAt?: FirestoreDate;
  /** postedAt is a day only (Workday's posting date), shown as Workday shows it. */
  postedDayOnly?: boolean;
  /** Where the posting date came from: the job JobWatch held, or the board. */
  postedFrom?: "held" | "board";
  /** No posting date to be had: the board no longer lists the posting, or the record names none. */
  postedUnknown?: "closed" | "no-posting";
  /** The job JobWatch held (its tailored resume is keyed by it). */
  jobId?: string;
  postingId?: string;
  formKey?: string;
  roleKey?: string;
  /** On a summary row (users/{uid}/applicationIndex): how many things still need the person. The record has the list. */
  needsCount?: number;
  /**
   * A second try at this submitted form, still open (the person's "#jwforce"; functions/lib/apply/ledger.cjs). The
   * submission above it is untouched until the try is itself submitted. null or absent: none.
   */
  again?: { status?: string; startedAt?: FirestoreDate; filledAt?: FirestoreDate; answersLog?: Application["answersLog"]; needsAttention?: Application["needsAttention"]; lastError?: string } | null;
  /** On a summary row: the open second try's state, times and count of things it still needs. */
  againStatus?: string;
  againStartedAt?: FirestoreDate;
  againFilledAt?: FirestoreDate;
  againNeeds?: number;
  /** Submitted more than once: when it was first submitted (submittedAt is the latest). */
  firstSubmittedAt?: FirestoreDate;
  [field: string]: unknown;
}

/** One run of the job fetcher (History page). */
export interface FetchRun {
  id: string;
  ok?: boolean;
  source?: string;
  ranAt?: FirestoreDate;
  durationMs?: number;
  error?: string | null;
  scanned?: number;
  updated?: number;
  jobsFetched?: number;
  jobsKeptRecent?: number;
  jobsWritten?: number;
  recentCutoffIso?: string;
  /** Jobs this run kept out of the feed, by reason. */
  dropped?: Partial<Record<DropReason, number>> | null;
  [field: string]: unknown;
}

/** Why a job was kept out of the feed (functions/index.js DROP_KEY, recheckJobPlaces). */
export type DropReason = "abroadLocation" | "abroadBoard" | "abroadDescription" | "notUs" | "old" | "purged";

/** A user row on the admin Users page: the user document plus its id. */
export interface AdminUserRow extends UserMeta {
  id: string;
}

// ── Resume ───────────────────────────────────────────────────────────────────

export interface ResumeHeader {
  name?: string;
  location?: string;
  phone?: string;
  email?: string;
  github?: string;
  linkedin?: string;
  portfolio?: string;
}

/** Contact block used when a resume has no header of its own. */
export type ResumeContact = ResumeHeader;

export interface SkillGroup {
  label: string;
  skills: string[];
}

export interface ResumeRole {
  company?: string;
  title?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  /** Saved profile form: one bullet per line. */
  description?: string;
  bullets?: string[];
}

export interface ResumeProject {
  name?: string;
  link?: string;
  techStack?: string;
  technologies?: string;
  description?: string;
  bullets?: string[];
}

export interface ResumeEducation {
  institution?: string;
  degree?: string;
  location?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
}

/** A resume: the saved profile (descriptions as text) or a tailored one (bullet arrays). */
export interface Resume {
  header?: ResumeHeader;
  summary?: string;
  skills?: string[];
  skillGroups?: SkillGroup[];
  roles?: ResumeRole[];
  projects?: ResumeProject[];
  education?: ResumeEducation[];
  certifications?: string[];
  rawText?: string;
  [field: string]: unknown;
}

/** A run of text for the resume preview and PDF: `**bold**` markers split out. */
export interface EmphasisRun {
  text: string;
  bold: boolean;
}

declare global {
  interface Window {
    /** Set by the JobWatch Chrome extension's content script. */
    __JW_EXTENSION_INSTALLED__?: boolean;
  }
}
