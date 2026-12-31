/**
 * jobPlace.cjs — where a job is, read once when it comes in and stored on the job as `place`. The feed filter, the
 * nightly re-check, the auto-apply queue and the tailored resume's city all read this one answer, so they cannot
 * disagree ("IN - Jaipur" was India to the resume and Indiana to the feed, 2026-12-10).
 *
 * In order:
 *   1. The board's own country codes (Workday, Oracle, Ashby addresses, Lever, Workable, SmartRecruiters…).
 *   2. The location text: a US city or state (Census), US wording ("Remote - US"), or only places abroad.
 *   3. When the location names no US place and no US wording ("Remote", "Hybrid", nothing): the description
 *      ("must be based in Canada", "right to work in the UK", "LATAM-based", pay only in CAD/EUR/GBP).
 *
 * place = { v, inUS, why, remote, countries, city, state, zip, display, cityWhy, abroad? }
 *   why: board-us | us-place | us-wording | remote-or-unnamed | abroad-board | abroad-location | abroad-description | not-us-text
 */
const { chooseResumeLocation } = require("./resumeLocation.cjs");
const { abroadFromDescription } = require("./eligibility.cjs");

const PLACE_V = 1;

// Country names and codes as boards send them → ISO alpha-2 ("US" or anything else).
const US_COUNTRY = /^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i;
function normCountry(c) {
  const t = String(c == null ? "" : typeof c === "object" ? c.alpha2Code || c.code || c.name || c.id || "" : c).trim();
  if (!t) return null;
  if (US_COUNTRY.test(t)) return "US";
  return t.length === 2 ? t.toUpperCase() : t.toUpperCase().slice(0, 40);
}

/** The countries a posting's own data gives (board fields, not its location text); [] when it gives none. */
function countriesOf(rawJob, source) {
  const out = new Set();
  const add = (c) => { const n = normCountry(c); if (n) out.add(n); };
  const src = String(source || "");
  try {
    if (src === "workday") {
      const d = rawJob?.detail || {};
      add(d.country?.alpha2Code); add(d.jobRequisitionLocation?.country?.alpha2Code);
    } else if (src === "oracle") {
      const d = rawJob?.detail || {}, l = rawJob?.list || {};
      add(d.PrimaryLocationCountry || l.PrimaryLocationCountry);
      for (const x of d.secondaryLocations || l.secondaryLocations || []) add(x?.CountryCode || x?.Country);
    } else if (src.includes("ashby")) {
      add(rawJob?.address?.postalAddress?.addressCountry);
      for (const x of rawJob?.secondaryLocations || []) add(x?.address?.postalAddress?.addressCountry);
    } else if (src === "lever") {
      add(rawJob?.country);
    } else if (src === "workable") {
      for (const l of rawJob?.locations || (rawJob?.location ? [rawJob.location] : [])) add(l?.countryCode || l?.country);
    } else if (src === "smartrecruiters") {
      add(rawJob?.location?.country);
    }
  } catch { /* a posting without these fields */ }
  return [...out];
}

// The codes of the countries whose name is also a US state or town, for boards that give a code (Workday, Lever).
const NAMESAKE_CODES = { GE: "GEORGIA", MT: "MALTA", SM: "SAN MARINO" };
/** A piece of location text as a country name: no "Remote", no brackets or dashes, in capitals. */
const bareName = (t) => String(t || "").replace(/\b(remote|hybrid|on-?site|in-?office)\b/gi, " ").replace(/[()[\]\-–—:.]+/g, " ").replace(/\s+/g, " ").trim().toUpperCase();

/**
 * The board's own countries, none of them the US: a piece of the location text that is one of those countries by name
 * is that country, whatever US state or town shares the name. Ruby Labs gave 25 countries, as addresses and as the
 * location text alike; "Malta" was read as Malta, NY and "Georgia" as the state, so the job was kept as "Albany, NY",
 * queued and its form opened four times (2026-12-29). Returns the job without those pieces (the same job when there
 * are none): what is left of the text is read as before, so "Austin, TX" beside a board country abroad is still Austin.
 */
