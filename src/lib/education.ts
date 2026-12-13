// The rules of the schools list on the Profile page's Education card (`users/{uid}.applicationEducation`): what a
// blank school is, what is saved, and how the list is reordered. No React, so `npm test` runs it as it is
// (src/lib/education.test.ts).
//
// Application forms are filled from this list, first school first: "University", "Major" and "GPA" asked on their
// own take the first school's (functions/lib/apply/answer-engine.mjs, ashby.cjs). The resume prints its own
// Education section, edited under "Your resume"; forms read that one only while this list is empty
// (functions/lib/apply/applicationResume.cjs).

/** One school as application forms ask for it. */
export interface School {
  institution: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  gpa: string;
}

/** A saved school, under the names older records and the resume use (school / major). */
export interface SchoolSource {
  institution?: string;
  school?: string;
  degree?: string;
  field?: string;
  major?: string;
  startDate?: string;
  endDate?: string;
  gpa?: string;
}

import { tidy, titleIfLower } from "./normalize.ts";

const FIELDS = ["institution", "degree", "field", "startDate", "endDate", "gpa"] as const;
/** A school's name, degree and field get capitals when typed with none (lib/normalize.ts); the other boxes are tidied. */
const NAMED = new Set<string>(["institution", "degree", "field"]);

/** One box of a school as it is written down. */
export function schoolText(key: keyof School, value: unknown): string {
  return NAMED.has(key) ? titleIfLower(value) : tidy(value);
}

export function blankSchool(): School {
  return { institution: "", degree: "", field: "", startDate: "", endDate: "", gpa: "" };
}

/** Nothing typed in any box (spaces do not count). */
export function isBlankSchool(s: Partial<School> | null | undefined): boolean {
  return FIELDS.every((k) => !String(s?.[k] ?? "").trim());
}

/**
 * The list as it is saved: every box written down properly (schoolText), blank schools dropped. A school with something typed but no name yet
 * is kept, so a save never throws away what the person wrote (forms skip a school that has neither a name nor a
 * degree).
 */
export function cleanSchools(list: readonly Partial<School>[] | null | undefined): School[] {
  return (list || [])
    .map((s) => Object.fromEntries(FIELDS.map((k) => [k, schoolText(k, s?.[k])])) as unknown as School)
    .filter((s) => !isBlankSchool(s));
}

/** The list without its blank schools, the others untouched (the form keeps what is being typed, spaces included). */
export function dropBlankSchools<T extends Partial<School>>(list: readonly T[]): T[] {
  return list.filter((s) => !isBlankSchool(s));
}

/** The school at `index` moved one place up (-1) or down (+1); the same list when it cannot move. */
export function moveSchool<T>(list: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/**
 * The schools the form opens with: the saved list, or the resume's schools until the person saves their own. The
 * account's old single GPA belongs to the first school.
 */
export function schoolsFromSaved(saved: readonly SchoolSource[] | null | undefined, resume: readonly SchoolSource[] | null | undefined, singleGpa = ""): School[] {
  const source = saved?.length ? saved : (resume || []);
  return source.map((e, i) => ({
    institution: e.institution || e.school || "",
    degree: e.degree || "",
    field: e.field || e.major || "",
    startDate: e.startDate || "",
    endDate: e.endDate || "",
    gpa: e.gpa || (i === 0 ? singleGpa : ""),
  }));
}
