// Types for the Profile page and the resume components (ResumeProfileSection,
// TailoredResumeModal). Shared domain types live in ./index.

import type { FirestoreDate, Job, Resume, ResumeContact, SessionDeviceInfo, SkillGroup, UserMeta } from "./index";

export type { EducationSource } from "./index";
import type { ToastType } from "../components/Toast/toastUtils";

/** Shows a toast: the signature of `showToast`. */
export type Notify = (message: string, type?: ToastType) => void;

export type ResumeFileFormat = "pdf" | "tex";

// ── Saved resume (`users/{uid}/resume/profile`) ──────────────────────────────

/** The saved resume profile: the resume plus what only JobWatch stores with it. */
export type SavedResume = Resume & {
  /** "Anything else you've done": extra detail tailored resumes may use. */
  extraExperience?: string;
  /** Name of the file the resume was read from. */
  fileName?: string;
  /** Stored copy of the uploaded file (kept for the extension). */
  resumeUrl?: string | null;
  /** The resume's version: a new one makes every job score stale. */
  updatedAt?: FirestoreDate | null;
  savedAt?: FirestoreDate | null;
};

/** A skill group in the editor: `text` holds the input as typed (commas and all). */
export interface EditableSkillGroup extends SkillGroup {
  text?: string;
}

/** Answer of the parseResume Cloud Function. */
export interface ParseResumeResponse {
  ok?: boolean;
  error?: string;
  parsed?: Partial<SavedResume>;
}

// ── Tailored resume (generateTailoredResume) ─────────────────────────────────

export interface MatchRequirement {
  requirement?: string;
  need?: "must" | "nice" | (string & {});
  covered?: "yes" | "partial" | "no" | (string & {});
  evidence?: string;
}

/** A bullet the tailoring left out or trimmed, with why. */
export interface LeftOutBullet {
  text?: string;
  fixed?: string;
  source?: string;
  reason?: string;
}

export interface MatchReport {
  requirements?: MatchRequirement[];
  /** The job card's number: coverage after role / seniority caps. */
  coveragePct?: number | null;
  capNote?: string | null;
  removedBullets?: LeftOutBullet[];
  trimmedBullets?: LeftOutBullet[];
  /** Points of the user's resume put back verbatim. */
  restoredPoints?: { text?: string; source?: string }[];
  location?: { display?: string; jobLocation?: string | null; [field: string]: unknown } | null;
  [field: string]: unknown;
}

export interface TailoredResumeData {
  resume?: Resume;
  matchReport?: MatchReport;
  [field: string]: unknown;
}

/** State of the "Resume" popup on a job card. */
export interface TailoredResumeState {
  isOpen: boolean;
  job: Pick<Job, "companyName" | "title"> | null;
  loading: boolean;
  data: TailoredResumeData | null;
  error: string;
}

export type { ResumeContact };

// ── Profile page ─────────────────────────────────────────────────────────────

/** One school in "Application Defaults" (`users/{uid}.applicationEducation`). */
export interface ApplicationEducation {
  institution: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  gpa: string;
}

/** The Profile page's form state (Personal Information + Application Defaults). */
export interface ProfileForm {
  firstName: string;
  lastName: string;
  middleName: string;
  country: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  region: string;
  postalCode: string;
  phone: string;
  linkedin: string;
  github: string;
  portfolio: string;
  availability: string;
  hourlyRate: string;
  salaryExpectation: string;
  visaType: string;
  citizenshipCountry: string;
  startupCompanies: string;
  gpa: string;
  satScore: string;
  actScore: string;
  workAuthorized: string;
  requiresSponsorship: string;
  smsConsent: string;
  usPersonExportControl: string;
  willingToRelocate: string;
  willingToWorkHybrid: string;
  driversLicense: string;
  pronouns: string;
  namePronunciation: string;
  employmentAgreements: string;
  priorGovernmentEmployment: string;
  everTerminated: string;
  criminalHistory: string;
  aiUsageDisclosure: string;
  currentlyH1B: string;
  onStudentVisa: string;
  optStage: string;
  currentVisaStatus: string;
  visaExpiration: string;
  stemEligible: string;
  hsMath: string;
  hsLanguage: string;
  hsEvidence: string;
  outsideActivities: string;
  willingToTravel: string;
  aiConsent: string;
  futureRolesConsent: string;
  otherNames: string;
  clearanceStatus: string;
  clearanceLevel: string;
  eeoGender: string;
  eeoEthnicity: string;
  eeoVeteran: string;
  eeoDisability: string;
  applicationEducation: ApplicationEducation[];
  /** One per line. */
  certifications: string;
}

/** A form field that holds text (everything but the schools list). */
export type ProfileTextField = Exclude<keyof ProfileForm, "applicationEducation">;

/** `users/{uid}` as the Profile page reads it (the shared UserMeta names the form's fields). */
export type ProfileUserMeta = UserMeta;

/** `users/{uid}/sessionHistory/{id}`: device details nested (new) or top-level (old records). */
export interface SessionRecord extends SessionDeviceInfo {
  id: string;
  deviceInfo?: SessionDeviceInfo & { location?: string | null };
  location?: string | null;
  loginAt?: FirestoreDate | null;
  /** "abcd1234…": the start of the session token, which matches a live session in users/{uid}.activeSessions. */
  sessionToken?: string;
  /** "Safari 18 on iPhone (iOS 18.2)" (sign-ins since 2026-12-09). */
  label?: string;
  /** iCloud Private Relay, a VPN: the city is only roughly where the person was. */
  network?: string | null;
  /** When the session ended, and why: signed out on that device, or replaced by a newer sign-in. */
  endedAt?: FirestoreDate | null;
  endReason?: "signed out" | "replaced" | (string & {});
  endedBy?: string;
}

/** The answer-related fields of `users/{uid}` (SavedAnswersCard). */
export interface ApplicantAnswersDoc {
  /** Answers to the grouped questions only the person can answer, by question key. */
  applicantFacts?: Record<string, string>;
  /** Older: answers learned from pages (no longer used by forms). */
  savedAnswers?: Record<string, unknown>;
  /** Older: the per-wording waiting list (no longer used by forms). */
  missingAnswers?: Record<string, unknown>;
}

/** A Firestore Timestamp, or anything else with `toDate()`. */
export function hasToDate(value: unknown): value is { toDate: () => Date } {
  return typeof (value as { toDate?: unknown } | null | undefined)?.toDate === "function";
}
