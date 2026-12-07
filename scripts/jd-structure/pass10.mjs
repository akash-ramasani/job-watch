import fs from "node:fs"; import { each, blocks, isHeading, norm, text, pct, top, quant } from "./lib.mjs"; import { classify } from "./classes.mjs";
const feeds = JSON.parse(fs.readFileSync("feeds.json", "utf8")); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (u, o = {}) => { try { const r = await fetch(u, { headers: { "User-Agent": "jd-structure-research/1.0", Accept: "application/json", ...(o.headers || {}) }, method: o.method || "GET", body: o.body, signal: AbortSignal.timeout(25000) }); return { status: r.status, json: r.ok ? await r.json().catch(() => null) : null }; } catch (e) { return { status: 0 }; } };
// Lever: what each part holds
const L = { jobs: 0, partLen: { description: [], lists: [], additional: [], opening: [] }, listHeads: new Map(), addBoards: new Map(), descHeads: 0, addKinds: new Map(), descHasRole: 0 };
const addText = new Map();
await each("lever", (j) => { L.jobs++; L.partLen.description.push(text(j.h).length); L.partLen.lists.push(text((j.lists || []).map((l) => l.content).join(" ")).length); L.partLen.additional.push(text(j.add).length); L.partLen.opening.push(text(j.opening).length);
  for (const l of j.lists || []) { const c = classify(norm(l.text).replace(/[: ]+$/, "")) || "(unknown)"; L.listHeads.set(c, (L.listHeads.get(c) || 0) + 1); }
  if (blocks(j.h || "").some(isHeading)) L.descHeads++;
  const a = text(j.add); if (a) { const m = addText.get(j.b) || new Map(); m.set(a, (m.get(a) || 0) + 1); addText.set(j.b, m); } });
let same = 0, nb = 0; for (const [, m] of addText) { const tot = [...m.values()].reduce((a, c) => a + c, 0); if (tot < 5) continue; nb++; if (Math.max(...m.values()) / tot >= 0.5) same++; }
const lever = { jobs: L.jobs, medianChars: Object.fromEntries(Object.entries(L.partLen).map(([k, v]) => [k, quant(v, 0.5)])), listHeadingKinds: Object.fromEntries(top(L.listHeads, 9).map(([k, v]) => [k, pct(v, [...L.listHeads.values()].reduce((a, c) => a + c, 0))])), descriptionHasItsOwnHeadings: pct(L.descHeads, L.jobs), boardsWhereAdditionalIsTheSameInHalf: `${same} of ${nb}` };
// SmartRecruiters
const sr = { companies: 0, postings: 0, sections: new Map(), lens: {}, creatorNamed: 0, compensation: 0 };
for (const f of feeds.filter((x) => x.src === "smartrecruiters")) { const co = /smartrecruiters\.com\/(?:v1\/companies\/)?([^/?#]+)/.exec(f.url)?.[1]; if (!co) continue;
  const l = await get(`https://api.smartrecruiters.com/v1/companies/${co}/postings?limit=4`); if (!l.json?.content?.length) continue; sr.companies++;
  for (const p of l.json.content.slice(0, 4)) { const d = await get(`https://api.smartrecruiters.com/v1/companies/${co}/postings/${p.id}`); await sleep(300); if (!d.json) continue; sr.postings++;
    for (const [k, v] of Object.entries(d.json.jobAd?.sections || {})) { if (!v?.text) continue; sr.sections.set(k, (sr.sections.get(k) || 0) + 1); (sr.lens[k] = sr.lens[k] || []).push(text(v.text).length); }
    if (d.json.creator?.name) sr.creatorNamed++; if (d.json.compensation) sr.compensation++; } }
const smart = { companies: sr.companies, postings: sr.postings, sections: Object.fromEntries([...sr.sections].map(([k, v]) => [k, `${pct(v, sr.postings)}% of postings, median ${quant(sr.lens[k], 0.5)} chars`])), creatorNamed: sr.creatorNamed, compensationField: sr.compensation };
// Rippling
const rp = { boards: 0, postings: 0, keys: new Map(), descKeys: new Map() };
for (const f of feeds.filter((x) => x.src === "rippling").slice(0, 8)) { const l = await get(f.url); const items = l.json?.items || l.json?.results || (Array.isArray(l.json) ? l.json : []); if (!items.length) continue; rp.boards++;
  for (const it of items.slice(0, 3)) { const id = it.id || it.uuid; const d = await get(f.url.replace(/\/jobs.*$/, `/jobs/${id}`)); await sleep(300); if (!d.json) continue; rp.postings++; for (const k of Object.keys(d.json)) rp.keys.set(k, (rp.keys.get(k) || 0) + 1); if (d.json.description && typeof d.json.description === "object") for (const k of Object.keys(d.json.description)) rp.descKeys.set(k, (rp.descKeys.get(k) || 0) + 1); } }
// Workday
const wd = { tried: 0, listOk: 0, detailOk: 0, status: new Map(), keys: new Map(), heads: 0, descLens: [] };
for (const f of feeds.filter((x) => x.src === "workday").slice(0, 12)) { const m = /^https:\/\/([^.]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)/.exec(f.url); if (!m) continue; wd.tried++;
  const base = `https://${m[1]}.${m[2]}.myworkdayjobs.com/wday/cxs/${m[1]}/${m[3]}`; const l = await get(`${base}/jobs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appliedFacets: {}, limit: 3, offset: 0, searchText: "" }) });
  wd.status.set(l.status, (wd.status.get(l.status) || 0) + 1); if (!l.json?.jobPostings?.length) { await sleep(800); continue; } wd.listOk++;
  const d = await get(`${base}${l.json.jobPostings[0].externalPath}`); await sleep(800); const info = d.json?.jobPostingInfo; if (!info) continue; wd.detailOk++; for (const k of Object.keys(info)) wd.keys.set(k, (wd.keys.get(k) || 0) + 1);
  const bl = blocks(info.jobDescription || ""); if (bl.some(isHeading)) wd.heads++; wd.descLens.push(text(info.jobDescription).length); }
console.log(JSON.stringify({ lever, smartrecruiters: smart, rippling: { boards: rp.boards, postings: rp.postings, topKeys: top(rp.keys, 14).map(([k]) => k), descriptionParts: Object.fromEntries(rp.descKeys) }, workday: { tried: wd.tried, listAnswered: wd.listOk, detailRead: wd.detailOk, httpStatus: Object.fromEntries(wd.status), fields: top(wd.keys, 16).map(([k]) => k), withHeadings: wd.heads, medianChars: quant(wd.descLens, 0.5) } }, null, 1));
