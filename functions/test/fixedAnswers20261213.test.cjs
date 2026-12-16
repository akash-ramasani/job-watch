// The answers that are the same for every account live in the code, not on anyone's record (the owner, 2026-12-13:
// "whatever yes or no is common for all users, now and in the future, … make that code level"). Run: cd functions && npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const { FIXED_ANSWERS, withDerivedStatus } = require("../lib/apply/derivedStatus.cjs");

// The owner's own answers, as his Profile held them when they were made everyone's.
const EVERYONE = {
  smsConsent: "Yes", aiConsent: "Yes", futureRolesConsent: "Yes", aiUsageDisclosure: "No",
  employmentAgreements: "No", priorGovernmentEmployment: "No", outsideActivities: "No", everTerminated: "No", criminalHistory: "No",
  otherNames: "No", namePronunciation: "",
  willingToRelocate: "Yes", willingToWorkHybrid: "Yes", willingToTravel: "Yes", driversLicense: "Yes",
  // "How did you hear about us?" is one answer for every JobWatch user (the owner, 2026-12-14).
  heardAboutUs: "Google search, which led me to the job board.",
};

test("the answers that are the same for everyone, and their values", () => {
  assert.deepEqual({ ...FIXED_ANSWERS }, EVERYONE);
  assert.ok(Object.isFrozen(FIXED_ANSWERS));
});

test("a new account, with nothing saved, gets every one of them", () => {
  const p = withDerivedStatus({ firstName: "Ada", citizenshipCountry: "India", currentVisaStatus: "F-1 OPT" });
  for (const [k, v] of Object.entries(EVERYONE)) assert.equal(p[k], v, k);
});

test("what an older Profile page saved on a record never wins", () => {
  // One account held these (2026-12-13): SMS No, relocate No, U.S. person Yes on F-1.
  const old = { citizenshipCountry: "India", currentVisaStatus: "F-1 OPT", smsConsent: "No", willingToRelocate: "No", willingToTravel: "No", willingToWorkHybrid: "No", driversLicense: "No",
    criminalHistory: "Yes", everTerminated: "Yes", employmentAgreements: "Yes", outsideActivities: "Yes", priorGovernmentEmployment: "Yes", aiUsageDisclosure: "Yes", aiConsent: "No", futureRolesConsent: "No",
    otherNames: "Yes", namePronunciation: "Ay-da", usPersonExportControl: "Yes" };
  const p = withDerivedStatus(old);
  for (const [k, v] of Object.entries(EVERYONE)) assert.equal(p[k], v, k);
  assert.equal(p.usPersonExportControl, "No");
});

test("a null or empty record is safe", () => {
  for (const u of [null, undefined, {}]) { const p = withDerivedStatus(u); assert.equal(p.smsConsent, "Yes"); assert.equal(p.usPersonExportControl, "No"); }
});
