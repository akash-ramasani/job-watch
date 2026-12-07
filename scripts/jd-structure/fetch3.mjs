// Oracle (list needs the expand parameter) and Taleo (description comes from a separate call).
import fs from "node:fs"; import zlib from "node:zlib"; import { createRequire } from "node:module";
const require = createRequire(import.meta.url); const boards = require("/Users/akash_ramasani/Desktop/Projects/personal/job-watch/functions/lib/boards.cjs");
const feeds = JSON.parse(fs.readFileSync("feeds.json", "utf8")); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const H = { accept: "application/json", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" };
const get = async (u) => { try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30000) }); return r.ok ? await r.json() : null; } catch { return null; } };
const gz = zlib.createGzip(); const out = fs.createWriteStream("corpus-other2.jsonl.gz"); gz.pipe(out); const stats = { oracle: { boards: 0, ok: 0, jobs: 0 }, taleo: { boards: 0, ok: 0, jobs: 0 } };
const h = { now: new Date(), ageDaysFromIsoDate: (d, now) => (d ? Math.floor((now - new Date(d)) / 864e5) : null), isUSCountry: () => true, looksUS: () => true, maxAge: 3650, recentEnough: () => true };
const todo = feeds.filter((f) => f.src === "oracle" || f.src === "taleo"); let i = 0;
await Promise.all(Array.from({ length: 4 }, async () => { while (i < todo.length) { const feed = todo[i++]; const s = stats[feed.src]; s.boards++; let n = 0; const b = `${feed.src}:${feed.url.replace(/^https?:\/\//, "").slice(0, 80)}`;
  try { if (feed.src === "oracle") { const u = new URL(feed.url); const site = /\/sites\/([^/?#]+)/.exec(u.pathname)?.[1]; const api = `https://${u.hostname}/hcmRestApi/resources/latest`;
      const l = await get(`${api}/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=${site},sortBy=POSTING_DATES_DESC,limit=25,offset=0`);
      for (const r of (l?.items?.[0]?.requisitionList || []).slice(0, 10)) { const d = (await get(`${api}/recruitingCEJobRequisitionDetails?expand=all&onlyData=true&finder=ById;siteNumber=${site},Id=%22${encodeURIComponent(r.Id)}%22`))?.items?.[0]; await sleep(300); if (!d) continue;
        const parts = [{ label: "company", html: d.CorporateDescriptionStr }, { label: "company", html: d.OrganizationDescriptionStr }, { label: "job", html: d.ExternalDescriptionStr }, { label: "job", head: "Responsibilities", html: d.ExternalResponsibilitiesStr }, { label: "job", head: "Qualifications", html: d.ExternalQualificationsStr }].filter((p) => p.html);
        if (!parts.length) continue; gz.write(JSON.stringify({ src: "oracle", b, c: feed.company, id: r.Id, t: d.Title, parts }) + "\n"); n++; } }
    else { const parsed = boards.parse("taleo", feed.url); const a = boards.adapter("taleo", parsed, h); const page = await a.fetchPage(0);
      for (const row of (page?.rows || []).slice(0, 8)) { const html = await boards.description("taleo", parsed, row.id, h).catch(() => null); await sleep(400); if (!html) continue; gz.write(JSON.stringify({ src: "taleo", b, c: feed.company, id: row.id, t: row.raw?.title || row.raw?.name || "", parts: [{ html }] }) + "\n"); n++; } }
  } catch { /* board failed */ }
  if (n) s.ok++; s.jobs += n; } }));
await new Promise((res) => { out.on("finish", res); gz.end(); }); console.log(JSON.stringify(stats));
