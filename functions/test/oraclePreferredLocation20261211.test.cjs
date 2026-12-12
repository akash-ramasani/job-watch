const test = require("node:test");
const assert = require("node:assert");
const { presetFill } = require("../lib/apply/generic.cjs");

const profile = { city: "San Francisco", region: "California", country: "United States" };
const q = (label) => ({ label, path: "preferred-location:typeahead#1", required: false });

test("Oracle's Preferred Location search box is left as the site set it", () => {
  const f = presetFill(q("Preferred Location"), { type: "typeahead", options: [] }, profile, null, { source: "oracle" });
  assert.equal(f?.kind, "skip");
  assert.equal(presetFill(q("Preferred Locations*"), { type: "typeahead", options: [] }, profile, null, { source: "oracle" })?.kind, "skip");
});

test("a Preferred Location list with its options is not skipped (the engine picks the job's office)", () => {
  const f = presetFill(q("Preferred Location"), { type: "select", options: [{ label: "60631-Legacy West F" }] }, profile, null, { source: "oracle" });
  assert.notEqual(f?.kind, "skip");
});

test("other boards keep their Preferred Location answer", () => {
  assert.equal(presetFill(q("Preferred Location"), { type: "typeahead", options: [] }, profile, null, { source: "workday" }), null);
});
