// Every kind of job location the résumé header city must handle: each state, each metro and its suburbs, the formats
// boards write a place in, remote and country-wide jobs, places abroad and US towns named after them, lists of cities,
// words that are not places, street addresses, and the ZIP code of every result. Cases come from the 12,124 location
// strings of 39,696 saved jobs (2026-12-10).
const test = require("node:test");
const assert = require("node:assert/strict");
const { chooseResumeLocation, METROS } = require("../lib/resumeLocation.cjs");
const geo = require("../lib/usGeo.cjs");
const zipcodes = require("zipcodes");

const pick = (l, d) => chooseResumeLocation({ locationName: l, fullDescription: d });
const shown = (l, d) => pick(l, d).display;
function table(name, rows) {
  test(name, () => {
    const bad = [];
    for (const [input, want] of rows) {
      const r = pick(input);
      if (r.display !== want) bad.push(`${JSON.stringify(input)}: ${r.display}, want ${want}`);
      if (!/^[^,]+, [A-Z]{2} \d{5}$/.test(r.displayWithZip)) bad.push(`${JSON.stringify(input)}: no ZIP (${r.displayWithZip})`);
    }
    assert.deepEqual(bad, []);
  });
}

// ── Every state: its name, "Remote - XX", "XX - Work from home" → the state's main metro ───────────────────────────
const STATES = [
  ["Alabama", "AL", "Huntsville, AL"], ["Alaska", "AK", "Anchorage, AK"], ["Arizona", "AZ", "Phoenix, AZ"],
  ["Arkansas", "AR", "Little Rock, AR"], ["California", "CA", "San Francisco, CA"], ["Colorado", "CO", "Denver, CO"],
  ["Connecticut", "CT", "Hartford, CT"], ["Delaware", "DE", "Wilmington, DE"], ["District of Columbia", "DC", "Washington, DC"],
  ["Florida", "FL", "Miami, FL"], ["Georgia", "GA", "Atlanta, GA"], ["Hawaii", "HI", "Honolulu, HI"], ["Idaho", "ID", "Boise, ID"],
  ["Illinois", "IL", "Chicago, IL"], ["Indiana", "IN", "Indianapolis, IN"], ["Iowa", "IA", "Des Moines, IA"], ["Kansas", "KS", "Wichita, KS"],
  ["Kentucky", "KY", "Louisville, KY"], ["Louisiana", "LA", "New Orleans, LA"], ["Maine", "ME", "Portland, ME"],
  ["Maryland", "MD", "Baltimore, MD"], ["Massachusetts", "MA", "Boston, MA"], ["Michigan", "MI", "Detroit, MI"],
  ["Minnesota", "MN", "Minneapolis, MN"], ["Mississippi", "MS", "Jackson, MS"], ["Missouri", "MO", "Kansas City, MO"],
  ["Montana", "MT", "Billings, MT"], ["Nebraska", "NE", "Omaha, NE"], ["Nevada", "NV", "Las Vegas, NV"],
  ["New Hampshire", "NH", "Manchester, NH"], ["New Jersey", "NJ", "New York, NY"], ["New Mexico", "NM", "Albuquerque, NM"],
  ["New York", "NY", "New York, NY"], ["North Carolina", "NC", "Raleigh, NC"], ["North Dakota", "ND", "Fargo, ND"],
  ["Ohio", "OH", "Columbus, OH"], ["Oklahoma", "OK", "Oklahoma City, OK"], ["Oregon", "OR", "Portland, OR"],
  ["Pennsylvania", "PA", "Philadelphia, PA"], ["Rhode Island", "RI", "Providence, RI"], ["South Carolina", "SC", "Charleston, SC"],
  ["South Dakota", "SD", "Sioux Falls, SD"], ["Tennessee", "TN", "Nashville, TN"], ["Texas", "TX", "Austin, TX"],
  ["Utah", "UT", "Salt Lake City, UT"], ["Vermont", "VT", "Burlington, VT"], ["Virginia", "VA", "Richmond, VA"],
  ["Washington", "WA", "Seattle, WA"], ["West Virginia", "WV", "Charleston, WV"], ["Wisconsin", "WI", "Madison, WI"],
  ["Wyoming", "WY", "Cheyenne, WY"],
];
table("each state named on its own is its main metro", STATES.flatMap(([n, c, m]) => [
  [`${n}, United States`, m], [`Remote - ${c}`, m], [`${c} - Work from home`, m], [`Work At Home-${n}`, m], [`USA - ${c} (Remote)`, m],
  [`${n}-Remote`, m], [`All Cities, ${n}, United States of America`, m], [`${n} (Any City)`, m],
]));

