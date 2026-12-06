"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { doc, getDoc, serverTimestamp, setDoc, collection, query, orderBy, limit, onSnapshot } from "firebase/firestore";
import { getIdToken, linkWithPhoneNumber, RecaptchaVerifier, type ConfirmationResult } from "firebase/auth";
import { Check, Copy, Monitor, Plus, Puzzle, Smartphone, Tablet, Trash2 } from "lucide-react";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { Section } from "@astryxdesign/core/Section";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StackItem } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { db, messaging, auth } from "../firebase";
import { getToken } from "firebase/messaging";
import { useToast } from "../components/Toast/ToastProvider";
import OtpInput from "../components/OtpInput";
import PhoneInput from "../components/PhoneInput";
import { diceBearUrl, getCachedAvatarUrl } from "../utils/avatar";
import { ADMIN_UID } from "../lib/constants";
import { track } from "../lib/analytics";
import ResumeProfileSection from "../components/Resume/ResumeProfileSection";
import JobTypesCard from "../components/JobTypesCard";
import SkipCompaniesCard from "../components/SkipCompaniesCard";
import SavedAnswersCard from "../components/SavedAnswersCard";
import { contactFromUser, downloadResumePdf, downloadResumeTex, profileToResume } from "../lib/resumeDownloads";
import type { AuthUser, UserMeta } from "../types";
import {
  hasToDate,
  type ApplicationEducation,
  type EducationSource,
  type ParseResumeResponse,
  type ProfileForm,
  type ProfileTextField,
  type ResumeFileFormat,
  type SavedResume,
  type SessionRecord,
} from "../types/profile";

interface ProfileProps {
  user: AuthUser;
  /** Live `users/{uid}` document; null until loaded or when missing. */
  userMeta: UserMeta | null;
}

// The invisible reCAPTCHA for phone linking is kept on window (as on the Login page).
type RecaptchaWindow = Window & { recaptchaVerifier?: RecaptchaVerifier | null };
const recaptchaWindow = (): RecaptchaWindow => window;

// ─── Constants ─────────────────────────────────────────────────────────────────
const PARSE_RESUME_URL =
  `https://us-central1-${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.cloudfunctions.net/parseResume`;
const GEN_PRONUNCIATION_URL =
  `https://us-central1-${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.cloudfunctions.net/generateNamePronunciation`;


