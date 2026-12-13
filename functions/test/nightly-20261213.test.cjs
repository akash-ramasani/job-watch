// Nightly auto-apply audit of 2026-12-13: answers of the last 24 hours that a rule should have given, with their own
// wording.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", visaExpiration: "2027-07-16", citizenshipCountry: "India",
  firstName: "Ada", lastName: "Lee", fullName: "Ada Lee", salaryExpectation: "130000", eeoVeteran: "I am not a veteran" };
const list = (label, opts, type = "multi_value_multi_select") => ({ label, required: true, fields: [{ name: "q", type, values: opts.map((o) => ({ label: o, value: o })) }] });
const ans = (eng, q, p = P) => eng.answerQuestion(q, p, null, {});
const vals = (eng, q, p = P) => (ans(eng, q, p).answers || []).map((a) => a.value);

// Comcast on Workday, a required list of boxes. The AI picked "None of the above" on three applications (Dec 9, 11
// and 12); the Profile's veteran answer already says it.
const COMCAST = "At Comcast, we honor all who have served our country and the families who have supported them. You may voluntarily share any military affiliation to help us connect you with military community-focused event, programs, and opportunities. Providing this information is optional and will not affect your application. Please select any military affiliations that apply to you. Select all that apply.";
const AFFILIATIONS = ["Served in the U.S. Armed Forces, NOAA, or USPHS", "Currently serving in the U.S. Armed Forces, National Guard, or Reserves", "Military spouse", "None of the above", "Prefer not to answer"];

test("a list of military affiliations: 'None of the above' for someone who is not a veteran, by rule (Comcast)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = list(COMCAST, AFFILIATIONS);
  assert.equal(eng.classifyQuestion(q), "militaryAffiliation");
  const a = ans(eng, q);
  assert.deepEqual(a.answers.map((x) => x.value), ["None of the above"]);
  assert.equal(a.source, "profile");
  // As a single-choice list too.
  assert.deepEqual(vals(eng, list(COMCAST, AFFILIATIONS, "multi_value_single_select")), ["None of the above"]);
  assert.deepEqual(vals(eng, list("Military affiliation", ["Veteran", "Active duty", "Military spouse", "No military affiliation"], "multi_value_single_select")), ["No military affiliation"]);
});

test("a military affiliation is never guessed: a veteran's is theirs to pick, a declined answer stays declined, no Profile answer leaves it", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = list(COMCAST, AFFILIATIONS);
  assert.deepEqual(vals(eng, q, { ...P, eeoVeteran: "I identify as one or more of the classifications of protected veteran" }), []);
  assert.deepEqual(vals(eng, q, { ...P, eeoVeteran: "I don't wish to answer" }), ["Prefer not to answer"]);
  assert.deepEqual(vals(eng, q, { ...P, eeoVeteran: "" }), []);
  // No option that says "none": left, not the nearest one.
  assert.deepEqual(vals(eng, list(COMCAST, AFFILIATIONS.filter((o) => o !== "None of the above"))), []);
});

test("the protected-veteran question beside it is still the veteran answer (Comcast)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const q = list("If you believe you belong to any of the categories of protected veterans described in the prior section, please indicate by selecting the appropriate option below.",
    ["I identify as one or more of the classifications of protected veterans listed above", "I identify as a veteran, just not a protected veteran", "I am not a veteran", "I do not wish to self-identify"], "multi_value_single_select");
  assert.equal(eng.classifyQuestion(q), "eeoVeteran");
  assert.deepEqual(vals(eng, q), ["I am not a veteran"]);
});

// Orion Sleep, filled by hand from the form embedded on orionsleep.com/pages/careers (extension 1.12.148): the
// tailored resume is made from the posting read at the page's address, and the tab's address names no posting, so the
// uploaded resume went up. The frame's own address is the board's.
test("a form in a frame asks for its tailored resume with the frame's address, which the server can read (Orion Sleep)", async () => {
  const fs = require("node:fs"), path = require("node:path");
  const src = fs.readFileSync(path.join(__dirname, "../../extension/background.js"), "utf8");
  const line = src.split("\n").find((l) => l.startsWith("const pageUrl = "));
  assert.ok(line, "pageUrl is in background.js");
  const pageUrl = new Function(`${line}; return pageUrl;`)();
  const frame = "https://jobs.ashbyhq.com/orionsleep/485f1027-0eb6-43f6-9c72-0dbf3e053526/application?utm_source=1kBaVyWwvR&embed=js";
  const tab = "https://orionsleep.com/pages/careers?ashby_jid=485f1027-0eb6-43f6-9c72-0dbf3e053526#open-positions";
  assert.equal(pageUrl({ frameId: 7, url: frame, tab: { url: tab } }), frame);
  // The top page of a tab is still the tab's own address, without its "#…".
  assert.equal(pageUrl({ frameId: 0, url: "https://jobs.ashbyhq.com/argon-ai/1a44/application#jwforce", tab: { url: "https://jobs.ashbyhq.com/argon-ai/1a44/application#jwforce" } }), "https://jobs.ashbyhq.com/argon-ai/1a44/application");
  assert.equal(pageUrl({ tab: { url: tab } }), tab.split("#")[0]);
  // The server reads the posting from the frame's address and from nothing at the company's own page.
  const { postingFromUrl } = require("../lib/apply/postingFromUrl.cjs");
  const asked = [];
  const fetchFn = async (u) => { asked.push(u); return { ok: true, json: async () => ({ jobs: [{ id: "485f1027-0eb6-43f6-9c72-0dbf3e053526", title: "Senior Software Engineer, Backend", location: "San Francisco", descriptionPlain: "Build the backend." }] }) }; };
  const p = await postingFromUrl(pageUrl({ frameId: 7, url: frame, tab: { url: tab } }), fetchFn);
  assert.equal(p.title, "Senior Software Engineer, Backend");
  assert.deepEqual(asked, ["https://api.ashbyhq.com/posting-api/job-board/orionsleep"]);
  assert.equal(await postingFromUrl(tab.split("#")[0], fetchFn), null);
});
