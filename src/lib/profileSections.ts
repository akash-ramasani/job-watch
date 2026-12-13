// What each card of the Profile page saves to `users/{uid}`, and what happens to the form when the record reloads.
// No React and no Firebase, so `npm test` runs it as it is (src/lib/profileSections.test.ts).
//
// Each card ("section") saves only its own fields, on its button or by itself three seconds after the last change
// in it (src/views/Profile.tsx). A section has something to save when what it would write differs from what the
// record holds: snapshots() is that comparison, on the values as they are written (trimmed, empty schools left
// out, links made whole), so a school added and still empty, or a space at the end of a line, is not a change.
import { cleanSchools, schoolText, type School } from "./education.ts";
import { cityName, nameList, personName, prose, stateName, streetLine, tidy, tidyLines, titleIfLower, webAddress, zipCode } from "./normalize.ts";
import type { ProfileForm } from "../types/profile";

// ── LinkedIn and GitHub: the form holds the short path, the record the whole link ──
export function toLinkedInSlug(url = "") {
  const m = url.match(/linkedin\.com(\/in\/[^/?#\s]+)/i);
  return m ? m[1] : url;
}
export function fromLinkedInSlug(slug = "") {
  if (!slug) return "";
  if (slug.startsWith("http")) return slug;
  return "https://linkedin.com" + (slug.startsWith("/") ? slug : "/in/" + slug);
}
export function toGithubSlug(url = "") {
  const m = url.match(/github\.com(\/[^/?#\s]+)/i);
  return m ? m[1] : url;
}
export function fromGithubSlug(slug = "") {
  if (!slug) return "";
  if (slug.startsWith("http")) return slug;
  return "https://github.com" + (slug.startsWith("/") ? slug : "/" + slug);
}

// ── Sections: each card saves only its own fields ───────────────────────────
// (Not asked, because the answer is the same for everyone, functions/lib/apply/derivedStatus.cjs FIXED_ANSWERS:
// other names used, how the name is pronounced, relocation, hybrid or in-office work, travel, a U.S. driver's
// license, and the consent and background questions.)
export type SectionKey = "personal" | "work" | "defaults" | "education" | "selfId";
export const SECTIONS: Record<SectionKey, { label: string; fields: (keyof ProfileForm)[] }> = {
  personal: { label: "Personal information", fields: ["firstName", "middleName", "lastName", "phone", "addressLine1", "addressLine2", "city", "region", "country", "postalCode"] },
  work: { label: "Work authorization", fields: ["citizenshipCountry", "currentVisaStatus", "visaExpiration", "visaType", "workAuthorized", "requiresSponsorship", "stemEligible", "clearanceStatus", "clearanceLevel"] },
  defaults: { label: "Application defaults", fields: ["linkedin", "github", "portfolio", "availability", "hourlyRate", "salaryExpectation", "startupCompanies"] },
  education: { label: "Education", fields: ["applicationEducation", "certifications", "satScore", "actScore", "hsMath", "hsLanguage", "hsEvidence"] },
  selfId: { label: "Self-identification", fields: ["eeoGender", "pronouns", "eeoEthnicity", "eeoVeteran", "eeoDisability"] },
};
const SECTION_KEYS = Object.keys(SECTIONS) as SectionKey[];

// ── How each typed box is written down (lib/normalize.ts) ────────────────────
// Applied when the person leaves the box, when the card saves, and to what the record held before the rules
// existed (normalizeForm), so the screen and the record always say the same text. Boxes not listed are picked
// from a list, or are handled by their card (the schools: lib/education.ts).
const FIELD_RULES: Partial<Record<keyof ProfileForm, (text: unknown) => string>> = {
  firstName: personName, middleName: personName, lastName: personName,
  addressLine1: streetLine, addressLine2: streetLine, city: cityName, region: stateName, postalCode: zipCode, country: tidy,
  citizenshipCountry: titleIfLower,
  // Pay is only tidied: forms take its digits, and a number typed plain ("130000") goes into a pay box as it is,
  // where "130,000" could be refused as not a number.
  portfolio: webAddress, hourlyRate: tidy, salaryExpectation: tidy, startupCompanies: nameList,
  satScore: tidy, actScore: tidy, certifications: tidyLines, hsEvidence: prose,
};

/** Whether a box has a rule (the page tidies it when the person leaves it). */
export const hasFieldRule = (key: string): key is keyof ProfileForm & string => key in FIELD_RULES;

/** One box as it is written down. */
export function normalizeField<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]): ProfileForm[K] {
  const rule = FIELD_RULES[key];
  return (rule && typeof value === "string" ? rule(value) : value) as ProfileForm[K];
}

/** The whole form as it is written down: what the record held, shown the way it would be saved today. */
export function normalizeForm(f: ProfileForm): ProfileForm {
  const out = { ...f } as Record<string, unknown>;
  for (const k of Object.keys(FIELD_RULES) as (keyof ProfileForm)[]) if (typeof f[k] === "string") out[k] = normalizeField(k, f[k]);
  // The schools too, box by box (an empty school stays in the list: it is the card's to take away).
  out.applicationEducation = (f.applicationEducation || []).map((s) => Object.fromEntries((Object.keys(s) as (keyof School)[]).map((k) => [k, schoolText(k, s[k])])) as unknown as School);
  return out as unknown as ProfileForm;
}

/**
 * What each section would save, as text: two forms with the same text have nothing to save between them. A school
 * left empty, or a space at the end of a line, is not a change.
 */
export function snapshots(f: ProfileForm): Record<SectionKey, string> {
  return Object.fromEntries(SECTION_KEYS.map((k) => [k, JSON.stringify(sectionData(k, f, ""))])) as Record<SectionKey, string>;
}

/** What one section writes: its own fields, and the values that follow from them. */
export function sectionData(section: SectionKey, f: ProfileForm, savedUniversity: string): Record<string, unknown> {
  const own = Object.fromEntries(SECTIONS[section].fields.map((k) => [k, normalizeField(k, f[k])]));
  if (section === "personal") return { ...own, fullName: `${own.firstName} ${own.lastName}`.trim() };
  if (section === "work") return {
    ...own,
    // Only a U.S. citizen can hold a U.S. clearance; anyone else is saved as None (the field is hidden for them).
    ...(isUsCitizenship(f.citizenshipCountry) ? {} : { clearanceStatus: "None", clearanceLevel: "None" }),
    // The older answers follow from the status (the backend reads it the same way: lib/apply/derivedStatus.cjs).
    ...statusFields(f),
  };
  if (section === "defaults") return { ...own, linkedin: fromLinkedInSlug(f.linkedin), github: fromGithubSlug(f.github) };
  if (section === "education") {
    // Every box trimmed, empty schools left out (lib/education.ts).
    const applicationEducation = cleanSchools(f.applicationEducation);
    return {
      ...own,
      applicationEducation,
      certifications: tidyLines(f.certifications).split("\n").filter(Boolean),
      // Forms ask "University" on its own: the first school above; "GPA" on its own: the first school's.
      university: applicationEducation[0]?.institution || savedUniversity,
      gpa: applicationEducation[0]?.gpa || "",
    };
  }
  return own;
}

/**
 * The form after the record reloaded (it reloads after every save, and when the resume arrives). `saved` is what
 * the record held before, per section (snapshots() of the last load or save); nothing in it means this is the first
 * load, and the form is the record.
 *
 * A section takes the record's values only when the record brought something new for it AND the person has no
 * unsaved edits there. Otherwise it keeps what is on screen: another section saving must not wipe what is being
 * typed here (its autosave is still on the way), nor a school just added and still empty, nor the space or new line
 * at the end of what was typed last (a save trims them, and the reload used to take them away mid-word).
 */
export function mergeLoaded(loaded: ProfileForm, onScreen: ProfileForm, saved: Partial<Record<SectionKey, string>>): ProfileForm {
  const merged: ProfileForm = { ...loaded };
  if (!Object.keys(saved).length) return merged;
  const now = snapshots(onScreen), next = snapshots(loaded);
  for (const k of SECTION_KEYS) {
    const unsaved = now[k] !== saved[k], nothingNew = next[k] === saved[k];
    if (unsaved || nothingNew) for (const field of SECTIONS[k].fields) (merged as unknown as Record<string, unknown>)[field] = onScreen[field];
  }
  return merged;
}

/** The one status whose holder is still asked "Are you legally authorized to work in the US?" (see statusFields). */
export const ASKS_AUTHORIZED = "J-1";

// No end date and no visa needed.
export const PERMANENT = ["Green card", "Asylee or refugee"];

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
    // Anyone with one of the statuses is authorized to work in the U.S. (the owner, 2026-12-12): not asked, saved
    // Yes. Not J-1: an exchange visitor works only as their program's sponsor authorizes, so the page asks them.
    ...(st === ASKS_AUTHORIZED ? {} : { workAuthorized: "Yes" }),
    ...(PERMANENT.includes(st) ? { visaExpiration: "", visaType: "", workAuthorized: "Yes", requiresSponsorship: "No" } : {}),
  };
}

/** "United States", "USA", "U.S.", "US", "American": a U.S. citizen. */
export function isUsCitizenship(v: string): boolean {
  return /^\s*(u\.?\s?s\.?(\s?a\.?)?|usa|united states( of america)?|american|us citizen)\s*$/i.test(String(v || ""));
}
