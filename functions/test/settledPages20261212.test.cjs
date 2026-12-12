const test = require("node:test");
const assert = require("node:assert/strict");
const p = require("../lib/syncPipeline.cjs");

const page = (ids, total = ids.length) => ({ total, rows: ids.map((id) => ({ id })) });

test("the same first page gives the same fingerprint; a new posting, another order or another total does not", () => {
  const a = p.pageFingerprint(page(["R3", "R2", "R1"], 40));
  assert.ok(a);
  assert.equal(p.pageFingerprint(page(["R3", "R2", "R1"], 40)), a);
  assert.notEqual(p.pageFingerprint(page(["R4", "R3", "R2"], 41)), a); // a new posting on top
  assert.notEqual(p.pageFingerprint(page(["R2", "R3", "R1"], 40)), a);
  assert.notEqual(p.pageFingerprint(page(["R3", "R2", "R1"], 39)), a); // one taken down below the page
  assert.notEqual(p.pageFingerprint(page(["R3", "R2R1"], 40)), a);      // ids are not run together
});

test("a page that cannot be told apart is never settled", () => {
  assert.equal(p.pageFingerprint(null), "");
  assert.equal(p.pageFingerprint({ total: 3 }), "");
  assert.equal(p.pageFingerprint({ total: 2, rows: [{ id: "A" }, { id: "" }] }), "");
  p.settle("u|none", "", true, 1000);
  assert.equal(p.isSettled("u|none", "", 1001), false);
});

test("settled only after a quiet pass, for that page, in that feed, for six hours", () => {
  const fp = p.pageFingerprint(page(["A", "B"]));
  assert.equal(p.isSettled("u|f1", fp, 1000), false);          // never seen: the list of seen ids is read
  p.settle("u|f1", fp, true, 1000);                            // that pass found nothing new
  assert.equal(p.isSettled("u|f1", fp, 2000), true);
  assert.equal(p.isSettled("u|f2", fp, 2000), false);          // another feed
  assert.equal(p.isSettled("u|f1", p.pageFingerprint(page(["C", "A", "B"], 3)), 2000), false); // the page changed
  assert.equal(p.isSettled("u|f1", fp, 1000 + p.SETTLED_PAGE_MS), false); // too long ago: read again
  assert.equal(p.isSettled("u|f1", fp, 2000), false);          // and forgotten until the next quiet pass
});

test("a pass that found something, or put something off, forgets the page", () => {
  const fp = p.pageFingerprint(page(["A", "B"]));
  p.settle("u|f3", fp, true, 1000);
  p.settle("u|f3", fp, false, 2000); // a new id, a capped run, a detail put off
  assert.equal(p.isSettled("u|f3", fp, 3000), false);
});
