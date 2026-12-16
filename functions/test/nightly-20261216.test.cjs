// Nightly audit 2026-12-16: answers that went out wrong in the last 24 hours, each with the real question.
const test = require("node:test");
const assert = require("node:assert/strict");

const RESUME = "Senior Software Engineer Runn Technologies TypeScript Fastify Temporal Next.js React Python SQL PostgreSQL Docker "
  + "Kubernetes Terraform Jenkins AWS GitHub Actions CI/CD Git Java Spring Boot ETL pipelines OpenAI Anthropic";
const P = { firstName: "Akash", lastName: "Ramasani", city: "San Francisco", region: "CA", country: "United States",
  citizenshipCountry: "India", requiresSponsorship: "Yes", workAuthorized: "Yes", yearsOfExperience: 5.8, willingToRelocate: "Yes",
  resumeText: RESUME, roles: [{ title: "Senior Software Engineer", company: "Runn Technologies", startDate: "2026-06", endDate: "" },
    { title: "Senior Software Engineer", company: "Compass Group", startDate: "2024-08", endDate: "2026-05" },
    { title: "Software Development Engineer II", company: "Oracle", startDate: "2022-05", endDate: "2024-07" },
    { title: "Software Development Engineer I", company: "Indian Council of Agricultural Research", startDate: "2021-01", endDate: "2022-05" }] };
const sel = (label, opts, values = opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o, i) => ({ label: o, value: values[i] })) }] });
const yn = (label) => sel(label, ["Yes", "No"]);
const eng = () => import("../lib/apply/answer-engine.mjs");
const val = async (q, p = P) => ((await eng()).answerQuestion(q, p, null, {}).answers || []).map((a) => a.value)[0];

