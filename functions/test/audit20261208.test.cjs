// Mistakes found in the audit of the 2,000 newest applications (2026-12-08), replayed with their own wording.
const test = require("node:test");
const assert = require("node:assert/strict");

const P = { requiresSponsorship: "Yes", workAuthorized: "Yes", currentVisaStatus: "F-1 OPT", visaStatus: { student: true, sponsored: false },
  eeoGender: "Male", yearsOfExperience: 5.8, resumeText: "Senior Software Engineer Java Spring Boot Docker Kubernetes" };
const sel = (label, opts) => ({ label, required: true, fields: [{ name: "q", type: "multi_value_single_select", values: opts.map((o) => ({ label: o, value: o })) }] });
const txt = (label) => ({ label, required: true, fields: [{ name: "q", type: "textarea" }] });

test("audit 2026-12-08: answers that went out wrong", async () => {
  const eng = await import("../lib/apply/answer-engine.mjs");
  const a = (q) => eng.answerQuestion(q, P, null).answers?.[0]?.value ?? null;
  // reddit: "Are you a person of ..." is no human check.
  assert.notEqual(a(sel("Are you a person of transgender experience?", ["Yes", "No", "I don't wish to answer"])), "Yes");
  assert.equal(a(sel("Are you a person?", ["Yes", "No"])), "Yes");
  // Xaira: a sponsorship follow-up is a sponsorship question.
  assert.equal(a(sel("If you answered 'No' to the previous question, will you require sponsorship for a work visa or other work authorization?", ["Yes", "No"])), "Yes");
  // Casca, Akuna: sponsorship needs in words.
  assert.match(a(txt("Do you have any current or future sponsorship needs? Please specify, such as H1B transfer/new H1B/TN/etc.")), /^Yes\b.*sponsorship/);
  // (Since 2026-12-09: the Profile's status and sponsorship sentence, not "Yes, …".)
  assert.match(a(txt("Please provide additional detail about your sponsorship needs, current work authorization status, or eligibility for a work authorization status. (Please enter N/A if you do not require work authorization.)")), /^I am on F-1 OPT\b.*H-1B sponsorship/);
  // Chainguard: a real question that asks for no AI is no "own work" statement.
  assert.notEqual(eng.classifyQuestion(txt("Why are you interested in this role at Chainguard? (While we love AI please do not use AI/ ChatGPT for any part of your application).")), "ownWorkStatement");
  // A kind of thing with its members in brackets: Java on the resume is a JVM language.
  assert.equal(a(sel("Do you have a minimum of 2 years of experience programming with a JVM language (Java, Kotlin, Scala)?", ["Yes", "No"])), "Yes");
});
