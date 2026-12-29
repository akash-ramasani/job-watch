// Rippling ATS (2026-12-05): the field list comes from the form definition
// the page embeds (<script id="__NEXT_DATA__">), not from opening each
// dropdown. extension/lib/rippling-dom.js fieldsFromSchema() is pure and is
// loaded here from the extension's own file; the fixture has the shape of two
// real forms (basic questions, a questionnaire with a four-step scale, a date,
// a knockout list and a radio, the equal-opportunity block). Then the server:
// that field list through prepareGenericApplication on the shared engine.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { prepareGenericApplication, presetFill } = require("../lib/apply/generic.cjs");

// The extension file is a page script (an IIFE on window); without a window it exports its pure part.
function loadRipplingLib() {
  const m = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../extension/lib/rippling-dom.js"), "utf8"), { module: m });
  return m.exports;
}
const { fieldsFromSchema, jobFromSchema } = loadRipplingLib();
const plainObj = (x) => JSON.parse(JSON.stringify(x)); // objects made in the vm context

const FORM_A = "6a88e2025cd987ece295c031", FORM_B = "6a88e2025cd987ece295c032";
const q = (uniqueKey, title, questionType, dataType, more = {}) => ({ uniqueKey, title, description: "", dataType, questionType, isRequired: true, strChoices: [], intChoices: [], isMultiSelectEnabled: false, isOtherEnabled: false, ...more });
function nextData({ additional = true, eeo = true, i18n = true } = {}) {
  return {
    props: { pageProps: {
      _nextI18Next: { initialLocale: "en-US", initialI18nStore: { "en-US": { atsFe: { atsFe: i18n ? {
        common: { strongNo: "Strong No", no: "No", yes: "Yes", strongYes: "Strong Yes" },
        component: { pronounLabels: { defaultShe: "She/her/hers", defaultHe: "He/him/his", defaultThey: "They/them/theirs", defaultSheThey: "She/her/hers, they/them/theirs", defaultHeThey: "He/him/his, they/them/theirs", name: "Just use my name", nameDynamic: "Just use {{name}}", custom: "Enter my pronouns" } },
      } : {} } } } },
      apiData: { jobPost: {
        uuid: "9d805e1a-130c-4994-99e5-79ade85d6e1a", name: "Engineer, Backend ", companyName: "Bedrock Data", workLocations: ["San Mateo, CA"],
        description: { company: "<div><p><b>About us</b></p><p>Data &amp; security.</p></div>", role: "<p>Build services in Go.</p>" },
        eeocQuestionnaireEnabledForJobPost: eeo,
        activeJobApplication: {
          basicQuestions: [
            { oid: "first_name", fieldType: "SHORT_ANSWER", title: "First name", required: true },
            { oid: "last_name", fieldType: "SHORT_ANSWER", title: "Last name", required: true },
            { oid: "email", fieldType: "SHORT_ANSWER", title: "Email", required: true },
            { oid: "pronouns", fieldType: "PRONOUN", title: "Pronouns", required: false },
            { oid: "current_company", fieldType: "SHORT_ANSWER", title: "Current company", required: false },
            { oid: "phone_number", fieldType: "PHONE_NUMBER", title: "Phone number", required: true },
            { oid: "location", fieldType: "SHORT_ANSWER", title: "Location (city only)", required: true },
            { oid: "resume", fieldType: "FILE", title: "Resume", required: true },
            { oid: "cover_letter", fieldType: "FILE", title: "Cover letter", required: false },
          ],
          additionalQuestions: additional ? [
            { id: FORM_A, name: "Onsite Location", form: { questions: [q("k-relocate", "Are you willing to relocate to the Bay Area, CA? ", "YES_NO_SCALE_4", "Number", { intChoices: [1, 2, 3, 4] })], skipLogic: [], sections: [] } },
            { id: FORM_B, name: "Questionnaire", form: { questions: [
              q("k-start", "If selected, when is the earliest you could start?", "DATE", "Date"),
              q("k-auth", "Are you legally authorized to work in the United States?", "KNOCKOUT", "select", { strChoices: ["Yes", "No"], isMultiSelectEnabled: true }),
              q("k-visa", "Will you now or in the future require employer sponsorship for an employment-based visa?", "SINGLE_SELECT_RADIO", "enum", { strChoices: ["Yes", "No"] }),
              q("k-why", "Why this role?", "LONG_ANSWER", "String", { isRequired: false, description: "<p>Two or three sentences.</p>" }),
            ], deletedQuestions: [q("k-gone", "A deleted question", "KNOCKOUT", "select", { strChoices: ["A", "B"] })], skipLogic: [], sections: [] } },
          ] : null,
        },
      } },
    } },
  };
}

