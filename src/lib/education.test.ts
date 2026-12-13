// The schools list of the Profile page's Education card (src/lib/education.ts). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { blankSchool, cleanSchools, dropBlankSchools, isBlankSchool, moveSchool, schoolSummary, schoolsFromSaved } from "./education.ts";

const sjsu = { institution: "San Jose State University", degree: "Master of Science", field: "Computer Science", startDate: "Aug 2024", endDate: "May 2026", gpa: "3.9" };
const klu = { institution: "KL University", degree: "Bachelor of Technology", field: "Computer Science and Engineering", startDate: "Jul 2016", endDate: "May 2020", gpa: "8.6/10" };

test("a school with nothing typed is blank; spaces do not count", () => {
  assert.equal(isBlankSchool(blankSchool()), true);
  assert.equal(isBlankSchool({ ...blankSchool(), institution: "   ", gpa: "\t" }), true);
  assert.equal(isBlankSchool(null), true);
  assert.equal(isBlankSchool({}), true);
});

test("one box filled, whichever it is, makes the school not blank", () => {
  for (const key of ["institution", "degree", "field", "startDate", "endDate", "gpa"] as const)
    assert.equal(isBlankSchool({ ...blankSchool(), [key]: "x" }), false, key);
});

test("a save leaves the blank schools out and trims every box", () => {
  const saved = cleanSchools([{ ...sjsu, institution: "  San Jose State University ", gpa: "3.9 " }, blankSchool(), klu, { ...blankSchool(), field: "  " }]);
  assert.deepEqual(saved, [sjsu, klu]);
});

test("a school the person started but did not name yet is saved, not thrown away", () => {
  assert.deepEqual(cleanSchools([sjsu, { ...blankSchool(), gpa: "3.4" }]), [sjsu, { ...blankSchool(), gpa: "3.4" }]);
});

test("a saved school keeps only the six boxes forms use", () => {
  const stored = cleanSchools([{ ...sjsu, location: "San Jose, CA", description: "Thesis" } as typeof sjsu]);
  assert.deepEqual(Object.keys(stored[0]), ["institution", "degree", "field", "startDate", "endDate", "gpa"]);
});

test("a missing list saves as no schools", () => {
  assert.deepEqual(cleanSchools(null), []);
  assert.deepEqual(cleanSchools(undefined), []);
});

test("an empty school added and left alone is not a change: the list saves the same with and without it", () => {
  assert.deepEqual(cleanSchools([sjsu, klu, blankSchool()]), cleanSchools([sjsu, klu]));
});

test("leaving an empty school takes it out and leaves the others as they are typed", () => {
  const typing = { ...klu, institution: "KL University " };
  const list = [sjsu, blankSchool(), typing];
  const left = dropBlankSchools(list);
  assert.equal(left.length, 2);
  assert.equal(left[0], sjsu);
  assert.equal(left[1], typing, "the same row, its trailing space kept");
});

test("a school moves one place up or down, and the list it came from is not changed", () => {
  const list = [sjsu, klu, { ...blankSchool(), institution: "St. Xavier's" }];
  assert.deepEqual(moveSchool(list, 2, -1).map((s) => s.institution), ["San Jose State University", "St. Xavier's", "KL University"]);
  assert.deepEqual(moveSchool(list, 0, 1).map((s) => s.institution), ["KL University", "San Jose State University", "St. Xavier's"]);
  assert.deepEqual(list.map((s) => s.institution), ["San Jose State University", "KL University", "St. Xavier's"]);
});

test("the first school cannot move up, the last cannot move down, and a wrong index moves nothing", () => {
  const list = [sjsu, klu];
  assert.deepEqual(moveSchool(list, 0, -1), list);
  assert.deepEqual(moveSchool(list, 1, 1), list);
  assert.deepEqual(moveSchool(list, 5, -1), list);
  assert.deepEqual(moveSchool(list, -1, 1), list);
});

test("a school in one line: degree in field, years, GPA", () => {
  assert.equal(schoolSummary(sjsu), "Master of Science in Computer Science · Aug 2024 – May 2026 · GPA 3.9");
  assert.equal(schoolSummary({ ...blankSchool(), degree: "Bachelor of Arts" }), "Bachelor of Arts");
  assert.equal(schoolSummary({ ...blankSchool(), field: "Physics", endDate: "2019" }), "Physics · 2019");
  assert.equal(schoolSummary({ ...blankSchool(), institution: "KL University" }), "", "the name is shown on its own line");
  assert.equal(schoolSummary(blankSchool()), "");
});

test("the form opens with the saved schools, read under the older names too (school, major)", () => {
  const opened = schoolsFromSaved([{ school: "KL University", degree: "B.Tech", major: "CSE", endDate: "May 2020" }], [{ institution: "From the resume" }]);
  assert.deepEqual(opened, [{ institution: "KL University", degree: "B.Tech", field: "CSE", startDate: "", endDate: "May 2020", gpa: "" }]);
});

test("until schools are saved, the form starts from the resume's", () => {
  const resume = [{ institution: "San Jose State University", degree: "MS, Computer Science", startDate: "2024", endDate: "2026" }];
  assert.deepEqual(schoolsFromSaved([], resume).map((s) => s.institution), ["San Jose State University"]);
  assert.deepEqual(schoolsFromSaved(undefined, resume).map((s) => s.degree), ["MS, Computer Science"]);
  assert.deepEqual(schoolsFromSaved(null, null), []);
});

test("the account's old single GPA goes to the first school only, and never over a school's own", () => {
  const opened = schoolsFromSaved([{ institution: "A" }, { institution: "B" }], null, "3.7");
  assert.deepEqual(opened.map((s) => s.gpa), ["3.7", ""]);
  assert.equal(schoolsFromSaved([{ institution: "A", gpa: "3.9" }], null, "3.7")[0].gpa, "3.9");
});