// ── Every metro: its own city, in the formats boards use ──────────────────────────────────────────────────────────
test("each metro's own city, written every common way, is that metro with its ZIP", () => {
  const bad = [];
  for (const m of METROS) {
    const [city, st] = m.display.split(", ");
    const stName = Object.fromEntries(STATES.map(([n, c]) => [c, n]))[st];
    const forms = [`${city}, ${st}`, `${city}, ${stName}`, `${city} ${st}`, `${city}, ${st}, USA`, `${city}, ${stName}, United States`,
      `${city}, ${stName}, United States of America`, `${city.toUpperCase()}, ${st}`, `US-${st}-${city}`, `USA - ${city}, ${st}`,
      `${st} - ${city}`, `Hybrid - ${city}, ${st}`, `${city}, ${st} (Hybrid)`, `${city}, ${st} - Onsite`, `${city}, ${st} ${m.zip}`,
      `United States > ${stName} > ${city}`, `${city}, ${st} or Remote`];
    for (const f of forms) {
      const r = pick(f);
      if (r.display !== m.display || r.zip !== m.zip) bad.push(`${f}: ${r.displayWithZip}`);
    }
  }
  assert.deepEqual(bad, []);
});

// Every name the metro index lists is that metro, except these, which are more than 45 miles out and stay themselves.
const FAR_FROM_THEIR_METRO = new Set(["fort collins", "colorado springs", "west palm beach", "reno", "tulsa", "buffalo", "syracuse",
  "greenville sc", "columbia sc", "baton rouge", "bozeman", "morgantown", "carmel valley"]);
test("every suburb in the metro index is its metro (with its real state), the far ones themselves", () => {
  const STATE_OF = { stamford: "CT", "jersey city": "NJ", hoboken: "NJ", "white plains": "NY", "cherry hill": "NJ", "mount laurel": "NJ", wilmington: "DE",
    leawood: "KS", "overland park": "KS", olathe: "KS", lenexa: "KS", "kansas city": "MO", "south burlington": "VT", "arlington": "VA",
    reston: "VA", mclean: "VA", tysons: "VA", "tysons corner": "VA", herndon: "VA", chantilly: "VA", alexandria: "VA", fairfax: "VA", sterling: "VA",
    dulles: "VA", bethesda: "MD", rockville: "MD", "silver spring": "MD", gaithersburg: "MD", germantown: "MD", "annapolis junction": "MD",
    "fort meade": "MD", "falls church": "VA", "newark nj": "NJ", "o'fallon": "MO", windsor: "CT" };
  const bad = [];
  for (const m of METROS) {
    for (const c of m.cities) {
      if (c.length <= 3 || /\b(area|county|valley|center|park$)/.test(c) && !geo.place(c, m.state)) continue; // aliases ("sf", "bay area")
      const own = c.match(/^(.*) ([a-z]{2})$/);
      const city = own && /^[a-z]{2}$/.test(own[2]) && own[2].toUpperCase() !== "LA" ? own[1] : c;
      const st = own ? own[2].toUpperCase() : STATE_OF[c] || m.state;
      const r = pick(`${city.replace(/\b[a-z]/g, (x) => x.toUpperCase())}, ${st}`);
      if (METROS.some((x) => x.display.toLowerCase() === `${city}, ${st}`.toLowerCase())) continue; // a metro of its own (Wilmington, DE)
      const want = FAR_FROM_THEIR_METRO.has(c) ? null : m.display;
      if (want && r.display !== want) bad.push(`${city}, ${st}: ${r.display}, want ${want}`);
      if (!want && r.display === m.display) bad.push(`${city}, ${st}: ${r.display}, but it is far from ${m.display}`);
    }
  }
  assert.deepEqual(bad, []);
});