// ─── URL Slug Helpers ──────────────────────────────────────────────────────────
function toLinkedInSlug(url = "") {
  const m = url.match(/linkedin\.com(\/in\/[^/?#\s]+)/i);
  return m ? m[1] : url;
}
function fromLinkedInSlug(slug = "") {
  if (!slug) return "";
  if (slug.startsWith("http")) return slug;
  return "https://linkedin.com" + (slug.startsWith("/") ? slug : "/in/" + slug);
}
function toGithubSlug(url = "") {
  const m = url.match(/github\.com(\/[^/?#\s]+)/i);
  return m ? m[1] : url;
}
function fromGithubSlug(slug = "") {
  if (!slug) return "";
  if (slug.startsWith("http")) return slug;
  return "https://github.com" + (slug.startsWith("/") ? slug : "/" + slug);
}

// ─── Phone Formatter ───────────────────────────────────────────────────────────
function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  // strip leading country code 1 if present
  const local = digits.startsWith("1") ? digits.slice(1) : digits;
  const d = local.slice(0, 10);
  if (d.length === 0) return "";
  if (d.length <= 3) return `+1 (${d}`;
  if (d.length <= 6) return `+1 (${d.slice(0, 3)}) ${d.slice(3)}`;
  return `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}


// ─── Settings section ──────────────────────────────────────────────────────────
// One settings group: a heading with supporting text, then its controls.
interface SettingsSectionProps {
  title: string;
  description?: string;
  children: ReactNode;
}

function SettingsSection({ title, description, children }: SettingsSectionProps) {
  return (
    <Section variant="transparent" padding={0} paddingBlock={8} dividers={["bottom"]}>
      <VStack gap={6}>
        <VStack gap={1}>
          <Heading level={3} accessibilityLevel={2}>{title}</Heading>
          {description && <Text type="supporting" color="secondary">{description}</Text>}
        </VStack>
        {children}
      </VStack>
    </Section>
  );
}

// ─── Options ───────────────────────────────────────────────────────────────────
const PRONOUN_OPTIONS = ["He/Him", "She/Her", "They/Them", "He/They", "She/They", "Ze/Zir", "Prefer not to say"];
const OPT_OPTIONS = [{ label: "Not set", value: "" }, "Initial OPT", "STEM OPT"];
const HS_RANK_OPTIONS = [{ label: "Not set", value: "" }, "Top 0.01% in the region", "Top 0.1% in the region", "Top 1% in the region", "Top 5% at school", "Top 10% at school", "Top 20% at school", "Top 50% at school", "Not a strength"];
const CLEARANCE_STATUS_OPTIONS = ["None", "Active", "Inactive / Expired", "Eligible"];
const CLEARANCE_LEVEL_OPTIONS = ["None", "Confidential", "Secret", "Top Secret (TS)", "TS/SCI", "TS/SCI with CI Poly", "TS/SCI with Full Poly", "Other"];

const YES_NO_QUESTIONS = [
  { key: "workAuthorized", label: "Are you legally authorized to work in the US?" },
  { key: "requiresSponsorship", label: "Will you now or in the future require visa sponsorship?" },
  { key: "usPersonExportControl", label: "Are you a U.S. Person for export control purposes? (U.S. citizen, LPR, asylee, or refugee)" },
  { key: "willingToRelocate", label: "Are you willing to relocate?" },
  { key: "willingToWorkHybrid", label: "Are you open to hybrid / in-office work arrangements?" },
  { key: "smsConsent", label: "Do you consent to receive SMS/text messages about your application?" },
  { key: "driversLicense", label: "Do you have a valid U.S. driver's license?" },
  { key: "willingToTravel", label: "Are you willing to travel for work?" },
  { key: "employmentAgreements", label: "Are you bound by a non-compete, non-solicit or similar agreement?" },
  { key: "priorGovernmentEmployment", label: "Have you worked for a government (federal, state or local) in the last 5 years?" },
  { key: "outsideActivities", label: "Do you sit on a company board, own a business, or have a second job?" },
  { key: "everTerminated", label: "Have you ever been fired or asked to resign?" },
  { key: "criminalHistory", label: "Have you ever been convicted of a felony or other crime, or are you under indictment?" },
  { key: "aiUsageDisclosure", label: "Did you use AI to write or complete your applications?" },
  { key: "onStudentVisa", label: "Are you working on an F-1 student visa (OPT / STEM OPT)?" },
  { key: "currentlyH1B", label: "Do you currently hold an H-1B visa?" },
  { key: "aiConsent", label: "May companies use AI tools to review your application?" },
  { key: "futureRolesConsent", label: "May companies consider you for other or future roles?" },
] satisfies { key: ProfileTextField; label: string }[];

const EEO_FIELDS = [
  { key: "eeoGender", label: "Gender identity", options: ["Male", "Female", "Non-binary / third gender", "Prefer to self-describe", "Decline to self-identify"] },
  { key: "eeoEthnicity", label: "Race / ethnicity", options: ["Hispanic or Latino", "White (Not Hispanic or Latino)", "Black or African American", "Asian", "Native Hawaiian or Other Pacific Islander", "American Indian or Alaska Native", "Two or More Races", "Decline to self-identify"] },
  { key: "eeoVeteran", label: "Veteran status", options: ["I am a protected veteran", "I am not a protected veteran", "Decline to self-identify"] },
  { key: "eeoDisability", label: "Disability status", options: ["Yes, I have a disability (or previously had one)", "No, I don't have a disability", "Decline to self-identify"] },
] satisfies { key: ProfileTextField; label: string; options: string[] }[];

// The device a session signed in from, as a Lucide icon.
function deviceIconFor(deviceType: string, os: string) {
  if (deviceType === "Extension") return Puzzle;
  if (deviceType === "Mobile" || /ios|android/i.test(os)) return Smartphone;
  if (deviceType === "Tablet" || /ipadOS/i.test(os)) return Tablet;
  return Monitor;
}

// ─── Main Profile Page ─────────────────────────────────────────────────────────
// The resume's content, keys sorted, without its save stamps: equal keys mean nothing changed.
function resumeContentKey(r: Record<string, unknown> | null | undefined): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object" && !(v instanceof Date) && typeof (v as { toMillis?: unknown }).toMillis !== "function") {
      const o = v as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, norm(o[k])]));
    }
    return v;
  };
  const { savedAt, updatedAt, ...rest } = r || {};
  return JSON.stringify(norm(rest));
}

export default function Profile({ user, userMeta }: ProfileProps) {
  const { showToast } = useToast();

  const [formData, setFormData] = useState<ProfileForm>({
    firstName: "", lastName: "", middleName: "",
    country: "United States", addressLine1: "", addressLine2: "",
    city: "", region: "", postalCode: "",
    phone: "", linkedin: "",
    github: "", portfolio: "",
    availability: "", hourlyRate: "", salaryExpectation: "", visaType: "H-1B", citizenshipCountry: "", startupCompanies: "", gpa: "", satScore: "", actScore: "",
    workAuthorized: "Yes", requiresSponsorship: "No", smsConsent: "No", usPersonExportControl: "Yes",
    willingToRelocate: "No", willingToWorkHybrid: "Yes", driversLicense: "", pronouns: "", namePronunciation: "",
    employmentAgreements: "", priorGovernmentEmployment: "", everTerminated: "", criminalHistory: "", aiUsageDisclosure: "", currentlyH1B: "", onStudentVisa: "", optStage: "", hsMath: "", hsLanguage: "", hsEvidence: "", outsideActivities: "", willingToTravel: "", aiConsent: "", futureRolesConsent: "", otherNames: "",
    clearanceStatus: "None", clearanceLevel: "None",
    eeoGender: "Decline to self-identify",
    eeoEthnicity: "Decline to self-identify",
    eeoVeteran: "I am not a protected veteran",
    eeoDisability: "No, I don't have a disability",
    applicationEducation: [], certifications: "",
  });
  const [generatingPronunciation, setGeneratingPronunciation] = useState(false);
  const [busy, setBusy] = useState(false);

  const [pushStatus, setPushStatus] = useState<NotificationPermission | "unsupported">(typeof Notification !== "undefined" ? Notification.permission : "unsupported");

  const [savedResumeFull, setSavedResumeFull] = useState<SavedResume | null>(null);
  const [aiScoringEnabled, setAiScoringEnabled] = useState(true);
  const [togglingAi, setTogglingAi] = useState(false);
  const isAdmin = user?.uid === ADMIN_UID;
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [sessionsError, setSessionsError] = useState(false);
  
  // Phone Auth Linking
  const [linkPhoneTo, setLinkPhoneTo] = useState("");
  const [linkOtp, setLinkOtp] = useState("");
  const [linkConfirmation, setLinkConfirmation] = useState<ConfirmationResult | null>(null);
  const [linkingBusy, setLinkingBusy] = useState(false);


  useEffect(() => {
    if (!user?.uid) return;
    getDoc(doc(db, "users", user.uid, "resume", "profile")).then((snap) => {
      if (snap.exists()) setSavedResumeFull(snap.data() as SavedResume);
    });
    getDoc(doc(db, "users", user.uid, "settings", "preferences")).then((snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (typeof data.aiScoringEnabled === "boolean") {
          setAiScoringEnabled(data.aiScoringEnabled);
        }
      }
    });

    const sessionsRef = collection(db, "users", user.uid, "sessionHistory");
    const qSessions = query(sessionsRef, orderBy("loginAt", "desc"), limit(5));
    const unsubSessions = onSnapshot(qSessions, (snap) => {
      setSessions(snap.docs.map((d): SessionRecord => ({ id: d.id, ...d.data() })));
      setSessionsLoaded(true);
      setSessionsError(false);
    }, () => { setSessionsLoaded(true); setSessionsError(true); });

    return () => {
      unsubSessions();
    };
  }, [user?.uid]);

  async function handleToggleAiScoring() {
    if (isAdmin) return;
    setTogglingAi(true);
    const next = !aiScoringEnabled;
    try {
      await setDoc(doc(db, "users", user.uid, "settings", "preferences"), { aiScoringEnabled: next }, { merge: true });
      setAiScoringEnabled(next);
      track("ai_scoring_toggled", { enabled: next });
      showToast(next ? "AI features enabled" : "AI features disabled", "success");
    } catch {
      showToast("Failed to update setting", "error");
    } finally {
      setTogglingAi(false);
    }
  }

  useEffect(() => {
    if (userMeta) {
      const meta = userMeta;
      // Older documents hold visaStatus as an object ({ student: true }); newer ones as text.
      const legacyVisa = userMeta.visaStatus;
      const legacyStudent = typeof legacyVisa === "object" && legacyVisa !== null && !!legacyVisa.student;
      const educationSource: EducationSource[] = meta.applicationEducation?.length ? meta.applicationEducation : (savedResumeFull?.education || []);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the form is filled from the user document once it loads
      setFormData({
        firstName: meta.firstName || "",
        lastName: meta.lastName || "",
        middleName: meta.middleName || "",
        country: meta.country || "United States",
        addressLine1: meta.addressLine1 || "",
        addressLine2: meta.addressLine2 || "",
        city: meta.city || "",
        region: meta.region || "",
        postalCode: meta.postalCode || "",
        phone: user?.phoneNumber ? formatPhone(user.phoneNumber) : formatPhone(meta.phone || ""),
        linkedin: toLinkedInSlug(meta.linkedin || ""),
        github: toGithubSlug(meta.github || ""),
        portfolio: meta.portfolio || "",
        availability: meta.availability || "",
        hourlyRate: meta.hourlyRate || "",
        salaryExpectation: meta.salaryExpectation || "",
        visaType: meta.visaType || "H-1B",
        citizenshipCountry: meta.citizenshipCountry || "",
        startupCompanies: meta.startupCompanies || "",
        gpa: meta.gpa || "",
        satScore: meta.satScore || "",
        actScore: meta.actScore || "",
        workAuthorized: meta.workAuthorized || "Yes",
        requiresSponsorship: meta.requiresSponsorship || "No",
        smsConsent: meta.smsConsent || "No",
        usPersonExportControl: meta.usPersonExportControl || "Yes",
        willingToRelocate: meta.willingToRelocate || "No",
        willingToWorkHybrid: meta.willingToWorkHybrid || "Yes",
        driversLicense: meta.driversLicense || "",
        employmentAgreements: meta.employmentAgreements || "",
        priorGovernmentEmployment: meta.priorGovernmentEmployment || "",
        everTerminated: meta.everTerminated || "",
        criminalHistory: meta.criminalHistory || "",
        aiUsageDisclosure: meta.aiUsageDisclosure || "",
        currentlyH1B: meta.currentlyH1B || "",
        onStudentVisa: meta.onStudentVisa || (legacyStudent ? "Yes" : ""),
        optStage: meta.optStage || "",
        hsMath: meta.hsMath || "",
        hsLanguage: meta.hsLanguage || "",
        hsEvidence: meta.hsEvidence || "",
        outsideActivities: meta.outsideActivities || "",
        willingToTravel: meta.willingToTravel || "",
        aiConsent: meta.aiConsent || "",
        futureRolesConsent: meta.futureRolesConsent || "",
        otherNames: meta.otherNames || "",
        pronouns: meta.pronouns || "",
        namePronunciation: meta.namePronunciation || "",
        clearanceStatus: meta.clearanceStatus || "None",
        clearanceLevel: meta.clearanceLevel || "None",
        eeoGender: meta.eeoGender || "Decline to self-identify",
        eeoEthnicity: meta.eeoEthnicity || "Decline to self-identify",
        eeoVeteran: meta.eeoVeteran || "I am not a protected veteran",
        eeoDisability: meta.eeoDisability || "No, I don't have a disability",
        // Education and certifications for applications; until saved here,
        // they start from the resume.
        applicationEducation: educationSource
          // GPA is per school now; the old single GPA belongs to the latest (first) school.
          .map((e, i): ApplicationEducation => ({ institution: e.institution || e.school || "", degree: e.degree || "", field: e.field || e.major || "", startDate: e.startDate || "", endDate: e.endDate || "", gpa: e.gpa || (i === 0 ? meta.gpa || "" : "") })),
        certifications: (meta.certifications?.length ? meta.certifications : (savedResumeFull?.certifications || [])).join("\n"),
      });
    }
  }, [userMeta, user?.phoneNumber, savedResumeFull]);

  async function handleGeneratePronunciation() {
    const name = `${formData.firstName} ${formData.lastName}`.trim();
    if (!name) { showToast("Enter your name first", "error"); return; }
    setGeneratingPronunciation(true);
    try {
      const idToken = await getIdToken(user);
      const res = await fetch(GEN_PRONUNCIATION_URL, {
        method: "POST",
        headers: {
          "X-Session-Token": localStorage.getItem("jw_session_token") || "", "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ name }),
      });
      const json = await res.json();
      if (json.pronunciation) setFormData(f => ({ ...f, namePronunciation: json.pronunciation }));
    } catch {
      showToast("Could not generate pronunciation", "error");
    } finally {
      setGeneratingPronunciation(false);
    }
  }


  async function handleSave(e?: FormEvent<HTMLFormElement>) {
    if (e) e.preventDefault();
    setBusy(true);
    try {
      const applicationEducation = formData.applicationEducation
        .map((e): Record<string, string> => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, String(v || "").trim()])))
        .filter((e) => e.institution || e.degree);
      const saveData = {
        ...formData,
        linkedin: fromLinkedInSlug(formData.linkedin),
        github: fromGithubSlug(formData.github),
        fullName: `${formData.firstName} ${formData.lastName}`.trim(),
        applicationEducation,
        certifications: formData.certifications.split("\n").map((c) => c.trim()).filter(Boolean),
        updatedAt: serverTimestamp(),
        // Forms ask "University" on its own: the first school above.
        university: applicationEducation[0]?.institution || userMeta?.university || "",
        // "GPA" asked on its own: the latest school's (forms and older code read profile.gpa).
        gpa: applicationEducation[0]?.gpa || "",
      };
      await setDoc(doc(db, "users", user.uid), saveData, { merge: true });
      showToast("Profile updated successfully", "success");
    } catch {
      showToast("Failed to update profile", "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleEnablePush() {
    if (typeof Notification === "undefined") { showToast("Not supported.", "error"); return; }
    try {
      const permission = await Notification.requestPermission();
      setPushStatus(permission);
      if (permission === "granted" && messaging) {
        const token = await getToken(messaging, { vapidKey: process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY });
        if (token) {
          await setDoc(doc(db, "users", user.uid), { fcmTokens: [token] }, { merge: true });
          showToast("Notifications enabled", "success");
        }
      }
    } catch { showToast("Failed to enable notifications", "error"); }
  }

  useEffect(() => {
    const w = recaptchaWindow();
    if (!w.recaptchaVerifier && document.getElementById('link-recaptcha-container')) {
      w.recaptchaVerifier = new RecaptchaVerifier(auth, 'link-recaptcha-container', {
        size: 'invisible'
      });
    }

    return () => {
      if (w.recaptchaVerifier) {
        w.recaptchaVerifier.clear();
        w.recaptchaVerifier = null;
      }
    };
  }, []);

  async function handleSendLinkOTP() {
    if (!linkPhoneTo) { showToast("Enter a phone number (e.g. +15555555555)", "error"); return; }
    setLinkingBusy(true);
    try {
      // Missing verifier (cleared after a failed send): Firebase rejects and the catch below reports it.
      const confirmation = await linkWithPhoneNumber(user, linkPhoneTo, recaptchaWindow().recaptchaVerifier as RecaptchaVerifier);
      setLinkConfirmation(confirmation);
      showToast("Code sent by SMS", "success");
    } catch (e) {
      console.error(e);
      showToast((e as Error).message || "Failed to send OTP", "error");
      const w = recaptchaWindow();
      if (w.recaptchaVerifier) { w.recaptchaVerifier.clear(); w.recaptchaVerifier = null; }
    } finally {
      setLinkingBusy(false);
    }
  }

  async function handleVerifyLinkOTP() {
    if (!linkOtp || !linkConfirmation) return;
    setLinkingBusy(true);
    try {
      await linkConfirmation.confirm(linkOtp);
      showToast("Phone number linked", "success");
      setLinkConfirmation(null);
      setLinkPhoneTo("");
      setLinkOtp("");
      
      // Auto-save the linked phone to Firestore userMeta
      if (user?.uid) {
        await setDoc(doc(db, "users", user.uid), { phone: linkPhoneTo }, { merge: true });
      }
    } catch (e) {
      console.error(e);
      showToast("Invalid or expired OTP", "error");
    } finally {
      setLinkingBusy(false);
    }
  }

  // ── Your resume: read a PDF/Word file, save, download ──
  // (LaTeX is parsed in the browser by ResumeProfileSection; only PDF/Word
  // needs the server, which also keeps a copy of the file for the extension.)
  async function readResumeFile(file: File): Promise<Partial<SavedResume>> {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const fd = new FormData();
    fd.append("resume", file);
    const idToken = await getIdToken(user);
    const resp = await fetch(PARSE_RESUME_URL, {
      method: "POST",
      headers: { "X-Session-Token": localStorage.getItem("jw_session_token") || "", Authorization: `Bearer ${idToken}` },
      body: fd,
    });
    const data: ParseResumeResponse = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) {
      track("resume_parse_failed", { file_type: ext, reason: String(data.error || resp.status).slice(0, 80) });
      throw new Error(data.error || "We couldn't read that file. Try a PDF or Word file.");
    }
    track("resume_parsed", { file_type: ext, file_size_kb: Math.round(file.size / 1024) });
    return { ...data.parsed, resumeUrl: data.parsed?.resumeUrl || null };
  }

  async function saveResume(draft: SavedResume): Promise<void> {
    // Skill groups are what the user edits; the flat list is derived for scoring.
    const groups = (draft.skillGroups?.length ? draft.skillGroups : (draft.skills?.length ? [{ label: "Skills", skills: draft.skills }] : []))
      .map((g) => ({ label: String(g.label || "").trim() || "Skills", skills: (g.skills || []).map((x) => String(x).trim()).filter(Boolean) }))
      .filter((g) => g.skills.length);
    const content: SavedResume = {
      ...draft,
      skillGroups: groups,
      skills: [...new Set(groups.flatMap((g) => g.skills))],
    };
    const payload: Record<string, unknown> = {
      ...content,
      savedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    // updatedAt is the resume's version: a new one makes every job score
    // stale and re-assessed. A save that changed nothing keeps the old one.
    const unchanged = savedResumeFull && resumeContentKey(payload) === resumeContentKey(savedResumeFull);
    if (unchanged) delete payload.updatedAt;
    try {
      await setDoc(doc(db, "users", user.uid, "resume", "profile"), payload, { merge: true });
      // Mirror the stored file on the user doc for quick extension access.
      if (draft.resumeUrl) {
        await setDoc(doc(db, "users", user.uid), { resumeUrl: draft.resumeUrl, resumeFileName: draft.fileName || "" }, { merge: true });
      }
      setSavedResumeFull({ ...content, savedAt: new Date(), updatedAt: unchanged ? savedResumeFull?.updatedAt ?? null : null });
      track("resume_saved");
      showToast("Resume saved", "success");
    } catch (err) {
      showToast("Couldn't save your resume. Please try again.", "error");
      throw err;
    }
  }

  async function downloadResume(profile: SavedResume, format: ResumeFileFormat): Promise<void> {
    const contact = contactFromUser(user, userMeta);
    const resume = profileToResume(profile);
    const base = `${contact.name || profile.header?.name || "My"} - Resume`;
    let renderer: string = "tex";
    if (format === "tex") downloadResumeTex(resume, contact, base);
    else {
      // The local PDF fallback loads its drawing code on demand; say so if that fails.
      try { renderer = await downloadResumePdf(resume, contact, base); }
      catch { showToast("Could not create the PDF. Check your connection and try again.", "error"); return; }
    }
    track("resume_downloaded", { format, renderer });
  }


  const avatarSeed = user?.uid || user?.email || userMeta?.fullName || "anon";
  const field = (key: ProfileTextField) => ({
    value: formData[key],
    onChange: (value: string) => setFormData((f) => ({ ...f, [key]: value })),
  });
  const pick = (key: ProfileTextField) => ({
    value: formData[key],
    onChange: (value: string | null) => setFormData((f) => ({ ...f, [key]: value ?? "" })),
  });

  return (
    <VStack gap={0} maxWidth={960} className="mx-auto w-full px-4 py-8 sm:px-6">

      {/* ═══ PROFILE HEADER ═══ */}
      <HStack gap={4} vAlign="center" className="pb-8 border-b border-border">
        <Avatar
          src={userMeta?.avatarUrl || getCachedAvatarUrl(user?.uid) || diceBearUrl(avatarSeed)}
          fallbackSrc={diceBearUrl(avatarSeed)}
          name={userMeta?.fullName || user?.email || "User avatar"}
          size={64}
          shape="rounded"
          tooltip={false}
        />
        <StackItem size="fill" className="min-w-0">
          <VStack gap={1}>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Heading level={1} maxLines={1}>{userMeta?.fullName || "Your profile"}</Heading>
              {user?.emailVerified && <Token label="Verified" color="green" size="sm" icon={<Icon icon={Check} />} />}
            </HStack>
            <Text color="secondary" maxLines={1}>{user?.email}</Text>
          </VStack>
        </StackItem>
      </HStack>

      {/* ═══ PERSONAL INFORMATION ═══ */}
      <SettingsSection
        title="Personal information"
        description="These details help us tailor job recommendations to your background."
      >
        <form onSubmit={handleSave}>
          <FormLayout>
            <Grid columns={{ minWidth: 200, max: 3 }} gap={4}>
              <TextInput label="First name" htmlName="firstName" {...field("firstName")} autoComplete="given-name" placeholder="Jane" />
              <TextInput label="Middle name" htmlName="middleName" isOptional {...field("middleName")} autoComplete="additional-name" placeholder="Marie" />
              <TextInput label="Last name" htmlName="lastName" {...field("lastName")} autoComplete="family-name" placeholder="Smith" />
            </Grid>
            <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
              <TextInput label="Email address" type="email" value={user?.email || ""} isReadOnly />
              <TextInput
                label="Phone number"
                type="tel"
                htmlName="phone"
                value={formData.phone}
                onChange={(v) => setFormData((f) => ({ ...f, phone: formatPhone(v) }))}
                isDisabled={!!user?.phoneNumber}
                disabledMessage="Your sign-in phone number. It can't be changed here."
                autoComplete="tel"
                placeholder="+1 (555) 000-0000"
              />
              <TextInput label="Country" htmlName="country" {...field("country")} autoComplete="country-name" placeholder="United States" />
            </Grid>
            <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
              <TextInput label="Address line 1" htmlName="addressLine1" {...field("addressLine1")} autoComplete="address-line1" placeholder="123 Main St" />
              <TextInput label="Address line 2" htmlName="addressLine2" {...field("addressLine2")} autoComplete="address-line2" placeholder="Apt, suite, unit…" />
            </Grid>
            <Grid columns={{ minWidth: 160, max: 3 }} gap={4}>
              <TextInput label="City" htmlName="city" {...field("city")} />
              <TextInput label="State / province" htmlName="region" {...field("region")} />
              <TextInput label="ZIP code" htmlName="postalCode" {...field("postalCode")} />
            </Grid>
            <HStack>
              <Button type="submit" variant="primary" label="Save personal info" isLoading={busy} />
            </HStack>
          </FormLayout>
        </form>
      </SettingsSection>

      {/* ═══ APPLICATION DEFAULTS ═══ */}
      <SettingsSection
        title="Application defaults"
        description="What application forms ask on every job site, filled from here."
      >
        <form onSubmit={handleSave}>
          <VStack gap={8}>
            <FormLayout>
              <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
                <Selector label="Pronouns" htmlName="pronouns" options={PRONOUN_OPTIONS} {...pick("pronouns")} />
                <HStack gap={2} vAlign="end">
                  <StackItem size="fill" className="min-w-0">
                    <TextInput label="Name pronunciation" htmlName="namePronunciation" {...field("namePronunciation")} placeholder="e.g. Ah-kash Rah-mah-sah-nee" />
                  </StackItem>
                  <Button label="Generate" onClick={handleGeneratePronunciation} isLoading={generatingPronunciation} />
                </HStack>
              </Grid>

              <Grid columns={{ minWidth: 200, max: 3 }} gap={4}>
                <TextInput label="LinkedIn URL" htmlName="linkedin" value={formData.linkedin}
                  onChange={(v) => setFormData((f) => ({ ...f, linkedin: toLinkedInSlug(v) }))} placeholder="/in/akash-ramasani" />
                <TextInput label="GitHub URL" htmlName="github" value={formData.github}
                  onChange={(v) => setFormData((f) => ({ ...f, github: toGithubSlug(v) }))} placeholder="/akash-ramasani" />
                <TextInput label="Portfolio / website" htmlName="portfolio" {...field("portfolio")} placeholder="akashramasani.com" />
              </Grid>

              <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
                <TextInput label="Availability / start date" htmlName="availability" {...field("availability")} placeholder="Immediately / 2 weeks / 1 month…" />
                <TextInput label="Hourly rate" htmlName="hourlyRate" {...field("hourlyRate")} placeholder="75 USD per hour" />
                <TextInput label="Salary expectation" htmlName="salaryExpectation" {...field("salaryExpectation")} placeholder="120,000 USD base, flexible" />
                <TextInput label="Visa you would need" htmlName="visaType" {...field("visaType")} placeholder="H-1B" />
                <TextInput label="Citizenship" htmlName="citizenshipCountry" {...field("citizenshipCountry")} placeholder="India" />
                <TextInput label="Startups you worked at" htmlName="startupCompanies" {...field("startupCompanies")} placeholder="Runn Technologies" />
              </Grid>
            </FormLayout>

            {/* Yes/No questions, one row each. */}
            <VStack gap={3}>
              {YES_NO_QUESTIONS.map(({ key, label }, i) => (
                <VStack key={key} gap={3}>
                  {i > 0 && <Divider />}
                  <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
                    <StackItem size="fill" className="min-w-0 basis-64">
                      <Text>{label}</Text>
                    </StackItem>
                    <SegmentedControl label={label} size="sm" value={formData[key]} onChange={(v) => setFormData((f) => ({ ...f, [key]: v }))}>
                      <SegmentedControlItem value="Yes" label="Yes" />
                      <SegmentedControlItem value="No" label="No" />
                    </SegmentedControl>
                  </HStack>
                </VStack>
              ))}
            </VStack>

            <FormLayout>
              {formData.onStudentVisa === "Yes" && (
                <Selector label="Which OPT are you on now?" htmlName="optStage" options={OPT_OPTIONS} placeholder="Not set" {...pick("optStage")} />
              )}
              <TextInput label="Other names you have used" description="Leave empty if none." htmlName="otherNames" {...field("otherNames")} placeholder="For example a maiden name" />
            </FormLayout>

            {/* High school results: some forms (Canonical) rank each subject and
                ask for evidence. Answered only from here, never guessed. */}
            <VStack gap={4}>
              <Heading level={4} accessibilityLevel={3}>High school results</Heading>
              <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
                <Selector label="Mathematics" htmlName="hsMath" options={HS_RANK_OPTIONS} placeholder="Not set" {...pick("hsMath")} />
                <Selector label="Native language" htmlName="hsLanguage" options={HS_RANK_OPTIONS} placeholder="Not set" {...pick("hsLanguage")} />
              </Grid>
              <TextArea
                label="Evidence, in your own words"
                description="Marks, board, ranks, entrance exams."
                htmlName="hsEvidence"
                rows={3}
                {...field("hsEvidence")}
                placeholder="For example: 12th grade, Board of Intermediate Education: 96%, 75/75 in mathematics. EAMCET rank 4,512 of about 200,000."
              />
            </VStack>

            {/* Security clearance */}
            <VStack gap={4}>
              <Heading level={4} accessibilityLevel={3}>Security clearance</Heading>
              <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
                <Selector label="Clearance status" htmlName="clearanceStatus" options={CLEARANCE_STATUS_OPTIONS} {...pick("clearanceStatus")} />
                <Selector
                  label="Clearance level"
                  htmlName="clearanceLevel"
                  options={CLEARANCE_LEVEL_OPTIONS}
                  {...pick("clearanceLevel")}
                  isDisabled={formData.clearanceStatus === "None"}
                  disabledMessage="Set a clearance status first."
                />
              </Grid>
            </VStack>

            {/* Education + Certifications, as forms ask for them (with dates). */}
            <VStack gap={4}>
              <HStack gap={2} vAlign="center" hAlign="between">
                <Heading level={4} accessibilityLevel={3}>Education</Heading>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Icon icon={Plus} />}
                  label="Add school"
                  onClick={() => setFormData((f) => ({ ...f, applicationEducation: [...f.applicationEducation, { institution: "", degree: "", field: "", startDate: "", endDate: "", gpa: "" }] }))}
                />
              </HStack>
              {formData.applicationEducation.map((ed, i) => {
                const setEd = (patch: Partial<ApplicationEducation>) => setFormData((f) => ({ ...f, applicationEducation: f.applicationEducation.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
                return (
                  <VStack key={i} gap={3} className="border-t border-border pt-4">
                    <HStack gap={2} vAlign="center" hAlign="between">
                      <Text weight="semibold" maxLines={1}>{ed.institution || `School ${i + 1}`}</Text>
                      <IconButton
                        variant="ghost"
                        size="sm"
                        label="Remove school"
                        tooltip="Remove school"
                        icon={<Icon icon={Trash2} />}
                        onClick={() => setFormData((f) => ({ ...f, applicationEducation: f.applicationEducation.filter((_, j) => j !== i) }))}
                      />
                    </HStack>
                    <Grid columns={{ minWidth: 240, max: 2 }} gap={3}>
                      <TextInput label="School" value={ed.institution} onChange={(v) => setEd({ institution: v })} />
                      <TextInput label="Degree" placeholder="e.g. Master of Science" value={ed.degree} onChange={(v) => setEd({ degree: v })} />
                      <TextInput label="Field of study" placeholder="e.g. Computer Science" value={ed.field} onChange={(v) => setEd({ field: v })} />
                      <Grid columns={{ minWidth: 96, max: 3 }} gap={3}>
                        <TextInput label="Start" placeholder="Aug 2024" value={ed.startDate} onChange={(v) => setEd({ startDate: v })} />
                        <TextInput label="End" placeholder="May 2026" value={ed.endDate} onChange={(v) => setEd({ endDate: v })} />
                        <TextInput label="GPA" placeholder="3.6" value={ed.gpa || ""} onChange={(v) => setEd({ gpa: v })} />
                      </Grid>
                    </Grid>
                  </VStack>
                );
              })}
              {!formData.applicationEducation.length && <Text type="supporting" color="secondary">No schools yet.</Text>}
              <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
                <TextInput label="SAT score" htmlName="satScore" {...field("satScore")} placeholder="Leave blank if none" />
                <TextInput label="ACT score" htmlName="actScore" {...field("actScore")} placeholder="Leave blank if none" />
              </Grid>
              <TextArea
                label="Certifications"
                description="One per line."
                htmlName="certifications"
                rows={3}
                {...field("certifications")}
                placeholder="e.g. AWS Certified Solutions Architect – Associate"
              />
            </VStack>

            {/* EEO survey defaults */}
            <VStack gap={4}>
              <Heading level={4} accessibilityLevel={3}>EEO survey defaults</Heading>
              <Grid columns={{ minWidth: 240, max: 2 }} gap={4}>
                {EEO_FIELDS.map(({ key, label, options }) => (
                  <Selector key={key} label={label} htmlName={key} options={options} {...pick(key)} />
                ))}
              </Grid>
            </VStack>

            <HStack>
              <Button type="submit" variant="primary" label="Save defaults" isLoading={busy} />
            </HStack>
          </VStack>
        </form>
      </SettingsSection>

      {/* ═══ SAVED ANSWERS ═══ */}
      <SettingsSection
        title="Your answers for applications"
        description="The one place JobWatch answers application questions from, with your details above and your resume."
      >
        <SavedAnswersCard uid={user?.uid} notify={showToast} />
      </SettingsSection>

      {/* ═══ YOUR RESUME ═══ */}
      <SettingsSection
        title="Your resume"
        description="We use it to rank jobs for you and to make a version for each job you apply to."
      >
        <ResumeProfileSection
          saved={savedResumeFull}
          contact={contactFromUser(user, userMeta)}
          onReadFile={readResumeFile}
          onSave={saveResume}
          onDownload={downloadResume}
          notify={showToast}
        />
      </SettingsSection>

      {/* ═══ NOTIFICATIONS & ADVANCED ═══ */}
      <SettingsSection
        title="Notifications and advanced"
        description="Enable push alerts for new job postings and background syncs."
      >
        <VStack gap={6}>
          {/* Push notifications */}
          <HStack gap={4} vAlign="center" hAlign="between" wrap="wrap">
            <StackItem size="fill" className="min-w-0 basis-64">
              <VStack gap={0.5}>
                <Text weight="semibold">Push notifications</Text>
                <Text type="supporting" color="secondary">
                  {pushStatus === "granted" && "You'll be alerted when new jobs are posted."}
                  {pushStatus === "denied" && "Notifications are blocked in your browser settings."}
                  {pushStatus === "default" && "Get instant alerts for new openings."}
                </Text>
              </VStack>
            </StackItem>
            {pushStatus === "granted" ? (
              <Button label="Enabled" icon={<Icon icon={Check} />} onClick={handleEnablePush} />
            ) : (
              <Button variant="primary" label="Enable alerts" onClick={handleEnablePush} />
            )}
          </HStack>

          <Divider />

          {/* AI features */}
          <Switch
            label="AI features"
            description={
              isAdmin
                ? "Admin account. AI is always enabled."
                : aiScoringEnabled
                ? "AI is enabled for job scoring, cover letter generation, and the assistant."
                : "AI features are off. Jobs will be synced but not evaluated or analyzed."
            }
            value={isAdmin || aiScoringEnabled}
            onChange={() => { handleToggleAiScoring(); }}
            isLoading={togglingAi}
            isDisabled={isAdmin || togglingAi}
            disabledMessage={isAdmin ? "AI is always enabled for the admin account" : undefined}
            labelPosition="start"
            labelSpacing="spread"
            width="100%"
          />

          {(isAdmin || aiScoringEnabled) && (
            <>
              <Divider />
              <JobTypesCard user={user} />
            </>
          )}

          <Divider />
          <SkipCompaniesCard user={user} />

          <Divider />

          {/* User ID */}
          <VStack gap={2}>
            <VStack gap={0.5}>
              <Text weight="semibold">User ID</Text>
              <Text type="supporting" color="secondary">For the JobWatch MCP server.</Text>
            </VStack>
            <HStack gap={2} vAlign="center">
              <StackItem size="fill" className="min-w-0 truncate">
                <Code color="secondary">{user?.uid}</Code>
              </StackItem>
              <IconButton
                label="Copy user ID"
                tooltip="Copy user ID"
                icon={<Icon icon={Copy} />}
                onClick={() => { navigator.clipboard.writeText(user?.uid); showToast("Copied", "success"); }}
              />
            </HStack>
          </VStack>
        </VStack>
      </SettingsSection>

      {/* ═══ SECURITY & SESSIONS ═══ */}
      <SettingsSection
        title="Security and sign-in"
        description="Manage your sign-in methods and review recent active devices."
      >
        <VStack gap={8}>
          <VStack gap={4}>
            <Heading level={4} accessibilityLevel={3}>Sign-in methods</Heading>
            <VStack gap={0.5}>
              <Text weight="semibold">Email address</Text>
              <Text color="secondary">{user?.email}</Text>
            </VStack>
            <Divider />
            <VStack gap={3}>
              <VStack gap={0.5}>
                <Text weight="semibold">Phone number</Text>
                {user?.phoneNumber ? (
                  <HStack gap={2} vAlign="center" wrap="wrap">
                    <Text color="secondary" hasTabularNumbers>{formatPhone(user.phoneNumber)}</Text>
                    <Token label="Linked" color="green" size="sm" />
                  </HStack>
                ) : (
                  <Text color="secondary">Add a phone number to sign in with a code sent by SMS instead of a password.</Text>
                )}
              </VStack>

              {!user?.phoneNumber && (
                !linkConfirmation ? (
                  <HStack gap={3} vAlign="center" wrap="wrap">
                    <StackItem className="w-full max-w-xs">
                      <PhoneInput label="Phone number to link" value={linkPhoneTo} onChange={setLinkPhoneTo} disabled={linkingBusy} />
                    </StackItem>
                    <Button label="Send code" onClick={handleSendLinkOTP} isLoading={linkingBusy} />
                  </HStack>
                ) : (
                  <VStack gap={4}>
                    <VStack gap={2}>
                      <OtpInput label="Verification code" isLabelVisible value={linkOtp} onChange={setLinkOtp} disabled={linkingBusy} />
                      <Text type="supporting" color="secondary">Enter the code sent to {linkPhoneTo}.</Text>
                    </VStack>
                    <HStack gap={2}>
                      <Button variant="primary" label="Verify and link" onClick={handleVerifyLinkOTP} isLoading={linkingBusy} />
                      <Button variant="ghost" label="Cancel" onClick={() => setLinkConfirmation(null)} isDisabled={linkingBusy} />
                    </HStack>
                  </VStack>
                )
              )}
            </VStack>
          </VStack>

          <VStack gap={3}>
            <Heading level={4} accessibilityLevel={3}>Login history</Heading>
            {!sessionsLoaded ? (
              <VStack gap={2}>
                {[0, 1, 2].map((i) => <Skeleton key={i} height={48} index={i} />)}
              </VStack>
            ) : sessionsError ? (
              <Banner status="error" title="Couldn't load your login history." description="Reload the page to try again." collapsible={false} />
            ) : sessions.length === 0 ? (
              <EmptyState isCompact headingLevel={5} title="No session history available." />
            ) : (
              <List hasDividers edge="flush">
                {sessions.map((session, i) => {
                  // Read from nested deviceInfo (new) with fallback to top-level (old records)
                  const browser    = session.deviceInfo?.browser    || session.browser    || "Unknown Browser";
                  const os         = session.deviceInfo?.os         || session.os         || "Unknown OS";
                  const deviceType = session.deviceInfo?.deviceType || session.deviceType || "Desktop";
                  const location   = session.deviceInfo?.location   || session.location   || null;
                  const DeviceIcon = deviceIconFor(deviceType, os);
                  const where = location ? `${location} (${session.ip})` : session.ip;

                  return (
                    <ListItem
                      key={session.id}
                      startContent={<Icon icon={DeviceIcon} size="lg" color={i === 0 ? "success" : "secondary"} />}
                      label={`${browser} on ${os}`}
                      description={
                        <Text type="supporting" color="secondary">
                          {where}{" · "}
                          {hasToDate(session.loginAt)
                            ? <Timestamp value={session.loginAt.toDate().getTime()} format="date_time" />
                            : "Recently"}
                        </Text>
                      }
                      endContent={i === 0
                        ? <Token label="Current" color="green" size="sm" />
                        : <Token label="Revoked" color="red" size="sm" />}
                    />
                  );
                })}
              </List>
            )}
            <Text type="supporting" color="secondary">
              Signing in on a new device immediately revokes access on all other devices to protect your account.
            </Text>
          </VStack>
        </VStack>
      </SettingsSection>

      {/* Invisible reCAPTCHA host for phone linking (Firebase renders into it by id). */}
      <div id="link-recaptcha-container" />
    </VStack>
  );
}
