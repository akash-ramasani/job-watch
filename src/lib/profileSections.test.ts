// What the Profile page's cards save, and what a reload of the record does to the form
// (src/lib/profileSections.ts). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { SECTIONS, fromGithubSlug, fromLinkedInSlug, hasFieldRule, isUsCitizenship, mergeLoaded, normalizeField, normalizeForm, sectionData, snapshots, toGithubSlug, toLinkedInSlug, type SectionKey } from "./profileSections.ts";
import { blankSchool } from "./education.ts";
import type { ProfileForm } from "../types/profile";

const sjsu = { institution: "San Jose State University", degree: "Master of Science", field: "Computer Science", startDate: "Aug 2024", endDate: "May 2026", gpa: "3.9" };
const klu = { institution: "KL University", degree: "Bachelor of Technology", field: "Computer Science and Engineering", startDate: "Jul 2016", endDate: "May 2020", gpa: "8.6/10" };

/** A form as the page holds it: every text box a string, the schools a list. */
function form(over: Partial<ProfileForm> = {}): ProfileForm {
  const text = Object.fromEntries(Object.values(SECTIONS).flatMap((s) => s.fields).map((k) => [k, ""]));
  return { ...text, citizenshipCountry: "India", currentVisaStatus: "F-1 OPT", applicationEducation: [sjsu, klu], certifications: "AWS Certified Solutions Architect", ...over } as ProfileForm;
}

// ── What a section saves ─────────────────────────────────────────────────────

test("Education saves the schools trimmed, with no empty school, and the first school as University and GPA", () => {
  const saved = sectionData("education", form({ applicationEducation: [{ ...sjsu, institution: " San Jose State University " }, blankSchool(), klu] }), "Old University");
  assert.deepEqual(saved.applicationEducation, [sjsu, klu]);
  assert.equal(saved.university, "San Jose State University");
  assert.equal(saved.gpa, "3.9");
});

test("Education with every school removed keeps the University the record had, and clears the GPA", () => {
  const saved = sectionData("education", form({ applicationEducation: [] }), "Old University");
  assert.deepEqual(saved.applicationEducation, []);
  assert.equal(saved.university, "Old University");
  assert.equal(saved.gpa, "");
});

test("certifications are saved one per line, blank lines left out", () => {
  const saved = sectionData("education", form({ certifications: "AWS SAA \n\n  CKA\n" }), "");
  assert.deepEqual(saved.certifications, ["AWS SAA", "CKA"]);
});

test("each section writes its own fields and no other section's", () => {
  const f = form({ firstName: "Akash", lastName: "Ramasani", satScore: "1480" });
  const personal = sectionData("personal", f, "");
  assert.equal(personal.fullName, "Akash Ramasani");
  assert.equal("satScore" in personal, false);
  assert.equal("applicationEducation" in personal, false);
  assert.equal("firstName" in sectionData("education", f, ""), false);
});

test("LinkedIn and GitHub: the short path on the form, the whole link in the record", () => {
  assert.equal(toLinkedInSlug("https://www.linkedin.com/in/akash-r?trk=x"), "/in/akash-r");
  assert.equal(fromLinkedInSlug("/in/akash-r"), "https://linkedin.com/in/akash-r");
  assert.equal(fromLinkedInSlug("akash-r"), "https://linkedin.com/in/akash-r");
  assert.equal(toGithubSlug("https://github.com/akash/repo"), "/akash");
  assert.equal(fromGithubSlug("/akash"), "https://github.com/akash");
  assert.equal(fromGithubSlug(""), "");
  const saved = sectionData("defaults", form({ linkedin: "/in/akash-r", github: "/akash" }), "");
  assert.equal(saved.linkedin, "https://linkedin.com/in/akash-r");
  assert.equal(saved.github, "https://github.com/akash");
});

test("a U.S. citizen is saved as authorized with no sponsorship and no visa; anyone else never with a clearance", () => {
  for (const c of ["United States", "USA", "U.S.", "us", "American", "United States of America"]) assert.equal(isUsCitizenship(c), true, c);
  for (const c of ["India", "", "Australia", "Belarus"]) assert.equal(isUsCitizenship(c), false, c);
  const citizen = sectionData("work", form({ citizenshipCountry: "United States", currentVisaStatus: "H-1B", clearanceStatus: "Active", clearanceLevel: "Secret" }), "");
  assert.equal(citizen.workAuthorized, "Yes");
  assert.equal(citizen.requiresSponsorship, "No");
  assert.equal(citizen.currentVisaStatus, "");
  assert.equal(citizen.clearanceStatus, "Active");
  const other = sectionData("work", form({ clearanceStatus: "Active", clearanceLevel: "Secret" }), "");
  assert.equal(other.clearanceStatus, "None");
  assert.equal(other.clearanceLevel, "None");
});

