// Nightly auto-apply audit of 2026-12-11: answers that went out wrong in the last 24 hours, with their own wording.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", optStage: "Initial OPT", visaExpiration: "2027-07-16", stemEligible: "Yes",
  visaType: "H-1B", visaStatus: { student: true, sponsored: false }, usPersonExportControl: "No", residencyPermit: "No", citizenshipCountry: "India",
  firstName: "Ada", lastName: "Lee", fullName: "Ada Lee", salaryExpectation: "130000", hourlyRate: "75" };
const one = (label) => ({ label, required: true, fields: [{ name: "q", type: "input_text" }] });
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const vals = (eng, q, p = P, ctx = {}) => (eng.answerQuestion(q, p, null, ctx).answers || []).map((a) => a.value);

test("a salary-or-hourly box gets the yearly salary for a salaried job (Bloomberg Industry Group got 75)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  assert.deepEqual(vals(eng, one("What salary (or hourly rate) do you expect in the role you are applying for?")), ["130000"]);
  // A posting that pays by the hour keeps the hourly rate; a plain hourly question too.
  assert.deepEqual(vals(eng, one("What salary (or hourly rate) do you expect in the role you are applying for?"), { ...P, jobSalaryRange: { lo: 40, hi: 60 } }), ["75"]);
  assert.deepEqual(vals(eng, one("What is your desired hourly rate?")), ["75"]);
});

test("'If NO, please indicate your country of citizenship … (Enter in \"N/A\" if marked Yes above)' gets the country (Apptronik)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const L = "   a.  If NO, please indicate your country of citizenship and, if different, the country in which you have most recently obtained citizenship or permanent residency status. This information will be used to determine whether it would be possible to obtain any required license from the U.S. government.  (Enter in \"N/A\" if marked Yes above)     ";
  assert.deepEqual(vals(eng, one(L)), ["India"]);
  // A word to type for everyone is still typed.
  assert.deepEqual(vals(eng, one('To show you read this, type "banana" below.')), ["banana"]);
});

test("a sponsorship question that lists a residence permit is a sponsorship question (replay: today's rules said No)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const L = "Will you now or in the future require any type of sponsorship for an employment visa, work permit, residence permit, or any other type of authorization to work in the United States?";
  assert.deepEqual(vals(eng, sel(L, ["Yes", "No"])), ["Yes"]);
  assert.deepEqual(vals(eng, sel("Do you possess a valid residency permit in the country for which the position resides?", ["Yes", "No"])), ["No"]);
});

test("a vendor's certification is Yes only when a certification names it (NewRocket: Anthropic)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const R = { ...P, certifications: ["Certified Kubernetes Application Developer (CKAD)"],
    resumeText: "Skills\nAI / LLM: Anthropic API, OpenAI API, AWS, Docker, Kubernetes\nCertifications\nCertified Kubernetes Application Developer (CKAD)" };
  assert.deepEqual(vals(eng, sel("Do you possess Anthropic Experience and Certifications?", ["Yes", "No"]), R), ["No"]);
  assert.deepEqual(vals(eng, sel("Do you hold AWS certifications?", ["Yes", "No"]), R), ["No"]);
  assert.deepEqual(vals(eng, sel("Do you hold a Kubernetes certification?", ["Yes", "No"]), R), ["Yes"]);
});

