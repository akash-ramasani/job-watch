// The résumé city audit of 2026-12-10: every submitted tailored résumé's city checked against its posting's location.
const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseResumeLocation, METROS } = require("../lib/resumeLocation.cjs");
const geo = require("../lib/usGeo.cjs");
const zipcodes = require("zipcodes");
const pick = (l, d) => chooseResumeLocation({ locationName: l, fullDescription: d });

const CASES = [
  // a list of cities is not "City, State"
  ["Chicago, New York", "New York, NY"],
  ["Chicago, New York, London", "New York, NY"],
  ["Chicago, New York City", "New York, NY"],
  ["Redmond, New York, Mountain View", "New York, NY"],
  ["Remote (Atlanta, Washington DC, San Francisco,", "San Francisco, CA"],
  ["Colorado Springs, Washington DC, Dallas, Salt Lake City", "Washington, DC"],
  ["Union Square, New York City", "New York, NY"],
  // words that are not places
  ["Work At Home-New Jersey", "New York, NY"],
  ["Work At Home-North Carolina", "Raleigh, NC"],
  ["Client Site - Washington, D.C.", "Washington, DC"],
  ["UT MAIN CAMPUS", "Salt Lake City, UT"],
  ["Enterprise - US, Texas, Frisco", "Dallas, TX"],
  ["Hamilton, Township, New Jersey ", "Philadelphia, PA"],
  ["MountainView, CA, United States  ", "San Jose, CA"],
  ["Palo Alto_CA", "San Francisco, CA"],
  ["Oklahoma County", "Oklahoma City, OK"],
  ["7000 Target Pkwy N,NCD-0375 Brooklyn Park,MN 55445", "Minneapolis, MN"],
  // foreign places and codes
  ["IN - Jaipur", "San Francisco, CA"],
  ["Bogota D.C. / DC / Colombia; Mexico City / CDMX / Mexico; Sao Paulo / SP / Brazil", "San Francisco, CA"],
  ["CAN: Toronto (111 Richmond Street West)", "San Francisco, CA"],
  ["Remote/Home Based, UK", "San Francisco, CA"],
  ["Türkiye, Remote", "San Francisco, CA"],
  ["Panama City, FL", "Panama City, FL"],
  ["Paris, TX", "Paris, TX"],
  ["Albuquerque, New Mexico", "Albuquerque, NM"],
  // the wrong metro
  ["Wilmington, NC", "Wilmington, NC"],
  ["US, MA, Wilmington", "Boston, MA"],
  ["Reno, NV", "Reno, NV"],
  ["USA - OK - TULSA", "Tulsa, OK"],
  ["Lexington, KY, United States; Lincoln, NE, United States; Omaha, NE, United States", "Omaha, NE"],
  ["Liberty Lake, Washington", "Liberty Lake, WA"],
  ["USA-Colorado-Fort Collins-4380 Ziegler Road", "Fort Collins, CO"],
  ["Saratoga Springs, NY", "Albany, NY"],
  // suburbs to their metro
  ["San Carlos, CA", "San Francisco, CA"],
  ["Beverly Hills, California", "Los Angeles, CA"],
  ["Huntington Beach, California, United States", "Irvine, CA"],
  ["Santa Cruz, California, United States", "San Jose, CA"],
  ["Berkeley Heights, New Jersey", "New York, NY"],
  ["Piscataway, New Jersey, United States", "New York, NY"],
  ["El Dorado Hills, California, United States", "Sacramento, CA"],
  ["Fridley, Minnesota, United States of America", "Minneapolis, MN"],
  ["Peachtree Corners, GA, United States", "Atlanta, GA"],
  ["Covington, KY", "Cincinnati, OH"],
  ["(Hybrid) Mansfield, MA ", "Boston, MA"],
  ["Palo Alto, CA", "San Francisco, CA"],
  ["Mountain View, CA", "San Jose, CA"],
  ["McLean, VA", "Washington, DC"],
  ["Tysons Corner, Virginia", "Washington, DC"],
  ["Annapolis Junction, MD", "Washington, DC"],
  // places with no ZIP before
  ["Fort Detrick, MD", "Frederick, MD"],
  ["Parkland, Florida,  USA", "Miami, FL"],
  ["Saint Inigoes, MD", "Saint Inigoes, MD"],
  ["Wallops Island, VA", "Wallops Island, VA"],
];
for (const [input, expected] of CASES) {
  test(`${JSON.stringify(input)} → ${expected}`, () => {
    const r = pick(input);
    assert.equal(r.display, expected);
    assert.match(r.displayWithZip, /^[^,]+, [A-Z]{2} \d{5}$/);
  });
}

test("an office with no city named takes the city the job description names", () => {
  assert.equal(pick("In-Office", "You will work from our office in Austin, TX three days a week.").display, "Austin, TX");
  assert.equal(pick("Hybrid", "Offices in Boston, Massachusetts and New York, NY.").display, "New York, NY");
  // never for a remote or country-wide job
  assert.equal(pick("Remote - US", "Our HQ is in Austin, TX.").display, "San Francisco, CA");
  assert.equal(pick("United States", "Our HQ is in Austin, TX.").display, "San Francisco, CA");
  assert.equal(pick("In-Office", "No city here.").display, "San Francisco, CA");
});

// The ZIP code must be right for every city: a real ZIP, in the city's state, at the city.
function zipIsRight(r) {
  const c = geo.zipCentre(r.zip);
  if (!c) return `ZIP ${r.zip} unknown`;
  const info = zipcodes.lookup(r.zip);
  if (info && info.state !== r.state) return `ZIP ${r.zip} is in ${info.state}`;
  const metro = METROS.find((m) => m.display === r.display);
  const at = metro ? geo.zipCentre(metro.zip) : geo.place(r.city, r.state);
  if (!at) return `${r.display} is not a known place`;
  const d = geo.miles(at, c);
  return d > 12 ? `ZIP ${r.zip} is ${Math.round(d)} miles from ${r.display}` : "";
}

test("every metro's ZIP belongs to that city", () => {
  for (const m of METROS) {
    const info = zipcodes.lookup(m.zip);
    assert.ok(info, `${m.display} ${m.zip}`);
    assert.equal(info.state, m.state, m.display);
    assert.equal(info.city.replace(/^Saint /, "St. "), m.display.split(",")[0], `${m.display} ${m.zip}`);
  }
});

test("every job location applied to so far gets a real city with its own ZIP", () => {
  const bad = [];
  for (const l of require("./fixtures/jobLocations.json")) {
    const r = pick(l);
    if (!/^[^,]+, [A-Z]{2} \d{5}$/.test(r.displayWithZip)) bad.push(`${l} -> ${r.displayWithZip}: no ZIP`);
    const why = zipIsRight(r);
    if (why) bad.push(`${l} -> ${r.displayWithZip}: ${why}`);
  }
  assert.deepEqual(bad, []);
});