// ── Suburbs the index does not list: the metro within 40 miles; farther: themselves ───────────────────────────────
table("suburbs by distance", [
  ["San Carlos, CA", "San Francisco, CA"], ["Beverly Hills, CA", "Los Angeles, CA"], ["Huntington Beach, CA", "Irvine, CA"],
  ["Santa Cruz, CA", "San Jose, CA"], ["El Dorado Hills, CA", "Sacramento, CA"], ["Corona, CA", "Irvine, CA"], ["Thousand Oaks, CA", "Los Angeles, CA"],
  ["Fridley, MN", "Minneapolis, MN"], ["Shakopee, MN", "Minneapolis, MN"], ["Peachtree Corners, GA", "Atlanta, GA"], ["Kenosha, WI", "Milwaukee, WI"],
  ["Wheaton, IL", "Chicago, IL"], ["Waukegan, IL", "Chicago, IL"], ["Whitestown, IN", "Indianapolis, IN"], ["Gresham, OR", "Portland, OR"],
  ["Danvers, MA", "Boston, MA"], ["Mansfield, MA", "Boston, MA"], ["Worcester, MA", "Boston, MA"], ["Coral Springs, FL", "Miami, FL"],
  ["Owings Mills, MD", "Baltimore, MD"], ["Amsterdam, NY", "Albany, NY"], ["Saratoga Springs, NY", "Albany, NY"], ["Webster, NY", "Rochester, NY"],
  ["Cranberry Township, PA", "Pittsburgh, PA"], ["Southampton, PA", "Philadelphia, PA"], ["Plano, TX", "Dallas, TX"], ["Arlington, TX", "Dallas, TX"],
  ["Pasadena, TX", "Houston, TX"], ["Pasadena, CA", "Los Angeles, CA"], ["Glendale, AZ", "Phoenix, AZ"], ["Aurora, CO", "Denver, CO"], ["Aurora, IL", "Chicago, IL"],
  ["Richmond, CA", "San Francisco, CA"], ["Dublin, CA", "San Francisco, CA"], ["Dublin, OH", "Columbus, OH"], ["Newark, CA", "San Francisco, CA"],
  ["Palo Alto, CA", "San Francisco, CA"], ["Menlo Park, CA", "San Francisco, CA"], ["Mountain View, CA", "San Jose, CA"], ["Sunnyvale, CA", "San Jose, CA"],
  // farther than 40 miles from any metro: the town itself
  ["Wilmington, NC", "Wilmington, NC"], ["Fort Collins, CO", "Fort Collins, CO"], ["Colorado Springs, CO", "Colorado Springs, CO"], ["Reno, NV", "Reno, NV"],
  ["Tulsa, OK", "Tulsa, OK"], ["Buffalo, NY", "Buffalo, NY"], ["Baton Rouge, LA", "Baton Rouge, LA"], ["Bend, OR", "Bend, OR"], ["Findlay, OH", "Findlay, OH"],
  ["Kalamazoo, MI", "Kalamazoo, MI"], ["Lincoln, NE", "Lincoln, NE"], ["Bellingham, WA", "Bellingham, WA"], ["San Luis Obispo, CA", "San Luis Obispo, CA"],
  ["Springfield, IL", "Springfield, IL"], ["Springfield, MA", "Springfield, MA"], ["Columbia, MO", "Columbia, MO"], ["State College, PA", "State College, PA"],
  ["Redlands, CA", "Redlands, CA"], ["Spokane, WA", "Spokane, WA"], ["Liberty Lake, WA", "Liberty Lake, WA"], ["Holtsville, NY", "Holtsville, NY"],
]);

// ── Metros that span a state line; its own state's metro first ────────────────────────────────────────────────────
table("metros across state lines", [
  ["Jersey City, NJ", "New York, NY"], ["Piscataway, NJ", "New York, NY"], ["Berkeley Heights, NJ", "New York, NY"], ["Stamford, CT", "New York, NY"],
  ["Norwalk, CT", "New York, NY"], ["McLean, VA", "Washington, DC"], ["Ashburn, VA", "Washington, DC"], ["College Park, MD", "Washington, DC"],
  ["Cherry Hill, NJ", "Philadelphia, PA"], ["Hamilton, NJ", "Philadelphia, PA"], ["Overland Park, KS", "Kansas City, MO"], ["Leawood, KS", "Kansas City, MO"],
  ["Kansas City, KS", "Kansas City, MO"], ["Covington, KY", "Cincinnati, OH"], ["Vancouver, WA", "Portland, OR"], ["Schererville, IN", "Chicago, IL"],
  ["Southaven, MS", "Memphis, TN"],
  // never across a line the metro does not reach
  ["Fort Collins, CO", "Fort Collins, CO"], ["New Freedom, PA", "New Freedom, PA"], ["Laurel, MD", "Baltimore, MD"],
]);

// ── The formats boards write a place in ───────────────────────────────────────────────────────────────────────────
table("board formats", [
  ["US-TX-Austin", "Austin, TX"], ["USA.VA.Reston", "Washington, DC"], ["US, MA, Wilmington", "Boston, MA"], ["USA - OK - TULSA", "Tulsa, OK"],
  ["US > Arizona > Phoenix", "Phoenix, AZ"], ["United States-Florida-Melbourne", "Melbourne, FL"], ["Dublin-Ohio-United States of America", "Columbus, OH"],
  ["Seattle WA", "Seattle, WA"], ["Chicago Illinois", "Chicago, IL"], ["Rutherford New Jersey United States", "New York, NY"], ["Palo Alto_CA", "San Francisco, CA"],
  ["Store1363 Schererville IN", "Chicago, IL"], ["(USA) TX FORT WORTH 07555 ECOMM FULFILLMENT SERVICES", "Dallas, TX"], ["IL-Wheaton Car Care Plus", "Chicago, IL"],
  ["MN-Coon Rapids New", "Minneapolis, MN"], ["US-FL-MELBOURNE-310 ~ 1100 W Hibiscus Blvd ~ BLDG 310", "Melbourne, FL"],
  ["Virginia Beach, Va 23455", "Virginia Beach, VA"], ["3929 Westpoint Blvd, Suite G, Winston-Salem, NC 2710", "Winston-Salem, NC"],
  ["Winston Salem NC", "Winston-Salem, NC"], ["PA - Wilkes Barre", "Wilkes-Barre, PA"], ["MD - Lavale", "La Vale, MD"], ["GA - La Grange", "LaGrange, GA"],
  ["Ft. Myers, FL", "Fort Myers, FL"], ["SAINT CLOUD, MN", "St. Cloud, MN"], ["St Louis, MO", "St. Louis, MO"], ["Mount Pleasant/Saginaw, MI*", "Saginaw, MI"],
  ["Panama City, FL", "Panama City, FL"], ["Oklahoma City, OK", "Oklahoma City, OK"], ["Salt Lake City, UT", "Salt Lake City, UT"],
  ["Lake Success, Nassau, United States", "New York, NY"], ["Mount Kisco, Westchester, United States", "New York, NY"],
  ["Office - Nassau (East Meadow, NY)", "New York, NY"], ["Virginia Beach", "Virginia Beach, VA"], ["Virginia Beach - 810", "Virginia Beach, VA"],
]);

