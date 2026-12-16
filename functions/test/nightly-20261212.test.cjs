// Nightly auto-apply audit of 2026-12-12: answers that went out wrong in the last 24 hours, with their own wording.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT", visaExpiration: "2027-07-16", stemEligible: "Yes",
  visaType: "H-1B", visaStatus: { student: true, sponsored: false, stemOpt: false }, usPersonExportControl: "No", residencyPermit: "No", citizenshipCountry: "India",
  firstName: "Ada", lastName: "Lee", fullName: "Ada Lee", salaryExpectation: "130000", hourlyRate: "75", yearsOfExperience: 5.8,
  addressLine1: "1025 Sutter St", addressLine2: "Apt 20", city: "San Francisco", region: "California", postalCode: "94109", country: "United States",
  metroArea: "San Francisco Bay Area", metroAreas: ["San Francisco Bay Area", "San Jose, California", "Oakland, California"], metroCities: ["San Jose", "Oakland", "Palo Alto", "Redwood City"],
  willingToRelocate: "Yes", smsConsent: "Yes", heardAboutUs: "Job Board", startupCompanies: "Runn Technologies" };
const one = (label, type = "input_text") => ({ label, required: true, fields: [{ name: "q", type }] });
const sel = (label, opts, required = true) => ({ label, required, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const vals = (eng, q, p = P, ctx = {}) => (eng.answerQuestion(q, p, null, ctx).answers || []).map((a) => a.value);
const byLabel = (m, label) => (m.answers.find((a) => a.label === label)?.answers || []).map((a) => a.value);

test("a file box that says '.zip them' is not a ZIP code, so the whole address stays whole (Riot Games got the street line)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const attach = { label: "Please attach any additional documents here (if you have multiple files please .zip them).", required: false, fields: [{ name: "question_71305593", type: "input_file" }] };
  assert.notEqual(eng.classifyQuestion(attach), "postalCode");
  const m = eng.mapForm([attach, one("What is your current full address?")], P, null);
  assert.deepEqual(byLabel(m, "What is your current full address?"), ["1025 Sutter St, Apt 20, San Francisco, CA 94109"]);
  // A real ZIP box still makes "Address" the street line.
  const m2 = eng.mapForm([one("Zip Code"), one("Home Address")], P, null);
  assert.deepEqual(byLabel(m2, "Home Address"), ["1025 Sutter St"]);
  assert.deepEqual(byLabel(m2, "Zip Code"), ["94109"]);
});

test("address parts asked in paragraph boxes come from the Profile, not the AI (ShipBob)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const qs = [one("Street Address", "textarea"), one("Suite/Apt"), one("City", "textarea"), one("Please enter the state you reside in:"), one("Zip Code", "textarea"), one("Please enter the country you reside in:")];
  const m = eng.mapForm(qs, P, null);
  assert.deepEqual(byLabel(m, "Street Address"), ["1025 Sutter St"]);
  assert.deepEqual(byLabel(m, "City"), ["San Francisco"]);
  assert.deepEqual(byLabel(m, "Zip Code"), ["94109"]);
  assert.deepEqual(byLabel(m, "Please enter the country you reside in:"), ["United States"]);
  // A paragraph question that only mentions a city is still prose.
  assert.deepEqual(vals(eng, one("Tell us about the city you would most like to work in and why you would move there for this job.", "textarea")), []);
});

test("Address line 3 and 4, Postal Code Extension and Preferred Middle Name stay empty (Dell on Oracle)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const { presetFill } = require("../lib/apply/generic.cjs");
  const q = (label) => ({ path: label, label, required: false, fields: [{ name: label, type: "String" }] });
  for (const l of ["Address line 4", "Postal Code Extension", "Preferred Middle Name"]) assert.equal(presetFill(q(l), { type: "text" }, P, null, { source: "oracle" })?.kind, "skip", l);
  assert.notEqual(presetFill(q("Preferred Middle Name"), { type: "text" }, { ...P, middleName: "Kay" }, null, { source: "oracle" })?.kind, "skip");
  for (const l of ["Address line 3", "Address line 4"]) assert.equal(eng.classifyQuestion(one(l)), null, l);
  assert.equal(eng.classifyQuestion(one("Postal Code Extension")), null);
  assert.equal(eng.classifyQuestion(one("Postal Code")), "postalCode");
  assert.equal(eng.classifyQuestion(one("Preferred Middle Name")), "middleName");
  assert.equal(eng.classifyQuestion(one("Address Line 1")), "addressLine1");
  assert.equal(eng.classifyQuestion(one("Address Line 2")), "addressLine2");
});

