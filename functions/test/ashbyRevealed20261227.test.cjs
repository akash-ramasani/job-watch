// Follow-up questions an answer opens on an Ashby form (Ocrolus, 2026-12-27): sponsorship "Yes" shows "Current visa
// type", F-1 OPT then "Visa expiration date", "Extension available" and more. Not in Ashby's public schema, so the
// extension sends them from its scan as `revealed`, and only they are answered (no resume, cover letter or survey).
const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareAshbyApplication, ashbyToQuestions, domFieldsToSections, buildProfileForJob } = require("../lib/apply/ashby.cjs");

const USER = { firstName: "Ada", lastName: "Lee", email: "a@example.com", currentVisaStatus: "F-1 OPT", visaExpiration: "2027-07-16", stemEligible: "Yes",
  workAuthorized: "Yes", requiresSponsorship: "Yes", visaType: "H-1B", resumeUrl: "https://api.jobwatch.akashramasani.com/files/resumes/u1/r.pdf" };
const SPONSOR = "Will you now or in the future require employment visa sponsorship to work in the United States?";
const o = (...l) => l.map((x) => ({ label: x, value: x }));
const VISA = { id: "v1", label: "Current visa type", type: "radio", required: true, options: o("F-1 OPT", "F-1 STEM OPT", "H-1B", "TN", "Other") };
const EXP = { id: "v2", label: "Visa expiration date", type: "date", required: false };
const EXT = { id: "v3", label: "Extension available", type: "radio", required: false, options: o("Yes, already filed", "Yes, eligible but not filed", "No") };

function fakeDb() {
  const doc = (data) => ({ exists: !!data, data: () => data });
  return {
    collection: () => ({
      doc: () => ({
        get: async () => doc(USER),
        collection: (name) => ({
          doc: () => ({ get: async () => doc(name === "resume" ? { education: [] } : null) }),
          where: () => ({ limit: () => ({ get: async () => ({ docs: [] }) }) }),
        }),
      }),
    }),
  };
}
const fetched = [];
async function fakeFetch(url) {
  fetched.push(String(url));
  if (/ApiOrganization/.test(url)) return { ok: true, json: async () => ({ data: { organization: { name: "Ocrolus" } } }) };
  if (/graphql/.test(url)) {
    return { ok: true, json: async () => ({ data: { jobPosting: { title: "Engineer", locationName: "New York", descriptionHtml: "",
      applicationForm: { sections: [{ fieldEntries: [{ isRequired: true, field: { path: "s1", title: SPONSOR, type: "Boolean" } }] }] },
      surveyForms: [{ sections: [{ fieldEntries: [{ isRequired: false, field: { path: "eeo", title: "Gender", type: "ValueSelect", selectableValues: o("Male", "Female") } }] }] }] } } }) };
  }
  return { ok: true, arrayBuffer: async () => new ArrayBuffer(4) };
}

test("a bare 'Current visa type' list takes the Profile's status", () => {
  const ae = import("../lib/apply/answer-engine.mjs");
  return ae.then(({ mapForm }) => {
    const qs = ashbyToQuestions(domFieldsToSections([VISA]));
    const p = buildProfileForJob(require("../lib/apply/derivedStatus.cjs").withDerivedStatus(USER), {}, { title: "Engineer" }, {});
    const m = mapForm(qs, p, null);
    assert.deepEqual(m.answers[0].answers.map((a) => a.value), ["F-1 OPT"]);
  });
});

test("revealed follow-ups: only they are answered, from the page's own labels, no resume or survey", async () => {
  fetched.length = 0;
  const dom = [{ id: "s1", label: SPONSOR, type: "yesno", required: true, filled: true }, VISA, EXP, EXT];
  const out = await prepareAshbyApplication("u1", "ocrolus", "job1", { db: fakeDb(), aiClient: null, model: "x", fetch: fakeFetch }, { domFields: dom, revealed: ["v1", "v2", "v3"] });
  const by = Object.fromEntries(out.fills.map((f) => [f.path, f]));
  assert.equal(by.v1?.value, "F-1 OPT");
  assert.equal(by.v2?.value, "2027-07-16");
  assert.equal(by.v2?.kind, "date");
  assert.ok(!by.s1 && !by.eeo, "the first pass's questions and the survey are not answered again");
  assert.equal(out.resumeB64, null);
  assert.ok(!fetched.some((u) => /r\.pdf/.test(u)), "no resume download");
  assert.equal(out.schemaSource, "revealed");
});

test("without revealed, the form is answered from Ashby's schema as before", async () => {
  const out = await prepareAshbyApplication("u1", "ocrolus", "job1", { db: fakeDb(), aiClient: null, model: "x", fetch: fakeFetch }, { domFields: [] });
  assert.equal(out.schemaSource, "graphql");
  assert.equal(out.fills.find((f) => f.path === "s1")?.value, "Yes");
  assert.ok(!out.fills.some((f) => f.path === "v1"));
});
