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

/**
 * The job's place. `textInUS(job)` is the feed's own reading of the location text (index.js jobMatchesLocationFilter);
 * `abroadOnly(raw, extraTokens)` says the text names only places abroad.
 */
function placeOfJob(job, { textInUS, abroadOnly, usWording, titleAbroad = () => false }) {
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

module.exports = { placeOfJob, countriesOf, normCountry, PLACE_V };
