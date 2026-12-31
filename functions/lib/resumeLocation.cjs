/**
 * resumeLocation.cjs — pick the "City, ST" a tailored resume should show for a
 * job, from the job's own location list.
 *
 * Rules (from the product spec):
 *  - Cities are tiered. When a job lists several locations, use the most
 *    important one (lowest tier, then earlier in the tier list): SF beats
 *    everything; New York beats Boston and Chicago; …
 *  - A single recognised city is used as-is.
 *  - Suburbs map to their metro's display city (Sunnyvale → San Jose,
 *    Redmond → Seattle, Reston → Washington, DC, Jersey City → New York).
 *  - Remote / "United States" / unparseable → San Francisco, CA.
 *  - An unrecognised but well-formed "City, ST" (e.g. Findlay, OH) is used
 *    as-is rather than replaced.
 *
 * Only city + state (+ a representative ZIP for the city) are produced —
 * never a street address.
 *
 * Deliberately independent of mapLocation: the map normaliser falls back to
 * San Francisco for cities it can't geocode, so it can't tell "SF" from
 * "unknown".
 */

const STATES = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE",
  nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC",
  "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA",
  washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};
const STATE_CODES = new Set(Object.values(STATES));
const STATE_NAMES_BY_LENGTH = Object.keys(STATES).sort((a, b) => b.length - a.length);

/**
 * Metro table. `display` is what goes on the resume; `cities` are the
 * spellings that map to it (lower-case). Order within a tier is priority.
 */
const METROS = [
  // ── Tier 1 ──
  { tier: 1, display: "San Francisco, CA", zip: "94114", state: "CA", cities: ["san francisco", "sf", "bay area", "east palo alto", "san francisco bay area", "sf bay area", "south san francisco", "oakland", "berkeley", "emeryville", "fremont", "redwood city", "menlo park", "palo alto", "san mateo", "foster city", "burlingame", "san bruno", "daly city", "brisbane", "alameda", "san rafael", "walnut creek", "pleasanton", "san ramon", "dublin", "hayward", "union city", "newark"] },
  { tier: 1, display: "New York, NY", zip: "10016", state: "NY", cities: ["new york", "new york city", "nyc", "new york new york", "manhattan", "brooklyn", "queens", "bronx", "jersey city", "hoboken", "newark nj", "long island city", "white plains", "stamford"] },
  { tier: 1, display: "Seattle, WA", zip: "98109", state: "WA", cities: ["seattle", "bellevue", "redmond", "kirkland", "bothell", "renton", "issaquah", "tacoma"] },
  { tier: 1, display: "San Jose, CA", zip: "95112", state: "CA", cities: ["san jose", "sunnyvale", "santa clara", "mountain view", "mountainview", "cupertino", "milpitas", "los gatos", "campbell", "los altos", "saratoga", "morgan hill"] },
  { tier: 1, display: "Los Angeles, CA", zip: "90015", state: "CA", cities: ["los angeles", "la", "santa monica", "culver city", "venice", "el segundo", "playa vista", "burbank", "glendale ca", "pasadena", "torrance", "long beach", "manhattan beach", "marina del rey", "hawthorne"] },
  // ── Tier 2 ──
  { tier: 2, display: "Boston, MA", zip: "02116", state: "MA", cities: ["boston", "cambridge", "somerville", "waltham", "burlington ma", "lexington", "bedford ma", "woburn", "quincy", "newton", "needham", "watertown", "andover", "billerica", "westford", "marlborough", "framingham"] },
  { tier: 2, display: "Austin, TX", zip: "78701", state: "TX", cities: ["austin", "round rock", "cedar park", "pflugerville"] },
  { tier: 2, display: "Chicago, IL", zip: "60611", state: "IL", cities: ["chicago", "naperville", "schaumburg", "evanston", "oak brook", "deerfield", "vernon hills", "lisle", "rosemont"] },
  { tier: 2, display: "Washington, DC", zip: "20001", state: "DC", cities: ["washington", "washington dc", "washington d.c.", "arlington", "reston", "mclean", "tysons", "tysons corner", "herndon", "chantilly", "alexandria", "fairfax", "vienna va", "sterling", "dulles", "bethesda", "rockville", "silver spring", "gaithersburg", "germantown", "columbia md", "annapolis junction", "fort meade", "springfield va", "falls church"] },
  { tier: 2, display: "Denver, CO", zip: "80202", state: "CO", cities: ["denver", "boulder", "broomfield", "louisville co", "englewood", "aurora co", "westminster co", "littleton", "golden", "centennial", "lakewood co", "fort collins", "colorado springs"] },
  { tier: 2, display: "San Diego, CA", zip: "92101", state: "CA", cities: ["san diego", "la jolla", "carlsbad", "sorrento valley", "carmel valley", "chula vista"] },
  { tier: 2, display: "Atlanta, GA", zip: "30309", state: "GA", cities: ["atlanta", "alpharetta", "sandy springs", "marietta", "roswell", "duluth ga", "kennesaw"] },
  { tier: 2, display: "Dallas, TX", zip: "75201", state: "TX", cities: ["dallas", "plano", "irving", "richardson", "mckinney", "frisco", "fort worth", "addison", "westlake tx", "southlake", "coppell", "allen"] },
  { tier: 2, display: "Raleigh, NC", zip: "27601", state: "NC", cities: ["raleigh", "durham", "cary", "morrisville", "research triangle park", "rtp", "chapel hill"] },
  { tier: 2, display: "Portland, OR", zip: "97209", state: "OR", cities: ["portland", "beaverton", "hillsboro", "lake oswego", "tigard", "wilsonville"] },
  { tier: 2, display: "Irvine, CA", zip: "92618", state: "CA", cities: ["irvine", "orange county", "newport beach", "costa mesa", "anaheim", "santa ana", "aliso viejo", "lake forest", "tustin"] },
  // ── Tier 3 ──
  { tier: 3, display: "Phoenix, AZ", zip: "85004", state: "AZ", cities: ["phoenix", "tempe", "scottsdale", "chandler", "mesa", "gilbert", "glendale az"] },
  { tier: 3, display: "Salt Lake City, UT", zip: "84101", state: "UT", cities: ["salt lake city", "lehi", "draper", "provo", "sandy", "south jordan", "orem", "american fork"] },
  { tier: 3, display: "Minneapolis, MN", zip: "55401", state: "MN", cities: ["minneapolis", "st. paul", "st paul", "saint paul", "eden prairie", "bloomington mn", "plymouth mn", "minnetonka", "eagan"] },
  { tier: 3, display: "Philadelphia, PA", zip: "19103", state: "PA", cities: ["philadelphia", "king of prussia", "malvern", "conshohocken", "wayne pa", "radnor", "blue bell", "wilmington", "cherry hill", "mount laurel"] },
  { tier: 3, display: "Miami, FL", zip: "33131", state: "FL", cities: ["miami", "fort lauderdale", "boca raton", "coral gables", "doral", "west palm beach", "sunrise fl"] },
  { tier: 3, display: "Houston, TX", zip: "77002", state: "TX", cities: ["houston", "texas medical center", "the woodlands", "sugar land", "katy", "spring tx"] },
  { tier: 3, display: "Pittsburgh, PA", zip: "15222", state: "PA", cities: ["pittsburgh", "cranberry township"] },
  { tier: 3, display: "Detroit, MI", zip: "48226", state: "MI", cities: ["detroit", "ann arbor", "dearborn", "troy mi", "auburn hills", "southfield", "warren mi", "farmington hills", "novi"] },
  { tier: 3, display: "Columbus, OH", zip: "43215", state: "OH", cities: ["columbus", "dublin oh", "westerville", "new albany"] },
  { tier: 3, display: "Nashville, TN", zip: "37203", state: "TN", cities: ["nashville", "franklin tn", "brentwood tn"] },
  { tier: 3, display: "Charlotte, NC", zip: "28202", state: "NC", cities: ["charlotte", "fort mill", "huntersville"] },
  { tier: 3, display: "Kansas City, MO", zip: "64105", state: "MO", cities: ["kansas city", "overland park", "olathe", "leawood", "lenexa"] },
  { tier: 3, display: "St. Louis, MO", zip: "63101", state: "MO", cities: ["washington university", "st. louis", "st louis", "saint louis", "chesterfield", "clayton mo", "o'fallon"] },
  { tier: 3, display: "Baltimore, MD", zip: "21201", state: "MD", cities: ["baltimore", "towson", "hanover md", "linthicum"] },
  { tier: 3, display: "Orlando, FL", zip: "32801", state: "FL", cities: ["orlando", "lake mary", "maitland"] },
  { tier: 3, display: "Tampa, FL", zip: "33602", state: "FL", cities: ["tampa", "st. petersburg", "st petersburg", "clearwater"] },
  { tier: 3, display: "Sacramento, CA", zip: "95814", state: "CA", cities: ["sacramento", "folsom", "roseville", "rancho cordova"] },
  { tier: 3, display: "Las Vegas, NV", zip: "89101", state: "NV", cities: ["las vegas", "henderson", "reno"] },
  { tier: 3, display: "Madison, WI", zip: "53703", state: "WI", cities: ["madison"] },
  { tier: 3, display: "Milwaukee, WI", zip: "53202", state: "WI", cities: ["milwaukee", "brookfield wi", "waukesha"] },
  { tier: 3, display: "Indianapolis, IN", zip: "46204", state: "IN", cities: ["indianapolis", "carmel in", "fishers"] },
  { tier: 3, display: "Cincinnati, OH", zip: "45202", state: "OH", cities: ["cincinnati", "mason oh", "blue ash"] },
  { tier: 3, display: "Cleveland, OH", zip: "44114", state: "OH", cities: ["cleveland", "mayfield heights", "beachwood", "akron"] },
  { tier: 3, display: "Richmond, VA", zip: "23219", state: "VA", cities: ["richmond", "glen allen", "henrico"] },
  { tier: 3, display: "Hartford, CT", zip: "06103", state: "CT", cities: ["hartford", "windsor", "bloomfield ct", "farmington ct", "new haven", "north haven"] },
  { tier: 3, display: "Albany, NY", zip: "12207", state: "NY", cities: ["albany", "malta", "troy ny", "schenectady"] },
  { tier: 3, display: "Huntsville, AL", zip: "35801", state: "AL", cities: ["huntsville"] },
  { tier: 3, display: "Tucson, AZ", zip: "85701", state: "AZ", cities: ["tucson"] },
  { tier: 3, display: "Omaha, NE", zip: "68102", state: "NE", cities: ["omaha"] },
  { tier: 3, display: "Louisville, KY", zip: "40202", state: "KY", cities: ["louisville"] },
  { tier: 3, display: "Jacksonville, FL", zip: "32202", state: "FL", cities: ["jacksonville"] },
  { tier: 3, display: "Boise, ID", zip: "83702", state: "ID", cities: ["boise"] },
  { tier: 3, display: "Albuquerque, NM", zip: "87102", state: "NM", cities: ["albuquerque"] },
  { tier: 3, display: "Oklahoma City, OK", zip: "73102", state: "OK", cities: ["oklahoma city", "tulsa"] },
  { tier: 3, display: "Rochester, NY", zip: "14604", state: "NY", cities: ["rochester", "buffalo", "syracuse"] },
  { tier: 3, display: "Providence, RI", zip: "02903", state: "RI", cities: ["providence", "warwick ri"] },
  { tier: 3, display: "Des Moines, IA", zip: "50309", state: "IA", cities: ["des moines", "west des moines"] },
  { tier: 3, display: "Charleston, SC", zip: "29401", state: "SC", cities: ["charleston", "greenville sc", "columbia sc"] },
  { tier: 3, display: "San Antonio, TX", zip: "78205", state: "TX", cities: ["san antonio"] },
  { tier: 3, display: "New Orleans, LA", zip: "70112", state: "LA", cities: ["new orleans", "baton rouge"] },
  { tier: 3, display: "Birmingham, AL", zip: "35203", state: "AL", cities: ["birmingham al", "hoover"] },
  { tier: 3, display: "Memphis, TN", zip: "38103", state: "TN", cities: ["memphis"] },
  { tier: 3, display: "Manchester, NH", zip: "03101", state: "NH", cities: ["manchester nh", "nashua", "portsmouth nh"] },
  { tier: 3, display: "Burlington, VT", zip: "05401", state: "VT", cities: ["burlington vt", "essex junction"] },
  { tier: 3, display: "Portland, ME", zip: "04101", state: "ME", cities: ["portland me"] },
  { tier: 3, display: "Little Rock, AR", zip: "72201", state: "AR", cities: ["little rock"] },
  { tier: 3, display: "Wichita, KS", zip: "67202", state: "KS", cities: ["wichita"] },
  { tier: 3, display: "Sioux Falls, SD", zip: "57104", state: "SD", cities: ["sioux falls"] },
  { tier: 3, display: "Fargo, ND", zip: "58102", state: "ND", cities: ["fargo"] },
  { tier: 3, display: "Billings, MT", zip: "59101", state: "MT", cities: ["billings", "bozeman"] },
  { tier: 3, display: "Cheyenne, WY", zip: "82001", state: "WY", cities: ["cheyenne"] },
  { tier: 3, display: "Honolulu, HI", zip: "96813", state: "HI", cities: ["honolulu"] },
  { tier: 3, display: "Anchorage, AK", zip: "99501", state: "AK", cities: ["anchorage"] },
  { tier: 3, display: "Jackson, MS", zip: "39201", state: "MS", cities: ["jackson ms"] },
  { tier: 3, display: "Charleston, WV", zip: "25301", state: "WV", cities: ["charleston wv", "morgantown"] },
  { tier: 3, display: "Wilmington, DE", zip: "19801", state: "DE", cities: ["wilmington de", "newark de", "dover de"] },
  { tier: 3, display: "Idaho Falls, ID", zip: "83402", state: "ID", cities: ["idaho falls"] },
];