test("years lived in the U.S. come from where the resume's jobs were (Nava got 5+ years)", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const now = new Date("2026-12-11T12:00:00Z");
  const roles = [
    { company: "Runn Technologies", location: "Remote", startDate: "Jun 2026", endDate: "Present" },
    { company: "Compass Group", location: "San Jose, California", startDate: "Aug 2024", endDate: "May 2026" },
    { company: "Oracle", location: "Hyderabad, India", startDate: "May 2022", endDate: "Jul 2024" },
  ];
  assert.equal(eng.yearsInUSOf(roles, now).toFixed(1), "2.3");
  assert.equal(eng.yearsInUSOf([{ company: "X", location: "Remote", startDate: "Jan 2020", endDate: "Present" }], now), null);
  const L = "In the last 5 years, how many have you lived in the Continental United States? (Must be at least 3 out of the last 5 years)";
  assert.deepEqual(vals(eng, sel(L, ["1 - 2 years", "3 - 4 years", "5+ years", "None"]), { ...P, roles }), ["1 - 2 years"]);
  // Without places on the resume it is left for the person.
  const r = eng.answerQuestion(sel(L, ["1 - 2 years", "3 - 4 years", "5+ years", "None"]), { ...P, roles: roles.map(({ location, ...x }) => x) }, null);
  assert.equal((r.answers || []).length, 0);
});

test("a statement of faith is the person's to agree to (Liberty University), and why-here is not the school name", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const r = eng.answerQuestion(sel("Have you read and agreed to Liberty University's Doctrinal Statement?", ["Yes", "No"]), P, null);
  assert.equal((r.answers || []).length, 0);
  assert.match(r.note, /^Only you can answer/);
  const U = { ...P, university: "California State University, East Bay" };
  assert.notDeepEqual(vals(eng, one("Liberty University is a Christian higher education institution. What draws you to apply for a position at Liberty University?"), U), ["California State University, East Bay"]);
  assert.deepEqual(vals(eng, one("What university did you attend?"), U), ["California State University, East Bay"]);
});

test("the rescue and the review see the resume's projects and certifications (GitLab, Supabase: 'no open source')", () => {
  const { profileSummary } = require("../lib/apply/rescue.cjs");
  const s = profileSummary({ certifications: ["Certified Kubernetes Application Developer (CKAD)"] },
    { projects: [{ name: "JobWatch: Open-Source AI Job-Tracking Platform", link: "https://github.com/akash-ramasani/job-watch", description: "Built and **open-sourced** a job-tracking platform." }] });
  assert.match(s.resume.projects[0], /JobWatch.*github\.com\/akash-ramasani\/job-watch.*open-sourced/);
  assert.deepEqual(s.resume.certifications, ["Certified Kubernetes Application Developer (CKAD)"]);
});

test("AI text: an opening phrase keeps its sentence, a dash inside a title is not a period (6 letters, AMP)", async () => {
  const { sanitizeText } = await import("../lib/apply/style.mjs");
  assert.equal(sanitizeText("At Compass Group, I used the OpenAI API and MCP tools to replace manual work."), "At Compass Group, I used the OpenAI API and MCP tools to replace manual work."); // commas kept (the owner, 2026-12-14)
  assert.equal(sanitizeText("Before that at Compass Group, I led the move from DB2 to PostgreSQL."), "Before that at Compass Group, I led the move from DB2 to PostgreSQL.");
  assert.equal(sanitizeText("I am applying for the Software Engineer - Cloud job at AMP."), "I am applying for the Software Engineer Cloud job at AMP.");
  // Two real clauses still split; a dash between thoughts is still a period.
  assert.equal(sanitizeText("I liked the team a lot, and I want more of that."), "I liked the team a lot, and I want more of that.");
  assert.equal(sanitizeText("I built it - it was hard."), "I built it. It was hard.");
});

test("Workday 'How did you hear': inside a category, a US board or Other, never another country's board (Workday got Instahyre)", () => {
  const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
  const w = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../extension/lib/generic-dom.js"), "utf8"), { window: w, document: {}, console });
  const leaf = w.__jwGeneric.heardLeaf;
  assert.equal(leaf(["Instahyre", "Naukri", "Indeed", "Other"]), "Indeed");
  assert.equal(leaf(["Instahyre", "Naukri", "Other"]), "Other");
  assert.equal(leaf(["Instahyre", "Seek", "104"]), null);
  assert.equal(leaf(["Monster India", "Monster", "LinkedIn"]), "LinkedIn");
});