test("the older visa answers follow from the one status; the sponsorship answer stays the person's own", () => {
  const stem = sectionData("work", form({ currentVisaStatus: "F-1 STEM OPT", workAuthorized: "Yes", requiresSponsorship: "Yes" }), "");
  assert.deepEqual([stem.onStudentVisa, stem.currentlyH1B, stem.optStage, stem.stemEligible], ["Yes", "No", "STEM OPT", "Yes"]);
  assert.equal(stem.requiresSponsorship, "Yes", "never changed for a visa holder");
  const opt = sectionData("work", form({ currentVisaStatus: "F-1 OPT", stemEligible: "No" }), "");
  assert.deepEqual([opt.optStage, opt.stemEligible], ["Initial OPT", "No"]);
  const h1b = sectionData("work", form({ currentVisaStatus: "H-1B" }), "");
  assert.deepEqual([h1b.onStudentVisa, h1b.currentlyH1B, h1b.optStage], ["No", "Yes", ""]);
  const gc = sectionData("work", form({ currentVisaStatus: "Green card", visaExpiration: "2027-01-01", visaType: "H-1B" }), "");
  assert.deepEqual([gc.workAuthorized, gc.requiresSponsorship, gc.visaExpiration, gc.visaType], ["Yes", "No", "", ""]);
  const none = sectionData("work", form({ currentVisaStatus: "" }), "");
  assert.equal("onStudentVisa" in none, false, "no status chosen: nothing is derived");
});

// The owner, 2026-12-12: the page no longer asks "authorized to work?" once a visa status is chosen.
test("any visa status but J-1 saves authorized to work as Yes; with no status, or on J-1, it stays the person's own answer", () => {
  for (const typed of ["No", "", "Yes"]) assert.equal(sectionData("work", form({ currentVisaStatus: "J-1", workAuthorized: typed }), "").workAuthorized, typed, `J-1, form says ${JSON.stringify(typed)}`);
  for (const st of ["F-1 OPT", "F-1 STEM OPT", "H-1B", "H-1B1", "E-3", "TN", "O-1A", "L-1", "H-4 EAD", "Green card", "Asylee or refugee"])
    for (const typed of ["No", "", "Yes"]) assert.equal(sectionData("work", form({ currentVisaStatus: st, workAuthorized: typed }), "").workAuthorized, "Yes", `${st}, form says ${JSON.stringify(typed)}`);
  assert.equal(sectionData("work", form({ currentVisaStatus: "", workAuthorized: "No" }), "").workAuthorized, "No");
  assert.equal(sectionData("work", form({ currentVisaStatus: "", workAuthorized: "" }), "").workAuthorized, "");
});

test("relocation, hybrid work, travel and the driver's license are not saved by any card: they are not asked", () => {
  const all = Object.values(SECTIONS).flatMap((s) => s.fields) as string[];
  for (const k of ["willingToRelocate", "willingToWorkHybrid", "willingToTravel", "driversLicense", "otherNames", "namePronunciation"]) assert.equal(all.includes(k), false, k);
});

// ── Written down properly (lib/normalize.ts; the owner, 2026-12-12) ──────────

test("what a card saves is written down properly: capitals, a state's own name, a ZIP's hyphen", () => {
  const personal = sectionData("personal", form({ firstName: "akash", lastName: "RAMASANI", addressLine1: "1025 sutter st", addressLine2: "apt 4b", city: "san  francisco", region: "ca", postalCode: "941091234", country: " United States " }), "");
  assert.deepEqual([personal.firstName, personal.lastName, personal.fullName], ["Akash", "Ramasani", "Akash Ramasani"]);
  assert.deepEqual([personal.addressLine1, personal.addressLine2, personal.city, personal.region, personal.postalCode, personal.country], ["1025 Sutter St", "Apt 4B", "San Francisco", "California", "94109-1234", "United States"]);
  const defaults = sectionData("defaults", form({ portfolio: "Akash.dev/ ", salaryExpectation: "150000", hourlyRate: " 75 USD  per hour", startupCompanies: "runn technologies,acme" }), "");
  assert.deepEqual([defaults.portfolio, defaults.salaryExpectation, defaults.hourlyRate, defaults.startupCompanies], ["akash.dev", "150000", "75 USD per hour", "Runn Technologies, Acme"]);
  const education = sectionData("education", form({ applicationEducation: [{ ...sjsu, institution: "san jose state university", degree: "master of science", field: "computer science" }], satScore: " 1480 " }), "");
  assert.deepEqual(education.applicationEducation, [sjsu]);
  assert.equal(education.satScore, "1480");
});

test("the form shows what the record held the way it would be saved today, and that is not a change", () => {
  const record = form({ firstName: "akash", city: "san francisco", region: "CA", postalCode: "94109" });
  const shown = normalizeForm(record);
  assert.deepEqual([shown.firstName, shown.city, shown.region, shown.postalCode], ["Akash", "San Francisco", "California", "94109"]);
  assert.deepEqual(snapshots(shown), snapshots(record), "nothing to save until the person changes something");
  assert.equal(normalizeForm(shown).city, "San Francisco");
  const old = normalizeForm(form({ applicationEducation: [{ ...sjsu, institution: "san jose state university", degree: "master of science" }, { institution: "", degree: "", field: "", startDate: "", endDate: "", gpa: "" }] }));
  assert.deepEqual(old.applicationEducation[0], sjsu, "the schools too");
  assert.equal(old.applicationEducation.length, 2, "an empty school is the card's to take away");
});