const DEFAULT = { display: "San Francisco, CA", city: "San Francisco", state: "CA", zip: "94114", tier: 1 };

const CITY_INDEX = new Map(); // "city" or "city ST" → metro
for (const m of METROS) {
  for (const c of m.cities) {
    const parts = c.split(" ");
    const last = parts[parts.length - 1].toUpperCase();
    if (parts.length > 1 && STATE_CODES.has(last) && last.length === 2 && parts[parts.length - 1] === parts[parts.length - 1].toLowerCase()) {
      CITY_INDEX.set(`${parts.slice(0, -1).join(" ")} ${last}`, m);
    } else {
      CITY_INDEX.set(c, m);
    }
  }
}

// ── Places and ZIP codes (2023 Census Gazetteer, lib/usGeo.cjs) ─────────────
// Every US city, town and township with its centre, and every ZIP code with its
// centre. A city is real only if the Census knows it; its ZIP is the ZIP code
// whose centre is nearest the city's centre (Fridley, MN → 55432, which the
// postal service files under Minneapolis); a city within METRO_MILES of a
// metro's centre is shown as that metro (Huntington Beach → Irvine, San Carlos
// → San Francisco), and one farther away as itself (Reno is not Las Vegas,
// Wilmington, NC is not Philadelphia).
const geo = require("./usGeo.cjs");
const COUNTIES = require("./data/usCounties.json"); // scripts/geo/build-counties.mjs
const COUNTY_MILES = 40;
/**
 * Two kinds of listing the parser reads no city from (the owner, 2026-12-15):
 *  - Puerto Rico ("Guaynabo, Puerto Rico, United States of America"): the town when the Census knows it, else San Juan;
 *  - "City, County, United States" ("Norwalk, Fairfield, United States"): the city, when exactly one state has a place
 *    of that name within 40 miles of a county of that name (Norwalk, OH is 100 miles from Fairfield County, OH).
 * A town with no state at all stays San Francisco: a name alone can be in several states.
 */
