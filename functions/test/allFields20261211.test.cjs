// Every field of the form is saved (the owner, 2026-12-11): what JobWatch filled, what the site filled itself from
// the résumé import or an earlier application there ("prefilled"), and the fields left blank ("empty").
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { cleanAnswers, applyEvent } = require("../lib/apply/ledger.cjs");
const ext = (f) => fs.readFileSync(path.join(__dirname, "../../extension", f), "utf8");

test("the record keeps prefilled and empty fields, and up to 400 of them", () => {
  const log = {};
  for (let i = 0; i < 420; i++) log[`f${i}`] = { label: `Field ${i}`, answer: i % 3 ? `v${i}` : "", type: "text", source: i % 3 ? "prefilled" : "empty", order: i };
  const out = cleanAnswers(log);
  assert.equal(Object.keys(out).length, 400);
  assert.deepEqual(out.f0, { label: "Field 0", answer: "", type: "text", source: "empty", order: 0 });
  assert.equal(out.f1.source, "prefilled");
  const p = applyEvent({ status: "in_progress", formKey: "oracle|x|1" }, { event: "filled", answersLog: { a: { label: "Work and Education History", answer: "Runn Technologies · Software Engineer", type: "entries", source: "prefilled" } }, needsAttention: [] }, "2026-12-11T23:00:00Z").patch;
  assert.equal(p.answersLog.a.source, "prefilled");
});

test("Oracle and Workday record every field on each page", () => {
  const o = ext("content/oracle.js");
  assert.match(o, /source = !clean\(ans\) \? "empty" : fill\?\.source \? String\(fill\.source\) : had\?\.filled \? "prefilled" : ""/);
  assert.match(o, /apply-flow-block--work-and-education-timeline/);
  assert.match(o, /Resume \(imported into the form\)/);
  const u = ext("content/universal.js");
  assert.match(u, /pageLog\[d\.id\] = \{ label: d\.label \|\| d\.id/);
  assert.match(u, /const fullLog = \(\) => \(\{ \.\.\.pageLog, \.\.\.answersLog \}\)/);
  // Every ledger call sends the whole log.
  assert.doesNotMatch(u, /ledger\("(filled|submitted)", \{[^}]*\banswersLog \}/);
});
