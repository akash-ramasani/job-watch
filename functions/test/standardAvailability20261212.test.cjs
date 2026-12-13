// The owner, 2026-12-12: "Availability / start date" is a list of standard answers, not a box for anything; and
// "Connections and past history" is not asked, its answer being the same for everyone.
const test = require("node:test");
const assert = require("node:assert/strict");
const { AVAILABILITY_OPTIONS, standardAvailability } = require("../lib/apply/availability.cjs");
const { withDerivedStatus } = require("../lib/apply/derivedStatus.cjs");
const { applicantNotes, APPLICANT_QUESTIONS, FIXED_NOTES } = require("../lib/apply/applicantNotes.cjs");
const { buildProfileForJob } = require("../lib/apply/ashby.cjs");
const cases = require("./fixtures/availability.json"); // the website's copy of the rules reads the same list

test("whatever was typed for availability is read as the nearest standard answer, or as none", () => {
  for (const [typed, want] of cases) assert.equal(standardAvailability(typed), want, JSON.stringify(typed));
  for (const o of AVAILABILITY_OPTIONS) assert.equal(standardAvailability(o), o);
  assert.equal(standardAvailability(null), "");
  assert.equal(standardAvailability(undefined), "");
});

test("the Profile the forms are answered from holds a standard availability, whatever was saved", () => {
  assert.equal(withDerivedStatus({ availability: "two weeks notice" }).availability, "2 weeks");
  assert.equal(withDerivedStatus({ availability: "12345" }).availability, "");
  assert.equal(withDerivedStatus({ availability: "ASAP!!" }).availability, "Immediately");
  assert.equal("availability" in withDerivedStatus({}), false, "never invented when the account has none");
});

test("each standard availability gives the start date and the notice period the rules already gave for those words", async () => {
  const { startDateFor } = await import("../lib/apply/answer-engine.mjs");
  const start = (availability) => startDateFor(buildProfileForJob(withDerivedStatus({ availability }), {}, {}, { now: new Date("2026-12-07T18:00:00Z") }), new Date("2026-12-07T18:00:00Z"));
  // Monday Dec 7, 2026: immediately is the next Monday; a span is the first Monday at least that long after.
  assert.equal(start("Immediately"), "2026-12-14");
  assert.equal(start("2 weeks"), "2026-12-21");
  assert.equal(start("two weeks' notice"), "2026-12-21", "an older typed answer, read as 2 weeks");
  assert.equal(start("1 month"), "2027-01-11");
  assert.equal(start("some random text"), "2026-12-14", "no answer: the default, as for an empty one");
  for (const o of AVAILABILITY_OPTIONS) assert.match(start(o), /^20\d\d-\d\d-\d\d$/, o);
});

test("Connections and past history is not asked, and every AI step is told the same words for everyone", () => {
  assert.equal(APPLICANT_QUESTIONS.some((q) => q.key === "ties"), false);
  const said = FIXED_NOTES[0].text;
  assert.match(said, /^I have no relatives or close friends at the companies I'm applying to\. I have no non-compete or other employment agreements, and no side work or outside business\. There is nothing that would be an issue for a background check\.$/);
  // With nothing saved, with other answers saved, and with an older answer of the person's own: the fixed words.
  assert.equal(applicantNotes({}), `Connections and past history: ${said}`);
  assert.equal(applicantNotes(null), `Connections and past history: ${said}`);
  const notes = applicantNotes({ applicantFacts: { career: "Looking for a larger team.", ties: "My cousin works at Stripe." } });
  assert.match(notes, /Your career story: Looking for a larger team\./);
  assert.match(notes, new RegExp(`Connections and past history: ${said.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.doesNotMatch(notes, /cousin|Stripe/);
});