// BillionToOne: the TypeScript answer went out as "function pluckT, K extends keyof Titems. T, key. K. TK …".
test("a question that asks for code keeps the code's symbols; the sentences after it are still cleaned", async () => {
  const { answerFreeText } = require("../lib/apply/ai-text.cjs");
  const { sanitizeText, STYLE_PROMPT, readability } = await import("../lib/apply/style.mjs");
  const { aiTrapIn } = await import("../lib/apply/answer-engine.mjs");
  const code = "function pluck<T, K extends keyof T>(items: T[], key: K): T[K][] {\n  return items.map((item) => item[key]);\n}";
  const reply = "```typescript\n" + code + "\n```\nK is limited to the keys of T; a wrong key name does not compile!";
  const asked = [];
  const aiClient = { chat: { completions: { create: async (body) => { asked.push(body); return { choices: [{ message: { content: reply } }] }; } } } };
  const ctx = { name: "Ada Lee", roles: ["Senior Software Engineer at Runn Technologies"], projects: [], education: [], jobTitle: "Senior Software Engineer", companyName: "BillionToOne", jobDescription: "", today: "2026-12-16" };
  const q = { label: "Write a function that takes an array of objects and returns a new array containing only the values of a specific property. Make it type-safe so that the return type is inferred correctly. See the example below.", description: "", type: "longtext" };
  const r = await answerFreeText(q, ctx, { aiClient, sanitizeText, STYLE_PROMPT, aiTrapIn, readability });
  assert.ok(r.answer.startsWith(code), r.answer);
  assert.match(r.answer, /K is limited to the keys of T\. A wrong key name does not compile\.$/);
  assert.ok(!/```/.test(r.answer));
  assert.ok(asked[0].max_tokens >= 600);
  // A story about a script is still prose.
  const story = await answerFreeText({ label: "Describe a script you wrote that saved your team time.", description: "" }, ctx,
    { aiClient: { chat: { completions: { create: async () => ({ choices: [{ message: { content: "At Oracle I wrote a deploy script (Jenkins)." } }] }) } } }, sanitizeText, STYLE_PROMPT, aiTrapIn, readability });
  assert.equal(story.answer, "At Oracle I wrote a deploy script Jenkins.");
});

// Guidehouse on Workday: went to the AI, then the review called ICAR "a government body" and the rescue picked Yes.
const GUIDEHOUSE = "Are you currently or have you within the last five years been directly employed by any US Federal, State, or Local Government; any Multi-Lateral or Quasi Governmental organization; or any Foreign Government? For purposes of this question, please consider service in the US Armed Forces as Federal employment and answer Yes.";
test("Guidehouse: government employment is the fixed No, and the review may not change it", async () => {
  const q = sel(GUIDEHOUSE, ["Yes - Currently Employed", "Yes - Within Last 5 Years", "No - Greater than 5 Years", "No - Was Never Employed"]);
  assert.equal((await eng()).classifyQuestion(q), "priorGovernment");
  assert.equal(await val(q), "No - Was Never Employed");
  const { cleanIssues } = require("../lib/apply/review.cjs");
  const items = [{ question: GUIDEHOUSE, answer: "No - Was Never Employed", required: true }, { question: "What is your highest education/degree level completed and awarded?", answer: "None", required: true }];
  const out = { issues: [
    { question: GUIDEHOUSE, problem: "The applicant worked at the Indian Council of Agricultural Research, a government body.", fix: "Select the Yes option.", severity: "wrong" },
    { question: "What is your highest education/degree level completed and awarded?", problem: "MS on the resume.", fix: "Masters", severity: "wrong" }] };
  assert.deepEqual(cleanIssues(out, items).map((i) => i.question), ["What is your highest education/degree level completed and awarded?"]);
});

// Databricks: "at least one" made the picker choose a Spark option, its own note saying "no Spark work".
test("Databricks: an option naming a tool the resume lacks is not picked; with none left it goes to the person", async () => {
  const { pickOption } = require("../lib/apply/ai-text.cjs");
  const opts = ["Spark performance tuning", "Deploying Spark within cloud ecosystems (AWS, Azure, or GCP)", "Production ETL/ELT pipelines (Batch & Streaming)", "Delta Lake and Unity Catalog"];
  const q = { label: "Which of the following core Spark and production engineering concepts do you have hands-on experience implementing for external clients or internal stakeholders?", fields: [{ type: "multi", values: opts.map((o) => ({ label: o, value: o })) }] };
  const ctx = { skills: "Python, SQL, AWS, Docker", roles: ["Software Engineer at ICAR: ETL pipelines in Python"], education: [], jobTitle: "Forward Deployed Engineer", companyName: "Databricks" };
  const ai = (picks) => ({ aiClient: { chat: { completions: { create: async () => ({ choices: [{ message: { content: JSON.stringify({ picks, why: "x" }) } }] }) } } }, model: "m" });
  const one = await pickOption(q, ctx, P, ai([opts[1]]));
  assert.deepEqual(one.values, []);
  const two = await pickOption(q, ctx, P, ai([opts[1], opts[2]]));
  assert.deepEqual(two.values, [opts[2]]);
  // "No Spark experience" claims nothing.
  const { techMissingFromResume } = await eng();
  assert.deepEqual(techMissingFromResume("No Spark experience", RESUME), []);
  assert.deepEqual(techMissingFromResume("Deploying Spark within cloud ecosystems (AWS, Azure, or GCP)", RESUME), ["spark"]);
});

// Labcorp on Workday: "Country / Territory Phone Code" went to the AI, which picked India (+91) for a US number.
test("Labcorp: 'Country / Territory Phone Code' is the United States for a US profile", () => {
  const { presetFill } = require("../lib/apply/generic.cjs");
  const options = [{ label: "India (+91)", value: "India (+91)" }, { label: "United States of America (+1)", value: "United States of America (+1)" }];
  const f = presetFill({ label: "Country / Territory Phone Code", path: "p", fields: [{ values: options }] }, { options }, { country: "United States" }, null, { source: "workday" });
  assert.equal(f && f.value, "United States of America (+1)");
});

// Impiricus ("Atlanta, GA, New York, NY, or Remote, USA"): Location "New York", then "Other US city" + San Francisco.
test("Impiricus: 'Where are you based?' is the metro the Location box gives; the 'if other' box is then left blank", async () => {
  const labels = ["New York City metropolitan area", "Atlanta metropolitan area", "Other US city (specify below)", "Outside of the US"];
  const q = sel("Where are you based?", labels, ["111", "222", "333", "444"]);
  const other = { label: 'If "other" above, please specify city and state.', required: false, fields: [{ name: "o", type: "input_text" }] };
  const p = { ...P, presentedCity: "New York", jobLocationName: "Atlanta, GA, New York, NY, or Remote, USA" };
  const r = (await eng()).mapForm([q, other], p, null);
  assert.deepEqual(r.answers[0].answers.map((a) => a.value), ["111"]);
  assert.deepEqual(r.answers[1].answers, []);
  // After "Other" the box is still answered.
  const o = (await eng()).answerQuestion(other, p, null, { prev: { key: "whereLocated", label: "Where are you based?", answers: [{ name: "q", value: "333" }] }, prevQ: q });
  assert.equal(o.answers[0]?.value, "San Francisco, CA");
});

// Fashion Nova: "at least two (2) years" read as no number; Fabric, Power BI and GCP went out Yes, none on the resume.
test("Fashion Nova: 'two (2) years' is 2 years, and every named tool has to be on the resume", async () => {
  const { minYearsIn } = await eng();
  assert.equal(minYearsIn("Do you have at least two (2) years of hands-on experience with Terraform?"), 2);
  assert.equal(await val(yn("Do you have at least two (2) years of hands-on experience with Microsoft Fabric and Power BI?")), "No");
  assert.equal(await val(yn("Do you have at least two (2) years of hands-on experience with AWS and GCP?")), "No");
  assert.equal(await val(yn("Do you have at least two (2) years of hands-on experience with Airflow?")), "No");
  assert.equal(await val(yn("Do you have at least 2 years of hands-on experience with Airflow?")), "No");
  assert.equal(await val(yn("Do you have at least two (2) years of hands-on experience with Python and SQL?")), "Yes");
  assert.equal(await val(yn("Do you have at least two (2) years of hands-on experience with Terraform?")), "Yes");
  assert.equal(await val(yn("Do you have at least two (2) years of hands-on experience with CI/CD and Git?")), "Yes");
  // One of a list, or members of a kind in brackets, is enough.
  assert.equal(await val(yn("Do you have 3+ years of experience with Java, Python, or Go?")), "Yes");
  assert.equal(await val(yn("Do you have a minimum of 2 years of experience programming with a JVM language (Java, Kotlin, Scala)?")), "Yes");
});

// Aircall: "approved hiring location (AZ, CA, …)" went out No for a person in California.
test("Aircall: a list of states is the person's own state in it", async () => {
  const q = yn("Are you currently based in an approved hiring location for this role (AZ, CA, DC, FL, GA, IL, MA, MI, NC, NJ, NY, OH, SC, TX, WA, WI)?");
  assert.equal(await val(q), "Yes");
  assert.equal(await val(yn("Are you currently based in an approved hiring location for this role (AZ, DC, FL, GA)?")), "No");
  // The form's Location box gives a city in a listed state: that counts too.
  assert.equal(await val(yn("Are you currently based in an approved hiring location for this role (AZ, DC, FL, GA)?"), { ...P, presentedCity: "Atlanta", jobLocationName: "Atlanta, GA" }), "Yes");
});
