// Samples of every board not in the bulk download: a few postings per company, each read the way the sync reads it.
import fs from "node:fs"; import zlib from "node:zlib"; import { createRequire } from "node:module";
const require = createRequire(import.meta.url); const boards = require("/Users/akash_ramasani/Desktop/Projects/personal/job-watch/functions/lib/boards.cjs");
const feeds = JSON.parse(fs.readFileSync("feeds.json", "utf8")); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";
const get = async (u, o = {}) => { for (let a = 0; a < 2; a++) { try { const r = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json", ...(o.headers || {}) }, method: o.method || "GET", body: o.body, signal: AbortSignal.timeout(30000) }); if (r.status === 429) { await sleep(6000); continue; } if (!r.ok) return null; return await r.json(); } catch { await sleep(800); } } return null; };
const gz = zlib.createGzip({ level: 6 }); const out = fs.createWriteStream("corpus-other.jsonl.gz"); gz.pipe(out);
const stats = {}; const st = (s) => (stats[s] = stats[s] || { boards: 0, ok: 0, jobs: 0, fail: 0 });
const write = (src, feed, id, t, parts, extra = {}) => { if (!parts.some((p) => p.html)) return; st(src).jobs++; gz.write(JSON.stringify({ src, b: `${src}:${feed.url.replace(/^https?:\/\//, "").slice(0, 80)}`, c: feed.company, id, t, parts: parts.filter((p) => p.html), ...extra }) + "\n"); };
const h = { now: new Date(), ageDaysFromIsoDate: (d, now) => (d ? Math.floor((now - new Date(d)) / 864e5) : null), isUSCountry: (c) => /^(us|usa|united states)/i.test(String(c || "")), looksUS: () => true, maxAge: 3650, recentEnough: () => true };
const READERS = {
  async workday(feed) { const m = /^https:\/\/([^.]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)/.exec(feed.url); if (!m) return 0; const base = `https://${m[1]}.${m[2]}.myworkdayjobs.com/wday/cxs/${m[1]}/${m[3]}`;
    const l = await get(`${base}/jobs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" }) }); let n = 0;
    for (const p of (l?.jobPostings || []).slice(0, 12)) { const d = (await get(`${base}${p.externalPath}`))?.jobPostingInfo; await sleep(250); if (!d) continue; write("workday", feed, d.id, d.title, [{ html: d.jobDescription }]); n++; } return n; },
  async smartrecruiters(feed) { const co = /smartrecruiters\.com\/(?:v1\/companies\/)?([^/?#]+)/.exec(feed.url)?.[1]; const l = await get(`https://api.smartrecruiters.com/v1/companies/${co}/postings?limit=100`); let n = 0;
    for (const p of (l?.content || []).slice(0, 60)) { const d = await get(`https://api.smartrecruiters.com/v1/companies/${co}/postings/${p.id}`); await sleep(200); const s = d?.jobAd?.sections; if (!s) continue;
      write("smartrecruiters", feed, p.id, d.name, [{ label: "company", html: s.companyDescription?.text }, { label: "job", html: s.jobDescription?.text }, { label: "job", head: "Qualifications", html: s.qualifications?.text }, { html: s.additionalInformation?.text }]); n++; } return n; },
  async oracle(feed) { const u = new URL(feed.url); const site = /\/sites\/([^/?#]+)/.exec(u.pathname)?.[1]; if (!site) return 0; const api = `https://${u.hostname}/hcmRestApi/resources/latest`;
    const l = await get(`${api}/recruitingCEJobRequisitions?onlyData=true&finder=findReqs;siteNumber=${site},sortBy=POSTING_DATES_DESC,limit=25,offset=0`); let n = 0;
    for (const r of (l?.items?.[0]?.requisitionList || []).slice(0, 10)) { const d = (await get(`${api}/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;siteNumber=${site},Id=%22${encodeURIComponent(r.Id)}%22`))?.items?.[0]; await sleep(300); if (!d) continue;
      write("oracle", feed, r.Id, d.Title, [{ label: "company", html: d.CorporateDescriptionStr }, { label: "company", html: d.OrganizationDescriptionStr }, { html: d.ExternalDescriptionStr }, { label: "job", head: "Responsibilities", html: d.ExternalResponsibilitiesStr }, { label: "job", head: "Qualifications", html: d.ExternalQualificationsStr }]); n++; } return n; },
  async workable(feed) { const slug = /workable\.com\/([^/?#]+)/.exec(feed.url)?.[1]; const l = await get(`https://apply.workable.com/api/v1/widget/accounts/${slug}?details=true`); let n = 0;
    for (const j of (l?.jobs || []).slice(0, 40)) { write("workable", feed, j.shortcode, j.title, [{ html: j.description }]); n++; } return n; },
  async bamboohr(feed) { const base = feed.url.replace(/\/careers.*$/, "/careers"); const l = await get(`${base}/list`); let n = 0;
    for (const j of (l?.result || []).slice(0, 25)) { const d = (await get(`${base}/${j.id}/detail`))?.result?.jobOpening; await sleep(250); if (!d) continue; write("bamboohr", feed, j.id, d.jobOpeningName, [{ html: d.description }]); n++; } return n; },
  async eightfold(feed) { const u = new URL(feed.url); const domain = u.searchParams.get("domain"); const l = await get(`https://${u.hostname}/api/apply/v2/jobs?domain=${domain}&start=0&num=10&location=United%20States&sort_by=new`); let n = 0;
    for (const p of (l?.positions || []).slice(0, 10)) { const d = await get(`https://${u.hostname}/api/apply/v2/jobs/${p.id}?domain=${domain}`); await sleep(300); if (!d) continue; write(feed.src, feed, p.id, d.name, [{ html: d.job_description }]); n++; } return n; },
};
READERS.netflix = READERS.eightfold;
async function viaAdapter(feed) { const parsed = boards.parse(feed.src, feed.url); if (!parsed) return 0; const a = boards.adapter(feed.src, parsed, h); const page = await a.fetchPage(0); let n = 0;
  for (const row of (page?.rows || []).slice(0, 8)) { let detail = null; try { detail = await a.fetchDetail(row); } catch { detail = null; } await sleep(350); if (detail?.gone) continue;
    let nz; try { nz = boards.normalize(feed.src, parsed, { id: row.id, list: row.raw, detail }, h); } catch { continue; } if (!nz?.html) continue; write(feed.src, feed, row.id, nz.title, [{ html: nz.html }]); n++; } return n; }
const todo = feeds.filter((f) => !/greenhouse|^ashby|^lever$/.test(f.src)); let i = 0;
await Promise.all(Array.from({ length: 6 }, async () => { while (i < todo.length) { const feed = todo[i++]; const s = st(feed.src); s.boards++;
  try { const n = await (READERS[feed.src] ? READERS[feed.src](feed) : boards.has(feed.src) ? viaAdapter(feed) : Promise.resolve(-1)); if (n > 0) s.ok++; else s.fail++; } catch { s.fail++; }
  if (i % 50 === 0) fs.writeFileSync("progress2.json", JSON.stringify(stats)); await sleep(150); } }));
await new Promise((res) => { out.on("finish", res); gz.end(); });
fs.writeFileSync("progress2.json", JSON.stringify({ ...stats, done: true })); console.log(JSON.stringify(stats));