// ── Street addresses name no city; the city beside them does ──────────────────────────────────────────────────────
table("street addresses", [
  ["300 Richmond Street", "San Francisco, CA"], ["111 Massachusetts Ave 6th Floor", "San Francisco, CA"],
  ["CAN: Toronto (111 Richmond Street West)", "San Francisco, CA"], ["VA - Reston, 11951 Freedom Dr Ste 900", "Washington, DC"],
  ["7000 Target Pkwy N,NCD-0375 Brooklyn Park,MN 55445", "Minneapolis, MN"], ["1800 State Hwy 5S, Amsterdam,NY 12010-8174", "Albany, NY"],
  ["IN - Fort Wayne, 720 Taylor St", "Fort Wayne, IN"], ["NA / Culver City 10202 W. Washington 37.5", "Los Angeles, CA"],
]);

// ── Words that are not places ─────────────────────────────────────────────────────────────────────────────────────
table("words that are not places", [
  ["Work At Home-New Jersey", "New York, NY"], ["Client Site - Washington, D.C.", "Washington, DC"], ["UT MAIN CAMPUS", "Austin, TX"],
  ["Enterprise - US, Texas, Frisco", "Dallas, TX"], ["Hamilton, Township, New Jersey", "Philadelphia, PA"], ["NY office", "New York, NY"],
  ["Connecticut CVS Pharmacy, L.L.C.", "Hartford, CT"], ["07047 - North Carolina CVS Pharmacy, L.L.C.", "Raleigh, NC"],
  ["University of Maryland College Park", "Washington, DC"], ["Arizona State University", "Phoenix, AZ"], ["Georgia South", "Atlanta, GA"],
  ["Michigan Offsite", "Detroit, MI"], ["Oklahoma County", "Oklahoma City, OK"], ["GA - Gwinnett County", "Atlanta, GA"],
  ["Berkeley County, SC", "Charleston, SC"], ["Fort Richardson, AK", "Anchorage, AK"], ["HM Texas Medical Center - Walter Tower", "Houston, TX"],
  ["Washington University Medical Campus", "St. Louis, MO"], ["Lincoln Center", "San Francisco, CA"], ["Main Campus", "San Francisco, CA"],
  ["Corporate Office", "San Francisco, CA"], ["Hybrid Office", "San Francisco, CA"], ["MountainView, CA, United States", "San Jose, CA"],
]);

// ── Military and federal sites ────────────────────────────────────────────────────────────────────────────────────
table("military and federal sites", [
  ["Fort Detrick, MD", "Frederick, MD"], ["Fort Bragg, NC", "Fayetteville, NC"], ["Edwards AFB, CA", "Edwards, CA"], ["Peterson AFB, CO", "Colorado Springs, CO"],
  ["Wright Patterson AFB, OH", "Dayton, OH"], ["United States-West Virginia-Rocket Center", "Keyser, WV"], ["McCarran, NV", "Sparks, NV"],
  ["Wallops Island, VA", "Wallops Island, VA"], ["Saint Inigoes, MD", "Saint Inigoes, MD"],
]);

