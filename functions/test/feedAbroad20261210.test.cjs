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
