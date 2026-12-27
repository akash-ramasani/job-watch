"use strict";
// Eightfold read by id (lib/boards.cjs eightfold, 2026-12-26): the update-time cutoff dropped day-stamped postings.
const test = require("node:test");
const assert = require("node:assert/strict");
const boards = require("../lib/boards.cjs");

const now = { toMillis: () => Date.parse("2026-12-26T19:00:00Z"), toDate: () => new Date("2026-12-26T19:00:00Z") };
const ageDaysFromIsoDate = (iso) => (iso ? Math.max(0, Math.floor((now.toMillis() - Date.parse(`${iso}T00:00:00Z`)) / 86400000)) : null);
const h = { now, maxAge: 3, ageDaysFromIsoDate, isUSCountry: (c) => /^(us|usa)$/i.test(c), looksUS: (s) => !/canada|india/i.test(s) };

test("an Eightfold search URL is claimed with its domain and remote filter; app.eightfold.ai is not", () => {
  const d = boards.detect("https://microsoft.eightfold.ai/api/pcsx/search?domain=microsoft.com&query=&location=United%20States&start=0&sort_by=timestamp&filter_include_remote=1");
  assert.equal(d.source, "eightfold");
  assert.deepEqual([d.parsed.base, d.parsed.domain, d.parsed.remote], ["https://microsoft.eightfold.ai", "microsoft.com", true]);
  assert.equal(boards.parse("eightfold", "https://eaton.eightfold.ai/careers").domain, "eaton.com");
  assert.equal(boards.detect("https://app.eightfold.ai/careers?domain=x.com"), null);
});

test("pages are read by id, ages come from the posted day, and Canada rows are flagged", async () => {
  const realFetch = global.fetch;
  const asked = [];
  global.fetch = async (url) => {
    asked.push(String(url));
    const body = String(url).includes("position_details")
      ? { data: { jobDescription: "<p>Build things</p>" } }
      : { data: { count: 2, positions: [
        { id: 11, name: "Engineer", standardizedLocations: ["Austin, TX, US"], postedTs: 1798243200, positionUrl: "/careers/job/11", department: "Eng", workLocationOption: "onsite", displayJobId: "R1" },
        { id: 12, name: "Engineer", standardizedLocations: ["Toronto, ON, CA"], locations: ["Toronto, Canada"], postedTs: 1798132800 },
      ] } };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  };
  try {
    const parsed = boards.parse("eightfold", "https://bms.eightfold.ai/api/pcsx/search?domain=bms.com");
    const a = boards.adapter("eightfold", parsed, h);
    const page = await a.fetchPage(10);
    assert.match(asked[0], /start=10&sort_by=timestamp$/);
    assert.equal(page.total, 2);
    assert.deepEqual(page.rows.map((r) => [r.id, r.ageDays, r.looksUS]), [["11", 0, true], ["12", 2, false]]);
    const detail = await a.fetchDetail(page.rows[0]);
    const n = boards.normalize("eightfold", parsed, { id: "11", list: page.rows[0].raw, detail }, h);
    // 1798243200 is midnight UTC: a day, not a time.
    assert.deepEqual([n.postedIso, n.postedDay, n.jobUrl, n.html], [null, "2026-12-26", "https://bms.eightfold.ai/careers/job/11", "<p>Build things</p>"]);
    assert.deepEqual(n.meta, { Department: "Eng", "Work Location": "onsite", "Job ID": "R1" });
    const exact = boards.normalize("eightfold", parsed, { id: "12", list: page.rows[1].raw, detail: null }, h);
    assert.equal(exact.postedIso, new Date(1798132800 * 1000).toISOString());
  } finally { global.fetch = realFetch; }
});