test("leaving a box writes it down; a box with no rule is left as it is", () => {
  assert.equal(normalizeField("city", "new york"), "New York");
  assert.equal(normalizeField("region", "ny"), "New York");
  assert.equal(normalizeField("lastName", "McDonald"), "McDonald");
  assert.equal(normalizeField("linkedin", "/in/Akash-R"), "/in/Akash-R");
  assert.equal(hasFieldRule("city"), true);
  assert.equal(hasFieldRule("linkedin"), false);
  assert.equal(hasFieldRule("email-display"), false);
});

// ── Is there something to save? ──────────────────────────────────────────────

test("a school added and still empty is not a change, so nothing autosaves for it", () => {
  const saved = snapshots(form());
  assert.equal(snapshots(form({ applicationEducation: [sjsu, klu, blankSchool()] })).education, saved.education);
});

test("a space or an empty line at the end of what was typed is not a change", () => {
  const saved = snapshots(form());
  assert.equal(snapshots(form({ applicationEducation: [{ ...sjsu, institution: "San Jose State University " }, klu] })).education, saved.education);
  assert.equal(snapshots(form({ certifications: "AWS Certified Solutions Architect\n" })).education, saved.education);
});

test("typing in a school, removing one, or changing their order is a change", () => {
  const saved = snapshots(form()).education;
  assert.notEqual(snapshots(form({ applicationEducation: [{ ...sjsu, gpa: "4.0" }, klu] })).education, saved);
  assert.notEqual(snapshots(form({ applicationEducation: [sjsu] })).education, saved);
  assert.notEqual(snapshots(form({ applicationEducation: [klu, sjsu] })).education, saved);
  assert.notEqual(snapshots(form({ applicationEducation: [sjsu, klu, { ...blankSchool(), institution: "St. Xavier's" }] })).education, saved);
});

test("a change in one section leaves the other sections with nothing to save", () => {
  const before = snapshots(form()), after = snapshots(form({ satScore: "1480" }));
  for (const k of Object.keys(SECTIONS) as SectionKey[]) assert.equal(after[k] === before[k], k !== "education", k);
});

// ── The record reloads ───────────────────────────────────────────────────────

test("the first load fills the form from the record", () => {
  const record = form({ firstName: "Akash" });
  assert.deepEqual(mergeLoaded(record, form({ firstName: "" , applicationEducation: [] }), {}), record);
});

test("a reload that brings nothing new keeps what is on screen: the empty school just added stays", () => {
  const record = form(), onScreen = form({ applicationEducation: [sjsu, klu, blankSchool()] });
  const merged = mergeLoaded(record, onScreen, snapshots(record));
  assert.equal(merged.applicationEducation.length, 3);
  assert.equal(merged.applicationEducation, onScreen.applicationEducation);
});

test("a reload after a save keeps the space the person just typed (the save trimmed it in the record only)", () => {
  const onScreen = form({ applicationEducation: [{ ...sjsu, institution: "San Jose State " }, klu] });
  const record = form({ applicationEducation: [{ ...sjsu, institution: "San Jose State" }, klu] });
  const merged = mergeLoaded(record, onScreen, snapshots(onScreen));
  assert.equal(merged.applicationEducation[0].institution, "San Jose State ");
});

test("another section saving does not wipe unsaved typing here", () => {
  const before = form();
  const onScreen = form({ firstName: "Akash", applicationEducation: [{ ...sjsu, gpa: "4.0" }, klu] });
  const record = form({ firstName: "Akash" }); // Personal information was just saved; Education is still being typed.
  const merged = mergeLoaded(record, onScreen, snapshots(before));
  assert.equal(merged.applicationEducation[0].gpa, "4.0");
  assert.equal(merged.firstName, "Akash");
});

test("a section with no unsaved edits takes what the record brought: the resume's schools, a change made elsewhere", () => {
  const before = form({ applicationEducation: [] });
  const record = form({ applicationEducation: [sjsu], salaryExpectation: "150,000 USD" });
  const merged = mergeLoaded(record, before, snapshots(before));
  assert.deepEqual(merged.applicationEducation, [sjsu]);
  assert.equal(merged.salaryExpectation, "150,000 USD");
});

test("unsaved edits win over a change the record brought for the same section", () => {
  const before = form();
  const onScreen = form({ satScore: "1480" });
  const record = form({ satScore: "1500", firstName: "Changed elsewhere" });
  const merged = mergeLoaded(record, onScreen, snapshots(before));
  assert.equal(merged.satScore, "1480");
  assert.equal(merged.firstName, "Changed elsewhere", "a section not being edited still follows the record");
});

test("every field is saved by one card and only one", () => {
  const all = Object.values(SECTIONS).flatMap((s) => s.fields);
  assert.equal(new Set(all).size, all.length);
});
