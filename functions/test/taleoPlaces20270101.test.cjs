// Taleo lists that name a building, a bare town or "Multiple Locations" were taken for places abroad.
"use strict";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "x";
const test = require("node:test");
const assert = require("node:assert/strict");
const boards = require("../lib/boards.cjs");
const { jobMatchesLocationFilter, extractLocationTokens } = require("../index.js").__internals;

const looksUS = (l) => jobMatchesLocationFilter({ locationTokens: extractLocationTokens(l) });
async function read(host, place) {
  const parsed = boards.parse("taleo", `https://${host}.taleo.net/careersection/2/jobsearch.ftl?lang=en`);
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ requisitionList: [{ jobId: "7", column: ["Data Analyst", JSON.stringify([place]), "Jan 1, 2027"], linkedColumn: 0, locationsColumns: [1] }], pagingData: { totalCount: 1 } }), { headers: { "content-type": "application/json" } });
  try {
    const { rows } = await boards.adapter("taleo", parsed, { now: Date.now(), looksUS, ageDaysFromIsoDate: () => 0 }).fetchPage(0);
    return { row: rows[0], job: boards.normalize("taleo", parsed, { id: "7", reqId: "7", list: rows[0].raw }, { looksUS }) };
  } finally { globalThis.fetch = real; }
}

test("a building at The College of New Jersey and a Colorado town are in the US", async () => {
  for (const [host, place, want] of [["tcnj", "Roscoe West Hall - EOF", "Ewing, New Jersey, United States"], ["cu", "Aurora", "Aurora, Colorado, United States"], ["cu", "Denver", "Denver, Colorado, United States"]]) {
    const { row, job } = await read(host, place);
    assert.deepEqual([row.looksUS, row.raw.locations, job.us], [true, [want], true], place);
  }
});
test("Multiple Locations names no place, so the posting is kept", async () => {
  const { row, job } = await read("valero", "Multiple Locations");
  assert.deepEqual([row.looksUS, row.raw.locations, job.us], [true, [], true]);
});
test("other employers' places are read as before, abroad included", async () => {
  assert.deepEqual((await read("temple", "United States-Pennsylvania-Philadelphia")).row.raw.locations, ["United States, Pennsylvania, Philadelphia"]);
  assert.equal((await read("valero", "Canada-Quebec-Montreal")).row.looksUS, false);
  assert.equal((await read("valero", "United Kingdom-London")).row.looksUS, false);
});
