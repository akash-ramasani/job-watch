"use client";

import { ProfileSkeleton } from "../components/skeletons/PageSkeletons";
import AddressMap from "../components/AddressMap";
import Link from "next/link";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { getIdToken } from "firebase/auth";
import { db } from "../firestore";
import { useToast } from "../components/Toast/ToastProvider";
import { CheckCircle2, Globe } from "lucide-react";
import {
  FormCard,
  FormField,
  PageHeader,
  SectionCard,
  SubmitButton,
  SuggestInput,
  TextInput,
  DateField,
  YesNoList,
} from "../components/kit";
// (Not part of "../components/kit": see the note at the top of its index.ts.)
import { Dropdown, type DropdownOption } from "../components/kit/Dropdown";
import { Reveal } from "../components/kit/Reveal";
import { track } from "../lib/analytics";
import ResumeProfileSection from "../components/Resume/ResumeProfileSection";
import EducationCard from "../components/EducationCard";
import SavedAnswersCard from "../components/SavedAnswersCard";
import { contactFromUser, downloadResumePdf, downloadResumeTex, profileToResume } from "../lib/resumeDownloads";
import type { AuthUser, UserMeta } from "../types";
import { schoolsFromSaved } from "../lib/education";
import { formatPhone } from "../lib/phone";
import { AVAILABILITY_OPTIONS, standardAvailability } from "../lib/availability";
import { suggestState } from "../lib/normalize";
import { ASKS_AUTHORIZED, PERMANENT, SECTIONS, hasFieldRule, normalizeField, normalizeForm, isUsCitizenship, mergeLoaded, sectionData, snapshots, toGithubSlug, toLinkedInSlug, type SectionKey } from "../lib/profileSections";
import {
  type ParseResumeResponse,
  type ProfileForm,
  type ProfileTextField,
  type ResumeFileFormat,
  type SavedResume,
} from "../types/profile";

interface ProfileProps {
  user: AuthUser;
  /** Live `users/{uid}` document; null until loaded or when missing. */
  userMeta: UserMeta | null;
}

// ─── Constants ─────────────────────────────────────────────────────────────────
const PARSE_RESUME_URL =
  `https://us-central1-${process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID}.cloudfunctions.net/parseResume`;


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