function territoryOrCountyPlace(text) {
  // RTX's "US-PR-SANTA ISABEL-B1 ~ …": Puerto Rico's code after "US", read as US-wide, so San Francisco (nightly
  // location audit 2026-12-17).
  const prSite = String(text).match(/^\s*USA?[-.\s]+PR[-.\s]+([A-Za-z][A-Za-z .']*?)\s*(?:-|~|,|$)/i);
  if (prSite) {
    const p = geo.place(prSite[1].trim().toLowerCase(), "PR", () => 0) || geo.place("san juan", "PR", () => 0);
    return { display: `${p.name}, PR`, city: p.name, state: "PR", zip: geo.nearestZip(p, "PR"), tier: 4, reason: "Puerto Rico town" };
  }
  // Several of them ("Sharon, Litchfield, United States; Norwalk, Fairfield, United States", read as San Francisco,
  // nightly location audit 2026-12-18): the most important one, when every one is read.
  const several = String(text).split(/\s*;\s*/).filter(Boolean);
  if (several.length > 1 && several.every((x) => /^[^,]+,[^,]+,\s*united states\s*$/i.test(x))) {
    const read = several.map(territoryOrCountyPlace);
    if (read.every(Boolean)) return read.sort((a, b) => a.tier - b.tier)[0];
  }
  const parts = String(text).split(/[,;|]/).map((x) => x.trim()).filter((x) => x && !/^(united states( of america)?|usa?|u\.s\.a?\.?)$/i.test(x));
  // "United States - Remote; Puerto Rico - Remote" is the whole country: San Francisco, as for any US-wide job.
  const usWide = String(text).split(/[;|]/).some((x) => !/puerto rico|\bPR\b/i.test(x) && /united states|\busa?\b|\bu\.s\./i.test(x));
  if (!usWide && (/\bpuerto rico\b/i.test(text) || /,\s*PR\b/.test(text))) {
    const town = parts.filter((x) => !/^(puerto rico|pr)$/i.test(x)).map((x) => geo.place(x.toLowerCase(), "PR", () => 0)).find(Boolean);
    const p = town || geo.place("san juan", "PR", () => 0);
    return { display: `${p.name}, PR`, city: p.name, state: "PR", zip: geo.nearestZip(p, "PR"), tier: 4, reason: town ? "Puerto Rico town" : "Puerto Rico → San Juan" };
  }
  if (parts.length !== 2) return null;
  const county = parts[1].toLowerCase().replace(/\s+(county|parish)$/, "");
  if (STATES[county]) return null;
  const hits = [];
  for (const [st, list] of Object.entries(COUNTIES)) {
    const c = list[county];
    const p = c && geo.place(parts[0].toLowerCase(), st, () => 0);
    if (p && geo.miles(p, { lat: c[0], lon: c[1] }) <= COUNTY_MILES) hits.push(p);
  }
  if (hits.length !== 1) return null;
  const p = hits[0];
  const metro = metroFor(p.name, p.state);
  if (metro) return { display: metro.display, city: metro.display.split(",")[0], state: metro.state, zip: metro.zip, tier: metro.tier, reason: "city and county → its metro" };
  return { display: `${p.name}, ${p.state}`, city: p.name, state: p.state, zip: geo.nearestZip(p, p.state), tier: 4, reason: "city and county" };
}
const CITY_ABBR = [[/^st\.?\s+/i, "Saint "], [/^mt\.?\s+/i, "Mount "], [/^ft\.?\s+/i, "Fort "], [/^n\.\s+/i, "North "], [/^s\.\s+/i, "South "], [/^e\.\s+/i, "East "], [/^w\.\s+/i, "West "]];
const METRO_MILES = 40;
const INDEX_MILES = 45; // a suburb the metro index names may be this far out (Boca Raton → Miami); Fort Collins (57) is not Denver
const metroCentre = (m) => (m._c === undefined ? (m._c = geo.zipCentre(m.zip)) : m._c);
/** A real place, or null; of two of one name in a state (New Jersey's two Hamiltons), the one nearer a metro. */
function placeOf(city, state) {
  if (!city || !state) return null;
  return geo.place(city, state, (p) => {
    let best = Infinity;
    for (const m of METROS) { const c = metroCentre(m); if (c) best = Math.min(best, geo.miles(p, c)); }
    return best;
  });
}
// Metros that reach across a state line, and the states they reach into.
const CROSS_STATE = {
  "New York, NY": ["NJ", "CT"], "Washington, DC": ["VA", "MD"], "Philadelphia, PA": ["NJ", "DE"], "Kansas City, MO": ["KS"],
  "Cincinnati, OH": ["KY", "IN"], "Portland, OR": ["WA"], "St. Louis, MO": ["IL"], "Chicago, IL": ["IN", "WI"], "Boston, MA": ["NH"],
  "Providence, RI": ["MA"], "Memphis, TN": ["MS", "AR"], "Omaha, NE": ["IA"], "Louisville, KY": ["IN"],
};
/** The metro a point belongs to: the nearest metro of its own state within METRO_MILES, else the nearest metro that
 *  reaches into its state within METRO_MILES; { metro, miles } or null. */
function nearestMetro(pt, state = pt.state) {
  let same = null, cross = null;
  for (const m of METROS) {
    const c = metroCentre(m);
    if (!c) continue;
    const d = geo.miles(pt, c);
    if (d > METRO_MILES) continue;
    if (m.state === state) { if (!same || d < same.miles) same = { metro: m, miles: d }; }
    else if ((CROSS_STATE[m.display] || []).includes(state)) { if (!cross || d < cross.miles) cross = { metro: m, miles: d }; }
  }
  // Its own state's metro, unless one across the line is much nearer (College Park, MD is Washington, not Baltimore).
  if (same && cross && cross.miles < same.miles * (2 / 3)) return cross;
  return same || cross;
}
function zipFor(city, state) {
  const p = placeOf(city, state);
  return p ? geo.nearestZip(p, state) : null;
}
/** Is "city, state" a real place per the Census? */
function isRealCity(city, state) {
  return placeOf(city, state) != null;
}

// Well-known military / federal sites → the city the ZIP dataset knows.
const SITE_ALIASES = [
  // Nightly location audit 2026-12-19. Kept out: "DMV" (D.C., Maryland, Virginia), a gym at "Murphy: N Murphy Rd / E FM
  // 544", San Tan Valley, Cincinnati's stadium. The wrong city: the rest (a store's "DC" is its distribution center;
  // PennWest's campus in the town of California, PA).
  [/^\s*(the\s+)?DMV(\s+area)?\s*$/, "Washington", "DC"], [/^\s*murphy\s*-\s*n\s+murphy\s+rd\b/i, "Murphy", "TX"], [/\bsan\s+tan\s+valley\b/i, "San Tan Valley", "AZ"], [/\btql\s+stadium\b/i, "Cincinnati", "OH"],
  [/^\s*LVD\s+Las\s+Vegas\b/i, "Las Vegas", "NV"], [/^\s*seattle\s?hq\s*$/i, "Seattle", "WA"], [/^\s*FL[A-Z0-9]+\s+-\s+Davenport\s+-/, "Davenport", "FL"], [/^\s*FL[A-Z0-9]+\s+-\s+Longwood\s+-/, "Longwood", "FL"],
  [/\bhilton\s+head\b/i, "Hilton Head Island", "SC"], [/\b(LA|Louisiana)\s+BATON\s+ROUGE\b/, "Baton Rouge", "LA"], [/\bplainfield\s+DC\b/i, "Plainfield", "IN"], [/^\s*california\s+campus\b|^\s*california,\s*clarion\b/i, "California", "PA"],
  [/\bchattahoochee\s+tech\b/i, "Marietta", "GA"], [/\bcumberland\s+county,\s*(nj|new\s+jersey)\b/i, "Vineland", "NJ"], [/\bmercer\s+county,\s*(nj|new\s+jersey)\b/i, "Trenton", "NJ"],
  [/\bedwards\s+afb\b/i, "Edwards", "CA"], [/\bvandenberg\s+(afb|sfb)\b/i, "Lompoc", "CA"], [/\bschriever\s+(afb|sfb)\b/i, "Colorado Springs", "CO"],
  [/\bpeterson\s+(afb|sfb)\b/i, "Colorado Springs", "CO"], [/\bbuckley\s+(afb|sfb)\b/i, "Aurora", "CO"], [/\btinker\s+afb\b/i, "Oklahoma City", "OK"],
  [/\bwright[- ]patterson\s+afb\b/i, "Dayton", "OH"], [/\bkennedy\s+space\s+center\b/i, "Titusville", "FL"], [/\bpatrick\s+(afb|sfb)\b/i, "Cocoa Beach", "FL"],
  [/\beglin\s+afb\b/i, "Fort Walton Beach", "FL"], [/\bhill\s+afb\b/i, "Ogden", "UT"], [/\bminot\s+afb\b/i, "Minot", "ND"], [/\bfort\s+cavazos\b/i, "Killeen", "TX"],
  [/\bfort\s+meade\b/i, "Fort Meade", "MD"], [/\bfort\s+detrick\b/i, "Frederick", "MD"], [/\bstarbase\b/i, "Brownsville", "TX"], [/\bvandenberg\b/i, "Lompoc", "CA"], [/\bfort\s+bragg\b/i, "Fayetteville", "NC"], [/\bjb\s+lindsey\s+graham\b/i, "Charleston", "SC"], [/\bredstone\s+arsenal\b/i, "Huntsville", "AL"],
  [/\brocket\s+center\b/i, "Keyser", "WV"], [/\blos\s+alamos\b/i, "Los Alamos", "NM"], [/\bspace\s+coast\b/i, "Melbourne", "FL"],
  // Nightly location audit 2026-12-11: neighbourhoods, regions, bases and campuses the Census does not name, each read
  // as its state's main city ("Crystal City, Virginia" and "Rosslyn, VA" as Richmond, "Southern CA" as San Francisco,
  // "UT MAIN CAMPUS" as Salt Lake City) or as Washington, DC from a distribution centre's "DC" ("OMI Southaven MS DC").
  [/\bcrystal\s+city\b.*\b(va|virginia)\b/i, "Arlington", "VA"], [/\brosslyn\b.*\b(va|virginia)\b/i, "Arlington", "VA"],
  [/\bnorthern\s+(va|virginia)\b|\bnova\b(?=.*\b(va|virginia)\b)/i, "Arlington", "VA"], [/\bwestfields?\b.*\b(va|virginia)\b/i, "Chantilly", "VA"],
  [/^\s*(southern\s+(ca|california)|so\s?cal)\s*$/i, "Los Angeles", "CA"] /* alone; beside Northern California it stays the state's city */, [/\but\s+main\s+campus\b/i, "Austin", "TX"],
  [/\bsouthaven\b/i, "Southaven", "MS"], [/\bmccarran\b.*\b(nv|nevada)\b/i, "Sparks", "NV"] /* the town by Reno (Redwood Materials), not Las Vegas's old airport name */, [/\balys\s+beach\b/i, "Panama City Beach", "FL"],
  [/\b(jb|joint\s+base)\s+lewis[- ]mcchord\b/i, "Lakewood", "WA"], [/\barizona\s+state\s+university\b/i, "Tempe", "AZ"],
  // Nightly location audit 2026-12-12: each read as its state's main city (Manchester by chance, Austin).
  [/\buniversity\s+of\s+new\s+hampshire\b.*\bmain\s+campus\b/i, "Durham", "NH"] /* x10 */, [/\brio\s+grande\s+valley\b/i, "Edinburg", "TX"] /* UTRGV's campus */,
  // Nightly location audit 2026-12-13: "Store5208 Lake Nona FL" (a part of Orlando the Census does not name) read as
  // Miami, the state's main city; UNC Charlotte's buildings, written with no town, read as San Francisco.
  [/\blake\s+nona\b/i, "Orlando", "FL"], [/\b(barnhardt\s+student\s+activity|gage\s+undergraduate\s+admissions)\s+center\b/i, "Charlotte", "NC"],
  // Nightly location audit 2026-12-15: bases and towns read as the state's main city (MacDill as Miami, Shaw as
  // Charleston, JB Andrews as Baltimore, Castleton as New York, "Southhaven" as Jackson) and "Washington DC Remote
  // Work" as Seattle.
  [/\bmacdill\s+(afb|air\s+force\s+base)\b/i, "Tampa", "FL"], [/\bshaw\s+(afb|air\s+force\s+base)\b/i, "Sumter", "SC"],
  [/\b(jb|joint\s+base)\s+andrews\b/i, "Camp Springs", "MD"], [/\bcastleton\b(?=.*\b(ny|new york)\b)/i, "Castleton-on-Hudson", "NY"],
  // Nightly location audit 2026-12-16: a Marine air station read as San Francisco, an Air Force base as Huntsville, Indian
  // Land (a Charlotte suburb) as Charleston, "Store5205 Southern Pines NC" and "NC-Pisgah Church" (Greensboro) as
  // Raleigh, and a misspelt San Antonio as Austin.
  [/\bmcas\s+miramar\b|\bmiramar\b(?=.*\b(ca|california)\b)/i, "San Diego", "CA"], [/\bmaxwell\s+(afb|air\s+force\s+base)\b/i, "Montgomery", "AL"],
  [/\bindian\s+land\b(?=.*\b(sc|south carolina)\b)|\b(sc|south carolina)\b.*\bindian\s+land\b/i, "Fort Mill", "SC"],
  [/\bsouthern\s+pines\b(?=.*\b(nc|north carolina)\b)/i, "Southern Pines", "NC"], [/\bpisgah\s+church\b(?=.*\b(nc|north carolina)\b)|\b(nc|north carolina)\b.*\bpisgah\s+church\b/i, "Greensboro", "NC"],
  [/\bsan\s+antiono\b/i, "San Antonio", "TX"],
  // Nightly location audit 2026-12-17: Langley AFB read as Richmond (70 miles), a misspelt Corpus Christi as Austin,
  // the Florida Keys as Miami (130 miles), and Edgewood, NY (a Long Island hamlet the Census file lacks) as New York.
  [/\blangley\s*[- ]\s*(afb|air\s+force\s+base)\b/i, "Hampton", "VA"], [/\bcorpous\s+christi\b/i, "Corpus Christi", "TX"],
  [/\blower\s+keys\b(?=.*\b(fl|florida)\b)/i, "Big Pine Key", "FL"], [/\bedgewood\b(?=.*\b(ny|new york)\b)/i, "Brentwood", "NY"],
  // Nightly location audit 2026-12-18: Hollywood read as San Francisco, a Navy base 50 miles from Seattle as Seattle, a
  // Washington, DC job as Seattle, Avondale (by Hyattsville) as Baltimore, Loudoun County and Chesapeake ("CVA") as
  // Richmond, Lake Havasu as Phoenix, Nueces County as Austin, and a misspelt Connecticut and Tennessee as San Francisco.
  [/\bhollywood\b(?=.*\b(ca|california)\b)/i, "Los Angeles", "CA"], [/\bwhidbey\s+island\b/i, "Oak Harbor", "WA"],
  [/^\W*washington,?\s+d\.?\s?c\b[^;|]*\bpreferred\W*$/i, "Washington", "DC"] /* "Remote (Washington DC preferred)" */,
  [/\bavondale\b(?=.*\b(md|maryland)\b)/i, "Hyattsville", "MD"], [/\bloudoun\b(?=.*\b(va|virginia)\b)/i, "Leesburg", "VA"],
  [/^\s*cva\s*,\s*va\b/i, "Chesapeake", "VA"], [/\blake\s+havasu\b/i, "Lake Havasu City", "AZ"], [/\bnueces\s+county\b/i, "Corpus Christi", "TX"],
  [/\bcape\s+may\s+court\s+house\b/i, "Cape May Court House", "NJ"], [/\bgreenwich\b(?=.*\bconn?ecticut\b)/i, "Greenwich", "CT"], [/^\s*tennesse\s*$/i, "Nashville", "TN"],
  [/\bsouth\s?haven\b(?=.*\b(ms|mississippi)\b)/i, "Southaven", "MS"], [/^\s*washington,?\s+d\.?\s?c\.?(\s+(remote|work|hybrid|office|area|metro)\b.*)?\s*$/i, "Washington", "DC"] /* alone */,
  // Nightly location audit 2026-12-23: each read as its state's main city, 70 to 350 miles away. Shaw written without
  // "AFB" (Charleston), Joint Base Langley-Eustis (Richmond), Ballantyne in Charlotte (Raleigh), Studio City, whose
  // "studio" is a noise word (San Francisco), Westworth Village by Fort Worth (Austin), Pecan Island, which the Census
  // file lacks (New Orleans), and a misspelt Heber Springs (Little Rock).
  [/^\W*(usa?\W+)?sc\W+shaw\W*$/i, "Sumter", "SC"], [/\b(jb|joint\s+base)\s+langley\b/i, "Hampton", "VA"],
  [/\bballantyne\b(?=.*\b(nc|north carolina)\b)|\b(nc|north carolina)\b.*\bballantyne\b/i, "Charlotte", "NC"],
  [/\bstudio\s+city\b(?=.*\b(ca|california)\b)/i, "Los Angeles", "CA"], [/\bwestworth\b(?=.*\b(tx|texas)\b)/i, "Fort Worth", "TX"],
  [/\bpecan\s+island\b(?=.*\b(la|louisiana)\b)/i, "Abbeville", "LA"], [/\bherber\s+springs\b/i, "Heber Springs", "AR"],
];
// Hyphenated city names that must survive dash splitting.
const HYPHENATED = ["winston-salem", "wilkes-barre", "fuquay-varina", "sedro-woolley", "wright-patterson"];
function expandAbbr(name) {
  let n = String(name);
  for (const [re, rep] of CITY_ABBR) n = n.replace(re, rep);
  return n;
}

// Cities outside the US that show up with US-looking codes ("IL - Tel Aviv", "CA-Toronto", "London, New York").
const NON_US_STRONG_RE = /\b(hilversum|haarlem|bangalore|bengaluru|hyderabad|pune|chennai|mumbai|new delhi|gurgaon|gurugram|noida|singapore|tel aviv|toronto|montr[eé]al|calgary|ottawa|krak[oó]w|munich|zurich|stockholm|sydney|tokyo|seoul|shanghai|beijing|hong kong|taipei|manila|mexico city|guadalajara|monterrey|s[aã]o paulo|buenos aires|bogot[aá]|cairo|nairobi|johannesburg|cape town|jaipur|kolkata|ahmedabad|kochi|coimbatore|indore|chandigarh|lucknow|trivandrum|thiruvananthapuram|nagpur|mysore|mysuru|visakhapatnam|vizag|bhubaneswar|karnataka|tamil nadu|maharashtra|telangana|kerala|rajasthan|gujarat|quebec|british columbia|alberta|lucan|co\. dublin|united kingdom|england|scotland|canada|israel|ireland|germany|france|ciudad de m[eé]xico|cdmx|brazil|australia|japan|colombia|argentina|costa rica|uruguay|ecuador|guatemala|t[uü]rkiye|istanbul|netherlands|spain|italy|portugal|switzerland|austria|belgium|czech|czechia|hungary|romania|ukraine|philippines|vietnam|indonesia|malaysia|thailand|pakistan|bangladesh|sri lanka|nepal|nigeria|kenya|south africa|egypt|uae|dubai|abu dhabi|saudi arabia|qatar|new zealand|emea|apac|latam)\b/i;
// Countries, UK nations, Canadian provinces and world regions, and the ISO codes of countries that are no US state.
const COUNTRY_NAMES = /\b(united kingdom|uk|u\.k\.|great britain|britain|(?<!new )england|scotland|(?<!north )wales|northern ireland|ireland|canada|(?<!new )mexico|costa rica|brazil|argentina|colombia|chile|peru|india|china|japan|south korea|korea|singapore|philippines|vietnam|indonesia|malaysia|thailand|australia|new zealand|germany|france|spain|portugal|italy|netherlands|belgium|switzerland|austria|poland|czechia|czech republic|hungary|romania|bulgaria|greece|t[uü]rkiye|israel|egypt|nigeria|kenya|south africa|united arab emirates|uae|saudi arabia|qatar|sweden|norway|denmark|finland|ukraine|pakistan|bangladesh|sri lanka|nepal|ontario|quebec|qu[eé]bec|british columbia|alberta|manitoba|saskatchewan|nova scotia|newfoundland|europe|emea|apac|latam|latin america|asia)\b/i;
// Two-letter codes only at the end of a place ("San Jose, CR"); three-letter ISO codes anywhere ("GBR - Remote").
const COUNTRY_CODES = /\b(AU|NZ|UK|GB|IE|NL|SG|HK|MX|BR|JP|KR|CN|PH|ZA|AE|PL|FR|CR|ON|BC|QC|AB)\b(?=\W*$|\W*[;|/)-])|\b(GBR|CAN|MEX|BRA|IND|DEU|FRA|ESP|NLD|IRL|POL|PRT|AUS|NZL|SGP|JPN|CHN|ISR|ARG|COL|CHL|PER|CRI|PHL|ZAF|ROU|UKR|TUR|SWE|NOR|DNK|FIN|CHE|AUT|BEL|CZE|HUN|GRC|ITA|ARE|SAU|EGY|NGA|KEN|PAK|VNM|IDN|MYS|THA|KOR|TWN|HKG)\b/; // upper case only: "in", "or" are words
const COUNTRY_RE = { test: (t) => COUNTRY_NAMES.test(String(t)) || COUNTRY_CODES.test(String(t)) };
// Names that are also US places (Paris, TX; Panama City, FL; Mexico, MO; Delhi, NY): foreign only with no US state.
// German cities beside "DE" (Germany's code, also Delaware's): "Darmstadt, DE; Berlin, DE" (Focused) kept a job in
// Germany in the feed with Wilmington, DE on the resume (nightly location audit 2026-12-17).
const NON_US_WEAK_RE = /\b(london|dublin|paris|berlin|darmstadt|frankfurt|hamburg|stuttgart|cologne|k[oö]ln|d[uü]sseldorf|leipzig|heidelberg|karlsruhe|warsaw|melbourne|vancouver|lima|santiago|madrid|milan|birmingham|ontario|amsterdam|richmond hill|cambridge uk|uk|wales|india|china|(?<!new )mexico|panama|peru|chile|turkey|poland|sweden|norway|denmark|finland|greece|delhi)\b/i;

// Countries whose name is also a US state or a US town the place index knows (Malta, NY; San Marino, CA): in a list
// of countries each is the country. Found by reading every country's name alone (2026-12-29): these three are the
// ones read as a US place.
const COUNTRY_NAMESAKE_RE = /^\s*(georgia|malta|san marino)\s*$/i;
// Countries and regions of Europe and its neighbours that COUNTRY_NAMES does not hold, for counting the countries
// beside such a name.
const MORE_COUNTRIES_RE = /\b(serbia|moldova|macedonia|kazakhstan|montenegro|bosnia|herzegovina|armenia|azerbaijan|albania|latvia|lithuania|estonia|slovakia|slovenia|croatia|cyprus|luxembourg|iceland|liechtenstein|monaco|andorra|kosovo|belarus|russia|uzbekistan|kyrgyzstan|tajikistan|turkmenistan|european union|europe)\b/i;

const REMOTE_RE = /\b(remote|work from home|work at home|work-at-home|wfh|telecommute|telework|virtual|home[- ]?based|offsite\/home|anywhere|field worker|field based|regional)\b/i;
// Words that never name a place; removed before parsing.
const NOISE_RE = /\b(hybrid|onsite|on-site|in-office|in office|offices?|campus|hq|headquarters|home office|corporate|store\s*\d*|shop|warehouse|plant|factory|distribution center|fulfillment center|fulfillment services|ecomm|supercenter|sam's club|data center|datacenter|bldg|building|suite|ste|floor|fl\.|usa?|u\.s\.a?\.?|united states( of america)?|amer|americas|north america|na|greater|northern|southern|central|metro(?:plex|politan)?(?: area)?|any city|all cities|state of|multiple locations|multiple|locations?|hub|engagement|domain|design studio|studio|fleet|retail|car care plus|walmart|mart|admin|general offices|infomart|legacy|non|other|university of|client site|client|main|township|twp|only|inc|llc|l\.l\.c\.|i|ii|iii|iv|d\d+|[a-z]{2,}\d+[a-z0-9]*)\b/gi;

const NOISE_TEST = new RegExp(NOISE_RE.source, "i");

function titleCase(s) {
  const noStreet = String(s).replace(/\u2011/g, "-").replace(/\s+\S+\s+(drive|dr|street|st|avenue|ave|road|rd|blvd|boulevard|lane|ln|way|pkwy|parkway|hwy|highway|plaza|court|ct|lex)\b.*$/i, "");
  return noStreet.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase()).replace(/\bDc\b/, "DC").replace(/\bAfb\b/, "AFB").replace(/\bSfb\b/, "SFB");
}
function stateCode(tok) {
  const t = String(tok || "").trim().replace(/\./g, "");
  return /^[A-Z]{2}$/.test(t) && STATE_CODES.has(t) ? t : null; // uppercase only: "in", "or" are words
}
function stateName(tok) {
  const t = String(tok || "").trim().toLowerCase();
  return STATES[t] || STATES[t.replace(/\s+state$/, "")] || null; // "Washington State"
}
const isWordy = (t) => /[A-Za-z]{2,}/.test(t) && !/\d{3,}/.test(t);

const STATE_DEFAULT = new Map();
for (const m of METROS) if (!STATE_DEFAULT.has(m.state)) STATE_DEFAULT.set(m.state, m);
STATE_DEFAULT.set("NJ", METROS.find((m) => m.display === "New York, NY"));

/** Split a location string into independent place segments. */
function splitSegments(text) {
  // "Town and Country, Missouri" is one town (St. Louis County), not "Town" and "Country, Missouri" (read as Kansas
  // City, 250 miles away; nightly location audit 2026-12-17).
  return String(text || "")
    .replace(/\btown and country\b/gi, (m) => m.replace(/ /g, "\u0001"))
    .replace(/_/g, ", ")                                  // "Palo Alto_CA"
    .replace(/\s*[>:]\s*/g, " - ")
    .replace(/\s+(?:or|and)\s+/g, " ; ").replace(/\s*[&+]\s*/g, " ; ")            // "NY or SF", "Chicago and NYC", "Austin & Sunnyvale"
    .replace(/\s*\/\s*/g, " ; ")                          // "Elk Grove, IL / Plano, TX", "NYC / Austin"
    .split(/\s*[;|•·]\s*/)
    .map((s) => s.replace(/\u0001/g, " ").trim())
    .filter(Boolean);
}

/**
 * Parse one segment into [{ city, state }]. Either field may be null.
 * A segment can yield several places ("Cambridge, Waltham" without states).
 */
function parseSegment(seg) {
  let s = String(seg || "")
    .replace(/~.*$/, " ")
    .replace(/\b(?:san francisco |sf )?bay area\b/gi, "San Francisco")
    .replace(/\bnew york city\b/gi, "New York")
    .replace(/\bnyc\b/gi, "New York")
    .replace(/\bd\.c\.\b/gi, "DC")
    // "Erie, Pa": a state code written in title case at the end (read as no place, so San Francisco; location audit
    // 2026-12-11). Not "In", "Or", "Me", "Hi", "Oh", "Ok", which are also words.
    // Those too when the town before is one of that state ("West Lafayette, In", nightly location audit 2026-12-17).
    .replace(/^(.*?),\s*([A-Z][a-z])\s*$/, (m, before, c) => (STATE_CODES.has(c.toUpperCase()) && (!/^(In|Or|Me|Hi|Oh|Ok|Ma|Mo|Al|De|La|Co|Id|Ne)$/.test(c) || isRealCity(before.split(",").pop().trim(), c.toUpperCase())) ? `${before}, ${c.toUpperCase()}` : m))
    .trim();
  if (!s) return [];
  // "Great Neck, Nassau", "Mount Kisco, Westchester": New York's counties name the state.
  if (!/\b[A-Z]{2}\b/.test(s) && !STATE_NAMES_BY_LENGTH.some((n) => new RegExp(`\\b${n}\\b`, "i").test(s))) s = s.replace(/,\s*(Nassau|Suffolk|Westchester|Rockland|Putnam)(\s+County)?\b/i, ", NY");
  // "Oklahoma County": a county named after its state is the state. Only where that state has one: "Delaware County"
  // (a State of Oklahoma job) read as Wilmington, DE, and Delaware has no Delaware County (nightly location audit
  // 2026-12-23); Washington, Texas, Ohio and the rest are counties in other states, so the name says no state.
  s = s.replace(/\b([A-Za-z][A-Za-z ]*?)\s+county\b/gi, (m0, x) => (!stateName(x) ? m0 : /^(oklahoma|arkansas|utah|hawaii|idaho|iowa|new york)$/i.test(x.trim()) ? `${x} State` : " USA "));
  // Known military / federal sites anywhere in the segment
  for (const [re, city, st] of SITE_ALIASES) if (re.test(s)) return [{ city, state: st }];
  // "City, ST ZIP" in a full address is the place, whatever site code comes first: "CAM29: SC Washing, 1599 Cabin
  // Branch Road, Landover, MD, 20785 USA" read as South Carolina, "CAF43: AL Florida (MCO), …, Orlando, FL, 32819 USA"
  // as Alabama, and "3001 Northern Cross Blvd #361 Fort Worth, TX 76137" as Austin (nightly location audit 2026-12-15).
  {
    const t = s.replace(/#\s*\d+[A-Za-z]?\b/g, " ");
    for (const m of t.matchAll(/([A-Za-z][A-Za-z .'-]*?)\s*,\s*([A-Z]{2})\s*,?\s*\d{5}(?:-\d{4})?\b/g)) {
      const st = stateCode(m[2]);
      const words = m[1].trim().split(/\s+/);
      if (!st) continue;
      for (let k = Math.min(4, words.length); k >= 1; k--) {
        const c = words.slice(-k).join(" ");
        if (isRealCity(c, st)) return [{ city: placeOf(c, st).name || c, state: st }];
      }
    }
  }
  s = s.replace(/#\s*\d+[A-Za-z]?\b/g, " ");                                // "Oracle Rd #117 Tucson, AZ": a unit number
  // "Berlin, DE", "Amsterdam, NH" (Noord-Holland): a foreign city beside a state code that has no town of that name
  // (CuspAI's Berlin as Wilmington, DE; Lucid's Dutch offices as Manchester, NH; nightly location audit 2026-12-15).
  {
    const cs = s.match(/^\s*([A-Za-z][A-Za-z .']*?)\s*,\s*([A-Z]{2})\s*$/);
    if (cs && stateCode(cs[2]) && (NON_US_WEAK_RE.test(cs[1]) || NON_US_STRONG_RE.test(cs[1])) && !isRealCity(cs[1].trim(), stateCode(cs[2])) && !resolveCity(cs[1].trim(), stateCode(cs[2]))) return [];
  }
  // "DE-Berlin-Das Center" (Snowflake's code for Germany; nightly location audit 2026-12-12): a country code that is
  // also a state's, before a city that state does not have and another country does. It read as Delaware, and the job
  // stayed in the feed with Wilmington on the resume. "MD-Berlin", "OH-Dublin" and "IN-Warsaw" are real towns and stay.
  {
    const cf = s.match(/^([A-Z]{2})\s*-\s*([A-Za-z][A-Za-z .']*?)(?:\s*-.*)?$/);
    if (cf && stateCode(cf[1]) && NON_US_WEAK_RE.test(cf[2]) && !isRealCity(cf[2].trim(), stateCode(cf[1])) && !resolveCity(cf[2].trim(), stateCode(cf[1]))) return [];
  }
  // Foreign places with US-looking codes ("IL - Tel Aviv", "Bangalore, IN"): drop
  // them; keep the segment only if a US metro remains. Ambiguous names (London,
  // Melbourne, Warsaw, Dublin…) are foreign only when no US state is present.
  const hasUsState = s.split(/[\s,\-–—/()]+/).some((t) => stateCode(t)) || STATE_NAMES_BY_LENGTH.some((n) => new RegExp(`\\b${n}\\b`, "i").test(s));
  const usPlaceNamed = hasUsState && (() => {
    const parts = s.split(/\s*[,\-–—]\s*/).map((t) => t.trim()).filter(Boolean);
    const st = parts.map((t) => stateCode(t) || stateName(t)).find(Boolean);
    return !!st && parts.some((t) => !stateCode(t) && !stateName(t) && (NON_US_STRONG_RE.test(t) || NON_US_WEAK_RE.test(t)) && isRealCity(t, st));
  })();
  // A country, UK nation or Canadian province named in the place, with no US state or US wording: the place is there,
  // whatever US namesake it holds ("Cambridge, UK" is not Boston, "San Jose, Costa Rica" is not San Jose, CA).
  if (!usPlaceNamed && !hasUsState && COUNTRY_RE.test(s) && !/\b(us|usa|u\.s\.a?\.?|united states|america(?!s))\b/i.test(s)) return [];
  const foreign = !usPlaceNamed && (NON_US_STRONG_RE.test(s) || (!hasUsState && NON_US_WEAK_RE.test(s)));
  if (foreign) {
    // A street address names no city ("CAN: Toronto (111 Richmond Street West)" is not Richmond, VA).
    const rest = s.replace(/\b\d+\s+(?:\d+(?:st|nd|rd|th)|[A-Za-z])[\w .'-]*?\s(street|st|road|rd|avenue|ave|boulevard|blvd|drive|dr|way|lane|ln|place|pl|parkway|pkwy|square|sq)\b\.?(\s+(west|east|north|south|w|e|n|s)\b)?/gi, " ")
      .replace(NON_US_STRONG_RE, " ").replace(hasUsState ? /$^/ : NON_US_WEAK_RE, " ");
    const restLower = rest.toLowerCase();
    let keeps = false;
    for (const key of CITY_INDEX.keys()) if (key.length > 3 && new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(restLower)) { keeps = true; break; }
    if (!keeps) return [];
    s = rest;
  }
  s = s.replace(/^\s*\((?:usa?|us)\)\s*/i, "");                              // "(USA) TX FORT WORTH …"
  // A street address names no city: "300 Richmond Street", "111 Massachusetts Ave 6th Floor".
  s = s.replace(/\b\d+[A-Za-z]?\s+(?:[NSEW]\.?\s+|north\s+|south\s+|east\s+|west\s+)?(?:\d+(?:st|nd|rd|th)|[A-Za-z][\w.'-]*)(?:\s+[A-Za-z][\w.'-]*){0,3}?\s+(street|st|road|rd|avenue|ave|boulevard|blvd|drive|dr|way|lane|ln|place|pl|parkway|pkwy|square|sq|court|ct|circle|cir|highway|hwy|pike|terrace|trail)\b\.?(\s+(N|S|E|W|NE|NW|SE|SW|north|south|east|west)\b\.?)?/gi, " ");
  s = s.replace(/\b([A-Z][a-zA-Z])\s+(\d{5})(?:-\d{4})?\b/g, (m0, c, z) => `${c.toUpperCase()} ${z}`); // "Va 23455" → "VA 23455"
  s = s.replace(/\b([A-Z]{2})\s+\d{3,5}(?:-\d{4})?\b/g, "$1");                // "NY 12010-8174" → "NY", "NC 2710" (cut short)
  s = s.replace(/\*/g, " ");
  for (const h of HYPHENATED) s = s.replace(new RegExp(h, "ig"), h.replace("-", "\u2011")); // protect the hyphen

  // "US-AZ-TUCSON-M13" / "USA-CA-SAN JOSE" / "USA.VA.Reston" / "US-VA Richmond" / "USA-TX Plano Legacy Drive Suite 700" / "IL-Wheaton Car Care Plus"
  let m = s.match(/^(?:U\.?S\.?A?[-.\s]+)?([A-Z]{2})[-.\s]+([A-Za-z][A-Za-z .'-]*?)(?:\s+\d.*|-.*|,.*|\s*\(.*)?$/);
  if (m && stateCode(m[1]) && !stateName(m[2].trim()) && !/^[A-Z]{2}$/.test(m[2].trim())) {
    const r = resolveCity(m[2], stateCode(m[1]));
    if (r) return [{ city: r.city, state: stateCode(m[1]) }];
  }

  // A real town whose name has a hyphen or a word that is noise elsewhere ("Carlisle-Rockledge, AL", "Central, AR",
  // "Central City, SD", "Mi-Wuk Village, CA") is kept whole.
  const keep = [];
  {
    const segState = (s.match(/\b([A-Z]{2})\b/g) || []).map(stateCode).find(Boolean) || STATE_NAMES_BY_LENGTH.map((n) => (new RegExp(`\\b${n}\\b`, "i").test(s) ? STATES[n] : null)).find(Boolean);
    if (segState) {
      s = s.split(/(\s*[,;()]\s*)/).map((part) => {
        const t = part.trim();
        if (!t || /^[,;()]$/.test(t) || stateCode(t) || (stateName(t) && !isRealCity(t, segState))) return part;
        if (/^[A-Za-z].*[A-Za-z]$/.test(t) && (/-/.test(t) || NOISE_TEST.test(t)) && isRealCity(t, segState)) { keep.push(t); return ` Qkeep${String.fromCharCode(97 + keep.length - 1)}Q `; }
        return part;
      }).join("");
    }
  }
  // Keep parenthetical text as its own comma group: "Nassau (East Meadow, NY)" → "Nassau , East Meadow, NY"
  s = s.replace(/[()]/g, " , ").replace(/\s+,/g, ",");
  const cleaned = s.replace(NOISE_RE, " ").replace(/\s+/g, " ").replace(/\s+,/g, ",").replace(/,\s*,+/g, ",").trim();
  let tokens = cleaned.split(/\s*[,\-–—]\s*/).map((t) => t.trim().replace(/^\d+\s+(?=[A-Za-z]{3,})/, "").replace(/\bQkeep([a-z])Q\b/g, (m0, i) => keep[i.charCodeAt(0) - 97])).filter((t) => t && /[A-Za-z]/.test(t));
  // "Seattle WA" / "Chicago Illinois" — city and state without a comma; but never split a state name itself ("West Virginia")
  const otherState = tokens.some((t) => stateCode(t) || stateName(t));
  tokens = tokens.flatMap((t) => {
    if (stateName(t)) return [t];
    // A town of the state beside it whose name ends in a state's name: "Fort Washington, MD" was "Fort" and
    // "Washington", so Baltimore (nightly location audit 2026-12-17).
    if (tokens.some((u) => u !== t && stateCode(u) && isRealCity(t, stateCode(u)))) return [t];
    // "Connecticut CVS Pharmacy", "University of Maryland College Park", "Northwest Missouri State University
    // Maryville": the state, then the rest. Not a city that starts with a state's name ("Virginia Beach", "Nevada
    // City"), nor a street ("Massachusetts Ave").
    if (!otherState) {
      const low0 = t.toLowerCase();
      const lowered = STATE_NAMES_BY_LENGTH.some((n) => low0.startsWith(n + " ")) ? low0 : low0.replace(/^(north|south|east|west|central|northern|southern|eastern|western|northwest|northeast|southwest|southeast)\s+/, "");
      for (const name of STATE_NAMES_BY_LENGTH) {
        if (!lowered.startsWith(name + " ")) continue;
        const rest = t.slice(t.length - (lowered.length - name.length - 1)).trim();
        const code = STATES[name];
        const tl = t.toLowerCase();
        // "Washington DC", "Washington University Medical Campus" (St. Louis): a known name, not the state.
        if (isRealCity(t, code) || stateCode(rest) || stateName(rest) || [...CITY_INDEX.keys()].some((k) => k.includes(" ") && (tl === k || tl.startsWith(k + " ")))) break;
        if (/^(ave|avenue|st|street|blvd|boulevard|rd|road|dr|drive|way|pl|place|ln|lane)\b/i.test(rest)) break;
        return [rest, CITY_INDEX.has(code.toLowerCase()) || CITY_INDEX.has(name) ? `${titleCase(name)} State` : code]; // never "LA" (Los Angeles) or a bare "Washington" (DC)
      }
    }
    const mm = t.match(/^(.+?)\s+([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
    if (mm && stateCode(mm[2]) && !stateCode(mm[1])) return [mm[1], mm[2]];
    const lead = t.match(/^([A-Z]{2})\s+([A-Za-z].*)$/);           // "MI Home", "WA Bellevue"
    if (lead && stateCode(lead[1])) return [lead[1], lead[2]];
    const lower = t.toLowerCase();
    for (const name of STATE_NAMES_BY_LENGTH) {
      if (lower.endsWith(" " + name) && lower.length > name.length + 1) return [t.slice(0, t.length - name.length - 1), t.slice(t.length - name.length)];
    }
    return [t.replace(/\s+\d{5}(?:-\d{4})?$/, "")];
  });
  if (tokens.length === 0) return [];

  // A list of cities ("Chicago, New York, London", "Redmond, New York, Mountain View", "Atlanta, Washington DC, San
  // Francisco"): "New York" after Chicago is the city, not Chicago's state. Each token is a known city, the state of
  // the city before it, or a place outside the US (skipped).
  {
    const list = [];
    let ok = tokens.length >= 2;
    for (const t of tokens) {
      if (!ok) break;
      const key = t.toLowerCase();
      const prev = list[list.length - 1];
      const asState = stateCode(t) || stateName(t);
      if (prev && asState && asState === prev.state) continue; // "Seattle, Washington", "Washington DC"
      if (CITY_INDEX.has(key)) { list.push({ city: titleCase(key), state: CITY_INDEX.get(key).state }); continue; }
      if (NON_US_STRONG_RE.test(t) || NON_US_WEAK_RE.test(t)) continue;
      ok = false;
    }
    // "United States > New York > Albany": a state, then a town of it, is not a list of two cities.
    const hierarchy = tokens.some((t, i) => { const sn = stateName(t); const u = tokens[i + 1]; return sn && u && !stateCode(u) && !stateName(u) && isRealCity(u, sn); });
    if (ok && !hierarchy && new Set(list.map((p) => p.city)).size >= 2) return list;
  }
  // "Washington, District of Columbia" / "New York, New York": a city that is also a state name, then its state
  if (tokens.length >= 2 && CITY_INDEX.has(tokens[0].toLowerCase()) && (stateName(tokens[1]) || stateCode(tokens[1]))) {
    const st0 = stateCode(tokens[1]) || stateName(tokens[1]);
    // A known city with a state it is not in: a slip in the state ("Denver, California", "Towson, MA") or a code that
    // is no state there ("Fort Worth DC", a distribution centre): the known city.
    if (!isRealCity(tokens[0], st0) && CITY_INDEX.get(tokens[0].toLowerCase()).state !== st0) return [{ city: titleCase(tokens[0]), state: CITY_INDEX.get(tokens[0].toLowerCase()).state }];
    return [{ city: titleCase(tokens[0]), state: st0 }];
  }
  // Lists of state names only ("Colorado, Illinois", "Georgia, Texas, Virginia") → one state-only place each
  if (tokens.length > 1 && tokens.every((t) => stateName(t) || stateCode(t)) && !tokens.some((t) => { const code = stateCode(t) || stateName(t); return code && tokens.some((u) => u !== t && !stateCode(u) && (!stateName(u) || CITY_INDEX.has(u.toLowerCase()) || stateCode(t)) && isRealCity(u, code)); })) {
    return tokens.map((t) => ({ city: null, state: stateCode(t) || stateName(t) }));
  }

  // Pick the state token: a 2-letter code wins; otherwise the LAST state-name token.
  let si = tokens.findIndex((t) => stateCode(t));
  let st = si !== -1 ? stateCode(tokens[si]) : null;
  if (si === -1) {
    for (let i = tokens.length - 1; i >= 0; i--) if (stateName(tokens[i])) { si = i; st = stateName(tokens[i]); break; }
  }

  if (si !== -1) {
    const order = [];
    for (let j = si - 1; j >= 0; j--) order.push(j);
    for (let j = si + 1; j < tokens.length; j++) order.push(j);
    const wordy = order.filter((j) => isWordy(tokens[j]) && !stateCode(tokens[j]) && (!stateName(tokens[j]) || (stateCode(tokens[si]) && isRealCity(tokens[j], st))));
    const bare = tokens[si].toLowerCase();                 // "New York" / "Washington" alone mean the city
    const bareCity = CITY_INDEX.has(bare) ? [{ city: titleCase(bare), state: CITY_INDEX.get(bare).state }] : null;
    let trimmed = null;
    for (const j of wordy) {
      const r = resolveCity(tokens[j], st);
      if (r && r.exact) return [{ city: r.city, state: st }];
      if (r && !trimmed) trimmed = r;
    }
    // "Union Square, New York City": a word trimmed down to a town ("Union") loses to the city named beside it.
    if (bareCity) return bareCity;
    if (trimmed) return [{ city: trimmed.city, state: st }];
    // "IN - Jaipur" (India), "IL - Tel Aviv": a code that is also a country's, before a word the Census does not
    // know, is not a US state.
    if (/^\s*(IN|IL)\s*[-–—]\s*[A-Za-z]/.test(s) && wordy.some((j) => /^[A-Z][a-z]{2,}/.test(tokens[j].trim()))) return [];
    return [{ city: null, state: st }];
  }

  // No state: every token that is a known city is a place ("San Francisco, New York, Austin"); a name of two words or
  // more that only one state has ("Virginia Beach") is that place.
  const out = [];
  for (const t of tokens) {
    const hit = resolveBare(t);
    if (hit) { out.push(hit); continue; }
    const words = t.replace(NOISE_RE, " ").trim().split(/\s+/).filter(Boolean);
    // Not a landmark ("Lincoln Center"), nor beside a code that is no US state ("St. Croix, VI").
    const landmark = /^(center|centre|square|plaza|hall|building|tower|station|campus|mall|stadium|arena|airport|hospital|college|university|school|institute)$/i.test(words[words.length - 1] || "");
    const otherCode = /\b(?!(?:US|USA)\b)[A-Z]{2}\b/.test(s.replace(/\b([A-Z]{2})\b/g, (m0) => (stateCode(m0) ? "" : m0)));
    if (words.length >= 2 && !landmark && !otherCode) {
      const only = geo.statesNamed(words.join(" "));
      if (only.length === 1) out.push({ city: geo.place(words.join(" "), only[0]).name, state: only[0] });
    }
  }
  return out;
}

/** Trim junk words until the metro index or the Census recognises the city: { city, verified: true } or null. */
function resolveCity(raw, state) {
  const rawTrim = String(raw).trim();
  // An all-caps short token ("PLS", "AOB", "UGA") is a code, not a city.
  // Not a town of this state written in capitals: "YUMA, AZ" (Wells Fargo) read as Arizona alone, so Phoenix, 185
  // miles away (nightly location audit 2026-12-12). "MESA, AZ", "ERIE, PA", "RENO, NV" and "WACO, TX" the same.
  if (/^[A-Z]{2,4}$/.test(rawTrim) && !(rawTrim.length >= 3 && state && isRealCity(rawTrim, state))) return null;
  // A real town of this state as written, even one named like a state or a noise word ("Nebraska, IL", "Central, AR").
  if (/^[A-Za-z][A-Za-z .'\u2011-]*$/.test(rawTrim) && isRealCity(rawTrim, state)) return { city: titleCase(rawTrim).replace(/\u2011/g, "-"), verified: true, exact: true };
  const words = titleCase(rawTrim.replace(NOISE_RE, " ").replace(/\s+/g, " ").trim()).split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  // The state's own name is not a city ("OTHER TEXAS" → state only)
  if (stateName(words.join(" ")) || /^state$/i.test(words.join(" "))) return null;
  const tryName = (name) => {
    const key = name.toLowerCase();
    const key2 = expandAbbr(name).toLowerCase();
    // The metro index only for a name of this state ("Berkeley County, SC" is not Berkeley, CA; "Fort Richardson, AK"
    // is not Richardson, TX).
    const inState = (k) => { const m = CITY_INDEX.get(k); return !!m && (m.state === state || (CROSS_STATE[m.display] || []).includes(state)); };
    if (CITY_INDEX.has(`${key} ${state}`) || inState(key) || CITY_INDEX.has(`${key2} ${state}`) || inState(key2)) return name;
    if (isRealCity(name, state)) return name;
    return null;
  };
  const full = words.join(" ");
  const direct = tryName(full);
  if (direct) return { city: direct, verified: true, exact: true };
  for (let n = words.length - 1; n >= 1; n--) { const c = tryName(words.slice(0, n).join(" ")); if (c) return { city: c, verified: true, exact: false }; }
  for (let i = 1; i < words.length; i++) { const c = tryName(words.slice(i).join(" ")); if (c) return { city: c, verified: true, exact: false }; }
  // Unknown to both the metro index and the Census: not a place ("Work At", "Client Site", "Enterprise").
  return null;
}

/** A token with no state: match the metro index, trimming junk words. */
function resolveBare(tok) {
  const words = String(tok).toLowerCase().split(/\s+/).filter(Boolean);
  for (let n = words.length; n >= 1; n--) {
    const key = words.slice(0, n).join(" ");
    if (CITY_INDEX.has(key)) return { city: titleCase(key), state: CITY_INDEX.get(key).state, loose: n < words.length };
  }
  for (let i = 1; i < words.length; i++) {
    const key = words.slice(i).join(" ");
    if (CITY_INDEX.has(key)) return { city: titleCase(key), state: CITY_INDEX.get(key).state, loose: true };
  }
  return null;
}

/**
 * The metro a place is shown as. A metro's own city is itself; a place the Census knows is the nearest metro
 * within METRO_MILES of it, or no metro; a name the Census does not know ("Bay Area", "RTP", "Orange County")
 * goes by the metro index.
 */
function metroFor(city, state) {
  if (!city) return null;
  const own = METROS.find((m) => m.state === state && m.display.split(",")[0].toLowerCase() === city.toLowerCase());
  if (own) return own;
  const p = state ? placeOf(city, state) : null;
  // The metro index names the metro of its suburbs (Palo Alto and Menlo Park are San Francisco, Mountain View is San
  // Jose), as long as the place really is near it: Reno is not Las Vegas, Tulsa is not Oklahoma City.
  for (const c of [city.toLowerCase(), expandAbbr(city).toLowerCase()]) {
    const hit = (state && CITY_INDEX.get(`${c} ${state}`)) || CITY_INDEX.get(c);
    if (!hit) continue;
    if (state && hit.state !== state && !(CROSS_STATE[hit.display] || []).includes(state)) continue;
    if (!p) return hit;
    const mc = metroCentre(hit);
    if (mc && geo.miles(p, mc) <= INDEX_MILES && (hit.state === state || (CROSS_STATE[hit.display] || []).includes(state))) return hit;
  }
  if (p) {
    const near = nearestMetro(p, state);
    return near ? near.metro : null;
  }
  return null;
}
function withZip(display, zip) {
  return zip ? `${display} ${zip}` : display;
}

/**
 * @param job  { locationName, isRemote, workplaceType }
 * @returns { display, displayWithZip, zip, city, state, tier, reason, candidates }
 */
function chooseResumeLocation(job) {
  // Zero-width spaces are no letters: "Suite 250, \u200bCharlotte, North Carolina 28204" read as Raleigh, the state's
  // main city (BGE, nightly location audit 2026-12-16).
  const text = String(job?.locationName || "").replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/^\s*D\.\s?C\.?\s*$/, "Washington, DC"); // "D.C." alone was kept out of the feed (nightly location audit 2026-12-18)
  const foreignText = NON_US_STRONG_RE.test(text) || NON_US_WEAK_RE.test(text);
  const candidates = [];
  // Other state codes listed beside "LA" make it Louisiana ("TX, United States; LA, United States; OK, …").
  const codesBeside = new Set((text.match(/\b[A-Z]{2}\b/g) || []).filter((c) => c !== "LA" && stateCode(c)));
  const segs = splitSegments(text);
  for (let seg of segs) {
    // "Serbia; Moldova; …; Bosnia; Georgia": Georgia the country among countries, not the state (Ruby Labs read as
    // Atlanta, nightly location audit 2026-12-15). Malta and San Marino the same. Ruby Labs' next list held both
    // "Malta" and "Georgia": Malta read as Malta, NY, which kept the list from being abroad, Georgia passed as the
    // state, and the job was queued and its form opened four times (2026-12-29). Another such name in the list is
    // not a US state named beside this one, and is not one of the two countries asked for either.
    if (COUNTRY_NAMESAKE_RE.test(seg)
      && segs.filter((x) => x !== seg && !COUNTRY_NAMESAKE_RE.test(x) && (COUNTRY_RE.test(x) || NON_US_STRONG_RE.test(x) || NON_US_WEAK_RE.test(x) || MORE_COUNTRIES_RE.test(x))).length >= 2
      && !segs.some((x) => x !== seg && !COUNTRY_NAMESAKE_RE.test(x) && (stateCode(x.trim()) || STATE_NAMES_BY_LENGTH.some((n) => new RegExp(`\\b${n}\\b`, "i").test(x))))) continue;
    // "Washington, United States", "Remote - Washington", "Washington (Any City); Oregon": the state, not D.C.
    if (/\bwashington\b/i.test(seg) && !/\bwashington\s*(,\s*)?(d\.?\s?c\.?|district|university|parish|county|heights|square)\b|\bd\.c\.?\b|\bdc\b|district of columbia/i.test(seg)
      && (REMOTE_RE.test(seg) || /united states|\busa?\b|any city|all cities/i.test(seg) || STATE_NAMES_BY_LENGTH.some((n) => n !== "washington" && new RegExp(`\\b${n}\\b`, "i").test(text)))) {
      seg = seg.replace(/\bwashington\b(?!\s+state)/i, "Washington State");
    }
    // "Pecan Island, LA", "USA, LA, Remote", "US-LA-OTHER LOUISIANA": Louisiana; "LA" alone or before a place is Los Angeles.
    if (/\bLA\b/.test(seg) && (codesBeside.size >= 2 || /,\s*LA\b|\b(USA?|US)\W+LA\b|louisiana/i.test(seg) || (REMOTE_RE.test(seg) && /^\W*LA\W*$/.test(seg.replace(REMOTE_RE, " "))))) seg = seg.replace(/\bLA\b/, "Louisiana");
    const noRemote = seg.replace(REMOTE_RE, " ").replace(/\s+/g, " ").trim();
    if (!noRemote || !/[A-Za-z]{2,}/.test(noRemote)) continue; // pure "Remote" / "Remote - US"
    for (const parsed of parseSegment(noRemote)) {
      const metro = metroFor(parsed.city, parsed.state);
      if (metro) {
        candidates.push({ display: metro.display, zip: metro.zip, city: metro.display.split(",")[0], state: metro.state, tier: metro.tier, rank: METROS.indexOf(metro), from: seg, loose: !!parsed.loose });
      } else if (parsed.city && parsed.state) {
        const p = placeOf(parsed.city, parsed.state);
        if (p) candidates.push({ display: `${p.name}, ${parsed.state}`, zip: geo.nearestZip(p, parsed.state), city: p.name, state: parsed.state, tier: 4, rank: 999, from: seg });
      } else if (!parsed.city && parsed.state && STATE_DEFAULT.has(parsed.state)) {
        // "Bogota D.C. / DC / Colombia": a bare code beside a foreign place is part of a foreign address.
        if (foreignText && /^[A-Z]{2}$/.test(noRemote.replace(/[.\s]/g, ""))) continue;
        const sm = STATE_DEFAULT.get(parsed.state);
        candidates.push({ display: sm.display, zip: sm.zip, city: sm.display.split(",")[0], state: sm.state, tier: sm.tier + 0.5, rank: METROS.indexOf(sm), from: seg });
      }
    }
  }

  // A city guessed from part of a phrase ("Sylvester Deerfield" → Deerfield, IL) gives way to the places named outright.
  if (candidates.some((c) => !c.loose)) for (let i = candidates.length - 1; i >= 0; i--) if (candidates[i].loose) candidates.splice(i, 1);
  if (candidates.length === 0) {
    const tc = territoryOrCountyPlace(text);
    if (tc) return { ...tc, displayWithZip: withZip(tc.display, tc.zip), candidates: [tc.display] };
    const remote = REMOTE_RE.test(text) || job?.isRemote === true || /remote/i.test(job?.workplaceType || "");
    // "In-Office", "Hybrid", "HQ": an office with no city named. The posting usually names it ("our New York
    // office", "based in Austin, TX"): the best US city it names, never for a remote or country-wide job.
    const countryWide = /\b(u\.?s\.?a?|united states|america|anywhere|nationwide|global|worldwide|distributed)\b/i.test(text);
    if (!remote && !countryWide && !foreignText && job?.fullDescription) {
      const fromJd = cityFromDescription(String(job.fullDescription));
      if (fromJd) return { ...fromJd, displayWithZip: withZip(fromJd.display, fromJd.zip), reason: "office city from the job description", candidates: [fromJd.display] };
    }
    return { ...DEFAULT, displayWithZip: withZip(DEFAULT.display, DEFAULT.zip), reason: remote ? "remote → default" : (text ? "no US city parsed → default" : "no location → default"), candidates: [] };
  }
  candidates.sort((a, b) => a.tier - b.tier || a.rank - b.rank);
  const best = candidates[0];
  const distinct = [...new Set(candidates.map((c) => c.display))];
  const zip = best.zip || zipFor(best.city, best.state);
  return {
    display: best.display,
    zip,
    displayWithZip: withZip(best.display, zip),
    city: best.city,
    state: best.state,
    tier: Math.floor(best.tier),
    reason: distinct.length > 1 ? `best of ${distinct.length} listed locations` : (best.tier === 4 ? "single unlisted city, used as-is" : best.tier % 1 ? "state only → its main metro" : "single listed city"),
    candidates: distinct,
  };
}

/** The best US city a job description names as "City, ST" / "City, State" (a real place), or null. */
function cityFromDescription(desc) {
  const found = [];
  const re = /\b([A-Z][a-zA-Z.'\u2011-]+(?:\s+[A-Z][a-zA-Z.'\u2011-]+){0,3}),\s*([A-Z]{2}|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/g;
  let m;
  while ((m = re.exec(desc.slice(0, 20000))) && found.length < 40) {
    const st = stateCode(m[2]) || stateName(m[2]);
    if (!st) continue;
    const words = m[1].split(/\s+/);
    for (let i = 0; i < words.length; i++) {           // "Our office in Austin" → "Austin"
      const city = words.slice(i).join(" ");
      const metro = metroFor(city, st);
      if (metro) { found.push({ display: metro.display, zip: metro.zip, city: metro.display.split(",")[0], state: metro.state, tier: metro.tier, rank: METROS.indexOf(metro) }); break; }
      const p = placeOf(city, st);
      if (p && !p.postal && /^[A-Z]/.test(city)) { found.push({ display: `${p.name}, ${st}`, zip: geo.nearestZip(p, st), city: p.name, state: st, tier: 4, rank: 999 }); break; }
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => a.tier - b.tier || a.rank - b.rank);
  const b = found[0];
  return { display: b.display, zip: b.zip, city: b.city, state: b.state, tier: Math.floor(b.tier) };
}

module.exports = { chooseResumeLocation, cityFromDescription, placeOf, NON_US_STRONG_RE, NON_US_WEAK_RE, COUNTRY_RE, parseSegment, splitSegments, METROS, DEFAULT };
