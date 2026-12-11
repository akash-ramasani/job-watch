/**
 * boardPosted.cjs — when a posting was published, asked of the job board itself. For an application whose job
 * JobWatch does not hold: a page opened from LinkedIn or a company's site, or a job whose saved copy has expired
 * (2026-12-10: 3,183 submitted applications showed no "Job posted").
 *
 *   greenhouse  boards-api.greenhouse.io/v1/boards/{org}/jobs/{id}          first_published (else updated_at)
 *   ashby       api.ashbyhq.com/posting-api/job-board/{org}                 the job's publishedAt
 *   lever       api.lever.co/v0/postings/{org}/{id}                         createdAt
 *   workday     {host}/wday/cxs/{tenant}/{site}/job/{path}                  jobPostingInfo.startDate (a day)
 *   rippling    ats.rippling.com/api/v2/board/{board}/jobs/{id}             createdOn / publishedAt
 *
 * Returns { postedAt: ISO, postedDayOnly?: true } or null (a closed posting, or a board that does not say).
 */
// Workday answers 403 to anything that does not look like a browser.
const UA = { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", accept: "application/json", "accept-language": "en-US" };

// A rate limit, a server error or a dropped connection is asked again (three tries); a 404 is a closed posting.
async function getJson(url, fetchImpl, timeoutMs = 10000) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { headers: UA, signal: ac.signal });
      if (r.ok) return await r.json();
      if (r.status !== 429 && r.status < 500) return null;
    } catch { /* timeout or network: try again */ } finally { clearTimeout(t); }
    await new Promise((res) => setTimeout(res, 1000 * 3 ** attempt));
  }
  return null;
}

const iso = (v) => { const t = typeof v === "number" ? v : Date.parse(v || ""); return Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : null; };

const ashbyBoards = new Map(); // org -> { at, jobs: Promise<jobs[]> }, kept 10 minutes

/** @param {{ source, org, postingId, jobUrl }} app  @param {{ fetch? }} opts */
async function postedFromBoard(app, { fetch: fetchImpl = globalThis.fetch } = {}) {
  const source = String(app.source || "").toLowerCase();
  const org = String(app.org || "").trim();
  const id = String(app.postingId || "").trim();
  if (source === "greenhouse" && org && /^\d+$/.test(id)) {
    const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(org)}/jobs/${id}`, fetchImpl);
    const at = iso(j?.first_published) || iso(j?.updated_at);
    return at ? { postedAt: at } : null;
  }
  if (source.includes("ashby") && org && id) {
    const held = ashbyBoards.get(org);
    // A board that did not answer is not kept: the next application asks again.
    if (!held || Date.now() - held.at > 10 * 60 * 1000) ashbyBoards.set(org, { at: Date.now(), jobs: getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(org)}`, fetchImpl).then((x) => { if (!x) ashbyBoards.delete(org); return x?.jobs || []; }) });
    const job = (await ashbyBoards.get(org).jobs).find((x) => String(x.id).toLowerCase() === id.toLowerCase());
    const at = iso(job?.publishedAt);
    return at ? { postedAt: at } : null;
  }
  if (source === "lever" && org && id) {
    const j = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(org)}/${id}`, fetchImpl);
    const at = iso(j?.createdAt);
    return at ? { postedAt: at } : null;
  }
  if (source === "workday") {
    // https://acme.wd5.myworkdayjobs.com/en-US/External/job/Austin-TX/Engineer_R123 → /wday/cxs/acme/External/job/Austin-TX/Engineer_R123
    const m = String(app.jobUrl || "").match(/^https?:\/\/([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/(?:job|details)\/([^?#]+?)(?:\/apply.*)?(?:[?#].*)?$/i);
    if (!m) return null;
    const j = await getJson(`https://${m[1]}.${m[2]}.myworkdayjobs.com/wday/cxs/${m[1]}/${m[3]}/job/${m[4]}`, fetchImpl);
    const day = String(j?.jobPostingInfo?.startDate || "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(day) ? { postedAt: `${day}T00:00:00.000Z`, postedDayOnly: true } : null;
  }
  if (source === "rippling" && org && id) {
    const j = await getJson(`https://ats.rippling.com/api/v2/board/${encodeURIComponent(org)}/jobs/${id}`, fetchImpl);
    const at = iso(j?.createdOn) || iso(j?.publishedAt) || iso(j?.created_at);
    return at ? { postedAt: at } : null;
  }
  return null;
}

module.exports = { postedFromBoard };