// ─── Main Profile Page ─────────────────────────────────────────────────────────
export default function Profile({ user, userMeta }: ProfileProps) {
  const { showToast } = useToast();

  const [formData, setFormData] = useState<ProfileForm>({
    firstName: "", lastName: "", middleName: "",
    country: "United States", addressLine1: "", addressLine2: "",
    city: "", region: "", postalCode: "",
    phone: "", linkedin: "",
    github: "", portfolio: "",
    availability: "", hourlyRate: "", salaryExpectation: "", visaType: "", citizenshipCountry: "", startupCompanies: "", satScore: "", actScore: "",
    workAuthorized: "", requiresSponsorship: "",
    pronouns: "",
    currentVisaStatus: "", visaExpiration: "", stemEligible: "", hsMath: "", hsLanguage: "", hsEvidence: "",
    // Nothing is answered for a new account: every choice starts empty until the person makes it (2026-12-08: a new
    // account opened with H-1B, sponsorship No, hybrid Yes, the self-identification answers ... already set).
    clearanceStatus: "", clearanceLevel: "",
    eeoGender: "",
    eeoEthnicity: "",
    eeoVeteran: "",
    eeoDisability: "",
    applicationEducation: [], certifications: "",
  });
  // Each section saves on its own: its own button spinner, only its own fields written.
  const [saving, setSaving] = useState<Partial<Record<SectionKey, boolean>>>({});
  const savedSnap = useRef<Partial<Record<SectionKey, string>>>({});
  const formRef = useRef(formData);
  const autoTimers = useRef<Partial<Record<SectionKey, ReturnType<typeof setTimeout>>>>({});

  const [savedResumeFull, setSavedResumeFull] = useState<SavedResume | null>(null);
  useEffect(() => {
    if (!user?.uid) return;
    getDoc(doc(db, "users", user.uid, "resume", "profile")).then((snap) => {
      if (snap.exists()) setSavedResumeFull(snap.data() as SavedResume);
    });
  }, [user?.uid]);

  useEffect(() => {
    if (userMeta) {
      const meta = userMeta;
      // Older documents hold visaStatus as an object ({ student: true }); newer ones as text.
      const legacyVisa = userMeta.visaStatus;
      const legacyStudent = typeof legacyVisa === "object" && legacyVisa !== null && !!legacyVisa.student;
      const asSaved: ProfileForm = {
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
        // One of the standard answers, whatever was typed before the list (the server reads it the same way).
        availability: standardAvailability(meta.availability),
        hourlyRate: meta.hourlyRate || "",
        salaryExpectation: meta.salaryExpectation || "",
        visaType: meta.visaType || "",
        citizenshipCountry: meta.citizenshipCountry || "",
        startupCompanies: meta.startupCompanies || "",
        satScore: meta.satScore || "",
        actScore: meta.actScore || "",
        workAuthorized: meta.workAuthorized || "",
        requiresSponsorship: meta.requiresSponsorship || "",
        // One status now; an account saved before it is read from its old answers (F-1 Yes, H-1B Yes, which OPT).
        currentVisaStatus: meta.currentVisaStatus
          || (meta.currentlyH1B === "Yes" ? "H-1B" : meta.onStudentVisa === "Yes" || (!meta.onStudentVisa && legacyStudent) ? (/stem/i.test(meta.optStage || "") ? "F-1 STEM OPT" : "F-1 OPT") : ""),
        visaExpiration: meta.visaExpiration || "",
        stemEligible: meta.stemEligible || "",
        hsMath: meta.hsMath || "",
        hsLanguage: meta.hsLanguage || "",
        hsEvidence: meta.hsEvidence || "",
        pronouns: meta.pronouns || "",
        clearanceStatus: meta.clearanceStatus || "",
        clearanceLevel: meta.clearanceLevel || "",
        eeoGender: meta.eeoGender || "",
        eeoEthnicity: meta.eeoEthnicity || "",
        eeoVeteran: meta.eeoVeteran || "",
        eeoDisability: meta.eeoDisability || "",
        // Schools and certifications for application forms; until saved here, they start from the resume's. GPA is
        // per school now: the old single GPA belongs to the first school.
        applicationEducation: schoolsFromSaved(meta.applicationEducation, savedResumeFull?.education, meta.gpa || ""),
        certifications: (meta.certifications?.length ? meta.certifications : (savedResumeFull?.certifications || [])).join("\n"),
      };
      // The profile reloads after every save: each section takes the record's values or keeps what is on screen
      // (lib/profileSections.ts mergeLoaded). "What is on screen" is the state itself, handed to the updater: read
      // from a ref kept by a later effect, it was the form of one render ago whenever the record changed in the
      // same render as the form, and the reload then took the form it had just filled for unsaved typing of an
      // empty one and put the empty one back (found 2026-12-12).
      // Shown as it would be written down today (lib/normalize.ts): a city typed "san francisco" before the rules
      // existed reads "San Francisco", and is saved so the next time its card saves.
      const loaded = normalizeForm(asSaved);
      const savedBefore = { ...savedSnap.current };
      setFormData((onScreen) => mergeLoaded(loaded, onScreen, savedBefore));
      // What is saved now, per section: a section whose fields differ from it has unsaved changes (autosave).
      savedSnap.current = snapshots(loaded);
    }
  }, [userMeta, user?.phoneNumber, savedResumeFull]);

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
  // "Authorized to work in the US?" is asked only while no visa status is chosen, or on J-1 (an exchange visitor
  // works only as their program's sponsor authorizes): with any other status it is Yes (the owner, 2026-12-12;
  // saved so by lib/profileSections.ts statusFields, and read so by the server).
  const authorizedQuestion = [{ key: "workAuthorized", label: "Are you legally authorized to work in the US?" }] satisfies { key: ProfileTextField; label: string }[];
  const sponsorshipQuestion = [{ key: "requiresSponsorship", label: "Will you now or in the future require visa sponsorship?" }] satisfies { key: ProfileTextField; label: string }[];
  // (Relocation, hybrid or in-office work, travel and a U.S. driver's license are not asked: Yes for everyone
  // since 2026-12-12, functions/lib/apply/derivedStatus.cjs FIXED_ANSWERS.)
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

  let card = 0;

  // Until the account's record arrives: the page's shape, not a form of empty (or wrong) answers.
  if (!userMeta) return <ProfileSkeleton />;

  return (
    <div className="page-wrapper">
      <PageHeader
        heading="Profile"
        subheading="What your applications are filled with: your details, your answers and your resume."
      />

      {/* Leaving a typed box writes it down properly (lib/normalize.ts, by the box's name): capitals for a name and
          a city, a state's own name, a ZIP's hyphen. The same rules run again when the card saves. */}
      <div
        className="space-y-6"
        onBlur={(e) => {
          const key = (e.target as HTMLInputElement).name;
          if (!key || !hasFieldRule(key)) return;
          setFormData((f) => { const v = normalizeField(key, f[key]); return v === f[key] ? f : { ...f, [key]: v }; });
        }}
      >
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
            {/* Not typed here, as the email is not (the owner, 2026-12-12): it is the phone the account signs in with,
                added and checked by text message under Settings, Sign-in methods. */}
            <FormField
              id="phone"
              label="Phone number"
              span="sm:col-span-3"
              hint={formData.phone ? undefined : <>None yet. Add one in <Link href="/settings" className="font-medium text-gray-900 underline-offset-4 hover:underline">Settings</Link>, under Sign-in methods.</>}
            >
              <div className="relative">
                <TextInput
                  id="phone"
                  type="tel"
                  value={formData.phone}
                  readOnly
                  aria-readonly="true"
                  readOnlyStyle
                  placeholder="No phone number"
                  className={user?.phoneNumber ? "pr-11" : undefined}
                />
                {user?.phoneNumber && (
                  <CheckCircle2
                    className="pointer-events-none absolute right-3 top-1/2 size-5 -translate-y-1/2 text-emerald-500"
                    aria-label="Phone number verified"
                  />
                )}
              </div>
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
              {/* No list: the state the typing is heading for shows in grey, and Tab takes it (kit/SuggestInput). */}
              <SuggestInput id="region" name="region" value={formData.region} onChange={setField("region")} suggest={suggestState} autoComplete="address-level1" />
            </FormField>
            <FormField id="country" label="Country" span="sm:col-span-2">
              {/* Not editable (the owner, 2026-12-12): JobWatch lists jobs in the United States. */}
              <TextInput id="country" type="text" value={formData.country || "United States"} readOnly aria-readonly="true" readOnlyStyle />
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
                <TextInput id="citizenshipOther" name="citizenshipCountry" type="text" value={formData.citizenshipCountry} onChange={(e) => setFormData((f) => ({ ...f, citizenshipCountry: e.target.value }))} placeholder="e.g. Vietnam" />
              </FormField>
            )}
            {!usCitizen && !PERMANENT.includes(formData.currentVisaStatus) && (
              <>
                <FormField
                  id="visaExpiration"
                  // On F-1 the date forms want is the work permit's, not the visa stamp in the passport (that one is for
                  // entering the country): the label says so (the owner asked which it was, 2026-12-13).
                  label={formData.currentVisaStatus.startsWith("F-1") ? "Work authorization ends (EAD)" : "Current visa expiration"}
                  span="sm:col-span-3 sm:col-start-1"
                  hint={formData.currentVisaStatus.startsWith("F-1") ? "The end date on your EAD card, not the F-1 visa stamp in your passport." : undefined}
                >
                  <DateField id="visaExpiration" value={formData.visaExpiration} onChange={setField("visaExpiration")} placeholder="Not set" />
                </FormField>
                <FormField id="visaType" label="Visa you would need" span="sm:col-span-3">
                  <Dropdown id="visaType" value={formData.visaType} onChange={(v) => setFormData((f) => ({ ...f, visaType: v }))} placeholder="Not set" options={VISAS} />
                </FormField>
              </>
            )}
            {/* A U.S. citizen, green-card holder, asylee or refugee is authorized and needs no sponsorship: not asked. */}
            {!usCitizen && !PERMANENT.includes(formData.currentVisaStatus) && yesNoRows([
              ...(!formData.currentVisaStatus || formData.currentVisaStatus === ASKS_AUTHORIZED ? authorizedQuestion : []),
              ...sponsorshipQuestion,
              ...(formData.currentVisaStatus === "F-1 OPT" ? stemQuestion : []),
            ])}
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

            {/* A list, not a box for anything (the owner, 2026-12-12): lib/availability.ts. */}
            <FormField id="availability" label="Availability / start date" span="sm:col-span-3" hint="How soon you can start. A form that asks for a date gets the first Monday after it.">
              <Dropdown id="availability" value={formData.availability} onChange={setField("availability")} placeholder="Not set" options={AVAILABILITY} />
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
          </FormCard>
        </Reveal>

        {/* ═══ EDUCATION ═══ */}
        <Reveal index={card++}>
          <EducationCard form={formData} setForm={setFormData} saving={!!saving.education} onSubmit={submitFor("education")} />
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

      </div>

    </div>
  );
}