test("rippling schema: basic questions keep their keys, types and required flags", () => {
  const f = plainObj(fieldsFromSchema(nextData()));
  const by = Object.fromEntries(f.map((x) => [x.key, x]));
  assert.deepEqual(f.slice(0, 9).map((x) => `${x.id}:${x.type}:${x.required ? "req" : "opt"}`), [
    "rip:first_name:text:req", "rip:last_name:text:req", "rip:email:email:req", "rip:pronouns:select:opt", "rip:current_company:text:opt",
    "rip:phone_number:tel:req", "rip:location:location:req", "rip:resume:file:req", "rip:cover_letter:file:opt",
  ]);
  assert.equal(by.location.label, "Location (city only)");
  // The pronoun list is the page's own; the name template and the free-text entry are not choices.
  assert.deepEqual(by.pronouns.options.map((o) => o.label), ["She/her/hers", "He/him/his", "They/them/theirs", "She/her/hers, they/them/theirs", "He/him/his, they/them/theirs", "Just use my name"]);
});

test("rippling schema: questionnaire questions map to their widgets with the schema's choices", () => {
  const f = plainObj(fieldsFromSchema(nextData()));
  const by = Object.fromEntries(f.map((x) => [x.key, x]));
  const scale = by[`customQuestions.${FORM_A}.k-relocate`];
  assert.equal(scale.type, "radio");
  assert.equal(scale.label, "Are you willing to relocate to the Bay Area, CA?");
  assert.equal(scale.required, true);
  // "Strong No / No / Yes / Strong Yes" is offered as No / Yes: a profile's yes is never a "Strong" one.
  assert.deepEqual(scale.options.map((o) => o.label), ["No", "Yes"]);
  assert.equal(by[`customQuestions.${FORM_B}.k-start`].type, "date");
  const knock = by[`customQuestions.${FORM_B}.k-auth`];
  assert.equal(knock.type, "select"); // a knockout is one pick, whatever isMultiSelectEnabled says
  assert.deepEqual(knock.options.map((o) => o.label), ["Yes", "No"]);
  assert.equal(by[`customQuestions.${FORM_B}.k-visa`].type, "radio");
  const why = by[`customQuestions.${FORM_B}.k-why`];
  assert.equal(why.type, "textarea");
  assert.equal(why.required, false);
  assert.equal(why.description, "Two or three sentences.");
  assert.ok(!f.some((x) => /k-gone/.test(x.key)), "deleted questions are not fields");
});

test("rippling schema: equal-opportunity lists only when the posting has them; no questionnaire is fine", () => {
  const withEeo = plainObj(fieldsFromSchema(nextData({ additional: false })));
  assert.deepEqual(withEeo.filter((x) => x.kind === "eeo").map((x) => x.key), ["eeoc.gender", "eeoc.race", "eeoc.hispanicOrLatino", "eeoc.veteranStatus"]);
  assert.ok(withEeo.filter((x) => x.kind === "eeo").every((x) => !x.required && x.type === "select" && x.options.length >= 3));
  assert.equal(withEeo.filter((x) => x.kind === "custom").length, 0);
  assert.equal(plainObj(fieldsFromSchema(nextData({ eeo: false }))).filter((x) => x.kind === "eeo").length, 0);
  // A page without the form data (the job board, another site): nothing.
  assert.deepEqual(plainObj(fieldsFromSchema({ props: { pageProps: {} } })), []);
  assert.deepEqual(plainObj(fieldsFromSchema(null)), []);
});

test("rippling schema: without the page's translations the lists fall back to English", () => {
  const f = plainObj(fieldsFromSchema(nextData({ i18n: false })));
  assert.equal(f.find((x) => x.key === "pronouns").options.length, 6);
  assert.deepEqual(f.find((x) => /k-relocate/.test(x.key)).options.map((o) => o.label), ["No", "Yes"]);
});

test("rippling schema: the posting's title, company, place and description text", () => {
  const j = plainObj(jobFromSchema(nextData()));
  assert.equal(j.jobTitle, "Engineer, Backend");
  assert.equal(j.companyName, "Bedrock Data");
  assert.equal(j.locationName, "San Mateo, CA");
  assert.equal(j.descriptionText, "About us Data & security. Build services in Go.");
});

