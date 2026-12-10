// 2026-12-09 audit of 26,086 saved jobs: sponsorship refusals the rules missed, pay numbers, and requirements the AI
// took from the resume instead of the posting.
const test = require("node:test");
const assert = require("node:assert/strict");
const { eligibilityOf } = require("../lib/eligibility.cjs");
const { payNumbers, isPayPara } = require("../lib/jdExtract.cjs");
const { toolsNotInJob, scoreAssessment } = require("../lib/jobFit.cjs");

test("no-sponsorship wordings found in the audit", () => {
  for (const s of [
    "Sponsorship and future sponsorship are not available for this opportunity, including employment-based visa types H-1B, L-1, O-1, H-1B1, F-1, J-1, OPT, or CPT.",
    "Future sponsorship for work authorization is not available.",
    "Visa sponsorship through PayPal is not available for this position now or any time in the future.",
    "No visa or immigration sponsorship for this role, now or in the future.",
    "To be considered for this role, you must be legally authorized to work in the United States and not require sponsorship for employment now or in the future.",
    "This role does not qualify for employer-sponsored work authorization.",
    "Applicants and employees will not be sponsored for work authorization, including but not limited to H-1B, OPT, CPT, TN, J-1, or STEM.",
    "Please, no third-party agency inquiries, and we are unable to offer visa sponsorships at this time.",
    "Caterpillar is not currently hiring individuals for this position who now or in the future require sponsorship for employment visa status.",
    "*Visa Sponsorship is not provided for this role *",
    "We are unable to sponsor.",
  ]) assert.ok(eligibilityOf(s).flags.includes("no_sponsorship"), s);
});
test("not a refusal", () => {
  for (const s of [
    "While we cannot guarantee your visa, we have historically been successful in sponsoring candidates from all over the world.",
    "The source does not specify currency, pay period, equity, or visa sponsorship.",
    "Iterable hereby confirms that such individuals are not authorized, encouraged, or sponsored to act on behalf of Iterable.",
    "This position is not eligible for Sprout Social company-sponsored benefits.",
  ]) assert.ok(!eligibilityOf(s).flags.includes("no_sponsorship"), s);
});
test("pay numbers", () => {
  assert.deepEqual(payNumbers(["Salary/Hourly Range", "$165,000—$180,000 USD"]), { min: 165000, max: 180000, currency: "USD", period: "year" });
  assert.equal(payNumbers(["The anticipated annual pay range for applicants based within the United States is US$ 116,633 to US$170,765"]).currency, "USD");
  assert.equal(payNumbers(["Salary Range: $55,000–$80,000, commensurate with the candidate's qualifications, experience, and academic credentials"]).currency, "USD");
  assert.deepEqual(payNumbers(["$115-155k USD base salary"]), { min: 115000, max: 155000, currency: "USD", period: "year" });
  assert.equal(payNumbers(["Base salary: $110,000 to $130,000 annually. OTE (on-target earnings, base plus variable): $200,000 to $240,000 annually."]).min, 110000);
  assert.equal(payNumbers(["The expected OTE range for this role is $192,552 to $240,690."]).min, 192552);
  assert.equal(payNumbers(["The total OTE range is $90K–$120K USD for US-based candidates and approximately $128K–$171K CAD for Canada-based candidates."]).currency, "USD");
  assert.equal(payNumbers(["Proven history of closing deals up to six-figures ($30k-$200k+ ACV)"]), null);
  assert.equal(payNumbers(["• Compensation band $88,000 -$125,000 Base ($160-$250k total comp)"]).min, 88000);
});
test("pay inside a long paragraph", () => {
  const long = "Compensation: At Skydio, our compensation packages include competitive base salaries, equity and benefits. ".repeat(8) + "The annual base salary range for this position is $105,000 - 125,000*. Fundamentally, we believe that equity is key.";
  assert.ok(long.length > 900 && isPayPara(long));
});
test("a requirement naming only tools the posting does not name is dropped", () => {
  const job = "Senior Product Engineer. You will build our web app with TypeScript and React, and work with Postgres.";
  assert.equal(toolsNotInJob("Stripe billing / payments", job), true);
  assert.equal(toolsNotInJob("Go or Java", "We use Java and Kotlin."), false);
  assert.equal(toolsNotInJob("5+ years backend development", job), false);
  assert.equal(toolsNotInJob("GCP", "Experience on Google Cloud."), false);
  const r = scoreAssessment({ roleFit: "same", requirements: [{ r: "Stripe billing", n: "must", c: "yes", e: "Stripe" }, { r: "React", n: "must", c: "no" }] }, "Built billing on Stripe.", { jobTitle: "Software Engineer", jobText: job });
  assert.deepEqual(r.requirements.map((q) => q.requirement), ["React"]);
});

test("job text headings: a bold line with an empty italic after it, a heading above sub-headings, LinkedIn tags", () => {
  const X = require("../lib/jdExtract.cjs");
  const run = (html) => X.extract([{ html }], X.profileOf(X.loadState(null)), null, "Engineer").jd;
  const otter = run("<p><strong>What you’ll do</strong><em><br></em></p><ul><li>Build systems and features up and down the stack to ship a new product</li><li>Run experiments and derive insights from data and user feedback</li></ul><p><strong>What we’re looking for</strong></p><ul><li>Experience with Java, Typescript, and React (5+ years)</li></ul><p><strong>Ready to join us?</strong></p><p>#LI-Onsite</p>");
  assert.match(otter, /^## What you’ll do\n- Build systems/);
  assert.doesNotMatch(otter, /#LI-|Ready to join us/);
  const parent = run("<h2>What You’ll Do</h2><h3>Customer Success &amp; Research Partnership</h3><ul><li>Act as a trusted research partner for customers during onboarding and pilots</li><li>Advise customers on study design and question framing</li></ul>");
  assert.match(parent, /## What You’ll Do\n\n## Customer Success & Research Partnership\n- Act as/);
});

test("'only hire U.S. persons' is a U.S.-person rule (Varda, 2026-12-09)", () => {
  const { eligibilityOf } = require("../lib/eligibility.cjs");
  assert.deepEqual(eligibilityOf("Because our employees are provided access to export-controlled items, our policy is to only hire “U.S. persons” who are permitted to have access to our technology without an export license.").flags, ["us_person"]);
  assert.deepEqual(eligibilityOf("“US person” means: U.S. citizen, U.S. lawful permanent resident, or protected individual as defined by 8 U.S.C. 1324b(a)(3).").flags, []);
});