// ─── Small pieces ──────────────────────────────────────────────────────────────

// The countries most international students in the U.S. come from (Open Doors 2025), and the U.S. itself.
const CITIZENSHIPS = ["India", "China", "South Korea", "Nepal", "Pakistan", "United States"];
const FLAGS: Record<string, string> = { India: "🇮🇳", China: "🇨🇳", "South Korea": "🇰🇷", Nepal: "🇳🇵", Pakistan: "🇵🇰", "United States": "🇺🇸" };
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

/** When the person can start: the standard answers, the usual notice marked. */
const AVAILABILITY: DropdownOption[] = AVAILABILITY_OPTIONS.map((value) => ({ value, ...(value === "2 weeks" ? { hint: "the usual notice" } : {}) }));

/** A section with unsaved changes saves itself this long after the last edit in it. */
const AUTOSAVE_MS = 3000;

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
// The work visas an employer can sponsor after OPT / STEM OPT (H-1B1: Chile, Singapore; E-3: Australia; TN: Canada, Mexico).
const VISAS: DropdownOption[] = [
  { value: "H-1B", mark: "🌐", hint: "Any country" },
  { value: "O-1A", mark: "🌐", hint: "Any country, extraordinary ability" },
  { value: "E-3", mark: "🇦🇺", hint: "Australia" },
  { value: "TN", mark: "🇨🇦", hint: "Canada, Mexico" },
  { value: "H-1B1", mark: "🇸🇬", hint: "Singapore, Chile" },
];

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
