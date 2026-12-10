// Nightly auto-apply audit of 2026-12-10: answers that went out wrong in the last 24 hours, with their own wording.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT", visaExpiration: "2027-07-16", stemEligible: "Yes",
  visaType: "H-1B", visaStatus: { student: true, sponsored: false }, usPersonExportControl: "No", firstName: "Ada", lastName: "Lee", fullName: "Ada Lee" };
const one = (label) => ({ label, required: false, fields: [{ name: "q", type: "input_text" }] });

test("the visa held now is the Profile's current status, not the visa that would be sponsored (Fastly)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const a = (q) => eng.answerQuestion(q, P, null).answers?.[0]?.value ?? null;
  const v = a(one("If you are currently on a VISA sponsorship, what type of VISA? (H-1B, J1, F1, OPT, etc.)"));
  assert.match(v, /^F-1 OPT/);
  assert.doesNotMatch(v, /H-1B/);
  // The visa one would need is still the sponsorship type.
  assert.match(a(one("What type of visa sponsorship would you require?")), /H-1B/);
});

test("a monthly salary box gets the yearly expectation over 12 (Clara)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const a = (q, p = P) => eng.answerQuestion(q, p, null).answers?.[0]?.value ?? null;
  const Q = { ...P, salaryExpectation: "130000" };
  assert.equal(a(one("Please share your monthly salary expectation"), Q), "10800");
  assert.equal(a(one("What are your salary expectations?"), Q), "130000");
});

test("the address one plans to work from: home near the job, the asked word when moving (Anthropic)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const L = 'What is the address from which you plan on working? If you would need to relocate, please type "relocating".';
  const home = { ...P, city: "San Francisco", region: "California", country: "United States", addressLine1: "1025 Sutter St", addressLine2: "Apt 20", postalCode: "94109", willingToRelocate: "Yes" };
  const a = (p) => eng.answerQuestion({ ...one(L), required: true }, p, null).answers?.[0]?.value ?? null;
  assert.equal(a({ ...home, jobLocationName: "San Francisco, CA | New York City, NY" }), "1025 Sutter St, Apt 20, San Francisco, CA 94109");
  assert.equal(a({ ...home, jobLocationName: "New York City, NY" }), "relocating");
  // A plain word to type is still typed.
  assert.equal(eng.answerQuestion({ ...one('To show you read this, type "banana" below.'), required: true }, home, null).answers?.[0]?.value, "banana");
});

test("Location box: the U.S. remote option over a foreign city (Ensono)", () => {
  const { jobPlaceOf, locationFill } = require("../lib/apply/ashby.cjs");
  const p = { city: "San Francisco", region: "California", country: "United States" };
  assert.equal(jobPlaceOf("Gdansk, Poland; Remote - United States; United Kingdom", "San Francisco"), null);
  assert.equal(locationFill("p", "Gdansk, Poland; Remote - United States; United Kingdom", p, "Ensono").value, "San Francisco");
  assert.equal(locationFill("p", "London; Boston; New York City", p, "x").value, "Boston");
  assert.equal(locationFill("p", "Chicago, IL; Remote - US", p, "x").value, "Chicago");
});

test("US filter: a code beside a foreign country is its region, not a state (Clara LATAM roles)", () => {
  const I = require("../index.js").__internals;
  const f = (n, t = "Senior Backend Engineer") => I.jobMatchesLocationFilter({ title: t, locationTokens: I.extractLocationTokens(n) });
  assert.equal(f("Bogota D.C. / DC / Colombia; Mexico City / CDMX / Mexico; Sao Paulo / SP / Brazil"), false);
  assert.equal(f("Washington, DC"), true);
  assert.equal(f("New York / San Francisco"), true);
  assert.equal(f("Gdansk, Poland; Remote - United States; United Kingdom"), true);
});

test("cover letters and length limits keep text around a period inside a word (23 letters lost a clause)", () => {
  const { tidyCoverLetter, fitLimit } = require("../lib/apply/ai-text.cjs");
  const letter = "Right now I am the sole engineer on a production TypeScript platform rebuild with a Fastify API and Next.js apps. I set up the CI.\n\nI used Prometheus and Grafana to keep 99.9 percent uptime. I hold a security clearance.";
  const t = tidyCoverLetter(letter, P);
  assert.match(t, /^Right now I am the sole engineer .* Next\.js apps\. I set up the CI\./);
  assert.match(t, /keep 99\.9 percent uptime\.$/);
  assert.doesNotMatch(t, /clearance/);
  assert.equal(fitLimit("I built Next.js apps. I kept 99.9 percent uptime. A third.", { sentences: 2 }), "I built Next.js apps. I kept 99.9 percent uptime.");
  assert.equal(fitLimit("I built Next.js apps. I kept 99.9 percent uptime. A third.", { words: 9 }), "I built Next.js apps. I kept 99.9 percent uptime.");
});