test("'In what City, State and Zip are you currently residing?' gets the ZIP too (Box)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.deepEqual(vals(eng, one("In what City, State and Zip are you currently residing?")), ["San Francisco, California 94109"]);
  assert.deepEqual(vals(eng, one("What city and state do you live in?")), ["San Francisco, California"]);
});

test("the Americas hold the United States (Clerk: 'Are you located in either the Americas or Europe?' went out No)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.deepEqual(vals(eng, sel("Are you located in either the Americas or Europe?", ["Yes", "No"])), ["Yes"]);
  assert.deepEqual(vals(eng, sel("Are you based in North America?", ["Yes", "No"])), ["Yes"]);
  assert.deepEqual(vals(eng, sel("Are you located in Europe or Asia?", ["Yes", "No"])), ["No"]);
  assert.deepEqual(vals(eng, sel("Are you based in South America?", ["Yes", "No"])), ["No"]);
});

test("a job in the person's own metro is within commuting distance, not 'Planning to relocate' (PayPal, San Jose)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const L = "Do you currently live within commutable distance to the office or intend to relocate to a commutable distance?";
  const opts = ["Yes", "No", "Planning to relocate"];
  assert.deepEqual(vals(eng, sel(L, opts), { ...P, jobLocationName: "San Jose, California, United States of America" }), ["Yes"]);
  // Far from the job: the relocation option, as before.
  assert.deepEqual(vals(eng, sel(L, opts), { ...P, jobLocationName: "Austin, Texas, United States of America" }), ["Planning to relocate"]);
});

test("a list of states after the question mark is read (Nava: 'Do you live in one of our approved remote work states?')", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const L = "Do you live in one of our approved remote work states? Alabama, Arizona, California, Colorado, Connecticut, Delaware, DC, Florida, Georgia, Illinois";
  assert.deepEqual(vals(eng, sel(L, ["Yes", "No"])), ["Yes"]);
  assert.deepEqual(vals(eng, sel("Do you live in one of our approved remote work states? Alabama, Arizona, Colorado, Connecticut, Delaware, DC, Florida", ["Yes", "No"])), ["No"]);
});

test("'Have you ever worked at a startup pre-seed through Series D?' is the Profile's startup list (Savvy went out No)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const L = "Have you ever worked at a startup pre-seed through Series D?";
  assert.equal(eng.classifyQuestion(sel(L, ["Yes", "No"])), "startupExperience");
  assert.deepEqual(vals(eng, sel(L, ["Yes", "No"])), ["Yes"]);
  // No startup on the Profile: left for the person, never a guessed No.
  assert.deepEqual(vals(eng, sel(L, ["Yes", "No"]), { ...P, startupCompanies: "" }), []);
  // A named employer is still looked up on the resume.
  assert.equal(eng.classifyQuestion(sel("Have you ever worked at Box?", ["Yes", "No"])), "companyRelationship");
});

test("work-authorization status lists come from the Profile (ShipBob: 'Other'; Yobi: 'Need a new non-TN visa')", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.deepEqual(vals(eng, sel("What is your U.S. work authorization status?", ["US Citizen/Permanent Resident", "Other"])), ["Other"]);
  const yobi = ["US Citizen or Permanent Resident", "Qualify for TN Visa", "Have an existing visa (e.g. H1B) that may be transferred to new job", "Need a new non-TN visa"];
  assert.deepEqual(vals(eng, sel("What is your work authorization in the US?", yobi)), ["Need a new non-TN visa"]);
  // A citizen is never given "Other", and three status options are not this rule's to pick from.
  const citizen = { ...P, requiresSponsorship: "No", usPersonExportControl: "Yes", citizenshipCountry: "United States", currentVisaStatus: "", visaStatus: { student: false, sponsored: false } };
  assert.notDeepEqual(vals(eng, sel("What is your U.S. work authorization status?", ["US Citizen/Permanent Resident", "Other"]), citizen), ["Other"]);
  assert.deepEqual(vals(eng, sel("What is your U.S. work authorization status?", ["US Citizen/Permanent Resident", "H-1B", "Other"])), []);
});