// ── Washington the state, Washington D.C.; Louisiana, Los Angeles ─────────────────────────────────────────────────
table("Washington and LA", [
  ["Washington", "Washington, DC"], ["Washington, D.C.", "Washington, DC"], ["Washington, D.C. United States", "Washington, DC"],
  ["Washington, District of Columbia, United States", "Washington, DC"], ["Washington DC", "Washington, DC"],
  ["Washington, United States", "Seattle, WA"], ["Remote, Washington, United States", "Seattle, WA"], ["Washington - Remote", "Seattle, WA"],
  ["Remote-WA State", "Seattle, WA"], ["Kent, Washington", "Seattle, WA"], ["11654 - Washington CVS Pharmacy, L.L.C.", "Seattle, WA"],
  ["Washington (Any City); Oregon (Any City); Alaska (Any City)", "Seattle, WA"],
  ["LA", "Los Angeles, CA"], ["LA Century City", "Los Angeles, CA"], ["Los Angeles, CA", "Los Angeles, CA"],
  ["Pecan Island, LA", "Abbeville, LA"] /* Louisiana; its near town, not New Orleans 150 miles away (2026-12-23) */, ["LA - Work from home", "New Orleans, LA"], ["USA, LA, Remote", "New Orleans, LA"],
  ["US-LA-OTHER LOUISIANA", "New Orleans, LA"], ["Baton Rouge, LA", "Baton Rouge, LA"], ["Kenner, LA", "New Orleans, LA"],
]);

// ── Lists: the highest-ranked place listed ────────────────────────────────────────────────────────────────────────
table("lists of places", [
  ["Chicago, New York", "New York, NY"], ["Chicago, New York, London", "New York, NY"], ["Redmond, New York, Mountain View", "New York, NY"],
  ["Remote (Atlanta, Washington DC, San Francisco,", "San Francisco, CA"], ["Colorado Springs, Washington DC, Dallas, Salt Lake City", "Washington, DC"],
  ["New York, NY; Boston, MA; Chicago, IL", "New York, NY"], ["Boston, MA | San Francisco, CA", "San Francisco, CA"],
  ["Austin, TX or Remote", "Austin, TX"], ["Atlanta, GA, New York, NY, or Remote, USA", "New York, NY"],
  ["Lexington, KY, United States; Lincoln, NE, United States; Omaha, NE, United States", "Omaha, NE"],
  ["Basking Ridge, New Jersey; Alpharetta, Georgia", "New York, NY"], ["Pittsburgh, PA, Palo Alto, CA, Detroit, MI", "San Francisco, CA"],
  ["Miami, FL; Sylvester Deerfield", "Miami, FL"], ["NY or SF", "San Francisco, CA"], ["Chicago and NYC", "New York, NY"],
  ["Remote (Washington, Oregon, Idaho, Montana, Wyoming, Utah only)", "Seattle, WA"], ["Union Square, New York City", "New York, NY"],
]);

// ── Remote and country-wide jobs: San Francisco ───────────────────────────────────────────────────────────────────
table("remote and country-wide", ["Remote", "Remote - United States", "Remote - US", "United States", "USA", "US", "United States of America",
  "Remote, USA", "US Remote", "Remote (US)", "-REMOTE, USA-", "Anywhere in the US", "Nationwide", "Distributed", "Global", "North America",
  "Remote - US Only", "U.S. (Remote)", "Any location, United States", "US or Canada", "Canada; United States", "In-Office", "Hybrid", ""]
  .map((l) => [l, "San Francisco, CA"]));

// ── Places abroad; US towns named after them ──────────────────────────────────────────────────────────────────────
table("places abroad", ["Toronto, ON, CA", "CA - Toronto", "IN - Jaipur", "IL - Tel Aviv", "Bangalore, IN", "Bangalore, Karnataka, India",
  "London, United Kingdom", "Remote/Home Based, UK", "Türkiye, Remote", "Mexico City, Ciudad de México, Mexico", "Panama; Panama City, PM, Panama",
  "Bogota D.C. / DC / Colombia; Mexico City / CDMX / Mexico; Sao Paulo / SP / Brazil", "Montréal, Canada", "St. Croix, VI", "Singapore", "Dublin, Ireland"]
  .map((l) => [l, "San Francisco, CA"]));
table("US towns named after places abroad", [
  ["Paris, TX", "Paris, TX"], ["Panama City, FL", "Panama City, FL"], ["Lima, OH", "Lima, OH"], ["London, KY", "London, KY"], ["Warsaw, IN", "Warsaw, IN"],
  ["Melbourne, FL", "Melbourne, FL"], ["Dublin, OH", "Columbus, OH"], ["Cambridge, MA", "Boston, MA"], ["Birmingham, AL", "Birmingham, AL"],
  ["Ontario, CA", "Irvine, CA"], ["Lake Zurich, Illinois", "Chicago, IL"], ["MN - Little Canada", "Minneapolis, MN"], ["Albuquerque, New Mexico", "Albuquerque, NM"],
  ["Santa Fe, New Mexico", "Santa Fe, NM"], ["Toronto, OH", "Toronto, OH"],
]);

