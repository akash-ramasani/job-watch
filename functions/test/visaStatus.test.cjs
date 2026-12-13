const test = require("node:test");
const assert = require("node:assert/strict");
const { withDerivedStatus, statusSentence } = require("../lib/apply/derivedStatus.cjs");

const engine = import("../lib/apply/answer-engine.mjs");
const text = (label, type = "input_text") => ({ label, required: true, fields: [{ name: "q", type }] });
const pick = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const base = { citizenshipCountry: "India", workAuthorized: "Yes", requiresSponsorship: "Yes", visaType: "H-1B" };
const ans = async (q, user) => (await engine).answerQuestion(q, withDerivedStatus({ ...base, ...user }), null).answers.map((a) => a.value)[0];

test("current visa status sets the older fields and U.S. Person", () => {
  const f1 = withDerivedStatus({ ...base, currentVisaStatus: "F-1 STEM OPT" });
  assert.deepEqual([f1.onStudentVisa, f1.currentlyH1B, f1.optStage, f1.visaStatus.stemOpt, f1.stemEligible, f1.usPersonExportControl], ["Yes", "No", "STEM OPT", true, "Yes", "No"]);
  const h = withDerivedStatus({ ...base, currentVisaStatus: "H-1B" });
  assert.deepEqual([h.onStudentVisa, h.currentlyH1B, h.visaStatus.sponsored], ["No", "Yes", true]);
  assert.equal(withDerivedStatus({ ...base, currentVisaStatus: "Green card" }).usPersonExportControl, "Yes");
  // Saved before the status existed: read from the old answers.
  assert.equal(withDerivedStatus({ ...base, onStudentVisa: "Yes", optStage: "Initial OPT" }).currentVisaStatus, "F-1 OPT");
  assert.equal(withDerivedStatus({ ...base, visaStatus: { student: true }, optStage: "STEM OPT" }).currentVisaStatus, "F-1 STEM OPT");
  assert.equal(withDerivedStatus({ citizenshipCountry: "United States", currentVisaStatus: "F-1 OPT" }).currentVisaStatus, "");
});

test("status sentence names the status, the end date and the STEM extension", () => {
  assert.equal(statusSentence(withDerivedStatus({ ...base, currentVisaStatus: "F-1 OPT", visaExpiration: "2027-08-14", stemEligible: "Yes" })),
    "I am on F-1 OPT, authorized to work in the U.S. through August 14, 2027. I am eligible for the 24-month STEM OPT extension.");
  assert.equal(statusSentence(withDerivedStatus({ ...base, currentVisaStatus: "E-3", visaExpiration: "2028-01-02" })), "I am on an E-3 visa, authorized to work in the U.S. through January 2, 2028.");
});

test("expiry, STEM extension and current-status questions are answered from the Profile", async () => {
  const me = { currentVisaStatus: "F-1 OPT", visaExpiration: "2027-08-14", stemEligible: "Yes" };
  assert.equal(await ans(text("When does your current work authorization expire?"), me), "August 14, 2027");
  assert.equal(await ans({ label: "Work authorization expiration date", fields: [{ name: "q", type: "date" }] }, me), "2027-08-14");
  assert.equal(await ans(pick("If you currently hold OPT, are you eligible for a 24-month STEM extension of your OPT?", ["Yes", "No"]), me), "Yes");
  assert.equal(await ans(pick("If you currently hold OPT, are you eligible for a 24-month STEM extension of your OPT?", ["Yes", "No"]), { ...me, stemEligible: "No" }), "No");
  assert.equal(await ans(text("If you currently hold a visa, what type do you hold?"), me), "F-1 OPT, valid through August 14, 2027");
  assert.equal(await ans(pick("What is your current visa status?", ["F-1 OPT", "F-1 STEM OPT", "H-1B", "Green Card", "U.S. Citizen"]), me), "F-1 OPT");
  assert.equal(await ans(pick("What is your current visa status?", ["F-1 OPT", "F-1 STEM OPT", "H-1B", "Green Card"]), { currentVisaStatus: "F-1 STEM OPT" }), "F-1 STEM OPT");
  assert.equal(await ans(pick("What is your current visa status?", ["F-1 OPT", "H-1B", "H-1B1", "TN"]), { currentVisaStatus: "H-1B" }), "H-1B");
  // No date saved: left for the person, never guessed.
  assert.equal(await ans(text("When does your current work authorization expire?"), { currentVisaStatus: "F-1 OPT" }), undefined);
  // Not an employment end date.
  assert.notEqual(await ans(text("End date year"), me), "August 14, 2027");
});

test("a status list with non-breaking hyphens picks the Profile's status", async () => {
  const opts = ["U.S. Citizen", "Green Card", "F‑1 (OPT)", "F‑1 (STEM OPT)", "H‑1B", "Other"];
  assert.equal(await ans(pick("What is your current U.S. work authorization status?", opts), { currentVisaStatus: "F-1 OPT" }), "F‑1 (OPT)");
  assert.equal(await ans(pick("What is your current U.S. work authorization status?", opts), { currentVisaStatus: "F-1 STEM OPT" }), "F‑1 (STEM OPT)");
  assert.equal(await ans(pick("What is your current U.S. work authorization status?", opts), { currentVisaStatus: "H-1B" }), "H‑1B");
  assert.equal(await ans(text("If applicable, please list any extension options for your current work authorization status. (Please enter N/A if you do not require work authorization.)"), { currentVisaStatus: "F-1 OPT", stemEligible: "Yes" }), "I am eligible for the 24-month STEM OPT extension.");
});

