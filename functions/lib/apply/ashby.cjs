// ashby.cjs — compute a full Ashby application for the extension.
//
// Same shape as prepare.cjs (Greenhouse): fetch the form schema from Ashby's
// public GraphQL, map every field with the tested answer engine (compliance
// from the profile only, never AI), AI-answer the free-text questions one at a
// time in the plain style with the job description and the resume in view,
// render a cover letter PDF when the form asks for one, run the 4-pass gate,
// and return fill instructions keyed by Ashby field path so the content
// script never has to match labels.
//
// Before this, Ashby forms got a label-includes mapper plus ONE 500-token AI
// call for every unknown field (compliance included), which truncated and
// dropped answers on longer forms.

const { withDerivedStatus, FIXED_ANSWERS } = require("./derivedStatus.cjs");
const { applicationResume } = require("./applicationResume.cjs");
const { savedResumeB64 } = require("./savedResume.cjs");
const { METROS } = require("../resumeLocation.cjs");
const { candidateYearsOf, buildProfileText } = require("../jobFit.cjs");
const { renderCoverLetterPdf, contactLine } = require("./coverPdf.cjs");
const { storedJobText, aiContext, answerFreeText, pickOption, formSoFar, knownFrom, coverLetter, coverLetterWords, pool, leadInFor } = require("./ai-text.cjs");

const GQL = "https://jobs.ashbyhq.com/api/non-user-graphql";
const DEFAULT_FETCH = (...a) => fetch(...a);

/** Load the ESM engine modules once (Node 22 CJS -> ESM dynamic import). */
let _engine;
async function engine() {
  if (_engine) return _engine;
  const [ae, fk, vf, st] = await Promise.all([
    import("./answer-engine.mjs"),
    import("./fieldkind.mjs"),
    import("./verify.mjs"),
    import("./style.mjs"),
  ]);
  _engine = {
    mapForm: ae.mapForm, SOURCE: ae.SOURCE, aiTrapIn: ae.aiTrapIn, fieldKind: fk.fieldKind, verifyFourTimes: vf.verifyFourTimes,
    sanitizeText: st.sanitizeText, sanitizeBlock: st.sanitizeBlock, STYLE_PROMPT: st.STYLE_PROMPT, readability: st.readability,
  };
  return _engine;
}

// ── Ashby GraphQL ───────────────────────────────────────────────────────────