function withoutBoardCountries(job, countries) {
  if (!countries.length || countries.includes("US")) return job;
  const names = new Set(countries.flatMap((c) => [c, NAMESAKE_CODES[c]]).filter((c) => c && c.length > 2).map(bareName));
  if (!names.size) return job;
  // "Malta, Georgia" is two of them; "Atlanta, Georgia" is a town and its state, and stays.
  const isCountry = (piece) => { const parts = String(piece).split(/[,/]+/).map(bareName).filter(Boolean); return parts.length > 0 && parts.every((p) => names.has(p)); };
  const pieces = String(job.locationName || "").split(/[;|]+/).map((p) => p.trim()).filter(Boolean);
  const kept = pieces.filter((p) => !isCountry(p));
  if (kept.length === pieces.length) return job;
  const rest = kept.join("; ");
  const tokens = Array.isArray(job.locationTokens) ? job.locationTokens : [];
  return { ...job, locationName: rest, locationTokens: rest ? [rest, ...tokens.slice(1).filter((x) => !names.has(bareName(x)))] : [] };
}

/**
 * The job's place. `textInUS(job)` is the feed's own reading of the location text (index.js jobMatchesLocationFilter);
 * `abroadOnly(raw, extraTokens)` says the text names only places abroad.
 *
 * The whole text is read first, as it always was. A job that reading puts in the US is read once more without the
 * pieces that are the board's own countries: if nothing US is left, the job is abroad. The second reading can only
 * take a job out, never let one in ("Spain; Poland; Georgia" with a board that lists Spain and Poland stays abroad).
 */
function placeOfJob(job, fns) {
  const whole = readPlace(job, fns);
  if (!whole.inUS) return whole;
  const rest = withoutBoardCountries(job, whole.countries);
  if (rest === job) return whole;
  const p = readPlace(rest, fns);
  // In the US by what is left: its city is the one the US pieces name.
  if (p.inUS) return { ...p, remote: whole.remote };
  return { ...p, remote: whole.remote, inUS: false, why: "abroad-board" };
}

function readPlace(job, { textInUS, abroadOnly, usWording, titleAbroad = () => false }) {
  const countries = Array.isArray(job.countries) ? job.countries : [];
  const raw = String(job.locationName || "");
  const tokens = Array.isArray(job.locationTokens) ? job.locationTokens : [];
  const city = chooseResumeLocation(job);
  const namesUsPlace = !/default|description/.test(city.reason);
  const wording = usWording(raw) || tokens.slice(1).some((t) => usWording(String(t || "")));
  const base = { v: PLACE_V, remote: job.isRemote === true || /remote/i.test(raw), countries, city: city.city, state: city.state, zip: city.zip || null, display: city.displayWithZip || city.display, cityWhy: city.reason };

  if (raw && abroadOnly(raw, tokens.slice(1))) return { ...base, inUS: false, why: "abroad-location" };
  // A title that names a place abroad and a description that puts the job there, whatever the board's address says:
  // Partly's "Software Engineering Lead, UK" ("📍 Location London, UK") was posted at its Austin headquarters and
  // applied to, with "eligible to work in the country where this role is advertised" (nightly audit 2026-12-17).
  if (job.fullDescription && titleAbroad(job.title)) {
    const abroad = abroadFromDescription(`${job.title || ""}. ${job.fullDescription}`);
    if (abroad) return { ...base, inUS: false, why: "abroad-description", abroad };
  }
  const boardUS = countries.includes("US");
  if (countries.length && !boardUS && !namesUsPlace && !usWording(raw)) return { ...base, inUS: false, why: "abroad-board" };
  if (!boardUS && !textInUS(job)) return { ...base, inUS: false, why: "not-us-text" };
  // Nothing in the location says US (no US place, no US wording, no board country): the description decides.
  if (!boardUS && !namesUsPlace && !wording && job.fullDescription) {
    const abroad = abroadFromDescription(`${job.title || ""}. ${job.fullDescription}`);
    if (abroad) return { ...base, inUS: false, why: "abroad-description", abroad };
  }
  return { ...base, inUS: true, why: boardUS ? "board-us" : namesUsPlace ? "us-place" : wording ? "us-wording" : "remote-or-unnamed" };
}

module.exports = { placeOfJob, countriesOf, normCountry, withoutBoardCountries, PLACE_V };