test("a U.S. citizen or green-card holder is authorized and needs no sponsorship, whatever was saved", () => {
  for (const u of [{ citizenshipCountry: "United States" }, { citizenshipCountry: "India", currentVisaStatus: "Green card" }]) {
    const d = withDerivedStatus({ ...u, workAuthorized: "No", requiresSponsorship: "Yes" });
    assert.deepEqual([d.workAuthorized, d.requiresSponsorship], ["Yes", "No"]);
  }
  const f1 = withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "F-1 OPT", workAuthorized: "Yes", requiresSponsorship: "Yes" });
  assert.deepEqual([f1.workAuthorized, f1.requiresSponsorship], ["Yes", "Yes"]);
});

// The owner, 2026-12-12: anyone who holds one of the statuses the Profile offers is authorized to work in the U.S.;
// the Profile no longer asks them.
test("every visa status the Profile offers, but J-1, means authorized to work, whatever was saved", async () => {
  const { STATUSES } = require("../lib/apply/derivedStatus.cjs");
  for (const status of Object.keys(STATUSES).filter((x) => x !== "J-1")) {
    for (const saved of ["No", "", undefined, "Yes"]) {
      const p = withDerivedStatus({ citizenshipCountry: "India", requiresSponsorship: "Yes", currentVisaStatus: status, workAuthorized: saved });
      assert.equal(p.workAuthorized, "Yes", `${status}, saved ${JSON.stringify(saved)}`);
    }
  }
  // Read from the older answers (an account saved before the one status existed): the same.
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", onStudentVisa: "Yes", optStage: "Initial OPT", workAuthorized: "No" }).workAuthorized, "Yes");
  // On a form.
  const q = pick("Are you legally authorized to work in the United States?", ["Yes", "No"]);
  assert.equal(await ans(q, { currentVisaStatus: "F-1 OPT", workAuthorized: "No" }), "Yes");
});

// The owner, 2026-12-12: an exchange visitor may work only as their program's sponsor authorizes, so J-1 is the one
// status the Profile still asks, and the answer is never assumed.
test("on J-1, authorized to work is the person's own answer", async () => {
  const j1 = (workAuthorized) => withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "J-1", requiresSponsorship: "Yes", workAuthorized });
  assert.equal(j1("No").workAuthorized, "No");
  assert.equal(j1("Yes").workAuthorized, "Yes");
  assert.equal(j1(undefined).workAuthorized, undefined, "not answered: not guessed");
  const q = pick("Are you legally authorized to work in the United States?", ["Yes", "No"]);
  assert.equal(await ans(q, { currentVisaStatus: "J-1", workAuthorized: "No" }), "No");
  assert.equal(await ans(q, { currentVisaStatus: "J-1", workAuthorized: "Yes" }), "Yes");
});

test("a visa status does not change the sponsorship answer: that stays the person's own", () => {
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "F-1 STEM OPT", requiresSponsorship: "Yes", workAuthorized: "No" }).requiresSponsorship, "Yes");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "H-4 EAD", requiresSponsorship: "No" }).requiresSponsorship, "No");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "TN" }).requiresSponsorship, undefined, "not answered: not guessed");
});

test("with no status chosen, authorized to work stays the person's own answer", () => {
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", workAuthorized: "No" }).workAuthorized, "No");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", workAuthorized: "Yes" }).workAuthorized, "Yes");
  assert.equal(withDerivedStatus({ citizenshipCountry: "India" }).workAuthorized, undefined);
  assert.equal(withDerivedStatus({ citizenshipCountry: "India", currentVisaStatus: "Tourist" }).workAuthorized, undefined, "not one of the Profile's statuses");
});

// The owner, 2026-12-12: Yes for everyone, so the Profile no longer asks.
test("relocation, hybrid or in-office work, travel and a U.S. driver's license are Yes for everyone, whatever was saved", async () => {
  const saved = { willingToRelocate: "No", willingToWorkHybrid: "No", willingToTravel: "No", driversLicense: "No" };
  for (const user of [saved, {}, { willingToRelocate: "", driversLicense: "" }]) {
    const p = withDerivedStatus({ citizenshipCountry: "India", ...user });
    assert.deepEqual([p.willingToRelocate, p.willingToWorkHybrid, p.willingToTravel, p.driversLicense], ["Yes", "Yes", "Yes", "Yes"]);
  }
  const yn = (label) => pick(label, ["Yes", "No"]);
  assert.equal(await ans(yn("Are you willing to relocate for this role?"), saved), "Yes");
  assert.equal(await ans(yn("Are you able to be in the office three days a week?"), saved), "Yes");
  assert.equal(await ans(yn("Are you willing and able to travel the required percentage of time for this role?"), saved), "Yes");
  assert.equal(await ans(yn("Do you have a valid driver's license?"), saved), "Yes");
});
