"use strict";
// General Medicine (Ashby), 2026-12-07: "Do you have at least 6 years experience as a fullstack engineer?" was
// answered No (5.9 years by the resume's dates), and the review held the form: "No to a minimum requirement".
const test = require("node:test");
const assert = require("node:assert/strict");
const { reviewForm, minYearsAsked, trueNoToYears, yearsOf } = require("../lib/apply/review.cjs");

const Q = "Do you have at least 6 years experience as a fullstack engineer?";
const resume = { roles: [{ title: "Engineer", company: "A", startDate: "Jan 2021", endDate: "Present" }] };

test("the number of years a question asks for", () => {
  assert.equal(minYearsAsked(Q), 6);
  assert.equal(minYearsAsked("Do you have 5+ years of backend experience?"), 5);
  assert.equal(minYearsAsked("A minimum of three years in sales?"), 3);
  assert.equal(minYearsAsked("Do you have the basic requirements of the job?"), null);
});

test("No is true when the years are fewer, and only then", () => {
  assert.equal(trueNoToYears(Q, "No", 5.9), true);
  assert.equal(trueNoToYears(Q, "No", 6), false);
  assert.equal(trueNoToYears(Q, "Yes", 5.9), false);
  assert.equal(trueNoToYears("Do you have the basic requirements of the job?", "No", 5.9), false);
  assert.equal(trueNoToYears(Q, "No", null), false);
});

test("the Profile's own number wins over the resume's dates", () => {
  assert.equal(yearsOf({ yearsOfExperience: 7 }, resume), 7);
  assert.ok(yearsOf({}, resume) > 5);
});

test("the review does not hold a true No, tells the reviewer the count, and still holds other issues", async () => {
  let sent = "";
  const issues = [
    { question: Q, problem: "No to a minimum requirement", fix: "Yes", severity: "wrong" },
    { question: "Signature", problem: "not the full name", fix: "Full name", severity: "wrong" },
  ];
  const anthropic = { messages: { create: async (b) => { sent = b.messages[0].content + b.system; return { content: [{ type: "text", text: JSON.stringify({ issues }) }] }; } } };
  const items = [{ question: Q, answer: "No", required: true }, { question: "Signature", answer: "x", required: true }];
  const out = await reviewForm({ anthropic, model: "m" }, { items, jobTitle: "T", companyName: "C" }, { yearsOfExperience: 5.9 }, resume);
  assert.deepEqual(out.issues.map((i) => i.question), ["Signature"]);
  assert.match(sent, /Experience by the resume's dates: 5\.9 years\./);
  assert.match(sent, /never round up/);
  // Years in the field are the full-stack jobs' years (the owner, 2026-12-14): 8+ of them make the No wrong.
  const fullStack = { roles: [{ title: "Full Stack Engineer", company: "A", startDate: "Jan 2018", endDate: "Present" }] };
  const seven = await reviewForm({ anthropic, model: "m" }, { items, jobTitle: "T", companyName: "C" }, { yearsOfExperience: 7 }, fullStack);
  assert.equal(seven.issues.length, 2); // "No" with 8 years of full-stack jobs really is wrong
});
