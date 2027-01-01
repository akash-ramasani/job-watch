/**
 * The employer's own careers site, for a Workday company nobody has read for a while.
 *
 * Most Workday sites (wd1, wd3, wd5) answer the server with a bot check, which is not worked around: the person's
 * Chrome reads them. When the Mac is asleep nothing read them at all (2026-12-31: 499 of 1,437 runs). Some of these
 * employers also publish the same postings on a careers site of their own, run by Phenom, which answers the server
 * under its own name. Each posting there names its Workday requisition and links to its Workday page, so it is the
 * same job in JobWatch whoever finds it first (checked 2027-01-01: 340 of 340 linked postings had the id we held).
 *
 * Only a backup: those sites copy Workday every one to four hours, and Chrome sees a posting 30 to 250 minutes
 * sooner. A company is read here only when it has gone unread for WF_IDLE_MS, once per WF_GAP_MS, and a site that
 * refuses or fails rests an hour, doubling to a day.
 */
"use strict";

const MIN = 60 * 1000;
const WF_IDLE_MS = 60 * MIN; // past Chrome's own longest turn (syncPipeline WD_MAX_AGE_MS, 55 minutes)
const WF_GAP_MS = 10 * MIN;
const WF_REST_MS = 60 * MIN;
const WF_REST_MAX_MS = 24 * 60 * MIN;
const WF_PAGE = 50;
const WF_DETAIL_GAP_MS = 400;
const USER_AGENT = "JobWatch/1.0 (job posting reader)";

/** "<tenant>/<site>" of the Workday feed, lower case -> the host of the employer's Phenom site. */
const FRONTS = {
  "pnc/external": "careers.pnc.com",
  "globalhr/rec_rtx_ext_gateway": "careers.rtx.com",
  "truist/careers": "careers.truist.com",
  "humana/humana_external_career_site": "careers.humana.com",
  "thermofisher/thermofishercareers": "jobs.thermofisher.com",
  "fiserv/ext": "careers.fiserv.com",
  "usbank/us_bank_careers": "careers.usbank.com",
  "gehc/gehc_externalsite": "careers.gehealthcare.com",
  "hpe/jobsathpe": "careers.hpe.com",
  "statestreet/global": "careers.statestreet.com",
  "abbott/abbottcareers": "www.jobs.abbott",
  "cvshealth/cvs_health_careers": "jobs.cvshealth.com",
  "umiami/umcareerstaff": "careers.miami.edu",
  "athenahealth/external": "careers.athenahealth.com",
  "arrow/ac": "careers.arrow.com",
  "cigna/cignacareers": "jobs.thecignagroup.com",
  "philips/jobs-and-careers": "www.careers.philips.com",
  "msd/searchjobs": "jobs.merck.com",
  "aaaie/csaacareers": "careers.mobilitascompanies.com",
};

const keyOf = (parsed) => `${parsed?.tenant || ""}/${parsed?.site || ""}`.toLowerCase();
/** The employer's own site for a Workday feed (parseWorkdayFeedUrl's answer), or null. */
const frontOf = (parsed) => (Object.prototype.hasOwnProperty.call(FRONTS, keyOf(parsed)) ? FRONTS[keyOf(parsed)] : null);

/** How long a site rests after fn failed reads in a row. */
const restMs = (fn) => (fn > 0 ? Math.min(WF_REST_MAX_MS, WF_REST_MS * Math.pow(2, Math.min(fn - 1, 10))) : 0);

/** The feeds to read from the employer's own site now. feeds: [{ id, parsed }]; state: syncState/workday. A company
 *  never read by Chrome yet (no ok) waits for its first read: the seed comes from Workday itself. */
function dueFronts(feeds, state, nowMs) {
  return feeds.filter(({ id, parsed }) => {
    const e = state[id] || {};
    if (!frontOf(parsed) || !(Number(e.ok) > 0) || nowMs - Number(e.ok) < WF_IDLE_MS) return false;
    return nowMs - (Number(e.f) || 0) >= Math.max(WF_GAP_MS, restMs(Number(e.fn) || 0));
  }).map((x) => x.id);
}
/** The entry after a try: f = when, fn = failures in a row. `ok` stays: the company is still Chrome's to read. */
function afterFront(entry, good, nowMs) {
  const e = { ...(entry || {}), f: nowMs, fn: good ? 0 : (Number(entry?.fn) || 0) + 1 };
  if (!e.fn) delete e.fn;
  return e;
}

const US = /^(us|usa|u\.s\.a?\.?|united states(?: of america)?)$/i;
const dayOf = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || "")) ? String(iso).slice(0, 10) : null);

