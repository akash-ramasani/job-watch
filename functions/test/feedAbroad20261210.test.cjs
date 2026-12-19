// A job enters the feed only if it is in the US: "IN - Jaipur" (India) was kept as Indiana and iCapital's Python
// Developer was applied to (2026-12-10). Every location below comes from a saved job.
const test = require("node:test");
const assert = require("node:assert/strict");
const { jobMatchesLocationFilter, extractLocationTokens } = require("../index.js").__internals;
const inFeed = (l, title = "Software Engineer") => jobMatchesLocationFilter({ title, locationTokens: extractLocationTokens(l) });

const ABROAD = ["IN - Jaipur", "Toronto, ON, CA", "CA - Toronto", "CAN: Toronto (111 Richmond Street West)", "Vancouver, BC - Hybrid (3x in office/week)",
  "Remote; Vancouver; Edmonton", "EU Remote; London", "Berlin/Remote", "Türkiye, Remote", "India (Non-US based)", "Germany, Remote", "Remote, Germany",
  "Remote, Southern Germany", "London; Newcastle; Bristol; Madrid; Belfast; Birmingham; Amsterdam; Lisbon; Edinburgh; Dublin; Manchester",
  "Remote; Herlev; GBR11-01-London-245 Hammersmith Rd", "Remote in the Netherlands; Remote in Germany; Belfast; Remote in the UK; Berlin; Ghent",
  "Bogota D.C. / DC / Colombia; Mexico City / CDMX / Mexico; Sao Paulo / SP / Brazil", "Remote/Home Based, UK", "Panama City, PM, Panama",
  "Remote, Ontario; Remote, British Columbia", "London / Remote, UK", "Remote, Lagos, Nigeria", "-REMOTE, BULGARIA-", "Remote - Europe, Americas",
  "Bangalore, IN", "IL - Tel Aviv", "Remote, Poland; Remote, United Kingdom", "Incheon, South Korea; Campus"];
test("a job located only outside the US never enters the feed", () => {
  assert.deepEqual(ABROAD.filter((l) => inFeed(l)), []);
});

const US = ["Remote", "Remote - US", "United States", "US or Canada", "Remote United States | Remote Canada", "Canada; United States of America",
  "Toronto; New York; San Francisco", "Toronto or Chicago", "Boston, Massachusetts; London, England", "Raleigh, NC; United Kingdom",
  "Westford, Massachusetts, United States of America; Bengaluru, Karnātaka, India", "US - France - Singapore", "North America, Europe, Africa",
  "Paris, TX", "KY - Paris", "Dublin, CA", "Dublin, Ohio - United States", "Panama City, FL", "Lima, OH", "London, KY", "Vancouver, WA",
  "WA - Vancouver", "Ontario, CA", "MN - Little Canada", "Lake Zurich, Illinois", "New London, Wisconsin", "Albuquerque, New Mexico",
  "New England College of Optometry", "The Summit Birmingham", "Birmingham, AL", "Melbourne, FL", "Warsaw, IN", "Peru, IN", "Delhi, NY",
  "IN - Fort Wayne, 720 Taylor St", "Indianapolis, IN", "IL - Work from home", "Washington, D.C.", "Pecan Island, LA", "Mexico, MO"];
test("US jobs stay, including US towns named after places abroad and lists with a US place", () => {
  assert.deepEqual(US.filter((l) => !inFeed(l)), []);
});

// Second pass (2026-12-10): every saved location and every "Remote" job's description checked both ways.
test("US towns and states the board rules missed stay in the feed", () => {
  const us = ["Athens, Ohio", "Oregon", "Playa Vista; Santa Monica", "Richardson", "Thousand Oaks", "Fort Wayne", "Klamath Falls", "Eagle Pass",
    "Marietta; Woodstock; Canton", "OR - Lake Oswego; OR - Tigard; OR - Wilsonville", "WV - Wheeling; WV - Morgantown", "Henrico - 087",
    "New Brunswick; Rutgers University-New Brunswick", "West Chester OH; Hamilton OH", "Eugene, Oregon; Medford, Oregon; Roseburg, Oregon",
    "Toronto, OH", "Peru, IN", "Warsaw, IN", "North Wales, PA", "Albuquerque, New Mexico", "New Mexico-Remote", "Remote (US & Canada)"];
  assert.deepEqual(us.filter((l) => !inFeed(l)), []);
});
test("a country, or its code, beside a US namesake is abroad", () => {
  const abroad = ["Cambridge, UK", "Cambridge, England, United Kingdom", "San Jose, Costa Rica", "San Jose, CR", "Alexandria, Egypt", "Dublin, Ireland",
    "GBR - Remote", "AUS - Remote", "Remote - IND", "CAN - Remote", " -REMOTE, AU-", "Northeast Asia (Remote)", "Remote, Asia Pacific Region"];
  assert.deepEqual(abroad.filter((l) => inFeed(l)), []);
});