// ── A slip in the state, or a code that is no state there ─────────────────────────────────────────────────────────
// Nightly location audit 2026-12-11: places read as their state's main city, as Washington from a "DC" that is a
// distribution centre, or as San Francisco from a title-case state code.
table("neighbourhoods, regions, bases and campuses (2026-12-11)", [
  ["Crystal City, Virginia, USA", "Washington, DC"], ["Rosslyn, VA", "Washington, DC"], ["Northern VA ", "Washington, DC"], ["Westfield, VA", "Washington, DC"],
  ["Southern CA ", "Los Angeles, CA"], ["UT MAIN CAMPUS", "Austin, TX"], ["OMI Southaven MS DC", "Memphis, TN"], ["McCarran, NV", "Sparks, NV"],
  ["Alys Beach, Florida, United States", "Panama City Beach, FL"], ["Arizona State University", "Phoenix, AZ"], ["Erie, Pa", "Erie, PA"],
]);
// Nightly location audit 2026-12-12: Snowflake's "DE-Berlin-Das Center" (Germany) read as Delaware and stayed in the
// feed; "YUMA, AZ" in capitals read as Arizona alone (Phoenix); a region and a campus read as their state's main city.
table("a country code that is also a state's, capitals, a region and a campus (2026-12-12)", [
  ["DE-Berlin-Das Center", "San Francisco, CA"], ["DE-Wilmington", "Wilmington, DE"], ["MD-Berlin", "Berlin, MD"], ["IN-Warsaw", "Warsaw, IN"],
  ["YUMA, AZ", "Yuma, AZ"], ["ERIE, PA", "Erie, PA"], ["RENO, NV", "Reno, NV"], ["PLS, TX", "Austin, TX"],
  ["Rio Grande Valley, Texas", "Edinburg, TX"], ["University of New Hampshire – Main Campus", "Manchester, NH"],
]);
// Nightly location audit 2026-12-13: "Store5208 Lake Nona FL" (DICK'S Sporting Goods) read as Miami, the state's main
// city; Lake Nona is part of Orlando. UNC Charlotte's buildings, written with no town, read as San Francisco.
table("a part of a city and a university's buildings (2026-12-13)", [
  ["Store5208 Lake Nona FL", "Orlando, FL"], ["Lake Nona, FL", "Orlando, FL"],
  ["Barnhardt Student Activity Center", "Charlotte, NC"], ["Gage Undergraduate Admissions Center", "Charlotte, NC"],
]);
table("state slips", [["Denver, California", "Denver, CO"], ["Towson, MA", "Baltimore, MD"], ["01350 Fort Worth DC", "Dallas, TX"], ["06 Sioux Falls DC", "Sioux Falls, SD"]]);

// ── An office with no city: the city the job description names ───────────────────────────────────────────────────
test("an office with no city named takes the US city the description names, never for remote or abroad", () => {
  assert.equal(shown("In-Office", "Join our team in Austin, TX, three days a week."), "Austin, TX");
  assert.equal(shown("Hybrid", "Offices in Boston, Massachusetts and New York, NY."), "New York, NY");
  assert.equal(shown("HQ", "Our headquarters in Findlay, Ohio is home to 500 people."), "Findlay, OH");
  assert.equal(shown("In-Office", "No place named here."), "San Francisco, CA");
  assert.equal(shown("Remote - US", "Our HQ is in Austin, TX."), "San Francisco, CA");
  assert.equal(shown("United States", "Our HQ is in Austin, TX."), "San Francisco, CA");
  assert.equal(shown("Toronto, Canada", "Our US office is in Austin, TX."), "San Francisco, CA");
});

// ── ZIP codes ─────────────────────────────────────────────────────────────────────────────────────────────────────
// A ZIP is right when it is a real ZIP in the place's state and it is the place's own: a ZIP whose post office carries
// the place's name when the state has one within 60 miles of it, else the ZIP whose centre is nearest the place.
const { placeOf } = require("../lib/resumeLocation.cjs");
function zipWrong(r) {
  const c = geo.zipCentre(r.zip);
  if (!c) return `ZIP ${r.zip} unknown`;
  const info = zipcodes.lookup(r.zip);
  if (info && info.state !== r.state) return `ZIP ${r.zip} is in ${info.state}`;
  const metro = METROS.find((m) => m.display === r.display);
  if (metro) return metro.zip === r.zip ? "" : `metro ZIP ${r.zip}, want ${metro.zip}`;
  const at = placeOf(r.city, r.state);
  if (!at) return `${r.display} is not a known place`;
  const own = zipcodes.lookupByState(r.state).filter((z) => geo.postalKey(z.city) === geo.postalKey(r.city) && geo.zipCentre(z.zip) && geo.miles(at, geo.zipCentre(z.zip)) <= 60);
  if (own.length) return own.some((z) => z.zip === r.zip) ? "" : `ZIP ${r.zip} is not one of ${r.city}'s (${own.map((z) => z.zip).join(", ")})`;
  const nearest = geo.nearestCentre(at, r.state);
  return nearest === r.zip ? "" : `ZIP ${r.zip}, the nearest to ${r.display} is ${nearest}`;
}

