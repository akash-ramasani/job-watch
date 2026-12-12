const test = require("node:test");
const assert = require("node:assert/strict");
const rm = require("../lib/readMeter.cjs");

test("the site is the nearest frame of our own code", () => {
  const stack = ["Error", "    at Firestore.proto.<computed> [as getAll] (/workspace/lib/readMeter.cjs:60:23)", "    at DocumentReference.get (/workspace/node_modules/@google-cloud/firestore/build/src/reference/document-reference.js:209:32)", "    at loadActiveFeeds (/workspace/index.js:2028:98)", "    at async syncUser (/workspace/index.js:1400:17)"].join("\n");
  assert.equal(rm.siteOf(stack), "index.js:2028");
  assert.equal(rm.siteOf("Error\n    at /workspace/lib/apply/autoApply.cjs:209:20"), "autoApply.cjs:209");
  assert.equal(rm.siteOf("Error\n    at node:internal/process/task_queues:95:5"), "?");
});

test("a window adds up documents by site and is logged once a minute", () => {
  rm.flush(1000, () => {});
  rm.add("lookup", 300, "Error\n    at x (/w/index.js:10:1)", 1000);
  rm.add("query", 0, "Error\n    at y (/w/lib/a.cjs:20:1)", 2000); // an empty result still costs one read
  rm.add("query", 50, "Error\n    at y (/w/lib/a.cjs:20:1)", 3000);
  const lines = [];
  const out = rm.flush(70000, (l) => lines.push(JSON.parse(l)));
  assert.equal(out.readMeter.lookups, 300);
  assert.equal(out.readMeter.queryDocs, 51);
  assert.equal(out.readMeter.calls, 3);
  assert.deepEqual(out.readMeter.sites, [{ site: "index.js:10", docs: 300 }, { site: "a.cjs:20", docs: 51 }]);
  assert.equal(lines[0].message, "readMeter");
  assert.equal(rm.flush(80000, () => {}), null); // nothing read since
});

test("install wraps the client's read methods, once", () => {
  const fs = require("@google-cloud/firestore");
  const before = fs.Firestore.prototype.getAll;
  assert.equal(rm.install(), true);
  const wrapped = fs.Firestore.prototype.getAll;
  assert.notEqual(wrapped, before);
  assert.equal(rm.install(), true);
  assert.equal(fs.Firestore.prototype.getAll, wrapped); // not wrapped twice
});
