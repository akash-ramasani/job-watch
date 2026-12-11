// The first Oracle auto-apply (JPMorgan Chase, 2026-12-11) stopped on its address: County (a lookup box) went to the
// AI ("Oakland County is not something I can say for sure…") and Address Line 3 got the street again.
const test = require("node:test");
const assert = require("node:assert/strict");
const { presetFill } = require("../lib/apply/generic.cjs");

const profile = { city: "San Francisco", state: "CA", region: "CA", addressLine1: "1025 Sutter St", addressLine2: "Apt 20", postalCode: "94109" };
const q = (label, path) => ({ path, label, required: true, fields: [{ name: path, type: "String" }] });

test("Oracle County lookup box: the county of the Profile's city", () => {
  const f = presetFill(q("County", "county:typeahead#22"), { type: "typeahead", widget: "typeahead" }, profile, null, { source: "oracle" });
  assert.equal(f?.kind, "typeahead");
  assert.equal(f.value, "San Francisco");
});

test("Address Line 3 is left empty", () => {
  const f = presetFill(q("Address Line 3", "address-line-3:text#19"), { type: "text" }, profile, null, { source: "oracle" });
  assert.equal(f?.kind, "skip");
});

test("Address Line 3 is not classified as the street", async () => {
  const { classifyQuestion } = await import("../lib/apply/answer-engine.mjs");
  assert.notEqual(classifyQuestion({ label: "Address Line 3", fields: [{ type: "input_text" }] }), "addressLine1");
  assert.equal(classifyQuestion({ label: "Address Line 1", fields: [{ type: "input_text" }] }), "addressLine1");
});