test("the office to apply to is the one in the United States, not the posting's city abroad (OLIX: London went out)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const offices = ["London, UK (Kings Cross)", "Bristol, UK (Temple Meads)", "Austin, TX (The Domain)", "Toronto, CAN (University District)"];
  assert.deepEqual(vals(eng, sel("Which office location are you applying for?", offices), { ...P, jobLocationName: "London, UK" }), ["Austin, TX (The Domain)"]);
  assert.deepEqual(vals(eng, sel("Which office location are you applying for?", offices), { ...P, jobLocationName: "Austin, TX" }), ["Austin, TX (The Domain)"]);
  // No office in the United States on a U.S. job's list (Helsing, Washington DC: Berlin went out): optional stays empty.
  const europe = ["Berlin", "London", "Munich", "Paris", "Plymouth", "Stockholm", "Tallinn"];
  assert.deepEqual(vals(eng, sel("Which office would you be applying to? ", europe, false), { ...P, jobLocationName: "Washington, DC" }), []);
  // Lists of U.S. offices are answered as before.
  assert.deepEqual(vals(eng, sel("Which office are you applying to?", ["New York, NY", "Austin, TX", "Any"]), { ...P, jobLocationName: "Remote" }), ["Any"]);
  assert.deepEqual(vals(eng, sel("Which office are you applying to?", ["Dublin", "Austin, TX", "New York, NY"]), { ...P, jobLocationName: "Remote - US" }), ["Austin, TX"]);
});

test("small answers that fell to the AI are rules now (Warp, Blank Metal, Visa, Wells Fargo, TransUnion)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.deepEqual(vals(eng, one("How many years have you been programming?")), ["5.8"]);
  assert.equal(eng.classifyQuestion(one("How did you lean about this opportunity?")), "heardAboutUs");
  assert.deepEqual(vals(eng, sel("Can you provide verification of your identify upon hire?", ["Yes", "No"])), ["Yes"]);
  assert.deepEqual(vals(eng, sel("I agree that Visa may reach out to me via SMS regarding my application and candidate experience. Message and data rates may apply. I can opt-out at any time.", ["Opt-In", "Opt-Out"])), ["Opt-In"]);
  assert.deepEqual(vals(eng, sel("Are you 18 years of age or older?", ["Yes, I am 18 years of age or older", "No, I am not 18 years of age or older"])), ["Yes, I am 18 years of age or older"]);
  assert.deepEqual(vals(eng, sel("Do you need to provide a notice period to your current employer?", ["Yes", "No"])), ["Yes"]);
  assert.deepEqual(vals(eng, sel("Do you need to provide a notice period to your current employer?", ["Yes", "No"]), { ...P, noticePeriod: "Immediately" }), ["No"]);
});

test("a box for 'Other' stays empty when a named source was picked (Box: LinkedIn; OLIX: Job board)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const heard = sel("How did you hear about this job/Box?", ["Box careers site", "Referral", "LinkedIn", "Indeed", "Glassdoor", "Other"]);
  const other = (required) => ({ label: 'If you select "Other," please provide details below.', required, fields: [{ name: "o", type: "input_text" }] });
  const m = eng.mapForm([heard, other(false)], { ...P, heardAboutUs: "LinkedIn" }, null);
  assert.deepEqual(byLabel(m, heard.label), ["Indeed"]); // the owner, 2026-12-14: any listed board; the point is the Other box below
  assert.deepEqual(byLabel(m, other(false).label), []);
  assert.deepEqual(byLabel(eng.mapForm([heard, other(true)], { ...P, heardAboutUs: "LinkedIn" }, null), other(true).label), ["N/A"]);
  // "If you responded "yes" to the question above…" is a follow-up, left empty when optional (1Password: the AI wrote "No").
  const L = 'If you responded "yes" to the question above, please briefly describe the nature of the relationship. Your response will be kept confidential and will not automatically disqualify you from consideration.';
  assert.equal(eng.classifyQuestion({ label: L, required: false, fields: [{ name: "x", type: "textarea" }] }), "conditionalFollowup");
});

