// Where a job is, read once when it comes in (lib/jobPlace.cjs): the board's countries, the location text, then the
// description. 2026-12-10.
const test = require("node:test");
const assert = require("node:assert/strict");
const { countriesOf, normCountry } = require("../lib/jobPlace.cjs");
const { abroadFromDescription } = require("../lib/eligibility.cjs");
const { placeOfJob, jobInUS, extractLocationTokens } = require("../index.js").__internals;
const job = (locationName, extra = {}) => ({ locationName, locationTokens: extractLocationTokens(locationName), title: "Software Engineer", ...extra });

test("the board's own countries", () => {
  assert.deepEqual(countriesOf({ detail: { country: { alpha2Code: "IN" } } }, "workday"), ["IN"]);
  assert.deepEqual(countriesOf({ detail: { PrimaryLocationCountry: "US" } }, "oracle"), ["US"]);
  assert.deepEqual(countriesOf({ address: { postalAddress: { addressCountry: "United States" } }, secondaryLocations: [{ address: { postalAddress: { addressCountry: "Canada" } } }] }, "ashbyhq"), ["US", "CANADA"]);
  assert.deepEqual(countriesOf({ country: "US" }, "lever"), ["US"]);
  assert.deepEqual(countriesOf({}, "greenhouse"), []);
  assert.equal(normCountry("USA"), "US");
  assert.equal(normCountry("United States of America"), "US");
});

test("a board country abroad keeps out a job whose location names no US place", () => {
  assert.equal(placeOfJob(job("Remote", { countries: ["IN"] })).why, "abroad-board");
  assert.equal(placeOfJob(job("Remote", { countries: ["US"] })).inUS, true);
  // a US place or US wording in the location wins over a board country abroad
  assert.equal(placeOfJob(job("Austin, TX", { countries: ["CA"] })).inUS, true);
  assert.equal(placeOfJob(job("Remote - US", { countries: ["CA"] })).inUS, true);
});

test("the location text: places abroad only, US places, US wording", () => {
  assert.equal(placeOfJob(job("IN - Jaipur")).why, "abroad-location");
  assert.equal(placeOfJob(job("Toronto, ON, CA")).inUS, false);
  assert.equal(placeOfJob(job("Austin, TX")).why, "us-place");
  assert.equal(placeOfJob(job("Remote - US")).why, "us-wording");
  assert.equal(placeOfJob(job("Remote")).why, "remote-or-unnamed");
  const p = placeOfJob(job("Sunnyvale, CA"));
  assert.equal(p.display, "San Jose, CA 95112");
  assert.equal(jobInUS({ ...job("IN - Jaipur"), place: placeOfJob(job("IN - Jaipur")) }), false);
});

test("the description decides only when the location names no US place and no US wording", () => {
  const latam = "We are hiring across LATAM. You must be based in Colombia, Mexico or Brazil.";
  assert.equal(placeOfJob(job("Remote", { fullDescription: latam })).why, "abroad-description");
  assert.equal(placeOfJob(job("In-Office", { fullDescription: "For Portugal based hires: Estimated annual salary is between €66,000 - €91,000." })).why, "abroad-description");
  assert.equal(placeOfJob(job("Kyiv; Lviv; Remote", { fullDescription: "Remote working mode is available within Ukraine only." })).inUS, false);
  // a US place or US wording in the location wins
  assert.equal(placeOfJob(job("New York, NY", { fullDescription: latam })).inUS, true);
  assert.equal(placeOfJob(job("Remote - US", { fullDescription: latam })).inUS, true);
});

test("what the description says about where the job is", () => {
  const abroad = ["You must be based in Canada.", "Candidates must have the right to work in the UK.", "This role is remote (Europe).",
    "This is a LATAM-based role.", "Must be eligible to work in Canada without sponsorship.", "Salary range: CAD 120,000 - 150,000.",
    "Base pay £60,000", "Remote working mode is available within Ukraine only", "Applicants must be residents of Mexico."];
  const us = ["You must be authorized to work in the US or Canada.", "Open to candidates based in the United States or Canada.",
    "Salary: $150,000 - $180,000 USD.", "We have offices in London and New York.", "Our team spans Europe and the US.",
    "You will work with customers in EMEA.", "Ideal candidates live in the Pacific time zone.",
    "For US based hires: $150,000 - $190,000. For Canada based hires: CAD 140,000.", "Range $100k-$120k; Canada CAD 130k"];
  assert.deepEqual(abroad.filter((t) => !abroadFromDescription(t)), []);
  assert.deepEqual(us.filter((t) => abroadFromDescription(t)), []);
});

test("new places the Census does not have yet", () => {
  const { chooseResumeLocation } = require("../lib/resumeLocation.cjs");
  assert.equal(chooseResumeLocation({ locationName: "Starbase, TX" }).display, "Brownsville, TX");
  assert.equal(chooseResumeLocation({ locationName: "Vandenberg, CA" }).display, "Lompoc, CA");
});

test("descriptions that put a 'Remote' job abroad (second pass, 2026-12-10)", () => {
  const abroad = ["We need an English-proficient AWS Systems Administrator , based in Latin America, available to work remotely.",
    "Location: United Kingdom", "This role is based in the UK, and the team has colleagues in the UK, Germany, Spain and Czechia."];
  const us = ["We are headquartered in London and growing fast.", "Our company is based in Canada with US customers.",
    "Listed on Nasdaq and headquartered in Amsterdam, we have R&D hubs across Europe, the UK, North America and Israel.",
    "This role is remote-first, so it can be executed from New York, London or anywhere within neighboring time zones.",
    "We are hiring remotely across the Americas (United States, Canada, LATAM).", "Remote within North America."];
  assert.deepEqual(abroad.filter((t) => !abroadFromDescription(t)), []);
  assert.deepEqual(us.filter((t) => abroadFromDescription(t)), []);
});