// Nightly location audit 2026-12-12: Snowflake writes "DE-Berlin-Das Center" for its Berlin office. "DE" read as
// Delaware, and the EMEA job stayed in the feed. A town the state really has ("MD-Berlin", "DE-Wilmington") stays.
test("a country code that is also a state's, before a city only the country has, is abroad", () => {
  assert.deepEqual(["DE-Berlin-Das Center", "DE-Berlin-Das Center; DE-Munich-MSO", "IN-Delhi"].filter((l) => inFeed(l)), []);
  assert.deepEqual(["MD-Berlin", "DE-Wilmington", "IN-Warsaw", "OH-Dublin", "YUMA, AZ"].filter((l) => !inFeed(l)), []);
});

// Nightly location audit 2026-12-13: "U.S." written with its dots was not US wording (no word boundary follows the
// last dot), so Delinea's "U.S. Remote; Home Office (Canada)" was kept out as abroad and "Project Based | Various U.S.
// Locations (Travel Required)" as not US. "Non-U.S." is still not US wording.
test("'U.S.' with dots is US wording", () => {
  const us = ["U.S. Remote; Home Office (Canada)", "Project Based | Various U.S. Locations (Travel Required)", "U.S. Remote", "Remote (U.S.)", "Remote - U.S.",
    "Remote in the U.S.", "U.S. (Remote)", "Remote - U.S.A.", "London, UK; U.S. Remote"];
  assert.deepEqual(us.filter((l) => !inFeed(l)), []);
  const { placeOfJob } = require("../index.js").__internals;
  const place = (l) => placeOfJob({ title: "Software Engineer", locationName: l, locationTokens: extractLocationTokens(l), countries: [], fullDescription: null });
  assert.equal(place("U.S. Remote; Home Office (Canada)").why, "us-wording");
  assert.equal(place("Remote (U.S.)").why, "us-wording");
  assert.deepEqual(["India (Non-U.S. based)", "Home Office (Canada)", "Germany (non-U.S.)"].filter((l) => place(l).inUS), []);
});

// Nightly location audit 2026-12-15. Kept in though abroad: CuspAI's "…; Berlin, DE; …" (Delaware), Lucid Motors'
// "Hilversum, NH" and "Amsterdam, NH" (Noord-Holland, not New Hampshire), Ruby Labs' list of countries ending in
// "Georgia". Kept out though in the US: "Mountain View, CA, NYC, NY, London, Zurich".
test("foreign cities beside a state code, Georgia among countries, and a US pair in a mixed comma list", () => {
  const abroad = ["Amsterdam, NL; London, UK; Berlin, DE; Cambridge, UK", "Hilversum, NH", "Amsterdam, NH", "Berlin, DE",
    "Serbia; Moldova; North Macedonia; Turkey; Kazakhstan; Montenegro; European Union; Ukraine; Bosnia; Georgia"];
  assert.deepEqual(abroad.filter((l) => inFeed(l)), []);
  const us = ["Mountain View, CA, NYC, NY, London, Zurich", "Berlin, CT", "Berlin, NH", "Manchester, NH", "Amsterdam, NY", "Georgia", "Atlanta, Georgia", "Remote; Georgia; Florida"];
  assert.deepEqual(us.filter((l) => !inFeed(l)), []);
});

// Nightly location audit 2026-12-17: Focused's "Darmstadt, DE; Berlin, DE" (Germany) stayed in the feed as Delaware.
test("German cities beside DE are Germany; US namesakes with their own state stay", () => {
  assert.deepEqual(["Darmstadt, DE; Berlin, DE", "Darmstadt, DE", "Frankfurt, DE", "Hamburg, DE"].filter((l) => inFeed(l)), []);
  assert.deepEqual(["Hamburg, NY", "Berlin, MD", "Wilmington, DE", "Dover, DE", "Heidelberg, PA"].filter((l) => !inFeed(l)), []);
});

// Nightly location audit 2026-12-18. Kept out though in the US: a street after the state, "D.C." alone, US cities by their
// short names beside Toronto, a misspelt state. Kept in though abroad: Bauer's "Blainville, QC, CA" as California.
test("a street after the state, D.C., short city names and Canada's code", () => {
  assert.deepEqual(["Melbourne, FL: N Wickham Rd/Business Ctr Blvd", "D.C.", "SEA, SF, NY, Toronto", "Tennesse", "Ontario, CA", "San Diego, CA"].filter((l) => !inFeed(l)), []);
  assert.deepEqual(["Blainville, QC, CA", "Toronto, ON, CA", "Melbourne", "Toronto"].filter((l) => inFeed(l)), []);
});

// Nightly location audit 2026-12-19: kept out of the feed though in the US.
test("DMV, San Tan Valley, a Texas farm road and TQL Stadium are in the US", () => {
  assert.deepEqual(["DMV", "San Tan Valley Gary Rd & Hunt Highway  ", "Murphy: N Murphy Rd / E FM 544", "TQL Stadium"].filter((l) => !inFeed(l)), []);
});