/** The posting's place on this Workday site, from its apply link: { url, path }, or null when it is another site's. */
function workdayLink(applyUrl, parsed) {
  let u;
  try { u = new URL(String(applyUrl || "")); } catch (_) { return null; }
  const m = u.pathname.match(/^\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/]+)(\/job\/.+?)(?:\/apply.*)?\/?$/);
  if (!m || !/^https:$/.test(u.protocol)) return null;
  if (u.hostname.toLowerCase().split(".")[0] !== String(parsed.tenant).toLowerCase() || !/\.myworkdayjobs\.com$/i.test(u.hostname)) return null;
  if (m[1].toLowerCase() !== String(parsed.site).toLowerCase()) return null;
  return { url: `${u.origin}/${m[1]}${m[2]}`, path: m[2] };
}

/** One posting of the site's list as a Workday list row (what fetchNewJobsById reads), or null. */
function rowOf(job, parsed, nowMs) {
  const link = workdayLink(job?.applyUrl, parsed);
  const id = String(job?.reqId || job?.jobId || "").trim();
  if (!link || !id) return null;
  const day = dayOf(job.postedDate);
  const ageDays = day ? Math.max(0, Math.floor((nowMs - Date.parse(`${day}T00:00:00Z`)) / 86400000)) : null;
  const places = (Array.isArray(job.multi_location) && job.multi_location.length ? job.multi_location : [job.cityStateCountry || job.location]).filter(Boolean).map(String);
  return {
    id, ageDays, looksUS: job.country ? US.test(String(job.country).trim()) : true,
    raw: {
      title: job.title || null, externalPath: link.path, locationsText: places[0] || null, bulletFields: [id],
      postedOn: ageDays === 0 ? "Posted Today" : ageDays != null ? `Posted ${ageDays} Days Ago` : null,
      front: { jobSeqNo: job.jobSeqNo || null, jobId: job.jobId || id, url: link.url, day, places, us: !!job.country && US.test(String(job.country).trim()) },
    },
  };
}

/** The reader of one employer's site: { page(offset), detail(row) }. fetchImpl and wait are given by the tests. */
function reader(parsed, { nowMs = Date.now(), fetchImpl = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const host = frontOf(parsed);
  const ask = async (body) => {
    const res = await fetchImpl(`https://${host}/widgets`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", "user-agent": USER_AGENT },
      body: JSON.stringify({ lang: "en_us", deviceType: "desktop", country: "us", siteType: "external", ...body }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok || res.headers.get("cf-mitigated")) { await res.arrayBuffer().catch(() => {}); throw Object.assign(new Error(`${host} answered ${res.status}`), { front: true }); }
    return res.json();
  };
  let line = Promise.resolve(); // one request at a time, with a pause between details
  return {
    async page(offset) {
      const d = await ask({
        pageName: "search-results", ddoKey: "refineSearch", sortBy: "", sort: { order: "desc", field: "dateCreated" }, subsearch: "", from: offset, size: WF_PAGE,
        jobs: true, counts: true, all_fields: ["category"], clearAll: false, jdsource: "facets", isSliderEnable: false, pageId: "page12", keywords: "", global: true, selected_fields: {}, locationData: {},
      });
      const list = d?.refineSearch?.data?.jobs;
      if (!Array.isArray(list)) throw Object.assign(new Error(`${host} gave no list`), { front: true });
      // A posting that links to another Workday site of the employer is left out.
      return { rows: list.map((j) => rowOf(j, parsed, nowMs)).filter(Boolean), total: Number(d.refineSearch.totalHits) || 0 };
    },
    detail(row) {
      const f = row.raw.front;
      const next = line.then(async () => {
        const j = (await ask({ pageName: "job", ddoKey: "jobDetail", jobSeqNo: f.jobSeqNo, jobId: f.jobId }))?.jobDetail?.data?.job;
        await wait(WF_DETAIL_GAP_MS);
        if (!j?.description) throw new Error(`${host} gave no description for ${row.id}`);
        // The shape of Workday's own jobPostingInfo.
        return {
          title: j.title || row.raw.title, jobReqId: row.id, externalUrl: f.url, startDate: f.day, jobDescription: String(j.description),
          location: f.places[0] || null, additionalLocations: f.places.slice(1), timeType: j.timeType || j.type || null,
          ...(f.us ? { country: { alpha2Code: "US" } } : {}),
        };
      });
      line = next.catch(() => {});
      return next;
    },
  };
}

module.exports = { FRONTS, frontOf, dueFronts, afterFront, restMs, workdayLink, rowOf, reader, WF_IDLE_MS, WF_GAP_MS, WF_REST_MS, WF_REST_MAX_MS, WF_PAGE };
