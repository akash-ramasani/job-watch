// Lever, Workable, SmartRecruiters and BambooHR feeds: the company's public
// careers page, pasted as a URL (or just its slug). Mirrors parseBoardFeedUrl
// in functions/index.js, which derives the JSON endpoints from the same URL.
//
//   lever            https://jobs.lever.co/<company>            (EU: jobs.eu.lever.co)
//   workable         https://apply.workable.com/<account>
//   smartrecruiters  https://jobs.smartrecruiters.com/<CompanyId>
//   bamboohr         https://<company>.bamboohr.com/careers
//   rippling         https://ats.rippling.com/<board>/jobs      (any board, job or apply link, or the board's name)

// Platforms handled by functions/lib/boards.cjs. The pasted career-site URL is
// kept as the feed URL; the backend derives the listing endpoint from it.
/** A career-site platform recognised by its URL alone (handled by functions/lib/boards.cjs). */
export interface ExtraBoardRule {
  title: string;
  placeholder: string;
  example: string;
  /** Is this URL one of that platform's career sites? */
  test: (u: URL) => boolean;
}

/** What the Feeds form shows for a board: its name, field label and examples. */
export interface BoardRule {
  title: string;
  label: string;
  placeholder: string;
  example: string;
}

/** How to count a board's open jobs from its public API, to verify a pasted URL. */
export interface BoardProbe {
  url: string;
  count: (json: unknown) => number;
  cap?: number;
  unit?: string;
}

export interface BoardCareerUrl {
  slug: string;
  careerUrl: string;
  /** null when the backend derives the listing endpoint itself. */
  apiUrl: string | null;
  probe?: BoardProbe;
}

