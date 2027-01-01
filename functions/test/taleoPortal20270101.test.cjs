// A Taleo section an employer made itself has its own portal number; its feed link carries it.
const test = require("node:test");
const assert = require("node:assert/strict");
const boards = require("../lib/boards.cjs");

test("a Taleo link without a portal is read with the stock portal", () => {
  const p = boards.parse("taleo", "https://utsw.taleo.net/careersection/2/jobsearch.ftl?lang=en");
  assert.match(p.api, /[?&]portal=101430233$/);
  assert.equal(p.careerUrl, "https://utsw.taleo.net/careersection/2/jobsearch.ftl?lang=en");
});

test("a Taleo link with its own portal is read with it, and keeps it in the saved link", () => {
  const p = boards.parse("taleo", "https://temple.taleo.net/careersection/tu_ex_staff/jobsearch.ftl?lang=en&portal=8100123629");
  assert.match(p.api, /[?&]portal=8100123629$/);
  assert.equal(p.slug, "temple-tu_ex_staff");
  assert.equal(boards.parse("taleo", p.careerUrl).api, p.api);
});

test("a portal that is not a number is ignored", () => {
  assert.match(boards.parse("taleo", "https://x.taleo.net/careersection/2/jobsearch.ftl?portal=1%26a%3Db").api, /portal=101430233$/);
});
