"use client";

import { ProfileSkeleton } from "../components/skeletons/PageSkeletons";
import AddressMap from "../components/AddressMap";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { doc, getDoc, getDocs, serverTimestamp, setDoc, collection, query, orderBy, limit, onSnapshot, where } from "firebase/firestore";
import { getIdToken, linkWithPhoneNumber, RecaptchaVerifier, type ConfirmationResult } from "firebase/auth";
import { auth } from "../firebase";
import { db } from "../firestore";
import { useToast } from "../components/Toast/ToastProvider";
import { CheckCircle2, Copy, Globe, Monitor, Plus, Puzzle, Smartphone, Sparkles, Tablet, X } from "lucide-react";
import {
  ActionButton,
  FormCard,
  FormField,
  PageHeader,
  PhoneInput,
  SectionCard,
  SubmitButton,
  TextInput,
  Textarea,
  VerificationCodeInput,
  cardDividerCls,
  cn,
  groupDescriptionCls,
  groupTitleCls,
  hintCls,
  labelCls,
  DateField,
  YesNoList,
  Badge,
  RowSkeleton,
} from "../components/kit";
// (Not part of "../components/kit": see the note at the top of its index.ts.)
import { Dropdown, type DropdownOption } from "../components/kit/Dropdown";
import { Reveal } from "../components/kit/Reveal";
import { ADMIN_UID } from "../lib/constants";
import { track } from "../lib/analytics";
import ResumeProfileSection from "../components/Resume/ResumeProfileSection";
import JobTypesCard from "../components/JobTypesCard";
import { PasswordCard, TwoFactorCard } from "../components/Security/SecurityCards";
import DeleteAccountCard from "../components/Security/DeleteAccountCard";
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
    availability: "", hourlyRate: "", salaryExpectation: "", visaType: "", citizenshipCountry: "", startupCompanies: "", gpa: "", satScore: "", actScore: "",
    workAuthorized: "", requiresSponsorship: "", smsConsent: "", usPersonExportControl: "",
    willingToRelocate: "", willingToWorkHybrid: "", driversLicense: "", pronouns: "", namePronunciation: "",
    employmentAgreements: "", priorGovernmentEmployment: "", everTerminated: "", criminalHistory: "", aiUsageDisclosure: "", currentlyH1B: "", onStudentVisa: "", optStage: "", currentVisaStatus: "", visaExpiration: "", stemEligible: "", hsMath: "", hsLanguage: "", hsEvidence: "", outsideActivities: "", willingToTravel: "", aiConsent: "", futureRolesConsent: "", otherNames: "",
    // Nothing is answered for a new account: every choice starts empty until the person makes it (2026-12-08: a new
    // account opened with H-1B, sponsorship No, hybrid Yes, the self-identification answers ... already set).
    clearanceStatus: "", clearanceLevel: "",
    eeoGender: "",
    eeoEthnicity: "",
    eeoVeteran: "",
    eeoDisability: "",
    applicationEducation: [], certifications: "",
  });
  const [generatingPronunciation, setGeneratingPronunciation] = useState(false);
  // Each section saves on its own: its own button spinner, only its own fields written.
  const [saving, setSaving] = useState<Partial<Record<SectionKey, boolean>>>({});
  const savedSnap = useRef<Partial<Record<SectionKey, string>>>({});
  const formRef = useRef(formData);
  const autoTimers = useRef<Partial<Record<SectionKey, ReturnType<typeof setTimeout>>>>({});

  const [pushStatus, setPushStatus] = useState<NotificationPermission | "unsupported">(typeof Notification !== "undefined" ? Notification.permission : "unsupported");

  const [savedResumeFull, setSavedResumeFull] = useState<SavedResume | null>(null);
  const [aiScoringEnabled, setAiScoringEnabled] = useState(true);
  const [togglingAi, setTogglingAi] = useState(false);
  const isAdmin = user?.uid === ADMIN_UID;
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  // This browser's session token (set by useSessionGuard at sign-in), to mark its row "This device".
  const [localSessionToken] = useState(() => (typeof window === "undefined" ? "" : localStorage.getItem("jw_session_token") || ""));
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [liveSessions, setLiveSessions] = useState<SessionRecord[]>([]);
  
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

    // The newest sign-ins; the signed-in devices are read on their own below, however long ago they signed in
    // (the owner, 2026-12-11: a phone signed in on Dec 9 was the 11th newest row and never showed).
    const sessionsRef = collection(db, "users", user.uid, "sessionHistory");
    const qSessions = query(sessionsRef, orderBy("loginAt", "desc"), limit(LOGIN_ROWS));
    const unsubSessions = onSnapshot(qSessions, (snap) => {
      setSessions(snap.docs.map((d): SessionRecord => ({ id: d.id, ...d.data() })));
      setSessionsLoaded(true);
    });

    return () => {
      unsubSessions();
    };
  }, [user?.uid]);

  // The rows of the devices signed in now: by their history id, else by the start of their token (older sign-ins).
  const liveKey = [userMeta?.activeSession, ...Object.values(userMeta?.activeSessions || {})]
    .filter((x) => x?.token).map((x) => `${x!.historyId || ""}:${x!.token!.slice(0, 8)}`).sort().join(",");
  useEffect(() => {
    if (!user?.uid) return;
    let gone = false;
    const live = [userMeta?.activeSession, ...Object.values(userMeta?.activeSessions || {})].filter((x) => x?.token);
    const ref = collection(db, "users", user.uid, "sessionHistory");
    Promise.all(live.map(async (x): Promise<SessionRecord | null> => {
      if (x!.historyId) {
        const d = await getDoc(doc(ref, x!.historyId)).catch(() => null);
        return d?.exists() ? { id: d.id, ...d.data() } : null;
      }
      const s = await getDocs(query(ref, where("sessionToken", "==", `${x!.token!.slice(0, 8)}…`), limit(1))).catch(() => null);
      const d = s?.docs[0];
      return d ? { id: d.id, ...d.data() } : null;
    })).then((rows) => { if (!gone) setLiveSessions(rows.filter((r): r is SessionRecord => !!r)); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, liveKey]);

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
      const loaded: ProfileForm = {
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
        visaType: meta.visaType || "",
        citizenshipCountry: meta.citizenshipCountry || "",
        startupCompanies: meta.startupCompanies || "",
        gpa: meta.gpa || "",
        satScore: meta.satScore || "",
        actScore: meta.actScore || "",
        workAuthorized: meta.workAuthorized || "",
        requiresSponsorship: meta.requiresSponsorship || "",
        smsConsent: meta.smsConsent || "",
        usPersonExportControl: meta.usPersonExportControl || "",
        willingToRelocate: meta.willingToRelocate || "",
        willingToWorkHybrid: meta.willingToWorkHybrid || "",
        driversLicense: meta.driversLicense || "",
        employmentAgreements: meta.employmentAgreements || "",
        priorGovernmentEmployment: meta.priorGovernmentEmployment || "",
        everTerminated: meta.everTerminated || "",
        criminalHistory: meta.criminalHistory || "",
        aiUsageDisclosure: meta.aiUsageDisclosure || "",
        currentlyH1B: meta.currentlyH1B || "",
        onStudentVisa: meta.onStudentVisa || (legacyStudent ? "Yes" : ""),
        optStage: meta.optStage || "",
        // One status now; an account saved before it is read from its old answers (F-1 Yes, H-1B Yes, which OPT).
        currentVisaStatus: meta.currentVisaStatus
          || (meta.currentlyH1B === "Yes" ? "H-1B" : meta.onStudentVisa === "Yes" || (!meta.onStudentVisa && legacyStudent) ? (/stem/i.test(meta.optStage || "") ? "F-1 STEM OPT" : "F-1 OPT") : ""),
        visaExpiration: meta.visaExpiration || "",
        stemEligible: meta.stemEligible || "",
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
        clearanceStatus: meta.clearanceStatus || "",
        clearanceLevel: meta.clearanceLevel || "",
        eeoGender: meta.eeoGender || "",
        eeoEthnicity: meta.eeoEthnicity || "",
        eeoVeteran: meta.eeoVeteran || "",
        eeoDisability: meta.eeoDisability || "",
        // Education and certifications for applications; until saved here,
        // they start from the resume.
        applicationEducation: educationSource
          // GPA is per school now; the old single GPA belongs to the latest (first) school.
          .map((e, i): ApplicationEducation => ({ institution: e.institution || e.school || "", degree: e.degree || "", field: e.field || e.major || "", startDate: e.startDate || "", endDate: e.endDate || "", gpa: e.gpa || (i === 0 ? meta.gpa || "" : "") })),
        certifications: (meta.certifications?.length ? meta.certifications : (savedResumeFull?.certifications || [])).join("\n"),
      };
      // The profile reloads after every save. A section with unsaved edits keeps them: another section saving
      // must not wipe what the person is typing here (its autosave is still on the way).
      const merged: ProfileForm = { ...loaded };
      if (Object.keys(savedSnap.current).length) {
        const now = snapshots(formRef.current);
        for (const k of Object.keys(SECTIONS) as SectionKey[])
          if (now[k] !== savedSnap.current[k]) for (const field of SECTIONS[k].fields) (merged as unknown as Record<string, unknown>)[field] = formRef.current[field];
      }
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the form is filled from the user document once it loads
      setFormData(merged);
      // What is saved now, per section: a section whose fields differ from it has unsaved changes (autosave).
      savedSnap.current = snapshots(loaded);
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

  // A dropdown sets one field of the form.
  const setField = (key: ProfileTextField) => (value: string) => setFormData((f) => ({ ...f, [key]: value }));
  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setFormData({ ...formData, [e.target.name]: e.target.value });

  async function saveSection(section: SectionKey, { auto = false } = {}) {
    if (!user?.uid) return;
    clearTimeout(autoTimers.current[section]);
    const form = formRef.current;
    const label = SECTIONS[section].label;
    setSaving((x) => ({ ...x, [section]: true }));
    try {
      await setDoc(doc(db, "users", user.uid), { ...sectionData(section, form, userMeta?.university || ""), updatedAt: serverTimestamp() }, { merge: true });
      savedSnap.current[section] = snapshots(form)[section];
      showToast(auto ? `${label} saved automatically` : `${label} saved`, "success");
    } catch {
      showToast(`Couldn't save ${label.toLowerCase()}. Please try again.`, "error");
    } finally {
      setSaving((x) => ({ ...x, [section]: false }));
    }
  }
  // The latest saveSection, for the autosave timers.
  const saveRef = useRef(saveSection);
  useEffect(() => { saveRef.current = saveSection; });
  const submitFor = (section: SectionKey) => (e?: FormEvent<HTMLFormElement>) => { e?.preventDefault(); void saveSection(section); };

  // Autosave: a section with unsaved changes saves itself AUTOSAVE_MS after the last edit in it.
  useEffect(() => {
    formRef.current = formData;
    if (!Object.keys(savedSnap.current).length) return;
    const now = snapshots(formData);
    for (const section of Object.keys(SECTIONS) as SectionKey[]) {
      clearTimeout(autoTimers.current[section]);
      if (now[section] !== savedSnap.current[section]) autoTimers.current[section] = setTimeout(() => void saveRef.current(section, { auto: true }), AUTOSAVE_MS);
    }
  }, [formData]);
  useEffect(() => () => { for (const t of Object.values(autoTimers.current)) clearTimeout(t); }, []);


  async function handleEnablePush() {
    if (typeof Notification === "undefined") { showToast("Not supported.", "error"); return; }
    try {
      const permission = await Notification.requestPermission();
      setPushStatus(permission);
      if (permission === "granted") {
        // Firebase Messaging is downloaded here, when the switch is used (null where the browser has no push).
        const { getPushToken } = await import("../firebaseMessaging");
        const token = await getPushToken(process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY);
        if (token) {
          await setDoc(doc(db, "users", user.uid), { fcmTokens: [token] }, { merge: true });
          showToast("Notifications enabled!", "success");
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
      showToast("OTP sent via SMS!", "success");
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
      showToast("Phone number successfully linked!", "success");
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

  // Work authorization and visa: one place, in the order a person thinks about it.
  const statusQuestions = [
    { key: "workAuthorized", label: "Are you legally authorized to work in the US?" },
    { key: "requiresSponsorship", label: "Will you now or in the future require visa sponsorship?" },
  ] satisfies { key: ProfileTextField; label: string }[];
  // Everything else forms ask with a Yes or No.
  const commonQuestions = [
    { key: "willingToRelocate", label: "Are you willing to relocate?" },
    { key: "willingToWorkHybrid", label: "Are you open to hybrid / in-office work arrangements?" },
    { key: "willingToTravel", label: "Are you willing to travel for work?" },
    { key: "driversLicense", label: "Do you have a valid U.S. driver's license?" },
  ] satisfies { key: ProfileTextField; label: string }[];
  // Only a U.S. citizen can hold a U.S. security clearance: the question is not shown to anyone else. Whether
  // someone is a "U.S. Person" for export control follows from citizenship too, in the backend
  // (functions/lib/apply/derivedStatus.cjs), so it is not asked.
  const usCitizen = isUsCitizenship(formData.citizenshipCountry);
  // On initial OPT: can the person get the 24-month STEM extension? (On STEM OPT already, it is Yes.)
  const stemQuestion = [{ key: "stemEligible", label: "Are you eligible for the 24-month STEM OPT extension?" }] satisfies { key: ProfileTextField; label: string }[];
  // Citizenship from a short list (the largest groups of international students, and the U.S.), or typed in.
  const listedCitizenship = CITIZENSHIPS.includes(formData.citizenshipCountry) || usCitizen;
  const [citizenshipOther, setCitizenshipOther] = useState(false);
  const showOtherCitizenship = citizenshipOther || (!!formData.citizenshipCountry && !listedCitizenship);
  const yesNoRows = (list: { key: ProfileTextField; label: string }[]) => (
    <YesNoList items={list} value={(k) => String(formData[k as ProfileTextField] ?? "")} onChange={(k, a) => setFormData((f) => ({ ...f, [k]: a }))} />
  );

  const aiOn = isAdmin || aiScoringEnabled;
  let card = 0;

  // Until the account's record arrives: the page's shape, not a form of empty (or wrong) answers.
  if (!userMeta) return <ProfileSkeleton />;

  return (
    <div className="page-wrapper">
      <PageHeader
        heading="Profile"
        subheading="Your details, application answers, resume, and account settings, in one place."
      />

      <div className="space-y-6">
        {/* ═══ PERSONAL INFORMATION ═══ */}
        <Reveal index={card++}>
          <FormCard
            onSubmit={submitFor("personal")}
            title="Personal information"
            description="These details help us tailor job recommendations to your background."
            background={<AddressMap address={{ postalCode: formData.postalCode, city: formData.city, region: formData.region, country: formData.country }} />}
            footer={<SubmitButton loading={!!saving.personal} label="Save personal info" />}
          >
            <FormField id="firstName" label="First name" span="sm:col-span-2">
              <TextInput id="firstName" name="firstName" type="text" value={formData.firstName} onChange={handleChange} autoComplete="given-name" placeholder="Jane" />
            </FormField>
            <FormField id="middleName" label={<>Middle name <span className="font-normal text-gray-500">(optional)</span></>} span="sm:col-span-2">
              <TextInput id="middleName" name="middleName" type="text" value={formData.middleName} onChange={handleChange} autoComplete="additional-name" placeholder="Marie" />
            </FormField>
            <FormField id="lastName" label="Last name" span="sm:col-span-2">
              <TextInput id="lastName" name="lastName" type="text" value={formData.lastName} onChange={handleChange} autoComplete="family-name" placeholder="Smith" />
            </FormField>

            <FormField id="email-display" label="Email address" span="sm:col-span-3">
              <div className="relative">
                <TextInput
                  id="email-display"
                  type="email"
                  value={user?.email || ""}
                  readOnly
                  aria-readonly="true"
                  readOnlyStyle
                  className={user?.emailVerified ? "pr-11" : undefined}
                />
                {user?.emailVerified && (
                  <CheckCircle2
                    className="pointer-events-none absolute right-3 top-1/2 size-5 -translate-y-1/2 text-emerald-500"
                    aria-label="Email verified"
                  />
                )}
              </div>
            </FormField>
            <FormField id="phone" label="Phone number" span="sm:col-span-3">
              <TextInput id="phone" name="phone" type="tel" readOnly={!!user?.phoneNumber} title={user?.phoneNumber ? "Your sign-in phone number (change it under Sign-in methods)" : undefined} value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: formatPhone(e.target.value) })} autoComplete="tel" placeholder="+1 (555) 000-0000" />
            </FormField>

            <FormField id="addressLine1" label="Address line 1" span="sm:col-span-3 sm:col-start-1">
              <TextInput id="addressLine1" name="addressLine1" type="text" value={formData.addressLine1} onChange={handleChange} autoComplete="address-line1" placeholder="123 Main St" />
            </FormField>
            <FormField id="addressLine2" label="Address line 2" span="sm:col-span-3">
              <TextInput id="addressLine2" name="addressLine2" type="text" value={formData.addressLine2} onChange={handleChange} autoComplete="address-line2" placeholder="Apt, Suite, Unit…" />
            </FormField>

            <FormField id="city" label="City" span="sm:col-span-2">
              <TextInput id="city" name="city" type="text" value={formData.city} onChange={handleChange} />
            </FormField>
            <FormField id="region" label="State / province" span="sm:col-span-2">
              <TextInput id="region" name="region" type="text" value={formData.region} onChange={handleChange} />
            </FormField>
            <FormField id="country" label="Country" span="sm:col-span-2">
              <TextInput id="country" name="country" type="text" value={formData.country} onChange={handleChange} autoComplete="country-name" placeholder="United States" />
            </FormField>
            <FormField id="postalCode" label="ZIP code" span="sm:col-span-2">
              <TextInput id="postalCode" name="postalCode" type="text" value={formData.postalCode} onChange={handleChange} />
            </FormField>
          </FormCard>
        </Reveal>

        {/* ═══ WORK AUTHORIZATION AND VISA ═══ */}
        <Reveal index={card++}>
          <FormCard
            onSubmit={submitFor("work")}
            title="Work authorization and visa"
            description="Your citizenship, status and sponsorship, answered the same way on every form."
            footer={<SubmitButton loading={!!saving.work} label="Save work authorization" />}
          >
            <FormField id="citizenshipCountry" label="Citizenship" span="sm:col-span-3">
              <Dropdown
                id="citizenshipCountry"
                value={showOtherCitizenship ? "Other" : usCitizen ? "United States" : formData.citizenshipCountry}
                onChange={(v) => {
                  if (v === "Other") { setCitizenshipOther(true); setFormData((f) => ({ ...f, citizenshipCountry: listedCitizenship ? "" : f.citizenshipCountry })); }
                  else { setCitizenshipOther(false); setFormData((f) => ({ ...f, citizenshipCountry: v })); }
                }}
                placeholder="Not set"
                options={[...CITIZENSHIPS.map((c) => ({ value: c, mark: FLAGS[c] })), { value: "Other", mark: "🌐" }]}
              />
            </FormField>
            {!usCitizen && (
              <FormField id="currentVisaStatus" label="Current visa status" span="sm:col-span-3">
                <Dropdown id="currentVisaStatus" value={formData.currentVisaStatus} onChange={(v) => setFormData((f) => ({ ...f, currentVisaStatus: v }))} placeholder="Not set" options={CURRENT_STATUSES} />
              </FormField>
            )}
            {showOtherCitizenship && (
              <FormField id="citizenshipOther" label="Country of citizenship" span="sm:col-span-3 sm:col-start-1">
                <TextInput id="citizenshipOther" type="text" value={formData.citizenshipCountry} onChange={(e) => setFormData((f) => ({ ...f, citizenshipCountry: e.target.value }))} placeholder="e.g. Vietnam" />
              </FormField>
            )}
            {!usCitizen && !PERMANENT.includes(formData.currentVisaStatus) && (
              <>
                <FormField
                  id="visaExpiration"
                  label="Current visa expiration"
                  span="sm:col-span-3 sm:col-start-1"
                  hint={formData.currentVisaStatus.startsWith("F-1") ? "The end date on your EAD card." : undefined}
                >
                  <DateField id="visaExpiration" value={formData.visaExpiration} onChange={setField("visaExpiration")} placeholder="Not set" />
                </FormField>
                <FormField id="visaType" label="Visa you would need" span="sm:col-span-3">
                  <Dropdown id="visaType" value={formData.visaType} onChange={(v) => setFormData((f) => ({ ...f, visaType: v }))} placeholder="Not set" options={VISAS} />
                </FormField>
              </>
            )}
            {/* A U.S. citizen, green-card holder, asylee or refugee is authorized and needs no sponsorship: not asked. */}
            {!usCitizen && !PERMANENT.includes(formData.currentVisaStatus) && yesNoRows(formData.currentVisaStatus === "F-1 OPT" ? [...statusQuestions, ...stemQuestion] : statusQuestions)}
            {usCitizen && (
              <>
                <FormField id="clearanceStatus" label="Security clearance status" span="sm:col-span-3">
                  <Dropdown id="clearanceStatus" value={formData.clearanceStatus} onChange={setField("clearanceStatus")} options={plain(["None", "Active", "Inactive / Expired", "Eligible"])} />
                </FormField>
                <FormField id="clearanceLevel" label="Clearance level" span="sm:col-span-3">
                  <Dropdown id="clearanceLevel" value={formData.clearanceLevel} onChange={setField("clearanceLevel")} disabled={formData.clearanceStatus === "None"} options={plain(["None", "Confidential", "Secret", "Top Secret (TS)", "TS/SCI", "TS/SCI with CI Poly", "TS/SCI with Full Poly", "Other"])} />
                </FormField>
              </>
            )}
          </FormCard>
        </Reveal>

        {/* ═══ APPLICATION DEFAULTS ═══ */}
        <Reveal index={card++}>
          <FormCard
            onSubmit={submitFor("defaults")}
            title="Application defaults"
            description="Links, pay, start date and the Yes/No questions forms ask on every job site."
            footer={<SubmitButton loading={!!saving.defaults} label="Save defaults" />}
          >
            <FormField id="linkedin" label="LinkedIn URL" span="sm:col-span-2">
              <WithIcon icon={<LinkedInMark />}>
                <TextInput id="linkedin" name="linkedin" type="text" value={formData.linkedin} className="pl-10"
                  onChange={(e) => setFormData((f) => ({ ...f, linkedin: toLinkedInSlug(e.target.value) }))}
                  placeholder="/in/your-name" />
              </WithIcon>
            </FormField>
            <FormField id="github" label="GitHub URL" span="sm:col-span-2">
              <WithIcon icon={<GitHubMark />}>
                <TextInput id="github" name="github" type="text" value={formData.github} className="pl-10"
                  onChange={(e) => setFormData((f) => ({ ...f, github: toGithubSlug(e.target.value) }))}
                  placeholder="/your-username" />
              </WithIcon>
            </FormField>
            <FormField id="portfolio" label="Portfolio / website" span="sm:col-span-2">
              <WithIcon icon={<Globe className="size-4 text-gray-500" />}>
                <TextInput id="portfolio" name="portfolio" type="text" value={formData.portfolio} className="pl-10" onChange={handleChange} placeholder="yourname.com" />
              </WithIcon>
            </FormField>

            <FormField id="availability" label="Availability / start date" span="sm:col-span-3">
              <TextInput id="availability" name="availability" type="text" value={formData.availability} onChange={handleChange} placeholder="Immediately / 2 weeks / 1 month…" />
            </FormField>
            <FormField id="hourlyRate" label="Hourly rate" span="sm:col-span-3">
              <TextInput id="hourlyRate" name="hourlyRate" type="text" value={formData.hourlyRate} onChange={handleChange} placeholder="75 USD per hour" />
            </FormField>
            <FormField id="salaryExpectation" label="Salary expectation" span="sm:col-span-3">
              <TextInput id="salaryExpectation" name="salaryExpectation" type="text" value={formData.salaryExpectation} onChange={handleChange} placeholder="120,000 USD base, flexible" />
            </FormField>
            <FormField id="startupCompanies" label="Startups you worked at" span="sm:col-span-3">
              <TextInput id="startupCompanies" name="startupCompanies" type="text" value={formData.startupCompanies} onChange={handleChange} placeholder="Runn Technologies" />
            </FormField>

            <FormField id="namePronunciation" label="Name pronunciation" span="sm:col-span-3">
              <div className="flex gap-2">
                <TextInput
                  id="namePronunciation" name="namePronunciation" type="text"
                  value={formData.namePronunciation} onChange={handleChange}
                  className="min-w-0 flex-1"
                  placeholder="e.g. Ah-kash Rah-mah-sah-nee"
                />
                <ActionButton
                  variant="secondary"
                  onClick={handleGeneratePronunciation}
                  loading={generatingPronunciation}
                  loadingLabel="Generating…"
                  icon={<Sparkles className="size-4 shrink-0" aria-hidden />}
                  className="h-[38px] shrink-0 whitespace-nowrap"
                >
                  Generate
                </ActionButton>
              </div>
            </FormField>

            <FormField id="otherNames" label="Other names you have used" hint="Leave empty if none.">
              <TextInput id="otherNames" name="otherNames" value={formData.otherNames} onChange={handleChange} type="text" placeholder="For example a maiden name" />
            </FormField>

            <GroupHeader title="Common questions" description="Answered the same way on every application form." />
            {yesNoRows(commonQuestions)}
          </FormCard>
        </Reveal>

        {/* ═══ EDUCATION ═══ */}
        <Reveal index={card++}>
          <FormCard
            onSubmit={submitFor("education")}
            title="Education"
            description="Schools as application forms ask for them, with dates and GPA, and your test scores."
            footer={<SubmitButton loading={!!saving.education} label="Save education" />}
          >
            {/* Education + Certifications, as forms ask for them (with dates). */}
            <GroupHeader
              title="Schools"
              description="Newest first."
              action={
                <ActionButton
                  variant="link"
                  icon={<Plus className="size-4 shrink-0" aria-hidden />}
                  onClick={() => setFormData((f) => ({ ...f, applicationEducation: [...f.applicationEducation, { institution: "", degree: "", field: "", startDate: "", endDate: "", gpa: "" }] }))}
                >
                  Add school
                </ActionButton>
              }
            />
            {formData.applicationEducation.map((ed, i) => {
              const setEd = (patch: Partial<ApplicationEducation>) => setFormData((f) => ({ ...f, applicationEducation: f.applicationEducation.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
              const fid = (k: string) => `edu-${i}-${k}`;
              return (
                <div key={i} className={cn("col-span-full grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-6", i > 0 && "border-t pt-6", cardDividerCls)}>
                  <div className="col-span-full flex items-center justify-between gap-4">
                    <p className="min-w-0 truncate text-sm/6 font-medium text-gray-900">{ed.institution || `School ${i + 1}`}</p>
                    <ActionButton
                      variant="ghost"
                      size="sm"
                      aria-label="Remove school"
                      title="Remove school"
                      icon={<X className="size-4 shrink-0" aria-hidden />}
                      onClick={() => setFormData((f) => ({ ...f, applicationEducation: f.applicationEducation.filter((_, j) => j !== i) }))}
                    >
                      Remove
                    </ActionButton>
                  </div>
                  <FormField id={fid("institution")} label="School" span="sm:col-span-3">
                    <TextInput id={fid("institution")} type="text" placeholder="School" value={ed.institution} onChange={(e) => setEd({ institution: e.target.value })} />
                  </FormField>
                  <FormField id={fid("degree")} label="Degree" span="sm:col-span-3">
                    <TextInput id={fid("degree")} type="text" placeholder="e.g. Master of Science" value={ed.degree} onChange={(e) => setEd({ degree: e.target.value })} />
                  </FormField>
                  <FormField id={fid("field")} label="Field of study" span="sm:col-span-3">
                    <TextInput id={fid("field")} type="text" placeholder="e.g. Computer Science" value={ed.field} onChange={(e) => setEd({ field: e.target.value })} />
                  </FormField>
                  <FormField id={fid("start")} label="Start" span="sm:col-span-1">
                    <TextInput id={fid("start")} type="text" placeholder="Aug 2024" value={ed.startDate} onChange={(e) => setEd({ startDate: e.target.value })} />
                  </FormField>
                  <FormField id={fid("end")} label="End" span="sm:col-span-1">
                    <TextInput id={fid("end")} type="text" placeholder="May 2026" value={ed.endDate} onChange={(e) => setEd({ endDate: e.target.value })} />
                  </FormField>
                  <FormField id={fid("gpa")} label="GPA" span="sm:col-span-1">
                    <TextInput id={fid("gpa")} type="text" placeholder="3.6" value={ed.gpa || ""} onChange={(e) => setEd({ gpa: e.target.value })} />
                  </FormField>
                </div>
              );
            })}
            {!formData.applicationEducation.length && <p className={cn("col-span-full -mt-4", hintCls)}>No schools yet.</p>}
            <FormField id="satScore" label="SAT score" span="sm:col-span-3">
              <TextInput id="satScore" name="satScore" type="text" value={formData.satScore} onChange={handleChange} placeholder="Leave blank if none" />
            </FormField>
            <FormField id="actScore" label="ACT score" span="sm:col-span-3">
              <TextInput id="actScore" name="actScore" type="text" value={formData.actScore} onChange={handleChange} placeholder="Leave blank if none" />
            </FormField>
            <FormField id="certifications" label="Certifications" hint="One per line.">
              <Textarea id="certifications" name="certifications" rows={3} value={formData.certifications} onChange={handleChange} placeholder="e.g. AWS Certified Solutions Architect – Associate" />
            </FormField>

            <GroupHeader title="High school results" description="Some forms rank each subject and ask for evidence. Answered only from here, never guessed." />
            {([["hsMath", "Mathematics"], ["hsLanguage", "Native language"]] as const).map(([key, label]) => (
              <FormField key={key} id={key} label={label} span="sm:col-span-3">
                <Dropdown
                  id={key}
                  value={formData[key]} onChange={setField(key)}
                  placeholder="Not set"
                  options={plain(["Top 0.01% in the region", "Top 0.1% in the region", "Top 1% in the region", "Top 5% at school", "Top 10% at school", "Top 20% at school", "Top 50% at school", "Not a strength"])}
                />
              </FormField>
            ))}
            <FormField id="hsEvidence" label="Evidence, in your own words" hint="Marks, board, ranks, entrance exams.">
              <Textarea id="hsEvidence" name="hsEvidence" rows={3} value={formData.hsEvidence} onChange={handleChange} placeholder="For example: 12th grade, Board of Intermediate Education: 96%, 75/75 in mathematics. EAMCET rank 4,512 of about 200,000." />
            </FormField>

          </FormCard>
        </Reveal>

        {/* ═══ VOLUNTARY SELF-IDENTIFICATION ═══ */}
        <Reveal index={card++}>
          <FormCard
            onSubmit={submitFor("selfId")}
            title="Voluntary self-identification"
            description="Pronouns and your answers to the voluntary equal-opportunity questions."
            footer={<SubmitButton loading={!!saving.selfId} label="Save self-identification" />}
          >
            <FormField id="eeoGender" label="Gender identity" span="sm:col-span-3">
              <Dropdown id="eeoGender" value={formData.eeoGender} onChange={setField("eeoGender")} placeholder="Not set" options={GENDERS} />
            </FormField>
            <FormField id="pronouns" label="Pronouns" span="sm:col-span-3">
              <Dropdown id="pronouns" value={formData.pronouns} onChange={setField("pronouns")} placeholder="Not set" options={PRONOUNS} />
            </FormField>
            <FormField id="eeoEthnicity" label="Race / ethnicity" span="sm:col-span-3">
              <Dropdown id="eeoEthnicity" value={formData.eeoEthnicity} onChange={setField("eeoEthnicity")} placeholder="Not set" options={RACES} />
            </FormField>
            <FormField id="eeoVeteran" label="Veteran status" span="sm:col-span-3">
              <Dropdown
                id="eeoVeteran"
                value={formData.eeoVeteran} onChange={setField("eeoVeteran")}
                placeholder="Not set"
                // Saved before "I am not a veteran" existed: still shown, so the field is not blank.
                options={formData.eeoVeteran === "I am not a protected veteran" ? [...VETERANS, { value: "I am not a protected veteran", mark: "🪖" }] : VETERANS}
              />
            </FormField>
            <FormField id="eeoDisability" label="Disability status" span="sm:col-span-3">
              <Dropdown id="eeoDisability" value={formData.eeoDisability} onChange={setField("eeoDisability")} placeholder="Not set" options={DISABILITIES} />
            </FormField>
          </FormCard>
        </Reveal>

        {/* ═══ SAVED ANSWERS ═══ */}
        <Reveal index={card++}>
          <SavedAnswersCard uid={user?.uid} notify={showToast} />
        </Reveal>

        {/* ═══ YOUR RESUME ═══ */}
        <Reveal index={card++}>
          {/* overflow-visible so the editor's action bar can stick to the viewport. */}
          <SectionCard
            title="Your resume"
            description="We use it to rank jobs for you and to make a version for each job you apply to."
            className="overflow-visible!"
          >
            <ResumeProfileSection
              saved={savedResumeFull}
              contact={contactFromUser(user, userMeta)}
              onReadFile={readResumeFile}
              onSave={saveResume}
              onDownload={downloadResume}
              notify={showToast}
            />
          </SectionCard>
        </Reveal>

        {/* ═══ NOTIFICATIONS ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="Notifications"
            description={
              pushStatus === "granted" ? "You'll be alerted when new jobs are posted."
                : pushStatus === "denied" ? "Notifications are blocked in your browser settings."
                : "Get instant alerts for new openings."
            }
            action={
              <ActionButton variant={pushStatus === "granted" ? "secondary" : "primary"} onClick={handleEnablePush}>
                {pushStatus === "granted" ? (
                  <><span className="size-2 rounded-full bg-emerald-400" aria-hidden />Enabled</>
                ) : "Enable alerts"}
              </ActionButton>
            }
          />
        </Reveal>

        {/* ═══ AI FEATURES ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="AI features"
            description={
              isAdmin
                ? "Admin account. AI is always enabled."
                : aiScoringEnabled
                ? "AI is enabled for job scoring, cover letter generation, and the assistant."
                : "AI features are off. Jobs will be synced but not evaluated or analyzed."
            }
            action={
              <ActionButton
                id="ai-scoring-toggle"
                variant={aiOn ? "primary" : "secondary"}
                onClick={handleToggleAiScoring}
                disabled={isAdmin}
                loading={togglingAi}
                loadingLabel="Saving…"
                title={isAdmin ? "AI is always enabled for the admin account" : undefined}
              >
                {aiOn ? (
                  <><span className="size-2 rounded-full bg-emerald-400" aria-hidden />{isAdmin ? "Always on" : "Enabled"}</>
                ) : "Enable scoring"}
              </ActionButton>
            }
          />
        </Reveal>

        {/* ═══ JOB TYPES ═══ (renders nothing until loaded; empty:hidden keeps the gap even) */}
        {aiOn && (
          <Reveal index={card++} className="empty:hidden">
            <JobTypesCard user={user} />
          </Reveal>
        )}

        {/* ═══ COMPANIES TO SKIP ═══ */}
        <Reveal index={card++}>
          <SkipCompaniesCard user={user} />
        </Reveal>

        {/* ═══ USER ID ═══ */}
        <Reveal index={card++}>
          <SectionCard title="User ID" description="For the JobWatch MCP server.">
            <div className="flex max-w-2xl items-center gap-2">
              <TextInput
                id="user-id"
                aria-label="User ID"
                value={user?.uid || ""}
                readOnly
                aria-readonly="true"
                readOnlyStyle
                className="min-w-0 flex-1 font-mono"
              />
              <ActionButton
                variant="secondary"
                className="h-[38px] shrink-0"
                icon={<Copy className="size-4 shrink-0" aria-hidden />}
                onClick={() => { navigator.clipboard.writeText(user?.uid); showToast("Copied!", "success"); }}
              >
                Copy
              </ActionButton>
            </div>
          </SectionCard>
        </Reveal>

        {/* ═══ SIGN-IN METHODS ═══ */}
        <Reveal index={card++}>
          <SectionCard title="Sign-in methods" description="How you can sign in to JobWatch.">
            <div className="max-w-2xl">
              <h3 className={groupTitleCls}>Email address</h3>
              <p className={groupDescriptionCls}>{user?.email}</p>

              <div className={cn("mt-6 border-t pt-6", cardDividerCls)}>
                <h3 className={groupTitleCls}>Phone number</h3>
                {user?.phoneNumber ? (
                  <p className={cn(groupDescriptionCls, "flex items-center gap-3")}>
                    {formatPhone(user.phoneNumber)}
                    <Badge tone="positive">Linked</Badge>
                  </p>
                ) : (
                  <p className={cn(groupDescriptionCls, "max-w-sm")}>
                    Add a phone number to sign in seamlessly using SMS OTPs instead of a password.
                  </p>
                )}

                {!user?.phoneNumber && (
                  <div className="mt-4">
                    {!linkConfirmation ? (
                      <div className="flex gap-3">
                        <div className="w-full max-w-xs">
                          <PhoneInput id="link-phone" value={linkPhoneTo} onChange={setLinkPhoneTo} disabled={linkingBusy} />
                        </div>
                        <ActionButton variant="secondary" className="shrink-0 whitespace-nowrap" loading={linkingBusy} loadingLabel="Sending…" onClick={handleSendLinkOTP}>
                          Send code
                        </ActionButton>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-4">
                        <div>
                          <label htmlFor="link-otp" className={labelCls}>Verification code</label>
                          <VerificationCodeInput id="link-otp" value={linkOtp} onChange={setLinkOtp} disabled={linkingBusy} className="mt-2" />
                          <p className={hintCls}>Enter the code sent to {linkPhoneTo}.</p>
                        </div>
                        <div className="flex gap-3">
                          <ActionButton loading={linkingBusy} loadingLabel="Verifying…" onClick={handleVerifyLinkOTP}>
                            Verify and link
                          </ActionButton>
                          <ActionButton variant="ghost" disabled={linkingBusy} onClick={() => setLinkConfirmation(null)}>
                            Cancel
                          </ActionButton>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </SectionCard>
        </Reveal>

        {/* ═══ PASSWORD AND TWO-FACTOR ═══ */}
        <Reveal index={card++}>
          <PasswordCard />
        </Reveal>
        <Reveal index={card++}>
          <TwoFactorCard />
        </Reveal>

        {/* ═══ LOGIN HISTORY ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="Login history"
            description="One computer and one phone or tablet can be signed in at the same time. Signing in on another computer replaces the previous computer; the same for phones and tablets. Signing out ends only that device."
            action={
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
                <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden />
                Active now
              </span>
            }
          >
            {!sessionsLoaded ? (
              <div className={cn("-my-4 divide-y", cardDividerCls)}>{[0, 1, 2].map((i) => <RowSkeleton key={i} tile="size-10" right={1} className="py-4" />)}</div>
            ) : sessions.length === 0 ? (
              <p className="text-sm/6 text-gray-500">No session history available.</p>
            ) : (
              <ul className={cn("-my-4 divide-y", cardDividerCls)}>
                {/* Signed-in devices first (this one, then the other), then the rest newest first: five rows in all. */}
                {[...new Map([...liveSessions, ...sessions].map((r) => [r.id, r])).values()].sort((x, y) => {
                  const rank = (r: SessionRecord) => { const st = sessionState(r, userMeta, localSessionToken); return st === "this" ? 0 : st === "active" ? 1 : 2; };
                  const at = (r: SessionRecord) => (hasToDate(r.loginAt) ? r.loginAt.toDate().getTime() : 0);
                  return rank(x) - rank(y) || at(y) - at(x);
                }).slice(0, LOGIN_ROWS).map((session) => {
                  // Read from nested deviceInfo (new) with fallback to top-level (old records)
                  const browser    = session.deviceInfo?.browser    || session.browser    || "Unknown Browser";
                  const os         = session.deviceInfo?.os         || session.os         || "Unknown OS";
                  const deviceType = session.deviceInfo?.deviceType || session.deviceType || "Desktop";
                  const location   = session.deviceInfo?.location   || session.location   || null;
                  const state = sessionState(session, userMeta, localSessionToken);
                  // Older rows: an iPhone or iPad asking for desktop sites was recorded as macOS.
                  const shownOs = /macos/i.test(os) && deviceType === "Mobile" ? "iPhone" : /macos/i.test(os) && deviceType === "Tablet" ? "iPad" : os;
                  const live = state === "this" || state === "active";
                  const when = (v: unknown) => hasToDate(v) ? new Date(v.toDate()).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;

                  return (
                    <li key={session.id} className="flex items-start gap-3 py-4 sm:gap-4">
                      <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", live ? "bg-emerald-50 text-emerald-600" : "bg-gray-900/[0.03] text-gray-400")}>
                        {deviceIcon(deviceType, shownOs)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 text-sm/6 font-semibold text-gray-900">
                            {session.label || <>{browser} <span className="font-normal text-gray-500">on</span> {shownOs}</>}
                          </p>
                          {state === "this" ? (
                            <Badge tone="positive">This device</Badge>
                          ) : state === "active" ? (
                            <Badge tone="positive">Signed in</Badge>
                          ) : state === "replaced" ? (
                            <Badge tone="negative">Replaced</Badge>
                          ) : (
                            <Badge tone="neutral">Signed out</Badge>
                          )}
                        </div>
                        <div className="mt-1 space-y-0.5 text-xs/5 text-gray-500">
                          {location ? <p>{session.network ? "Near " : ""}{location}</p> : null}
                          <p className="break-all">
                            {session.ip}{session.network ? <span className="break-normal"> · {session.network}</span> : null}
                          </p>
                          <p>Signed in {when(session.loginAt) || "recently"}</p>
                          {!live && when(session.endedAt) ? (
                            <p>{session.endReason === "replaced" ? `Replaced${session.endedBy ? ` by ${session.endedBy}` : ""}` : "Signed out"} {when(session.endedAt)}</p>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>
        </Reveal>

        {/* ═══ DELETE ACCOUNT ═══ */}
        <Reveal index={card++}>
          <DeleteAccountCard />
        </Reveal>
      </div>

      <div id="link-recaptcha-container"></div>
    </div>
  );
}

// ─── Small pieces ──────────────────────────────────────────────────────────────

/** Login history shows five rows: the devices signed in now, then the newest other sign-ins. */
const LOGIN_ROWS = 5;

/**
 * Where a Login history row stands: signed in on this browser, signed in on another device (its token is one of
 * users/{uid}.activeSessions), signed out there, or replaced by a newer sign-in of the same kind of device.
 */
function sessionState(session: SessionRecord, meta: UserMeta | null, localToken: string): "this" | "active" | "signed out" | "replaced" {
  const live = [meta?.activeSession, ...Object.values(meta?.activeSessions || {})].filter((x) => x?.token);
  const match = live.find((x) => x?.historyId === session.id || (!!session.sessionToken && `${x!.token!.slice(0, 8)}…` === session.sessionToken));
  if (match) return match.token === localToken ? "this" : "active";
  if (session.endReason === "signed out") return "signed out";
  return session.endReason === "replaced" || !session.endReason ? "replaced" : "signed out";
}
// A titled group inside a FormCard: a hairline above, never a box.
// The countries most international students in the U.S. come from (Open Doors 2025), and the U.S. itself.
const CITIZENSHIPS = ["India", "China", "South Korea", "Nepal", "Pakistan", "United States"];
const FLAGS: Record<string, string> = { India: "🇮🇳", China: "🇨🇳", "South Korea": "🇰🇷", Nepal: "🇳🇵", Pakistan: "🇵🇰", "United States": "🇺🇸" };
// The work visas an employer can sponsor after OPT / STEM OPT (H-1B1: Chile, Singapore; E-3: Australia; TN: Canada, Mexico).
// ── Voluntary self-identification: what forms ask, each with a mark ─────────
// Sub-groups of Asian too: many forms offer only East / South / Southeast Asian (lib/apply/eeo.cjs).
const GENDERS: DropdownOption[] = [
  { value: "Male", mark: "👨" }, { value: "Female", mark: "👩" }, { value: "Non-binary / third gender", mark: "🧑" },
  { value: "Prefer to self-describe", mark: "✍️" }, { value: "Decline to self-identify", mark: "🤐" },
];
const PRONOUNS: DropdownOption[] = [
  { value: "He/Him", mark: "👨" }, { value: "She/Her", mark: "👩" }, { value: "They/Them", mark: "🧑" }, { value: "He/They", mark: "🧑" },
  { value: "She/They", mark: "🧑" }, { value: "Ze/Zir", mark: "🧑" }, { value: "Prefer not to say", mark: "🤐" },
];
const RACES: DropdownOption[] = [
  { value: "Asian", mark: "🌏" },
  { value: "Asian (East Asian)", mark: "🌏", hint: "China, Japan, Korea, Taiwan" },
  { value: "Asian (South Asian)", mark: "🌏", hint: "India, Pakistan, Nepal, Bangladesh, Sri Lanka" },
  { value: "Asian (Southeast Asian)", mark: "🌏", hint: "Vietnam, Philippines, Thailand" },
  { value: "Black or African American", mark: "🌍" },
  { value: "Hispanic or Latino", mark: "🌎" },
  { value: "White (Not Hispanic or Latino)", mark: "🌍" },
  { value: "Native Hawaiian or Other Pacific Islander", mark: "🏝️" },
  { value: "American Indian or Alaska Native", mark: "🌎" },
  { value: "Two or More Races", mark: "🤝" },
  { value: "Decline to self-identify", mark: "🤐" },
];
const VETERANS: DropdownOption[] = [
  { value: "I am not a veteran", mark: "👤", hint: "Never served" },
  { value: "I am a veteran, but not a protected veteran", mark: "🪖" },
  { value: "I am a protected veteran", mark: "🎖️" },
  { value: "Decline to self-identify", mark: "🤐" },
];
const DISABILITIES: DropdownOption[] = [
  { value: "No, I don't have a disability", mark: "👤" },
  { value: "Yes, I have a disability (or previously had one)", mark: "♿" },
  { value: "Decline to self-identify", mark: "🤐" },
];

// ── Sections: each card saves only its own fields ───────────────────────────
type SectionKey = "personal" | "work" | "defaults" | "education" | "selfId";
const AUTOSAVE_MS = 3000;
const SECTIONS: Record<SectionKey, { label: string; fields: (keyof ProfileForm)[] }> = {
  personal: { label: "Personal information", fields: ["firstName", "middleName", "lastName", "phone", "addressLine1", "addressLine2", "city", "region", "country", "postalCode"] },
  work: { label: "Work authorization", fields: ["citizenshipCountry", "currentVisaStatus", "visaExpiration", "visaType", "workAuthorized", "requiresSponsorship", "stemEligible", "clearanceStatus", "clearanceLevel"] },
  defaults: { label: "Application defaults", fields: ["linkedin", "github", "portfolio", "namePronunciation", "otherNames", "availability", "hourlyRate", "salaryExpectation", "startupCompanies",
    "willingToRelocate", "willingToWorkHybrid", "willingToTravel", "driversLicense"] },
  education: { label: "Education", fields: ["applicationEducation", "certifications", "satScore", "actScore", "hsMath", "hsLanguage", "hsEvidence"] },
  selfId: { label: "Self-identification", fields: ["eeoGender", "pronouns", "eeoEthnicity", "eeoVeteran", "eeoDisability"] },
};

/** Each section's fields as text, to tell a section with unsaved changes. */
function snapshots(f: ProfileForm): Record<SectionKey, string> {
  return Object.fromEntries((Object.keys(SECTIONS) as SectionKey[]).map((k) => [k, JSON.stringify(SECTIONS[k].fields.map((x) => f[x]))])) as Record<SectionKey, string>;
}

/** What one section writes: its own fields, and the values that follow from them. */
function sectionData(section: SectionKey, f: ProfileForm, savedUniversity: string): Record<string, unknown> {
  const own = Object.fromEntries(SECTIONS[section].fields.map((k) => [k, f[k]]));
  if (section === "personal") return { ...own, fullName: `${f.firstName} ${f.lastName}`.trim() };
  if (section === "work") return {
    ...own,
    // Only a U.S. citizen can hold a U.S. clearance; anyone else is saved as None (the field is hidden for them).
    ...(isUsCitizenship(f.citizenshipCountry) ? {} : { clearanceStatus: "None", clearanceLevel: "None" }),
    // The older answers follow from the status (the backend reads it the same way: lib/apply/derivedStatus.cjs).
    ...statusFields(f),
  };
  if (section === "defaults") return { ...own, linkedin: fromLinkedInSlug(f.linkedin), github: fromGithubSlug(f.github) };
  if (section === "education") {
    const applicationEducation = f.applicationEducation
      .map((e): Record<string, string> => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, String(v || "").trim()])))
      .filter((e) => e.institution || e.degree);
    return {
      ...own,
      applicationEducation,
      certifications: f.certifications.split("\n").map((c) => c.trim()).filter(Boolean),
      // Forms ask "University" on its own: the first school above; "GPA" on its own: the latest school's.
      university: applicationEducation[0]?.institution || savedUniversity,
      gpa: applicationEducation[0]?.gpa || "",
    };
  }
  return own;
}

// The status the person holds now. Every visa answer on a form follows from it (lib/apply/derivedStatus.cjs).
const CURRENT_STATUSES: DropdownOption[] = [
  { value: "F-1 OPT", mark: "🎓", hint: "12 months" },
  { value: "F-1 STEM OPT", mark: "🎓", hint: "24-month extension" },
  { value: "H-1B", mark: "🌐" },
  { value: "H-1B1", mark: "🇸🇬", hint: "Singapore, Chile" },
  { value: "E-3", mark: "🇦🇺", hint: "Australia" },
  { value: "TN", mark: "🇨🇦", hint: "Canada, Mexico" },
  { value: "O-1A", mark: "🌐" },
  { value: "L-1", mark: "🌐" },
  { value: "H-4 EAD", mark: "🌐" },
  { value: "J-1", mark: "🎓" },
  { value: "Green card", mark: "🪪", hint: "Permanent resident" },
  { value: "Asylee or refugee", mark: "🛡️" },
];
// No end date and no visa needed.
const PERMANENT = ["Green card", "Asylee or refugee"];

/** The older Yes/No answers, from the status (kept for anything that still reads them). */
function statusFields(f: { citizenshipCountry: string; currentVisaStatus: string; stemEligible: string; visaExpiration: string; visaType: string }) {
  if (isUsCitizenship(f.citizenshipCountry)) return { workAuthorized: "Yes", requiresSponsorship: "No", currentVisaStatus: "", onStudentVisa: "No", currentlyH1B: "No", optStage: "", stemEligible: "", visaExpiration: "", visaType: "" };
  const st = f.currentVisaStatus, student = st.startsWith("F-1");
  if (!st) return {};
  return {
    onStudentVisa: student ? "Yes" : "No",
    currentlyH1B: st === "H-1B" ? "Yes" : "No",
    optStage: st === "F-1 STEM OPT" ? "STEM OPT" : st === "F-1 OPT" ? "Initial OPT" : "",
    stemEligible: st === "F-1 STEM OPT" ? "Yes" : st === "F-1 OPT" ? f.stemEligible : "",
    ...(PERMANENT.includes(st) ? { visaExpiration: "", visaType: "", workAuthorized: "Yes", requiresSponsorship: "No" } : {}),
  };
}

const VISAS: DropdownOption[] = [
  { value: "H-1B", mark: "🌐", hint: "Any country" },
  { value: "O-1A", mark: "🌐", hint: "Any country, extraordinary ability" },
  { value: "E-3", mark: "🇦🇺", hint: "Australia" },
  { value: "TN", mark: "🇨🇦", hint: "Canada, Mexico" },
  { value: "H-1B1", mark: "🇸🇬", hint: "Singapore, Chile" },
];

/** "United States", "USA", "U.S.", "US", "American": a U.S. citizen. */
function isUsCitizenship(v: string): boolean {
  return /^\s*(u\.?\s?s\.?(\s?a\.?)?|usa|united states( of america)?|american|us citizen)\s*$/i.test(String(v || ""));
}

function GroupHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className={cn("col-span-full flex items-start justify-between gap-4 border-t pt-8 first:border-t-0 first:pt-0", cardDividerCls)}>
      <div className="min-w-0">
        <h3 className={groupTitleCls}>{title}</h3>
        {description && <p className={groupDescriptionCls}>{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

// Plain <option>s for a select that always has a value (no empty placeholder).
/** A mark inside the left edge of an input (the input takes pl-10). */
function WithIcon({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center">{icon}</span>
      {children}
    </div>
  );
}

// The LinkedIn and GitHub marks (Simple Icons, CC0), in each brand's colour.
function LinkedInMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="#0A66C2">
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
    </svg>
  );
}
function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="#181717">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

/** Dropdown options from plain text. */
function plain(values: string[]): DropdownOption[] {
  return values.map((value) => ({ value }));
}

function deviceIcon(deviceType: string, os: string) {
  const cls = "size-5";
  if (deviceType === "Extension") return <Puzzle className={cls} aria-hidden />;
  if (deviceType === "Mobile" || /ios|android/i.test(os)) return <Smartphone className={cls} aria-hidden />;
  if (deviceType === "Tablet" || /ipadOS/i.test(os)) return <Tablet className={cls} aria-hidden />;
  return <Monitor className={cls} aria-hidden />;
}