const RESUME = "Senior Software Engineer. TypeScript, Python, Java, SQL, Node.js, Fastify, FastAPI, Flask, Spring Boot, REST APIs, WebSockets, PostgreSQL, schema design, distributed systems, Docker, Kubernetes, React, Next.js (App Router), Tailwind CSS. Designed high-volume REST APIs and a 79-table PostgreSQL schema.";
const R = { ...P, resumeText: RESUME, yearsOfExperience: 5.8 };
const sel = (label, opts, type = "multi_value_single_select") => ({ label, required: true, fields: [{ name: "q", type, values: opts.map((o) => ({ label: o, value: o })) }] });

test("skills on the resume are not answered as missing (Rula, TeleTracking, Gen Digital, SmithRx)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const vals = (q, p = R) => (eng.answerQuestion(q, p, null).answers || []).map((a) => a.value);
  assert.deepEqual(vals(sel("What is your proficiency level with API design, data modeling, and developing distributed systems?", ["No experience", "Beginner", "Intermediate", "Advanced", "Expert"])), ["Advanced"]);
  assert.deepEqual(vals(sel("Choose your proficiency level in AutoCAD", ["None", "Beginner", "Intermediate", "Advanced"])), ["None"]);
  assert.deepEqual(vals(sel("Do you have experience writing SQL queries and validating database results?", ["Yes", "No"])), ["Yes"]);
  assert.notDeepEqual(vals(one("How many years of Web Development Experience do you have?")), ["0"]);
  assert.deepEqual(vals(sel("Do you have experience with React, GraphQL, HTML, CSS?", ["React", "GraphQL", "HTML", "CSS", "None of the above"], "multi_value_multi_select")), ["React", "CSS"]);
  assert.deepEqual(vals(sel("Do you have experience with Kotlin, Swift?", ["Kotlin", "Swift", "None of the above"], "multi_value_multi_select")), ["None of the above"]);
});

test("IT support years need IT support on the resume (Robots and Pencils got 5+ years)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const vals = (q) => (eng.answerQuestion(q, R, null).answers || []).map((a) => a.value);
  assert.deepEqual(vals(sel("How many years of professional IT Support experience do you have?", ["0-1 years", "1-3 years", "3-5 years", "5+ years"])), ["0-1 years"]);
  assert.deepEqual(vals(sel("How many years of experience do you have?", ["0-1 years", "1-3 years", "3-5 years", "5+ years"])), ["5+ years"]);
});

test("Workday typeahead: a search for Job Board never settles on a campus or career-fair source (General Motors)", () => {
  const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
  const w = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../extension/lib/generic-dom.js"), "utf8"), { window: w, document: {}, console });
  const bad = w.__jwGeneric.schoolishMismatch;
  assert.equal(bad("Job Board", "Career Fair / Expo/University/College Job Board"), true);
  assert.equal(bad("LinkedIn", "Internal Job Board"), true);
  assert.equal(bad("Job Board", "Job Board/Website"), false);
  assert.equal(bad("California State University, East Bay", "California State University - East Bay"), false);
});

test("a list of only places the person does not live in is left for them, not guessed (FanDuel)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const home = { ...P, city: "San Francisco", region: "California", country: "United States", jobLocationName: "Jersey City, New Jersey, United States" };
  const L = "Are you located within 120 miles of the New York City or Jersey City?";
  const r = eng.answerQuestion(sel(L, ["New York City", "Jersey City"]), home, null);
  assert.equal((r.answers || []).length, 0);
  assert.match(r.note, /^Only you can answer/);
  assert.deepEqual(eng.answerQuestion(sel(L, ["New York City", "Jersey City", "Neither"]), home, null).answers.map((a) => a.value), ["Neither"]);
  assert.deepEqual(eng.answerQuestion(sel(L, ["Yes", "No"]), home, null).answers.map((a) => a.value), ["No"]);
});