test("every metro's ZIP is a real ZIP of that city", () => {
  for (const m of METROS) {
    const info = zipcodes.lookup(m.zip);
    assert.ok(info && geo.zipCentre(m.zip), `${m.display} ${m.zip}`);
    assert.equal(info.state, m.state, m.display);
    assert.equal(info.city.replace(/^Saint /, "St. "), m.display.split(",")[0], `${m.display} ${m.zip}`);
  }
});

test("all 12,124 saved job locations: a real US city, always with a ZIP in its state at that city", () => {
  const bad = [];
  for (const l of require("./fixtures/jobLocations.json")) {
    const r = pick(l);
    if (!/^[^,]+, [A-Z]{2} \d{5}$/.test(r.displayWithZip)) { bad.push(`${l} -> ${r.displayWithZip}: no ZIP`); continue; }
    const why = zipWrong(r);
    if (why) bad.push(`${l} -> ${r.displayWithZip}: ${why}`);
  }
  assert.deepEqual(bad, []);
});

test("1,000 Census places across every state: the place itself with its own ZIP, or a metro within 45 miles", () => {
  // A fixed sample, the same every run: every 40th place of every state.
  const places = require("../lib/data/usPlaces.json");
  const bad = [];
  let n = 0;
  for (const [st, m] of Object.entries(places)) {
    if (!STATES.some(([, c]) => c === st)) continue; // Puerto Rico and the territories are not states here
    Object.keys(m).forEach((k, i) => {
      if (i % 40) return;
      const p = geo.place(k, st);
      if (!p || /\d/.test(k)) return;
      n++;
      const r = pick(`${p.name}, ${st}`);
      if (!/^[^,]+, [A-Z]{2} \d{5}$/.test(r.displayWithZip)) return bad.push(`${p.name}, ${st}: ${r.displayWithZip}`);
      const metro = METROS.find((x) => x.display === r.display);
      if (metro) {
        const d = geo.miles(geo.place(p.name, st, geo.zipCentre(metro.zip)) || p, geo.zipCentre(metro.zip));
        if (d > 45 && r.display.split(",")[0].toLowerCase() !== p.name.toLowerCase()) bad.push(`${p.name}, ${st}: ${r.display} is ${Math.round(d)} miles away`);
      } else if (r.state !== st) bad.push(`${p.name}, ${st}: ${r.display}`);
      const why = zipWrong(r);
      if (why) bad.push(`${p.name}, ${st}: ${why}`);
    });
  }
  assert.ok(n > 1000, `sampled ${n}`);
  assert.deepEqual(bad, []);
});

// Nightly location audit 2026-12-15: each read as its state's main city (or the wrong state from a site code before
// the address): the city and ZIP of the address, a base's own town, Washington DC.
test("full addresses, unit numbers, site codes and bases name their own town", () => {
  const cases = {
    "CAM29: SC Washing, 1599 Cabin Branch Road, Landover, MD, 20785 USA": ["Washington", "DC"],
    "CAF43: AL Florida (MCO), 7305 Greenbriar Parkway, Orlando, FL, 32819 USA": ["Orlando", "FL"],
    "3001 Northern Cross Blvd #361 Fort Worth, TX 76137": ["Dallas", "TX"],
    "4695 N Oracle Rd #117 Tucson, AZ": ["Tucson", "AZ"],
    "Washington DC Remote Work": ["Washington", "DC"],
    "Macdill AFB, FL, US": ["Tampa", "FL"],
    "Shaw AFB, SC": ["Sumter", "SC"],
    "USA - JB Andrews, MD": ["Washington", "DC"],
    "Castleton NY": ["Albany", "NY"],
    "Southhaven, Mississippi, United States": ["Memphis", "TN"],
  };
  for (const [l, [city, st]] of Object.entries(cases)) {
    const r = pick(l);
    assert.equal(`${r.city}, ${r.state}`, `${city}, ${st}`, l);
    assert.ok(r.zip, l);
  }
});

// The owner, 2026-12-15: Puerto Rico gets its town (else San Juan); "City, County, United States" is read when one
// state fits; a town with no state, or a city and county that fit two states, stays San Francisco.
test("Puerto Rico and 'City, County, United States' listings", () => {
  const cases = {
    "Guaynabo, Puerto Rico, United States of America": ["Guaynabo", "PR"],
    "San Juan, PR": ["San Juan", "PR"],
    "Puerto Rico": ["San Juan", "PR"],
    "Remote Puerto Rico": ["San Juan", "PR"],
    "United States - Remote; Puerto Rico - Remote": ["San Francisco", "CA"],
    "Norwalk, Fairfield, United States": ["New York", "NY"],
    "Danbury, Fairfield, United States": ["Danbury", "CT"],
    "Fishkill, Dutchess, United States": ["Fishkill", "NY"],
    "Springfield, Greene, United States": ["San Francisco", "CA"],
    "Bentonville | United States": ["San Francisco", "CA"],
    "Twinsburg": ["San Francisco", "CA"],
  };
  for (const [l, [city, st]] of Object.entries(cases)) {
    const r = pick(l);
    assert.equal(`${r.city}, ${r.state}`, `${city}, ${st}`, l);
    assert.ok(r.zip, l);
  }
});