test("AI text: 'U.S. Now.', 'If that changes. I will…' and letter headings (1Password, Yobi, Pronto)", async () => {
  const { sanitizeText } = await import("../lib/apply/style.mjs");
  assert.equal(sanitizeText("I am on F-1 OPT, and I am authorized to work in the U.S. now. I will need sponsorship later."), "I am on F-1 OPT, and I am authorized to work in the U.S. now. I will need sponsorship later."); // commas kept (the owner, 2026-12-14)
  assert.equal(sanitizeText("If that changes, I will tell you early."), "If that changes, I will tell you early.");
  assert.equal(sanitizeText("When I joined, I rebuilt the API."), "When I joined, I rebuilt the API.");
  // A real sentence after the abbreviation keeps its capital, and two real clauses still split.
  assert.equal(sanitizeText("I work in the U.S. Engineers there use it."), "I work in the U.S. Engineers there use it.");
  assert.equal(sanitizeText("I liked the team a lot, and I want more of that."), "I liked the team a lot, and I want more of that.");
  const { tidyCoverLetter, LEAK } = require("../lib/apply/ai-text.cjs");
  const letter = tidyCoverLetter("Why I want this job. I like testing work that is hard and new.\n\nWhat I have done that fits. At Runn Technologies I am the sole engineer.\n\nI would like to bring that work to Pronto. I can start soon.", P);
  assert.equal(letter, "I like testing work that is hard and new.\n\nAt Runn Technologies I am the sole engineer.\n\nI would like to bring that work to Pronto. I can start soon.");
  // The writer's own refusal is caught (Intercom's "Which Fin value resonates most with you").
  assert.ok(LEAK.test("I do not know the exact list of Fin values from the careers page. So I cannot name one from it."));
  assert.ok(!LEAK.test("My favorite piece of software is Temporal. I use it every day at Runn Technologies."));
});

test("'Why 1Password?' that opens on a gap twice is asked once more as the person's own view", async () => {
  const { answerFreeText } = require("../lib/apply/ai-text.cjs");
  const { sanitizeText, STYLE_PROMPT, readability } = await import("../lib/apply/style.mjs");
  const { aiTrapIn } = await import("../lib/apply/answer-engine.mjs");
  const drafts = ["I have not worked on a password or security product before. So I cannot speak to that side from experience.",
    "I have not worked on a security product. The closest work is my MCP server.",
    "I like that 1Password asks engineers to own things end to end. I built developer tooling and an MCP server at Runn Technologies."];
  const asked = [];
  const aiClient = { chat: { completions: { create: async (body) => { asked.push(body.messages[0].content); return { choices: [{ message: { content: drafts[Math.min(asked.length - 1, drafts.length - 1)] } }] }; } } } };
  const ctx = { name: "Ada Lee", roles: ["Senior Software Engineer at Runn Technologies"], projects: [], education: [], jobTitle: "Senior Developer", companyName: "1Password", jobDescription: "", today: "2026-12-12" };
  const r = await answerFreeText({ label: "Why 1Password?", description: "", ashbyType: "LongText" }, ctx, { aiClient, sanitizeText, STYLE_PROMPT, aiTrapIn, readability });
  assert.match(r.answer, /^I like that 1Password asks engineers/);
  assert.equal(asked.length, 3);
});

test("Workday 'How did you hear': inside 'Job Board', never a board that only repeats those words (Carnegie Mellon got WiCyS Job Board)", () => {
  const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
  const w = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../extension/lib/generic-dom.js"), "utf8"), { window: w, document: {}, console });
  const g = w.__jwGeneric;
  // The category's own name is not searched for inside it; the boards' names are.
  assert.deepEqual([...g.heardNames(["Job Board", "Job Board", "LinkedIn", "Indeed", "Glassdoor", "Social Media", "Other"], "Job Board")], ["LinkedIn", "Indeed", "Glassdoor"]);
  assert.equal(g.heardLeaf(["Chronicle of Higher Education", "WiCyS Job Board", "Other"]), "Other");
  assert.equal(g.heardLeaf(["WiCyS Job Board", "Indeed"]), "Indeed");
  assert.equal(g.heardLeaf(["WiCyS Job Board"]), null);
});
