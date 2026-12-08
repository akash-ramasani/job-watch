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