const POSTING_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    id title locationName secondaryLocationNames workplaceType employmentType teamNames descriptionHtml
    applicationForm { sections { title descriptionHtml fieldEntries { isRequired descriptionHtml field } } }
    surveyForms { id sections { fieldEntries { isRequired descriptionHtml field } } }
  }
}`;
const ORG_QUERY = `query ApiOrganizationFromHostedJobsPageName($organizationHostedJobsPageName: String!) {
  organization: organizationFromHostedJobsPageName(organizationHostedJobsPageName: $organizationHostedJobsPageName) { name }
}`;

async function gql(fetchFn, op, query, variables) {
  const res = await fetchFn(`${GQL}?op=${op}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ operationName: op, variables, query }),
  });
  if (!res.ok) throw new Error(`ashby graphql ${op} -> ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(`ashby graphql ${op}: ${json.errors[0].message}`);
  return json.data || {};
}

/** Title, location, description, form sections and survey sections. */
/** The one of a posting's places the application is for: the one the resume's header uses. WorkWhile's "Toronto", also
 *  open in New York and San Francisco, got Location "Toronto, Ontario, Canada" beside a San Francisco resume, and
 *  Aurora's "Pittsburgh, PA" a Dallas resume (nightly audit 2026-12-18). */
function postedPlace(main, others) {
  const names = [main, ...(Array.isArray(others) ? others : [])].map((x) => String(x || "").trim()).filter(Boolean);
  if (names.length < 2) return names[0] || "";
  const { chooseResumeLocation } = require("../resumeLocation.cjs");
  const best = chooseResumeLocation({ locationName: names.join("; ") });
  if (/default|description/.test(best.reason)) return names[0];
  return names.find((n) => { const r = chooseResumeLocation({ locationName: n }); return !/default|description/.test(r.reason) && r.city === best.city && r.state === best.state; }) || names[0];
}

async function fetchAshbyPosting(org, jobPostingId, fetchFn = DEFAULT_FETCH) {
  const [posting, orgRes] = await Promise.all([
    gql(fetchFn, "ApiJobPosting", POSTING_QUERY, { organizationHostedJobsPageName: org, jobPostingId }),
    gql(fetchFn, "ApiOrganizationFromHostedJobsPageName", ORG_QUERY, { organizationHostedJobsPageName: org }).catch(() => ({})),
  ]);
  const jp = posting.jobPosting;
  if (!jp) throw new Error("ashby posting not found");
  return {
    title: jp.title || "",
    locationName: postedPlace(jp.locationName, jp.secondaryLocationNames),
    workplaceType: jp.workplaceType || "",
    employmentType: jp.employmentType || "",
    descriptionHtml: jp.descriptionHtml || "",
    companyName: orgRes.organization?.name || org,
    sections: jp.applicationForm?.sections || [],
    surveySections: (jp.surveyForms || []).flatMap((f) => f.sections || []),
  };
}

// ── Schema -> engine questions ──────────────────────────────────────────────

const stripHtml = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, " ").trim();

/** Ashby fieldEntries -> the Greenhouse-style questions the engine reads.
 *  Boolean fields get Yes/No values so they behave as two-option selects. */
function ashbyToQuestions(sections) {
  const qs = [];
  for (const s of sections || []) {
    // A question can be written as its section's heading with an untitled field under it (Arch, 2026-12-08:
    // "What piqued your interest in Arch?", "1 - 2 sentences"); the field's id went to the AI as the question.
    const secTitle = stripHtml(s.title || "").trim();
    const secDesc = stripHtml(s.descriptionHtml || "").trim();
    for (const e of s.fieldEntries || []) {
      const f = e.field || {};
      if (!f.path || f.isDeactivated) continue;
      const own = (f.title || f.humanReadablePath || "").replace(/\s*\*\s*$/, "").trim();
      let values = (f.selectableValues || []).map((v) => ({
        label: v.label ?? v.value ?? String(v),
        value: v.value ?? v.label ?? String(v),
      }));
      if (f.type === "Boolean") values = [{ label: "Yes", value: "Yes" }, { label: "No", value: "No" }];
      qs.push({
        label: own || secTitle || f.path,
        description: stripHtml(e.descriptionHtml || "") || (!own && secTitle ? secDesc : ""),
        required: !!e.isRequired,
        path: f.path,
        ashbyType: f.type || "String",
        fields: [{ name: f.path, type: f.type || "String", values }],
      });
    }
  }
  return qs;
}

/** Fields the content script scraped from the DOM (fallback when GraphQL has
 *  nothing): { id, label, description, type, required, options:[{label}] }. */
const DOM_TYPE = {
  text: "String", textarea: "LongText", email: "Email", tel: "Phone", url: "Url", number: "Number",
  file: "File", yesno: "Boolean", radio: "ValueSelect", select: "ValueSelect", checkbox: "MultiValueSelect",
  multiselect: "MultiValueSelect", location: "Location", date: "Date",
};
function domFieldsToSections(domFields) {
  const fieldEntries = (domFields || []).filter((f) => f && f.id).map((f) => ({
    isRequired: !!f.required,
    descriptionHtml: f.description || "",
    field: {
      path: f.id,
      title: f.label || "",
      type: DOM_TYPE[f.type] || "String",
      selectableValues: (f.options || []).map((o) => ({ label: o.label, value: o.value ?? o.label })),
    },
  }));
  return [{ fieldEntries }];
}

// ── Location ────────────────────────────────────────────────────────────────

const STATE_FULL = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
  TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin",
  WY: "Wyoming", DC: "District of Columbia",
};
const STATE_ABBR = Object.fromEntries(Object.entries(STATE_FULL).map(([a, f]) => [f.toLowerCase(), a]));

/** The metro a city belongs to (from resumeLocation's table), or null. */
function metroOf(city) {
  const c = String(city || "").toLowerCase().trim();
  if (!c) return null;
  return METROS.find((m) => m.cities.includes(c) || m.display.split(",")[0].toLowerCase() === c) || null;
}

/** Spellings of the applicant's metro for matching office/city option lists.
 *  Short aliases ("la", "sf") are left out: as substrings they match wrongly. */
function metroTerms(city) {
  const m = metroOf(city);
  if (!m) return [];
  const main = m.display.split(",")[0];
  return [...new Set([main, ...m.cities.filter((c) => c.length >= 6 && (c.includes(main.toLowerCase()) || /area|metro/.test(c)))])];
}

/** Parse "San Francisco, CA" / "New York City" / "Remote - US" into parts. */
// Short names postings use for big cities.
const CITY_ALIAS = { sf: "San Francisco", nyc: "New York", "new york city": "New York", sea: "Seattle", la: "Los Angeles", atx: "Austin", chi: "Chicago", dc: "Washington", "d.c": "Washington", "washington dc": "Washington", "washington d.c": "Washington", "washington d.c.": "Washington", "district of columbia": "Washington", bos: "Boston", den: "Denver", pdx: "Portland", sj: "San Jose", "bay area": "San Francisco", "sf bay area": "San Francisco" };
const isState = (s) => { const t = String(s || "").trim(); return (t.length === 2 && !!STATE_FULL[t.toUpperCase()]) || !!STATE_ABBR[t.toLowerCase()]; };
const aliasOf = (c) => CITY_ALIAS[String(c || "").toLowerCase().trim()] || c;
// Regions, time zones and the like name no city: the person's own city is used.
const REGION_RE = /^(?:emea|apac|apj|amer|namer|latam|lat am|latin america|south america|central america|north america|americas|europe|eu|asia|asia pacific|africa|middle east|(?:the )?caribbean|international|any location|anywhere|central(?: region)?|midwest|mid-?atlantic|new england|mountain west|(?:us[- ]?)?(?:west|east) coast|us ?east|us ?west|southeast|southwest|northeast|northwest|pacific northwest|(?:eastern|central|mountain|pacific)(?: standard)? time(?: zone)?|[a-z ]+ time zone)$/i;
const CA_PROVINCE_RE = /^(?:ontario|quebec|québec|british columbia|alberta|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland(?: and labrador)?|prince edward island)$/i;
const COUNTRY_RE = /^(?:us|usa|u\.s\.a?\.?|united states(?: of america)?|uk|united kingdom|gb|great britain|england|india|mexico|canada|germany|france|japan|china|brazil|ireland|spain|australia|singapore|israel|(?:the )?netherlands|asia|europe)$/i;
const MODE = "(?:hybrid|on[- ]?site|in[- ]office|office[- ]based|in[- ]person)";
const sameState = (m, code) => !!m && (m.state === code || m.state === STATE_FULL[code] || STATE_ABBR[String(m.state).toLowerCase()] === code);
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Strip what is not a place from one listed location, before it is split:
 *  the company's name ("IRIS Software Group, Manchester", "Strava Denver"),
 *  HQ / hub / office labels ("Binti HQ - San Francisco, CA", "Hub - Seattle",
 *  "Weave - Headquarters (Lehi, UT)", "San Francisco-HQ", "Toronto GTA"),
 *  work modes ("Onsite Hybrid - Palo Alto (CA)"), "City (ST)" → "City, ST",
 *  and "US California (Redwood City) - Office" → "Redwood City, California".
 *  A remote or home-office location with no plain city returns "". */
function cleanSegment(seg, company = "") {
  let s = String(seg || "").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  if (company) {
    const first = company.split(/\s+/)[0];
    for (const c of [company, first]) if (c && c.length >= 3) s = s.replace(new RegExp(`^${esc(c)}\\b\\s*(?:[-:,]\\s*)?`, "i"), "");
  }
  s = s.replace(/^[a-z]+ only\s*-\s*/i, ""); // "Fins Only-AU-Sydney"
  if (new RegExp(`^(?:${MODE}|office|hq|headquarters|on[- ]?site|onsite)$`, "i").test(s)) return ""; // "In-Office" alone
  s = s.replace(/\s*-\s*(?:US|USA)$/, ""); // "Brighton, CO - US"
  // "Hybrid (San Francisco, CA)": a work mode around the place.
  const modeWrap = s.match(new RegExp(`^${MODE}\\s*\\(([^()]+)\\)$`, "i")); if (modeWrap) s = modeWrap[1];
  s = s.replace(/\b(remote|hybrid)\s*\([^()]*\)/gi, "$1"); // "SF or Remote (US/Canada)"
  if (/^home office\b/i.test(s) || /^(?:remote|wfh|work from home)\s*[,(]/i.test(s) && !/\bor\b/i.test(s)) {
    // "Remote (Houston, TX)", "Remote, Ontario": a remote role; the person's own city answers.
    return "";
  }
  // "<name> HQ - City", "<name> HQ (City, ST)", "<name> - Headquarters (City, ST)", "Satellite Office - Seattle, WA".
  s = s.replace(/^[^(]*?\b(?:hq|headquarters|head office|main office|satellite office)\b\s*(?:-\s+|:\s*|(?=\())/i, "");
  s = s.replace(/^(?:hq|headquarters|head office|main office|office|hub)\s*[-:|,]\s*/i, "");
  s = s.replace(new RegExp(`^(?:${MODE}[\\s,/&]*)+(?:-|:|\\bin\\b)\\s*`, "i"), "");
  // "Any Office (Fremont, CA, Salem, OR, or Pittsburgh, PA)", "One of our hubs (Austin, TX or Denver, CO)": a
  // phrase that is no place, with the places in brackets. Agility Robotics' "Hybrid- Any Office (Fremont, ..."
  // was read as a city called "Any Office (Fremont" and typed into the location box (2026-12-07).
  // A label before the place: "Primary: Bay Area (San Francisco/Peninsula)" (MrBeast on Greenhouse, 2026-12-08).
  s = s.replace(/^(?:primary|secondary|preferred|main|location|locations|based in|base|office location|work location)\s*:\s*/i, "");
  const listed = s.match(/^([^(),]+?)\s*\(([^()]+)\)$/);
  // A known area with its parts in brackets: "Bay Area (San Francisco/Peninsula)" is the Bay Area.
  if (listed && metroOf(aliasOf(listed[1].trim())) && !/\bremote\b/i.test(listed[2])) s = listed[1].trim();
  else if (listed &&/^(any|all|our|one of|multiple|several|various|flexible|select(ed)?|eligible)\b/i.test(listed[1])) s = listed[2];
  // A site's name with its place in brackets: "Robot Ranch (Austin, TX)", "FHSU Main Campus (Hays, Kansas)".
  else if (listed && !/\bremote\b/i.test(listed[1]) && /,\s*([A-Za-z]{2}|[A-Za-z ]{4,20})$/.test(listed[2]) && isState(listed[2].split(",").pop().trim())) s = listed[2];
  // Words about the job, not the place, in brackets: "Houston TX (On-site, full-time)".
  s = s.replace(/\s*\((?=[^()]*\b(on-?site|in-?office|full-?time|part-?time|contract)\b)[^()]*\)/gi, "");
  // "(Hybrid) San Diego, CA", "Hybrid Boston, MA": the work mode before the city.
  s = s.replace(new RegExp(`^\\(?${MODE}\\)?\\s+(?=[A-Z])`, "i"), "");
  // A store number, a street address after the city, a zip code: "Store1611 Baton Rouge LA",
  // "Houston - 7207 North Gessner Drive", "New York, NY 10025".
  s = s.replace(/^store\s?\d+\s+/i, "").replace(/\s+-\s+\d[^;|]*$/, "").replace(/\b([A-Z]{2})\s+\d{5}(?:-\d{4})?\b/g, "$1");
  // "(Brooklyn, NY)" left on its own.
  const whole = s.match(/^\(([^()]+)\)$/); if (whole) s = whole[1];
  // "US California (Redwood City) - Office", "IN Tamil Nadu (Chennai) - Office".
  const wd = s.match(/^(US|USA|IN|UK|GB|CA|MX|DE|FR|BR|AU)\s+([A-Za-z .]+?)\s*\(([^()]+)\)/);
  if (wd && !new RegExp(`^${MODE}$`, "i").test(wd[3])) s = wd[1] === "US" && isState(wd[2]) ? `${wd[3]}, ${wd[2]}` : wd[3];
  // "Palo Alto (CA)", "District of Columbia (DC)".
  s = s.replace(/([A-Za-z.' ]+?)\s*\(([A-Z]{2})\)/g, (m, c, st) => (isState(st) ? `${c.trim()}, ${st}` : m));
  // Office / site words after the city: "San Francisco-HQ", "Toronto GTA", "Elk Grove Village, IL - Data Center", "IN-Mumbai-MSO".
  s = s.replace(/(?:[\s-]+(?:office|offices|hq|headquarters|head office|hub|campus|gta|data center|mso|ww))+$/i, "");
  return s.trim();
}

/** One place from one piece of text: "San Francisco, CA", "CA - San Francisco", "NYC". */
function placeOf(text) {
  // Stray dashes and a country prefix: "-REMOTE, USA-" (Smartsheet) is no city
  // called "USA-"; "USA-Bellevue, WA" is Bellevue.
  let raw = String(text || "").replace(/[–—]/g, "-").replace(/^[\s\-_*•.]+|[\s\-_*•]+$/g, "");
  let country = "";
  // Country-code site names: "US-IL-Chicago-MSO", "US-VA-McLean", "GB-London",
  // "IN-Bangalore-MSO" (India, not Indiana), "CA-Ontario-Toronto" (Canada),
  // "DE-Berlin-Trion Building". A code that is also a state ("TX-Abilene") is
  // the state unless it is a country's too and the city is no US metro's.
  const cc = raw.match(/^([A-Z]{2})-(\S.*)$/);
  if (cc) {
    const parts = cc[2].split("-").map((x) => x.trim()).filter(Boolean);
    const AMBIG = /^(?:CA|IN|DE|ID|IL|AL|AR|CO|GA|LA|MA|MD|ME|MN|MT|NE|PA|SC|TN|VA)$/;
    if (cc[1] === "US" && parts.length >= 2 && isState(parts[0])) raw = `${parts[1]}, ${parts[0]}`;
    else if (cc[1] === "US") raw = parts[0];
    else if (parts.length >= 2 && CA_PROVINCE_RE.test(parts[0])) { raw = parts[1]; country = "CA"; }
    else if (isState(cc[1]) && (sameState(metroOf(aliasOf(parts[0])), cc[1]) || !AMBIG.test(cc[1]))) raw = `${parts[0]}, ${cc[1]}`;
    else { raw = parts[0]; country = cc[1]; }
  }
  raw = raw
    .replace(/^(?:usa|us|u\.s\.a?\.?|united states)\s*[-:]\s*(?=\S)/i, "")
    .replace(/\s*[-,]\s*(?:US|USA|United States)$/i, "")
    .replace(new RegExp(`^\\s*${MODE}\\s*(?:[-:|]|\\bin\\b)\\s*`, "i"), "")
    .replace(new RegExp(`\\s*(?:\\(\\s*${MODE}\\s*\\)|[-|]\\s*${MODE})\\s*$`, "i"), "")
    .replace(/\s*\((?:[^)]*)\)\s*$/, "")
    // A note in brackets inside the place: "New York City (NYC), New York", "Hoboken (HQ), NJ", "Cambridge (US)".
    .replace(/\s*\([^()]*\)(?=\s*,)/g, "")
    // An office named after its city is the city: "San Francisco Office"
    // (TypeSafe AI), "NYC HQ", "Headquarters - Austin", "Seattle Hub, WA".
    .replace(/^(?:hq|headquarters|head office|main office|office|hub)\s*[-:|]\s*(?=\S)/i, "")
    .replace(/[\s-]+(?:office|offices|hq|headquarters|head office|hub|campus|gta)(?=\s*(?:,|$))/i, "")
    .trim();
  // A work mode alone is no place: "In-Office" (Cloudflare) once read as the
  // city "Office" in IN, Indiana.
  if (new RegExp(`^(?:${MODE}|office|hq|headquarters|in[- ]?office|on[- ]?site|onsite)$`, "i").test(raw)) return null;
  if (!raw || /remote|anywhere|distributed|work from home|wfh|global|worldwide|hybrid$/i.test(raw)) return null;
  if (/^(united states( of america)?|usa|us|u\.s\.?|north america|americas)$/i.test(raw)) return null;
  if (/^\d/.test(raw)) return null; // a street address ("181 Fremont Street")
  // "US CA San Mateo".
  const usSt = raw.match(/^(?:US|USA)\s+([A-Z]{2})\s+(.+)$/);
  if (usSt && isState(usSt[1])) raw = `${usSt[2]}, ${usSt[1]}`;
  // "CA - San Francisco": state first.
  const st = raw.match(/^([A-Za-z]{2})\s*-\s*(.+)$/);
  const CA_CITY = /^(?:toronto|vancouver|montr[eé]al|ottawa|calgary|edmonton|waterloo|qu[eé]bec(?: city)?|winnipeg|halifax|victoria|mississauga|kitchener)$/i;
  if (!country && st && st[1].toUpperCase() === "CA" && (CA_PROVINCE_RE.test(st[2].trim()) || CA_CITY.test(st[2].trim()))) { raw = st[2]; country = "CA"; }
  else if (!country && st && isState(st[1]) && !CA_PROVINCE_RE.test(st[2].split("-")[0].trim())) raw = `${st[2]}, ${st[1]}`;
  // "City - qualifier": "Los Angeles - East Side", "Dublin - IE", "Tel Aviv - IL" (Israel), "Chicago - IL".
  const dash = !raw.includes(",") && raw.match(/^(.+?)\s+-\s+(.+)$/);
  if (dash) {
    const [, a, b] = dash;
    if (/^[A-Z]{2,3}$/.test(b)) { if (isState(b) && sameState(metroOf(aliasOf(a)), b)) raw = `${a}, ${b}`; else { raw = a; country = b; } }
    else if (COUNTRY_RE.test(a)) { raw = b; if (!/^(?:us|usa|u\.s\.a?\.?|united states(?: of america)?)$/i.test(a)) country = a; }
    else raw = metroOf(aliasOf(a)) || !metroOf(aliasOf(b)) ? a : b;
  }
  // "Provo UT", "London UK".
  raw = raw.replace(/^(.+?)\s+([A-Z]{2})$/, (m, c, s2) => (isState(s2) ? `${c}, ${s2}` : m)).replace(/\s+(?:uk|usa)$/i, "");
  let parts = raw.split(",").map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return null;
  // "Dublin, Ireland" is abroad, no place for the Location box: it was read as Dublin, California (a Bay Area town)
  // and Telnyx's "United States; …; Dublin, Ireland" got "Dublin, California" (nightly audit 2026-12-22).
  if (parts.slice(1).some((x) => COUNTRY_RE.test(x) && !/^(?:us|usa|u\.s\.a?\.?|united states(?: of america)?)$/i.test(x))) return null;
  // A neighbourhood before its city: "Union Square, New York City".
  if (parts.length >= 2 && !isState(parts[1]) && !COUNTRY_RE.test(parts[1]) && metroOf(aliasOf(parts[1])) && !metroOf(aliasOf(parts[0]))) parts = parts.slice(1);
  // "San Francisco Bay Area", "Greater Boston Area", "Seattle Metro": the metro's main city.
  const areaOf = (c) => { const bare = c.replace(/^greater\s+/i, "").replace(/\s+(bay area|metro(politan)?( area)?|area|region)$/i, "").trim(); const m = bare !== c ? metroOf(bare) || metroOf(c) : null; return m ? m.display.split(",")[0] : bare !== c ? bare : ""; };
  const city = CITY_ALIAS[parts[0].toLowerCase()] || areaOf(parts[0]) || parts[0];
  if (REGION_RE.test(city) || CA_PROVINCE_RE.test(city)) return null;
  let state = parts[1] || "";
  if (/^(united states|usa|us)$/i.test(state) || !isState(state)) state = "";
  if (!state && !country) { const m = metroOf(city); if (m) state = m.state; }
  const abbr = state.length === 2 ? state.toUpperCase() : STATE_ABBR[state.toLowerCase()] || "";
  return { city, state: STATE_FULL[abbr] || state, abbr };
}

/** Every place a posting lists: "San Francisco, Seattle, New York",
 *  "San Francisco, CA • New York, NY", "CA - San Francisco; WA - Seattle",
 *  "US | Illinois | Chicago" (country | state | city, not three places). */
function parsePlaces(locationName, company = "") {
  const out = [];
  // A metro written as its cities: "Raleigh-Durham-Chapel Hill, NC" (PublicInput, 2026-12-08), "Dallas-Fort Worth":
  // the first city, when it is a known metro's and the whole is not (Winston-Salem stays whole).
  const metroFirst = (p) => {
    if (!p || !/-/.test(p.city) || metroOf(p.city)) return p;
    const first = p.city.split(/\s*-\s*/)[0];
    return metroOf(first) ? { ...p, city: first } : p;
  };
  const add = (p0) => { const p = metroFirst(p0); if (p && !out.some((o) => o.city === p.city && o.state === p.state)) out.push(p); };
  for (const top of String(locationName || "").split(/\s*(?:;|•|·)\s*/)) {
    let seg = top.replace(/\s+l\s+/g, " | ");
    const bars = seg.split(/\s*\|\s*/).filter(Boolean);
    if (bars.length >= 2 && (COUNTRY_RE.test(bars[0]) || REGION_RE.test(bars[0]))) {
      const rest = bars.slice(1);
      seg = rest.length >= 2 && isState(rest[rest.length - 2]) ? `${rest[rest.length - 1]}, ${rest[rest.length - 2]}` : rest[rest.length - 1];
    }
    seg = cleanSegment(seg, company);
    if (!seg) continue;
    for (const s2 of seg.split(/\s*(?:\||\bor\b|\band\b|&|\/)\s*/).filter(Boolean)) {
      // A comma list of cities ("San Francisco, Seattle, New York") or "City, ST, City, ST".
      // A street address or suite before the city is no part of the place ("2460 Broadway, New York, NY").
      const raw = cleanSegment(s2, company).split(",").map((x) => x.trim().replace(/^(?:ste|suite|unit|apt)\.?\s+\w+\s+|^#\w+\s+/i, "")).filter(Boolean);
      // ...but only when a city follows it ("New York, NY" is a city, then its state): "240 Buckland St Manchester, CT"
      // keeps its one part.
      const parts = raw.filter((x, i) => !/^\d/.test(x) || !raw[i + 1] || isState(raw[i + 1]) && !(raw[i + 2] && isState(raw[i + 2])));
      const pieces = [];
      for (let k = 0; k < parts.length; k++) {
        if (k + 1 < parts.length && (isState(parts[k + 1]) || COUNTRY_RE.test(parts[k + 1]) && !COUNTRY_RE.test(parts[k]))) { pieces.push(`${parts[k]}, ${parts[k + 1]}`); k++; }
        else if (k + 1 < parts.length && !metroOf(aliasOf(parts[k])) && metroOf(aliasOf(parts[k + 1])) && !isState(parts[k]) && parts.length === 2) { pieces.push(`${parts[k]}, ${parts[k + 1]}`); k++; }
        else pieces.push(parts[k]);
      }
      for (const piece of pieces) add(placeOf(piece));
    }
  }
  // "Lytle/San Antonio, TX": a city listed beside one in the same state shares it.
  return out;
}

/** The place to apply from: of the places a posting lists, the one in the
 *  person's own metro when it is there, else the first US one (a US applicant
 *  gives Boston for "London; Boston; New York City"), else the first. */
function parsePlace(locationName, prefer = "", company = "") {
  const all = parsePlaces(locationName, company);
  if (!all.length) return null;
  const want = prefer ? metroOf(placeOf(prefer)?.city || prefer) : null;
  const wantState = prefer ? (placeOf(prefer)?.abbr || want?.state || "") : "";
  const stateOf = (p) => p.abbr || STATE_ABBR[String(p.city).toLowerCase()] || "";
  return (want && all.find((p) => metroOf(p.city) === want)) || (wantState && all.find((p) => stateOf(p) === wantState || STATE_ABBR[String(wantState).toLowerCase()] === stateOf(p))) || all.find((p) => stateOf(p)) || all[0];
}

/** Value + match string for Ashby's location autocomplete. Suggestions read
 *  "San Francisco, California, United States". Kept as before: the job's
 *  posted city when it is a real place, the applicant's own city otherwise
 *  (remote roles, or no location on the posting), unless the profile sets
 *  locationStrategy "profile". */
/** "$114.5K – $148K", "$120,000 - $150,000", "$150k+": { lo, hi } in dollars, or null. */
function salaryRangeIn(text) {
  const t = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const num = (s, k) => { const n = Number(String(s).replace(/,/g, "")); return k ? n * 1000 : n; };
  const m = t.match(/\$\s?(\d{2,3}(?:,\d{3})?(?:\.\d)?)\s?([kK])?\s?(?:–|-|—|to)\s?\$?\s?(\d{2,3}(?:,\d{3})?(?:\.\d)?)\s?([kK])?/);
  if (!m) return null;
  const lo = num(m[1], m[2] || (m[4] && Number(m[1]) < 1000)); const hi = num(m[3], m[4] || (m[2] && Number(m[3]) < 1000));
  return lo >= 20000 && hi >= lo && hi < 2000000 ? { lo, hi } : null;
}

const REMOTE_LOCATION_DEFAULT = "San Francisco, CA";
/** An availability that is a span of time: "2 weeks", "1 month", "10 days". */
const AVAIL_SPAN = /\b\d+(?:\.\d+)?\s*(?:weeks?|wks?|months?|days?)\b/i;
/** A location box asking which state, province or region the person lives in
 *  (Crusoe on Ashby, 2026-11-13): their own state, as the list writes it
 *  ("California, United States"); null for any other location box. */
function stateFill(path, label, description, profile) {
  const lq = `${label || ""} ${description || ""}`;
  if (!/\b(state|province|region)\b/i.test(lq) || /\bcity\b/i.test(lq)) return null;
  const own = parsePlace([profile.city, profile.region].filter(Boolean).join(", "));
  if (!own?.state) return null;
  return { path, kind: "location", label, value: own.state, match: `${own.state}, ${profile.country || "United States"}`, alternates: [own.abbr].filter(Boolean), source: "profile" };
}

/** The job's city for the Location box. A foreign city beside a U.S. remote option is not the job's city for this
 *  applicant: the remote one is, so null (Ensono "Gdansk, Poland; Remote - United States; United Kingdom" typed
 *  "Gdansk", nightly audit 2026-12-10). */
function jobPlaceOf(jobLocationName, prefer = "", company = "") {
  let p = parsePlace(jobLocationName, prefer, company);
  // Only a state ("Utah | Hybrid", "NY office"): its main city, the one on the resume. The state typed as a city made
  // Greenhouse's list pick "Utaha, Uttar Pradesh, India" (BambooHR, twice) and "Nyala, Janub Darfor, Sudan" (Flatiron
  // Health, nightly audit 2026-12-19).
  if (p && !p.state && !p.abbr && isState(p.city)) {
    const { chooseResumeLocation } = require("../resumeLocation.cjs");
    const c = chooseResumeLocation({ locationName: String(jobLocationName || "") });
    p = /default|description/.test(c.reason) ? null : placeOf(`${c.city}, ${c.state}`);
  }
  // Only a country ("Canada", the job open there and in Toronto): no city for a person. Cohere's Location box got
  // "Canada" and Ashby refused the form as missing it, five times (nightly audit 2026-12-20). The resume's header
  // gives the person's own city for such a posting, and so does the box.
  if (p && !p.state && !p.abbr && COUNTRY_RE.test(p.city)) return null;
  const usRemote = /\bremote\b[^;|]*\b(us|u\.s\.?|usa|united states)\b|\b(us|u\.s\.?|usa|united states)\b[^;|]*\bremote\b/i.test(String(jobLocationName || ""));
  return p && !p.state && !p.abbr && usRemote ? null : p;
}

function locationFill(path, jobLocationName, profile, company = "") {
  const own = parsePlace([profile.city, profile.region].filter(Boolean).join(", "));
  // Remote postings (or no city on the posting): the person's chosen city for
  // remote roles, users/{uid}.remoteLocation, default San Francisco, CA.
  const remote = parsePlace(profile.remoteLocation || REMOTE_LOCATION_DEFAULT);
  // users/{uid}.locationStrategy = "profile" switches the widget to the
  // applicant's own city on every form (the engine's text answers already are).
  const prefer = profile.city || profile.remoteLocation || REMOTE_LOCATION_DEFAULT;
  const jobPlace = jobPlaceOf(jobLocationName, prefer, company);
  const place = profile.locationStrategy === "profile" ? (own || jobPlace || remote) : (jobPlace || remote || own);
  if (!place) return null;
  // Queries to try when the typeahead finds nothing for the bare city
  // (Virta's widget had "No results" for "Hayward"): city + state code, city +
  // state, the metro's main city, then the state alone. First hit wins.
  const metro = metroOf(place.city);
  const alternates = [...new Set([
    place.abbr ? `${place.city}, ${place.abbr}` : "",
    place.state ? `${place.city}, ${place.state}` : "",
    metro?.display || "",
    place.state || "",
    // Last: the country, for boards whose Location box lists only countries
    // (Docker, DualEntry: "San Francisco" finds nothing, "United States" does).
    profile.country || "United States",
  ].filter((s) => s && s !== place.city))];
  return { path, kind: "location", label: "Location", value: place.city, match: place.state ? `${place.city}, ${place.state}` : place.city, alternates, source: "rule" };
}

// ── Profile for this job ────────────────────────────────────────────────────

/** The engine's profile: the saved user doc, resume-derived facts, and the
 *  defaults the Ashby flow has always used for low-stakes answers. Compliance
 *  fields (work authorization, sponsorship, export control) get NO defaults:
 *  when the profile is silent the question parks for the person. */
/** yyyy-mm-dd for `now` in the applicant's time zone (UTC midnight would
 *  skip a Monday for a Sunday-evening application on the US west coast). */
function localDayISO(now, timeZone) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch (_) {
    return now.toISOString().slice(0, 10);
  }
}

function buildProfileForJob(user, resume, job, { appliedBefore = null, now = new Date() } = {}) {
  const roles = resume.roles || resume.experience || [];
  const years = candidateYearsOf({ roles }, now);
  const yearsNoInterns = candidateYearsOf({ roles: roles.filter((r) => !/\b(intern|internship|co-?op|teaching assistant|research assistant)\b/i.test(r.title || r.role || "")) }, now);
  const p = {
    ...user,
    fullName: user.fullName || `${user.firstName || ""} ${user.lastName || ""}`.trim(),
    resumePath: "RESUME",
    currentCompany: user.currentCompany || roles[0]?.company || roles[0]?.employer || "",
    currentTitle: user.currentTitle || roles[0]?.title || roles[0]?.role || "",
    university: user.university || (resume.education || [])[0]?.institution || "",
    yearsOfExperience: Number.isFinite(Number(user.yearsOfExperience)) ? Number(user.yearsOfExperience) : (years > 0 ? years : undefined),
    yearsOfExperienceNoInterns: yearsNoInterns > 0 ? yearsNoInterns : undefined,
    resumeText: buildProfileText(resume).toLowerCase(),
    // The resume's skills as written (programming-language questions read them).
    skills: Array.isArray(user.skills) && user.skills.length ? user.skills : [...(resume.skills || []), ...(resume.skillGroups || []).flatMap((g) => g.skills || [])],
    // Per-role text so "If yes, where?" can name the employers that show the experience.
    // Dates too: "Are you currently employed?" reads the present role, and
    // without endDate it answered No while the person works at Runn (The
    // Hartford, SHI, 2026-12).
    roles: roles.map((r) => ({ title: r.title || r.role || "", company: r.company || r.employer || "", description: r.description || "", startDate: r.startDate || r.start || "", endDate: r.endDate || r.end || "", location: r.location || "", ...(r.current === true ? { current: true } : {}) })),
    // For degree, license and "have you worked here" gates.
    education: Array.isArray(resume.education) ? resume.education : [],
    certifications: Array.isArray(resume.certifications) ? resume.certifications : [],
    companyName: job.companyName || "",
    // Answers learned from pages are not used (one source of truth, 2026-11-09: one per wording of a question,
    // they piled up as duplicates and one put "5109356846+1" in every phone box). Set empty here so whatever
    // users/{uid}.savedAnswers still holds never reaches the engine.
    savedAnswers: {},
    // Remote/hybrid history from the resume's role locations when the person
    // has not said; "Yes, fully remote" / "Yes, hybrid" style answers map by prefix.
    // No job marked Remote or Hybrid: No (the owner, 2026-12-14; the AI wrote "hybrid at CVS Health" from nothing).
    remoteExperience: user.remoteExperience ?? (roles.some((r) => /\bremote\b/i.test(r.location || "")) ? "Yes, fully remote" : roles.some((r) => /\bhybrid\b/i.test(r.location || "")) ? "Yes, hybrid" : "No"),
    // The posting's own pay range ("$114.5K – $148K"), for number-only salary boxes.
    jobSalaryRange: salaryRangeIn(`${job.compensationTierSummary || ""} ${stripHtml(job.descriptionHtml || "")}`),
    jobLocationName: job.locationName || "",
    // The city this application gives as the person's: the Location box and the tailored resume's header both take
    // the job's own city (locationFill below, resumeLocation.cjs). A question that offers "already based in <that
    // city>" is answered in agreement with them (answer-engine.mjs willingToRelocate). Empty when the person's own
    // city is used everywhere (locationStrategy "profile") or the posting names no city.
    presentedCity: user.locationStrategy === "profile" ? "" : (jobPlaceOf(job.locationName || "", user.city || user.remoteLocation || REMOTE_LOCATION_DEFAULT, job.companyName || "")?.city || ""),
    country: user.country || "United States",
    heardAboutUs: FIXED_ANSWERS.heardAboutUs,
    salaryExpectation: user.salaryExpectation || "Open to discussion",
    availability: user.availability || "Immediately",
    // Start dates default to the next Monday after the application date, so
    // the notice-period text must agree with that: "1 week" unless the person
    // set one.
    // Available immediately with no notice period saved: "None", not "1 week"
    // (ResMed and State Street were held at Review for the clash, 2026-11-12).
    // A start "in 2 weeks" (Profile > Availability / start date) is the notice period too, and moves start dates
    // (2026-12-07: "2 weeks" gave "1 week" here, and start dates ignored it).
    noticePeriod: user.noticePeriod || (/immediate|asap|right away|now\b/i.test(user.availability || "Immediately") ? "None, available immediately"
      : AVAIL_SPAN.test(user.availability || "") ? String(user.availability).trim() : "1 week"),
    noticePeriodExplicit: !!user.noticePeriod || AVAIL_SPAN.test(user.availability || ""),
    // Non-compete / non-solicitation questions: No unless the person saved
    // otherwise (profile.employmentAgreements), so the form is never left half done.
    employmentAgreements: user.employmentAgreements || "No",
    todayISO: localDayISO(now, user.timezone || "America/Los_Angeles"),
    appliedToCompanyBefore: appliedBefore,
  };
  if (!p.metroArea) {
    const m = metroOf(p.city);
    if (m) p.metroArea = m.display.split(",")[0];
  }
  p.metroAreas = [...new Set([...(user.metroAreas || []), ...metroTerms(p.city)])];
  // Every city of the person's metro, for "within commuting distance of Palo Alto" (not for "do you live in Palo Alto").
  // The Profile's own metro list counts too ("San Jose, California" beside San Francisco: Mountain View is within reach).
  p.metroCities = [...new Set([p.city, ...(user.metroAreas || [])].flatMap((c) => (metroOf(String(c || "").split(",")[0].trim()) || {}).cities || []))];
  // Every city of the person's metro ("sunnyvale" for San Francisco): an
  // office list without their own city picks one in the same metro.
  p.metroCities = metroOf(p.city)?.cities || [];
  // The cities of the metro the application gives as the person's (the job's own, presentedCity): "Do you currently live
  // within a commutable distance to Waltham, MA?" went out No with Location Boston (Next Insurance, nightly audit
  // 2026-12-17).
  p.presentedMetroCities = p.presentedCity ? (metroOf(String(p.presentedCity).split(",")[0].trim())?.cities || []) : [];
  // The visa status, from the Profile page's Yes/No answers when the account
  // has no structured one (only the admin's was set by hand; Riti, 2026-11-13).
  if (!user.visaStatus && (user.onStudentVisa || user.currentlyH1B)) {
    p.visaStatus = { student: /^yes/i.test(user.onStudentVisa || ""), sponsored: /^yes/i.test(user.currentlyH1B || "") };
  }
  // Which OPT the person is on now (Profile: "Initial OPT" / "STEM OPT"), so
  // a list that offers both picks the right one.
  if (p.visaStatus?.student && user.optStage) p.visaStatus = { ...p.visaStatus, stemOpt: /stem/i.test(user.optStage) };
  return p;
}

// ── Fills ───────────────────────────────────────────────────────────────────

/** Turn mapped answers into fill instructions keyed by Ashby path. */
function fillsFrom(questions, mapped, fieldKind, { survey = false, smsConsent = "" } = {}) {
  const fills = [];
  mapped.answers.forEach((a, i) => {
    const q = questions[i];
    // Already on the page (mapForm's given): never filled again.
    if (!q || !a.answers.length || a.given) return;
    const kind = fieldKind(q.fields[0]);
    const labelOf = (v) => (q.fields[0].values || []).find((o) => String(o.value) === String(v))?.label ?? v;
    const base = { path: q.path, label: q.label, source: a.source, note: a.note, survey };
    // Ashby's Phone field can carry its own SMS-consent radios; the content
    // script needs the person's answer for them alongside the number.
    if (q.ashbyType === "Phone") base.smsConsent = /^n/i.test(String(smsConsent || "")) ? "No" : "Yes";
    if (a.answers[0].isFile) { fills.push({ ...base, kind: "file", file: "resume" }); return; }
    if (kind === "multiselect") { fills.push({ ...base, kind: "multiselect", values: a.answers.map((x) => labelOf(x.value)) }); return; }
    if (kind === "select" || kind === "boolean") { fills.push({ ...base, kind, value: labelOf(a.answers[0].value) }); return; }
    let value = String(a.answers[0].value);
    // A Number box takes digits only: a phone goes in as 4155550100.
    if (kind === "number" && /[^\d.-]/.test(value)) {
      const phone = /phone|mobile|cell/i.test(q.label || "");
      value = value.replace(phone ? /\D/g : /[^\d.-]/g, "");
      if (phone && /^1\d{10}$/.test(value)) value = value.slice(1);
    }
    fills.push({ ...base, kind: kind === "unknown" ? "text" : kind, value });
  });
  return fills;
}

// ── Main ────────────────────────────────────────────────────────────────────

/**
 * deps = { db, aiClient, model, fetch? }.
 * opts = { domFields? } fields scraped by the content script (fallback schema).
 */
async function prepareAshbyApplication(uid, org, jobPostingId, deps, opts = {}) {
  const { db, aiClient, model } = deps;
  const fetchFn = deps.fetch || DEFAULT_FETCH;
  const { mapForm, aiTrapIn, fieldKind, verifyFourTimes, sanitizeText, sanitizeBlock, STYLE_PROMPT, readability } = await engine();

  // 1. Schema (public GraphQL), with the DOM scrape as a fallback.
  let job;
  try {
    job = await fetchAshbyPosting(org, jobPostingId, fetchFn);
  } catch (e) {
    if (!opts.domFields?.length) throw e;
    job = { title: opts.jobTitle || "", locationName: opts.jobLocationName || "", workplaceType: "", descriptionHtml: "", companyName: opts.companyName || org, sections: [], surveySections: [] };
  }
  let sections = job.sections;
  if (!sections.some((s) => (s.fieldEntries || []).length) && opts.domFields?.length) sections = domFieldsToSections(opts.domFields);
  let schemaSource = sections === job.sections ? "graphql" : "dom";
  // Questions that appeared on the page after an answer (opts.revealed, their ids), 2026-12-27: Ocrolus's sponsorship
  // "Yes" opens "Current visa type", and F-1 OPT then "Visa expiration date", "Extension available" and more. Ashby's
  // public schema does not list them, so they come from the page's scan, and only they are answered (no resume, cover
  // letter or survey again), optional ones included: a follow-up of an answer is part of that answer.
  const revealed = new Set(Array.isArray(opts.revealed) ? opts.revealed.map(String) : []);
  if (revealed.size) {
    const known = new Map(sections.flatMap((x) => x.fieldEntries || []).map((e) => [e.field?.path, e]));
    const fromDom = (opts.domFields || []).filter((d) => d && revealed.has(String(d.id)));
    const entries = fromDom.map((d) => known.get(d.id) || domFieldsToSections([d])[0].fieldEntries[0]);
    sections = [{ fieldEntries: entries }];
    job.surveySections = [];
    schemaSource = "revealed";
  }

  // 2. Profile + resume + whether this company was applied to before.
  const [userSnap, resumeSnap] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("users").doc(uid).collection("resume").doc("profile").get(),
  ]);
  const user = withDerivedStatus(userSnap.exists ? userSnap.data() : {});
  const resume = applicationResume(user, resumeSnap.exists ? resumeSnap.data() : {});
  let appliedBefore = null;
  try {
    const apps = await db.collection("users").doc(uid).collection("applications").where("companyName", "==", job.companyName).limit(20).get();
    // Submitted applications only: this form's own record (made when it
    // started) and forms never sent do not count (2026-11-10).
    appliedBefore = apps.docs.some((d) => d.data()?.status === "submitted");
  } catch (_) { /* unknown -> the question parks */ }
  const profile = buildProfileForJob(user, resume, job, { appliedBefore });

  // 3. Questions. System fields are filled directly; the engine gets the rest.
  const all = ashbyToQuestions(sections);
  // Still unnamed (its label is its id): the label the page shows, from the content script's scan.
  const domLabel = new Map((opts.domFields || []).filter((d) => d && d.id && d.label).map((d) => [d.id, String(d.label).trim()]));
  for (const q of all) if (q.label === q.path && domLabel.get(q.path)) q.label = domLabel.get(q.path);
  // Needs sponsorship and the posting or a required question of its form
  // rules that out (US citizenship, a clearance, no sponsorship): auto-apply
  // stops here, before any AI; a manual Autofill still fills (as Greenhouse).
  const { eligibilityOf, formEligibility, blockedReason, standingOf } = require("../eligibility.cjs");
  const notEligible = blockedReason([...eligibilityOf(`${job.title || ""}. ${job.descriptionHtml || ""}`).flags, ...formEligibility(all)], standingOf(user));
  if (notEligible && opts.auto) return { notEligible, ready: false, reasons: [notEligible], review: [], fills: [], answered: 0, total: all.length, parked: [], jobTitle: job.title || "", companyName: job.companyName || "" };
  const SYSTEM = new Set(["_systemfield_name", "_systemfield_email", "_systemfield_resume", "_systemfield_location"]);
  const questions = all.filter((q) => !SYSTEM.has(q.path) && q.ashbyType !== "Location");
  const fills = [];
  for (const q of all) {
    // Ashby's name box is the full name, unless the form labels it First Name (Neara, with its own Last Name box, got
    // the full name there, 2026-12-13): then the Profile's first name as saved, nothing else (the owner, 2026-12-14).
    if (q.path === "_systemfield_name") fills.push({ path: q.path, kind: "text", label: q.label, value: /^\s*(legal\s+)?(first|given)\s+name\b/i.test(q.label || "") ? (profile.firstName || profile.fullName) : profile.fullName, source: "profile" });
    if (q.path === "_systemfield_email") fills.push({ path: q.path, kind: "text", label: q.label, value: user.email || "", source: "profile" });
    if (q.path === "_systemfield_resume") fills.push({ path: q.path, kind: "file", label: q.label, file: "resume", source: "profile" });
    if (q.path === "_systemfield_location" || q.ashbyType === "Location") {
      // "Location — Country you're currently residing in" (ElevenLabs,
      // Docker): a country list, not a city search. The person's country.
      if (/\bcountry\b/i.test(`${q.label} ${q.description || ""}`) && !/\bcity\b/i.test(`${q.label} ${q.description || ""}`)) {
        fills.push({ path: q.path, kind: "select", label: q.label, value: profile.country || "United States", source: "profile" });
        continue;
      }
      // "Which state, province, or region do you currently live in?" (Crusoe,
      // 2026-11-13): a list of states, where the person lives. The city search
      // found "San Francisco, California, United States" and Ashby refused it
      // as missing. The person's own state, picked as "California, United States".
      const lq = `${q.label} ${q.description || ""}`;
      const own = parsePlace([profile.city, profile.region].filter(Boolean).join(", "));
      if (/\b(state|province|region)\b/i.test(lq) && !/\bcity\b/i.test(lq) && own?.state) {
        fills.push({ path: q.path, kind: "location", label: q.label, value: own.state, match: `${own.state}, ${profile.country || "United States"}`, alternates: [own.abbr].filter(Boolean), source: "profile" });
        continue;
      }
      // Where the person lives (not where the job is): their own city.
      const livesQ = /\b(live|living|reside|residing|residence|currently (located|based))\b/i.test(lq);
      const f = locationFill(q.path, job.locationName, livesQ ? { ...profile, locationStrategy: "profile" } : profile, job.companyName || "");
      if (f) fills.push({ ...f, label: q.label });
    }
  }

  // 4. AI free text (two-pass so the engine stays sync). Optional boxes too:
  //    an empty "anything else you want to share" reads as low effort.
  job.jdText = await storedJobText(deps.sharedJobs, jobPostingId, /ashby/i); // the job without company text, when the job is held
  const ctx = aiContext(profile, resume, job);
  const firstPass = mapForm(questions, profile, null);
  const needAi = firstPass.answers.map((a, i) => ({ a, q: questions[i] })).filter(({ a }) => a.answers.length === 0 && /free-text/i.test(a.note));
  const wantsCover = !revealed.size && all.some((q) => /cover letter/i.test(q.label) && (q.ashbyType === "File" || q.ashbyType === "LongText"));
  const aiDeps = { aiClient, model, sanitizeText, sanitizeBlock, STYLE_PROMPT, aiTrapIn, readability };
  let coverText = "";
  if (wantsCover && aiClient) {
    const coverMustInclude = coverLetterWords([...all.map((q) => `${q.label} ${q.description || ""}`), ctx.jobDescription]);
    try { coverText = await coverLetter({ ...ctx, coverMustInclude }, aiDeps); } catch (_) { coverText = ""; }
  }
  const cache = new Map();
  const aiNotes = new Map();
  if (aiClient) {
    await pool(needAi, 4, async ({ q }) => {
      try {
        if (/cover letter/i.test(q.label) && coverText) { cache.set(q.label, coverText); return; }
        const r = await answerFreeText({ ...q, ...leadInFor(q.label, questions) }, ctx, aiDeps);
        if (r.answer) cache.set(q.label, r.answer); else aiNotes.set(q.label, r.reason || "AI declined");
      } catch (e) { aiNotes.set(q.label, `AI call failed: ${String(e?.message || e).slice(0, 80)}`); }
    });
  } else {
    for (const { q } of needAi) aiNotes.set(q.label, "no AI available");
  }

  // 5. Map + verify.
  const mapped = mapForm(questions, profile, { get: (label) => cache.get(label) });
  const verdict = verifyFourTimes(mapped, questions, profile);
  fills.push(...fillsFrom(questions, mapped, fieldKind, { smsConsent: "Yes" }));

  // 5b. Cover letter File fields get the rendered PDF.
  let coverB64 = null;
  const coverFileQ = all.find((q) => q.ashbyType === "File" && /cover letter/i.test(q.label));
  if (coverFileQ && coverText) {
    try {
      const pdf = await renderCoverLetterPdf(coverText, { name: profile.fullName, contact: contactLine(profile), companyName: job.companyName, jobTitle: job.title });
      coverB64 = pdf.toString("base64");
      fills.push({ path: coverFileQ.path, kind: "file", label: coverFileQ.label, file: "cover", source: "ai" });
    } catch (_) { /* leave for the person */ }
  }

  // 5c. Voluntary survey (EEOC + custom): never blocks readiness.
  const surveyQs = ashbyToQuestions(job.surveySections);
  if (surveyQs.length) {
    const sm = mapForm(surveyQs, profile, null);
    fills.push(...fillsFrom(surveyQs, sm, fieldKind, { survey: true }));
  }

  // 6. Resume bytes.
  let resumeB64 = null;
  const resumeUrl = user.resumeUrl || resume.resumeUrl;
  if (resumeUrl && !revealed.size) {
    try { resumeB64 = (await savedResumeB64(resumeUrl, fetchFn)) || null; } catch (_) { /* content script reports it */ }
  }

  // 5d. Required choice questions no rule maps ("How would you rate your SQL?",
  //     "Open to 50% travel?"): Claude picks the true option from the profile
  //     and resume. Private facts the profile lacks (a salary number,
  //     publications) are not choices and stay for the person.
  const aiPicked = new Set();
  if (aiClient) {
    // Plus a revealed follow-up no rule answers, optional or not ("Extension available", "First visa or extension").
    const revealedOpen = revealed.size ? mapped.answers.map((r, i) => ({ r: { ...r, label: questions[i].label }, q: questions[i] }))
      .filter(({ r, q }) => revealed.has(q.path) && !r.answers.length && !mapped.review.includes(mapped.answers[questions.indexOf(q)])) : [];
    const choiceParked = [...mapped.review.map((r) => ({ r, q: questions[mapped.answers.indexOf(r)] })), ...revealedOpen]
      .filter(({ r, q }) => q && !/^(only you can answer|ai-use disclosure)/i.test(r.note || "") && ["select", "multiselect", "boolean"].includes(fieldKind(q.fields[0])) && (q.fields[0].values || []).length);
    await pool(choiceParked, 4, async ({ r, q }) => {
      try {
        const opts = q.fields[0].values;
        const kind = fieldKind(q.fields[0]);
        const p = await pickOption({ ...q, formSoFar: formSoFar(questions, mapped.answers, q.label), known: knownFrom(r.note), fields: [{ ...q.fields[0], type: kind === "multiselect" ? "multi" : "single" }] }, ctx, profile, aiDeps);
        if (!p.values.length) { aiNotes.set(r.label, p.reason); return; }
        const value = kind === "multiselect" ? undefined : p.values[0];
        // Boolean Yes/No boxes take "Yes"/"No"; selects take the option's label.
        fills.push({ path: q.path, label: q.label, source: "ai", note: `AI pick: ${p.why || ""}`.trim(), kind, ...(kind === "multiselect" ? { values: p.values } : { value: kind === "boolean" ? (/^y/i.test(value) ? "Yes" : /^n/i.test(value) ? "No" : value) : (opts.find((o) => o.label === value)?.label ?? value) }) });
        aiPicked.add(r.label);
      } catch (e) { aiNotes.set(r.label, `AI pick failed: ${String(e?.message || e).slice(0, 80)}`); }
    });
  }

  // 5e. Required number / short-text boxes no rule knows ("What percentage of
  //     time do you enjoy coding?"): the AI answers in the box's own format.
  if (aiClient) {
    const openParked = mapped.review.map((r) => ({ r, q: questions[mapped.answers.indexOf(r)] }))
      // Also a required box the first pass left empty (an AI call that failed or
      // declined): one more try, as Greenhouse's step 5a does.
      .filter(({ r, q }) => q && !aiPicked.has(r.label) && !fills.some((f) => f.path === q.path) && ["number", "text", "longtext"].includes(fieldKind(q.fields[0]))
        && (/unrecognized field/i.test(r.note || "") || (q.required && /free-text|AI (failed|call failed|gave no|could not|answer was empty)|no AI available/i.test(`${r.note || ""} ${aiNotes.get(r.label) || ""}`))));
    await pool(openParked, 4, async ({ r, q }) => {
      try {
        const num = fieldKind(q.fields[0]) === "number";
        const a = await answerFreeText({ ...q, ashbyType: num ? "Number" : q.ashbyType, description: [q.description, num ? "Reply with a single number only, no words." : ""].filter(Boolean).join(" ") }, ctx, aiDeps);
        const value = num ? String(a.answer || "").match(/-?\d+(\.\d+)?/)?.[0] : a.answer;
        if (!value) { aiNotes.set(r.label, a.reason || "AI gave no answer"); return; }
        fills.push({ path: q.path, label: q.label, source: "ai", note: "AI answer", kind: num ? "number" : "text", value });
        aiPicked.add(r.label);
      } catch (e) { aiNotes.set(r.label, `AI failed: ${String(e?.message || e).slice(0, 80)}`); }
    });
  }

  // 5f. Education History (a repeatable School / Degree / Field / dates
  //     block): the latest school only. Ashby needs one, and a second entry
  //     it judged "Invalid value in entry #2" (Applied Intuition, 2026-11-02).
  const eduQ = revealed.size ? null : all.find((q) => q.path === "_systemfield_education_history" || /^education ?history$/i.test(q.ashbyType || ""));
  const schools = (resume.education || []).filter((e) => e.institution || e.school).slice(0, 1);
  if (eduQ && schools.length) {
    const MON = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const when = (v) => {
      const t = String(v || "").trim();
      if (!t || /present|current|now/i.test(t)) return null;
      const y = t.match(/(19|20)\d{2}/)?.[0];
      const iso = t.match(/^(\d{4})-(\d{1,2})/);
      const word = t.match(/([A-Za-z]{3,})\.?\s+\d{4}/);
      const m = iso ? Number(iso[2]) : word ? MON.findIndex((x) => x.startsWith(word[1].toLowerCase().slice(0, 3))) + 1 : 0;
      return y ? { year: y, month: m > 0 ? m : null } : null;
    };
    const entries = schools.map((e) => {
      const degree = String(e.degree || "").trim();
      const field = String(e.field || e.major || degree.split(/,\s*| in /i)[1] || "").trim();
      return {
    notEligible: notEligible || null, school: e.institution || e.school, degree: degree.split(/,\s*| in /i)[0].trim(), field, start: when(e.startDate), end: when(e.endDate), current: /present|current|now/i.test(String(e.endDate || "")) };
    });
    for (let i = fills.length - 1; i >= 0; i--) if (fills[i].path === eduQ.path) fills.splice(i, 1);
    fills.push({ path: eduQ.path, label: eduQ.label, kind: "education", entries, source: "resume" });
  }

  // What still needs the person: required questions with no answer, plus the
  // cover letter when it was asked for and could not be produced. A question
  // that has a fill after all (the generated cover letter) is not open.
  const filledPaths = new Set(fills.map((f) => f.path));
  const review = mapped.review.filter((r) => !aiPicked.has(r.label) && !filledPaths.has(questions[mapped.answers.indexOf(r)]?.path)).map((r) => ({ label: r.label, note: aiNotes.get(r.label) || r.note, path: questions[mapped.answers.indexOf(r)]?.path }));
  if (coverFileQ?.required && !coverB64) review.push({ label: coverFileQ.label, note: "cover letter not generated", path: coverFileQ.path });

  return {
    jobTitle: job.title,
    companyName: job.companyName,
    locationName: job.locationName,
    workplaceType: job.workplaceType,
    schemaSource,
    // A completeness failure the AI picks cleared is not a failure.
    ready: review.length === 0 && (verdict.ok || verdict.failures.every((f) => /completeness/i.test(String(f)))),
    reasons: verdict.failures,
    review,
    fills,
    resumeB64,
    // The saved resume is the PDF even when its name is the LaTeX source's
    // ("Akash_Ramasani.tex", which Ashby refused, 2026-11-10).
    resumeName: String(user.resumeFileName || resume.fileName || "resume.pdf").replace(/\.(tex|latex|txt)$/i, ".pdf"),
    coverB64,
    coverName: "cover-letter.pdf",
    coverText,
    answered: mapped.answers.filter((a) => a.answers.length).length,
    total: questions.length,
    // For the function log: what parked and why (labels only, no answers).
    parked: review.map((r) => `${r.label.slice(0, 60)} -> ${r.note}`),
  };
}

module.exports = {
  stateFill,
  REMOTE_LOCATION_DEFAULT,
  prepareAshbyApplication,
  // exported for tests
  answerFreeText, ashbyToQuestions, domFieldsToSections, buildProfileForJob, locationFill, parsePlace, jobPlaceOf, metroTerms, fillsFrom, fetchAshbyPosting, postedPlace, aiContext,
};
