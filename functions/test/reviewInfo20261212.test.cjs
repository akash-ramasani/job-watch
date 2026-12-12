// "Review first", 2026-12-12: before anything is filled, the extension shows the person every answer and lets them
// change it. A computed application asked for with { review: true } carries, beside each answer, the options its own
// question offers (so a choice is changed to another real option), its help text, and for a question left for the
// person, what kind of box it is. Auto-apply's package is unchanged.
const test = require("node:test");
const assert = require("node:assert/strict");
const { withReviewInfo, greenhouseExtraQuestions } = require("../lib/apply/reviewInfo.cjs");
const { prepareLeverApplication } = require("../lib/apply/lever.cjs");

const fieldKind = async () => (await import("../lib/apply/fieldkind.mjs")).fieldKind;
const v = (...labels) => labels.map((l, i) => ({ label: l, value: i + 1 }));

test("Greenhouse: a fill finds its question by field name; EEOC fills by label; a list that lacks the answer is not offered", async () => {
  const questions = [
    { label: "First Name", required: true, fields: [{ name: "first_name", type: "input_text", values: [] }] },
    { label: "Are you authorized to work in the US?", description: "<p>We ask <b>everyone</b>.</p>", required: true, fields: [{ name: "question_1", type: "multi_value_single_select", values: v("Yes", "No") }] },
    { label: "Which languages?", required: false, fields: [{ name: "question_2[]", type: "multi_value_multi_select", values: v("Go", "Rust", "Python") }] },
    { label: "Why us?", required: true, fields: [{ name: "question_3", type: "textarea", values: [] }] },
    { label: "Notice period", required: true, fields: [{ name: "question_4", type: "multi_value_single_select", values: v("None", "2 weeks", "1 month") }] },
  ];
  const form = {
    compliance: [{ questions: [{ label: "Gender", required: false, fields: [{ name: "gender", type: "multi_value_single_select", values: v("Male", "Female", "Decline To Self Identify") }] }] }],
    demographic_questions: { questions: [{ label: "How do you identify?", type: "multi_value_single_select", answer_options: [{ label: "Woman" }, { label: "Man" }, { label: "I don't wish to answer" }] }] },
  };
  const pkg = {
    fills: [
      { label: "First Name", name: "first_name", kind: "text", value: "Ada", required: true, source: "profile" },
      { label: "Are you authorized to work in the US?", name: "question_1", kind: "select", value: "Yes", required: true, source: "profile" },
      { label: "Which languages?", name: "question_2[]", kind: "multiselect", value: "Go", values: ["Go", "Python"], source: "ai" },
      { label: "Gender", kind: "select", value: "Female", eeo: "gender", required: false },
      { label: "How do you identify?", kind: "select", value: "Woman", required: false },
      // Greenhouse's own school list is searched, not sent: no options, so the window shows it as it is.
      { label: "School", kind: "select", value: "California State University, East Bay" },
      // Another question with this label on the page, whose options are not these: not offered.
      { label: "Gender", kind: "select", value: "Woman (cis)", required: false },
      { label: "Resume/CV", name: "resume", kind: "file", required: true, source: "profile" },
    ],
    review: [
      { label: "Why us?", note: "free-text: AI declined", path: "question_3" },
      { label: "Notice period", note: "only you can answer", path: "question_4" },
    ],
  };
  withReviewInfo(pkg, [...questions, ...greenhouseExtraQuestions(form)], await fieldKind());
  const [name, auth, langs, gender, identify, school, otherGender, resume] = pkg.fills;
  assert.equal(pkg.reviewInfo, true);
  assert.equal(name.options, undefined);
  assert.deepEqual(auth.options, ["Yes", "No"]);
  assert.equal(auth.help, "We ask everyone.");
  assert.deepEqual(langs.options, ["Go", "Rust", "Python"]);
  assert.equal(langs.required, false);
  assert.deepEqual(gender.options, ["Male", "Female", "Decline To Self Identify"]);
  assert.deepEqual(identify.options, ["Woman", "Man", "I don't wish to answer"]);
  assert.equal(school.options, undefined);
  assert.equal(otherGender.options, undefined);
  assert.equal(resume.options, undefined);
  assert.deepEqual(pkg.review[0], { label: "Why us?", note: "free-text: AI declined", path: "question_3", kind: "longtext", required: true });
  assert.deepEqual(pkg.review[1].options, ["None", "2 weeks", "1 month"]);
  assert.equal(pkg.review[1].kind, "select");
});