// ── The server on that field list ───────────────────────────────────────────
const USER = {
  firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", phone: "415-555-0100", city: "Hayward", region: "California", country: "United States",
  workAuthorized: "Yes", requiresSponsorship: "No", willingToRelocate: "Yes", pronouns: "He/Him",
  eeoGender: "Female", eeoEthnicity: "Asian", eeoVeteran: "I am not a protected veteran",
  resumeUrl: "https://api.jobwatch.akashramasani.com/files/resumes/u1/resume.pdf", resumeFileName: "ada.pdf",
};
const RESUME = { summary: "Backend engineer.", skills: ["Go"], roles: [{ title: "Software Engineer", company: "Runn Technologies", startDate: "Jan 2024", endDate: "Present", description: "Built services." }], education: [] };
function fakeDb(user = USER) {
  const snap = (data) => ({ exists: !!data, data: () => data });
  return { collection: () => ({ doc: () => ({ get: async () => snap(user), collection: (name) => ({ doc: () => ({ get: async () => snap(name === "resume" ? RESUME : null) }), where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }) }) }) }) };
}
const fakeFetch = async (url) => (/resume\.pdf/.test(url) ? { ok: true, arrayBuffer: async () => Buffer.from("%PDF-1.4 test") } : { ok: false, status: 404 });
const domFields = () => plainObj(fieldsFromSchema(nextData())).map(({ key: _k, kind: _n, scale: _s, ...d }) => d);

test("rippling: the embedded form end to end on the shared engine (rules only, no AI)", async () => {
  const out = await prepareGenericApplication("uid1", { db: fakeDb(), aiClient: null, model: "test", fetch: fakeFetch }, {
    source: "rippling", applyUrl: "https://ats.rippling.com/bedrock-data/jobs/9d805e1a-130c-4994-99e5-79ade85d6e1a/apply", domFields: domFields(), jobTitle: "Engineer, Backend", companyName: "Bedrock Data", jobLocationName: "San Mateo, CA",
  });
  const by = Object.fromEntries(out.fills.map((f) => [f.path, f]));
  assert.equal(by["rip:first_name"].value, "Ada");
  assert.equal(by["rip:email"].value, "ada@example.com");
  assert.equal(by["rip:resume"].kind, "file");
  assert.ok(out.resumeB64, "the résumé bytes go back for the upload");
  // Location is a search box: the city to type and the suggestion to pick.
  assert.equal(by["rip:location"].kind, "location");
  assert.equal(by["rip:location"].value, "Hayward");
  assert.match(by["rip:location"].match, /^Hayward, California/);
  // The four-step scale takes the plain answer; "Strong Yes" is never offered, so never chosen.
  assert.equal(by[`rip:customQuestions.${FORM_A}.k-relocate`].value, "Yes");
  assert.ok(!out.fills.some((f) => /^strong/i.test(String(f.value || ""))));
  assert.equal(by[`rip:customQuestions.${FORM_B}.k-auth`].value, "Yes");
  assert.equal(by[`rip:customQuestions.${FORM_B}.k-visa`].value, "No");
  assert.equal(by[`rip:customQuestions.${FORM_B}.k-start`].kind, "date");
  assert.equal(by["rip:eeoc.gender"].value, "Female");
  assert.equal(by["rip:eeoc.race"].value, "Asian");
  assert.equal(by["rip:eeoc.veteranStatus"].value, "I am not a protected veteran");
  assert.equal(by["rip:eeoc.hispanicOrLatino"].value, "No");
  // "He/Him" is "He/him/his", not the combined set next to it.
  assert.equal(by["rip:pronouns"].value, "He/him/his");
  // An optional cover letter is not written without being asked for.
  assert.equal(by["rip:cover_letter"], undefined);
});

test("rippling pronouns: one single set or nothing; other boards keep the engine's own matching", () => {
  const options = ["She/her/hers", "He/him/his", "They/them/theirs", "She/her/hers, they/them/theirs", "He/him/his, they/them/theirs", "Just use my name"].map((l) => ({ label: l, value: l }));
  const dom = { id: "rip:pronouns", label: "Pronouns", type: "select", options };
  const ask = { path: "rip:pronouns", label: "Pronouns", fields: [{ values: options }] };
  const pick = (pronouns, source = "rippling") => presetFill(ask, dom, { pronouns }, null, { source })?.value ?? null;
  assert.equal(pick("He/Him"), "He/him/his");
  assert.equal(pick("she / her"), "She/her/hers");
  assert.equal(pick("They/them/theirs"), "They/them/theirs");
  assert.equal(pick("ze/zir"), null);
  assert.equal(pick(""), null);
  assert.equal(pick("He/Him", "workday"), null);
});