// Nightly location audit 2026-12-16: a zero-width space before the city, a Marine air station, an Air Force base, a
// Charlotte suburb, store and shop names around a town, and a misspelt San Antonio, each read as the state's main city.
table("nightly 2026-12-16: hidden characters, bases, suburbs and a misspelling", [
  ["1111 Metropolitan Avenue, Suite 250, ​Charlotte, North Carolina 28204", "Charlotte, NC"],
  ["USA - MCAS Miramar, CA", "San Diego, CA"],
  ["USA - Maxwell AFB, AL", "Montgomery, AL"],
  ["SC - Indian Land", "Fort Mill, SC"],
  ["Store5205 Southern Pines NC", "Southern Pines, NC"],
  ["NC-Pisgah Church Car Care Plus", "Greensboro, NC"],
  [" San Antiono, Texas", "San Antonio, TX"],
]);

// Nightly location audit 2026-12-17: a town whose name ends in a state's name, a town with "and" in it, a title-case
// "In", an Air Force base, a misspelling, the Florida Keys, a Long Island hamlet and a Puerto Rico site code, each
// read as the state's main city (or San Francisco).
table("nightly 2026-12-17: Fort Washington, Town and Country, Langley AFB, Puerto Rico site codes", [
  ["Fort Washington, MD", "Washington, DC"],
  ["Town and Country, Missouri, United States", "St. Louis, MO"],
  ["West Lafayette, In", "West Lafayette, IN"],
  ["US-VA-LANGLEY-AFB-CUST ~ 586 Weyland Rd ~ LANGLEY AFB (External Site)", "Hampton, VA"],
  ["Corpous Christi, Texas", "Corpus Christi, TX"],
  ["Lower Keys, FL", "Big Pine Key, FL"],
  ["Edgewood, NY", "New York, NY"],
  ["US-PR-SANTA ISABEL-B1 ~ Felicia Industrial Park - St B1 ~ BLDG 1", "Santa Isabel, PR"],
]);

// Nightly location audit 2026-12-18: each read as its state's main city, far from it, or as San Francisco.
table("nightly 2026-12-18: Hollywood, Whidbey Island, counties, misspellings and several counties", [
  ["Hollywood, CA", "Los Angeles, CA"],
  ["Hollywood, FL", "Miami, FL"],
  ["USA - NAS Whidbey Island, WA", "Oak Harbor, WA"],
  ["Remote (Washington DC preferred)", "Washington, DC"],
  ["D.C.", "Washington, DC"],
  ["Avondale, MD", "Washington, DC"],
  ["Loudoun, VA", "Washington, DC"],
  ["CVA,VA-Crossways I & II", "Chesapeake, VA"],
  ["Lake Havasu, Arizona", "Lake Havasu City, AZ"],
  ["Nueces County, Texas", "Corpus Christi, TX"],
  ["Cape May Court House NJ", "Cape May Court House, NJ"],
  ["Greenwich, Conecticut, United States", "New York, NY"],
  ["Sharon, Litchfield, United States; Norwalk, Fairfield, United States", "New York, NY"],
]);

// Nightly location audit 2026-12-19: sites, counties and a campus town read as their state's main city or San Francisco.
table("nightly 2026-12-19: DMV, gyms, Hilton Head, Baton Rouge, distribution centers and California, PA", [
  ["DMV", "Washington, DC"],
  ["San Tan Valley Gary Rd & Hunt Highway  ", "Phoenix, AZ"],
  ["Murphy: N Murphy Rd / E FM 544", "Dallas, TX"],
  ["TQL Stadium", "Cincinnati, OH"],
  ["LVD Las Vegas CHC Durango", "Las Vegas, NV"],
  ["SeattleHQ", "Seattle, WA"],
  ["FLD2P - Davenport: US Hwy 27 / Posner Blvd", "Orlando, FL"],
  ["FLL14 - Longwood: E State Rd 434 / S US Hwy 17-92", "Orlando, FL"],
  ["430 William Hilton Parkway, Hilton Head SC", "Hilton Head Island, SC"],
  ["(USA) LA BATON ROUGE 01206 WM SUPERCENTER", "Baton Rouge, LA"],
  ["00490 Plainfield DC", "Indianapolis, IN"],
  ["California Campus", "Pittsburgh, PA"],
  ["82700-AR_827-827 Chattahoochee Tech", "Atlanta, GA"],
  ["Cumberland County, New Jersey", "Philadelphia, PA"],
  ["Mercer County, NJ", "Philadelphia, PA"],
]);