test("Ashby and Lever: by path; a Yes/No box with no listed options offers Yes and No", async () => {
  const questions = [
    { label: "Open to relocating?", required: true, path: "p1", ashbyType: "Boolean", fields: [{ name: "p1", type: "Boolean", values: [] }] },
    { label: "Office", required: true, path: "p2", ashbyType: "ValueSelect", fields: [{ name: "p2", type: "ValueSelect", values: [{ label: "NYC", value: "a" }, { label: "SF", value: "b" }] }] },
  ];
  const pkg = { fills: [{ path: "p1", label: "Open to relocating?", kind: "boolean", value: "Yes" }, { path: "p2", label: "Office", kind: "select", value: "SF" }], review: [] };
  withReviewInfo(pkg, questions, await fieldKind());
  assert.deepEqual(pkg.fills[0].options, ["Yes", "No"]);
  assert.deepEqual(pkg.fills[1].options, ["NYC", "SF"]);
  assert.equal(pkg.fills[1].required, true);
});

test("Lever end to end: options only when the review was asked for", async () => {
  const o = (...labels) => labels.map((l) => ({ label: l, value: l }));
  const FIELDS = [
    { id: "resume", label: "Resume/CV", type: "file", required: true, options: [] },
    { id: "name", label: "Full name", type: "text", required: true, options: [] },
    { id: "email", label: "Email", type: "email", required: true, options: [] },
    { id: "cards[c2][field0]", label: "Are you authorized to work in the United States?", type: "radio", required: true, options: o("Yes", "No") },
    { id: "cards[c5][field0]", label: "What is your favourite colour of the ones we use?", type: "select", required: true, options: o("Teal", "Coral", "Slate") },
    { id: "eeo[gender]", label: "Gender", type: "select", required: false, options: o("Male", "Female", "Decline to self-identify") },
  ];
  const USER = { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com", workAuthorized: "Yes", requiresSponsorship: "No", eeoGender: "Female" };
  const snap = (data) => ({ exists: !!data, data: () => data });
  const db = { collection: () => ({ doc: () => ({ get: async () => snap(USER), collection: (name) => ({ doc: () => ({ get: async () => snap(name === "resume" ? { roles: [], education: [] } : null) }), where: () => ({ limit: () => ({ get: async () => ({ empty: true, docs: [] }) }) }) }) }) }) };
  const fetch = async () => ({ ok: false, status: 404 });
  const run = (review) => prepareLeverApplication("u", "acme", "0a5ad123-7c5b-4d88-b498-5a0262beb331", { db, openai: null, model: "test", fetch }, { domFields: FIELDS, companyName: "Acme", jobTitle: "Engineer", review });

  const plain = await run(false);
  assert.equal(plain.reviewInfo, undefined);
  assert.ok(plain.fills.every((f) => f.options === undefined));

  const out = await run(true);
  assert.equal(out.reviewInfo, true);
  const by = Object.fromEntries(out.fills.map((f) => [f.path, f]));
  assert.equal(by["cards[c2][field0]"].value, "Yes");
  assert.deepEqual(by["cards[c2][field0]"].options, ["Yes", "No"]);
  assert.deepEqual(by["eeo[gender]"].options, ["Male", "Female", "Decline to self-identify"]);
  // No AI, no rule: left for the person, with what the box is and what it offers.
  const open = out.review.find((r) => /favourite colour/.test(r.label));
  assert.ok(open, "the colour question is left for the person");
  assert.equal(open.path, "cards[c5][field0]");
  assert.equal(open.kind, "select");
  assert.equal(open.required, true);
  assert.deepEqual(open.options, ["Teal", "Coral", "Slate"]);
});