export const EXTRA_BOARD_RULES: Record<string, ExtraBoardRule> = {
  peopleadmin: { title: "PeopleAdmin", placeholder: "https://<school>.peopleadmin.com/postings/search", example: "e.g. University of Utah, UAB", test: (u: URL) => /\.peopleadmin\.com/i.test(u.hostname) || /^\/postings(\/|$)/i.test(u.pathname) },
  neogov: { title: "NEOGOV", placeholder: "https://www.governmentjobs.com/careers/<agency>", example: "e.g. University of Hawaii, Cal State", test: (u: URL) => /(governmentjobs|schooljobs)\.com$/i.test(u.hostname) && /^\/careers\/[^/]+/i.test(u.pathname) },
  paycom: { title: "Paycom", placeholder: "https://www.paycomonline.net/v4/ats/web.php/jobs?clientkey=<KEY>", example: "e.g. University of Kansas", test: (u: URL) => /paycomonline\.net$/i.test(u.hostname) && (u.searchParams.has("clientkey") || /\/portal\//i.test(u.pathname)) },
  adp: { title: "ADP Workforce Now", placeholder: "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=<cid>&ccId=<ccId>", example: "e.g. UT Health, University of Arizona", test: (u: URL) => /workforcenow\.adp\.com$/i.test(u.hostname) && u.searchParams.has("cid") },
  pageup: { title: "PageUp", placeholder: "https://<x>.pageuppeople.com/<n>/ci/en-us/listing", example: "e.g. Virginia Tech", test: (u: URL) => /pageuppeople\.com$/i.test(u.hostname) || /^\/[a-z]{2}-[a-z]{2}\/(listing|rss)/i.test(u.pathname) },
  icims: { title: "iCIMS", placeholder: "https://<company>.icims.com/jobs/search", example: "e.g. OHSU, Emory", test: (u: URL) => /\.icims\.com$/i.test(u.hostname) && !/^(www|login)\./i.test(u.hostname) },
  cornerstone: { title: "Cornerstone", placeholder: "https://<corp>.csod.com/ux/ats/careersite/<n>/home?c=<corp>", example: "e.g. University of Arizona", test: (u: URL) => /\.csod\.com$/i.test(u.hostname) && /\/ux\/ats\/careersite\/\d+/i.test(u.pathname) },
  paylocity: { title: "Paylocity", placeholder: "https://recruiting.paylocity.com/recruiting/jobs/All/<guid>/<Company>", example: "e.g. A.T. Still University", test: (u: URL) => /recruiting\.paylocity\.com$/i.test(u.hostname) && /\/recruiting\/jobs\/(All|List)\//i.test(u.pathname) },
  taleo: { title: "Taleo", placeholder: "https://<org>.taleo.net/careersection/<n>/jobsearch.ftl", example: "e.g. UT Southwestern", test: (u: URL) => /\.taleo\.net$/i.test(u.hostname) },
  ukg: { title: "UKG Pro", placeholder: "https://recruiting2.ultipro.com/<tenant>/JobBoard/<guid>/", example: "e.g. Scripps Research", test: (u: URL) => /(\.ultipro\.com|\.ukg\.net)$/i.test(u.hostname) && /\/JobBoard\//i.test(u.pathname) },
  interfolio: { title: "Interfolio", placeholder: "https://apply.interfolio.com/<institution>/positions", example: "e.g. University of Oklahoma", test: (u: URL) => /^apply\.interfolio\.com$/i.test(u.hostname) && /^\/\d+\/positions/i.test(u.pathname) },
  silkroad: { title: "SilkRoad", placeholder: "https://jobs.silkroad.com/<Company>/<Site>", example: "e.g. Boston University", test: (u: URL) => /^jobs\.silkroad\.com$/i.test(u.hostname) && /^\/[^/]+\/[^/]+/.test(u.pathname) },
  applicantpro: { title: "ApplicantPro", placeholder: "https://<company>.applicantpro.com/jobs/", example: "e.g. PAVIR, Niagara University", test: (u: URL) => /applicantpro\.com$/i.test(u.hostname) },
  avature: { title: "Avature", placeholder: "https://<company>.avature.net/jobs", example: "e.g. University of Colorado", test: (u: URL) => /\.avature\.net$/i.test(u.hostname) || /SearchJobs|JobDetail/i.test(u.pathname) },
  brassring: { title: "BrassRing", placeholder: "https://sjobs.brassring.com/TGnewUI/Search/Home/Home?partnerid=<p>&siteid=<s>", example: "e.g. Texas Tech, University of Kansas", test: (u: URL) => /brassring\.com$/i.test(u.hostname) && u.searchParams.has("partnerid") },
  phenom: { title: "Phenom", placeholder: "https://careers.<company>.com/us/en", example: "e.g. Yale, UVA", test: (u: URL) => /^\/[a-z]{2}\/[a-z]{2}(\/|$)/i.test(u.pathname) },
  jazzhr: { title: "JazzHR", placeholder: "https://<company>.applytojob.com/apply", example: "e.g. University of Mary", test: (u: URL) => /\.applytojob\.com$/i.test(u.hostname) },
  breezy: { title: "Breezy HR", placeholder: "https://<company>.breezy.hr", example: "e.g. Reed College", test: (u: URL) => /\.breezy\.hr$/i.test(u.hostname) },
  successfactors: { title: "SuccessFactors", placeholder: "https://careers.<company>.com/search/", example: "e.g. Purdue", test: (u: URL) => /^\/search\/?$/i.test(u.pathname) || /\/job\//i.test(u.pathname) },
};
export const EXTRA_BOARD_SOURCES: string[] = Object.keys(EXTRA_BOARD_RULES);

export const BOARD_SOURCES: string[] = ["lever", "workable", "smartrecruiters", "bamboohr", "rippling", ...EXTRA_BOARD_SOURCES];

export const BOARD_RULES: Record<string, BoardRule> = {
  ...Object.fromEntries(EXTRA_BOARD_SOURCES.map((id) => [id, { title: EXTRA_BOARD_RULES[id].title, label: `${EXTRA_BOARD_RULES[id].title} careers page URL`, placeholder: EXTRA_BOARD_RULES[id].placeholder, example: EXTRA_BOARD_RULES[id].example }])),
  lever: {
    title: "Lever",
    label: "Lever careers page URL",
    placeholder: "https://jobs.lever.co/<company>",
    example: "e.g. Palantir, Plaid, Mistral",
  },
  workable: {
    title: "Workable",
    label: "Workable careers page URL",
    placeholder: "https://apply.workable.com/<company>",
    example: "e.g. Design Pickle, Fullmind",
  },
  smartrecruiters: {
    title: "SmartRecruiters",
    label: "SmartRecruiters careers page URL",
    placeholder: "https://jobs.smartrecruiters.com/<CompanyId>",
    example: "e.g. ServiceNow, Western Digital, Experian",
  },
  bamboohr: {
    title: "BambooHR",
    label: "BambooHR careers page URL",
    placeholder: "https://<company>.bamboohr.com/careers",
    example: "e.g. RF|Binder",
  },
  rippling: {
    title: "Rippling",
    label: "Rippling board, job or apply link (or the board's name)",
    placeholder: "https://ats.rippling.com/<board>/jobs",
    example: "e.g. Bedrock Data, AYR",
  },
};

/** { slug, careerUrl, apiUrl, probe? } or null when the URL isn't that board's careers page. */
export function parseBoardCareerUrl(source: string, raw: unknown): BoardCareerUrl | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  const bare = /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(text) ? text : null;
  let host = "";
  let parts: string[] = [];
  if (!bare) {
    let u: URL;
    try {
      u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
      return null;
    }
    host = u.hostname.toLowerCase();
    parts = u.pathname.split("/").filter(Boolean);
  }

  if (EXTRA_BOARD_RULES[source]) {
    if (bare) return null;
    const u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!EXTRA_BOARD_RULES[source].test(u)) return null;
    // The sync derives the listing endpoint; the first run verifies the site.
    return { slug: u.hostname, careerUrl: u.href.replace(/[#].*$/, ""), apiUrl: null };
  }

  if (source === "lever") {
    const eu = /(^|\.)eu\.lever\.co$/.test(host);
    let slug: string | null | undefined = bare;
    if (/^jobs\.(eu\.)?lever\.co$/.test(host)) slug = parts[0];
    else if (/^api\.(eu\.)?lever\.co$/.test(host) && parts[0] === "v0" && parts[1] === "postings") slug = parts[2];
    if (!slug) return null;
    const apiUrl = `https://api.${eu ? "eu." : ""}lever.co/v0/postings/${slug}?mode=json`;
    return {
      slug,
      careerUrl: `https://jobs.${eu ? "eu." : ""}lever.co/${slug}`,
      apiUrl,
      // The board comes with descriptions, so count at most 100.
      probe: { url: `${apiUrl}&limit=100`, count: (json: unknown) => (Array.isArray(json) ? json.length : 0), cap: 100 },
    };
  }

  if (source === "workable") {
    let slug: string | null | undefined = bare;
    if (host === "apply.workable.com") {
      if (parts[0] === "api") slug = parts[parts.indexOf("accounts") + 1] || null;
      else if (parts[0] !== "j") slug = parts[0];
    } else if (/^[a-z0-9-]+\.workable\.com$/.test(host) && !/^(www|apply|jobs)\./.test(host)) {
      slug = host.split(".")[0];
    }
    if (!slug || parts[0] === "j") return null;
    slug = slug.toLowerCase();
    const apiUrl = `https://apply.workable.com/api/v1/widget/accounts/${slug}`;
    return {
      slug,
      careerUrl: `https://apply.workable.com/${slug}`,
      apiUrl,
      probe: { url: apiUrl, count: (json: unknown) => {
        const jobs = (json as { jobs?: unknown } | null)?.jobs;
        return Array.isArray(jobs) ? jobs.length : 0;
      } },
    };
  }

  if (source === "smartrecruiters") {
    let slug: string | null | undefined = bare;
    if (/^(jobs|careers)\.smartrecruiters\.com$/.test(host)) slug = parts[0];
    else if (host === "api.smartrecruiters.com" && parts[1] === "companies") slug = parts[2];
    if (!slug) return null;
    const apiUrl = `https://api.smartrecruiters.com/v1/companies/${slug}/postings`;
    return {
      slug,
      careerUrl: `https://jobs.smartrecruiters.com/${slug}`,
      apiUrl,
      // Only US postings are synced; an unknown company ID also answers with 0.
      probe: { url: `${apiUrl}?country=us&limit=1`, count: (json: unknown) => Number((json as { totalFound?: unknown } | null)?.totalFound) || 0, unit: "US jobs" },
    };
  }

  if (source === "bamboohr") {
    let slug: string | null = bare ? bare.toLowerCase() : null;
    const m = host.match(/^([a-z0-9-]+)\.bamboohr\.com$/);
    if (m && !["www", "api", "app"].includes(m[1])) slug = m[1];
    if (!slug) return null;
    // BambooHR sends no CORS headers: the first sync verifies it.
    return { slug, careerUrl: `https://${slug}.bamboohr.com/careers`, apiUrl: `https://${slug}.bamboohr.com/careers/list` };
  }

  // Rippling ATS (2026-12-05). Mirrors the rippling adapter in
  // functions/lib/boards.cjs. The feed URL is the board's public list, which
  // auto-apply also reads the board's name from (lib/apply/autoApply.cjs).
  if (source === "rippling") {
    let slug: string | null | undefined = bare;
    if (host === "api.rippling.com" || (host === "ats.rippling.com" && parts[0] === "api")) {
      // ats.rippling.com/api/v2/board/<board>/jobs
      const i = parts.indexOf("board");
      slug = i >= 0 ? parts[i + 1] : null;
    } else if (host === "ats.rippling.com") {
      // ats.rippling.com/[en-GB/]<board>[/jobs[/<uuid>[/apply]]]
      slug = /^[a-z]{2}-[A-Z]{2}$/.test(parts[0] || "") ? parts[1] : parts[0];
    } else if (!bare) {
      return null;
    }
    if (!slug || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(slug) || ["api", "_next", "static", "jobs"].includes(slug.toLowerCase())) return null;
    const apiUrl = `https://ats.rippling.com/api/v2/board/${slug}/jobs`;
    return {
      slug,
      careerUrl: apiUrl,
      apiUrl,
      // One item per job and location: a board that exists and has openings.
      probe: { url: `${apiUrl}?pageSize=1`, count: (json: unknown) => Number((json as { totalItems?: unknown } | null)?.totalItems) || 0, unit: "openings" },
    };
  }
  return null;
}
