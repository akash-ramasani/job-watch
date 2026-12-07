import fs from "node:fs"; import { each, blocks, norm, text, pct, quant, top } from "./lib.mjs"; import { extract, buildProfile, isHeading, hash, baseTitle } from "./extract.mjs"; import { classify } from "./classes.mjs";
const apiPay = (host, j) => host === "greenhouse" ? (Array.isArray(j.pay) && j.pay.length ? j.pay.map((p) => `${p.title ? p.title + ": " : ""}${p.min_cents / 100}–${p.max_cents / 100} ${p.currency_type}`).join("; ") : null) : (j.pay?.compensationTierSummary || j.pay?.scrapeableCompensationSalarySummary || null);
const out = {}; const dump = [];
for (const host of ["greenhouse", "ashby"]) {
  const boards = new Map();
  await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x) })) }); });
  const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps)); boards.clear();
  const S = { jobs: 0, orig: 0, jd: 0, payJobs: 0, eligJobs: 0, ratio: [], tiny: 0, empty: 0, lostJobKinds: 0, hadJobKinds: 0, companyChars: 0, companyStore: new Map(), kinds: new Map(), uniqSetAside: 0, setAside: 0, jdLens: [], over6k: 0, origOver6k: 0, canCount: 0, tinyEx: [] };
  await each(host, (j) => { const prof = profiles.get(j.b); const r = extract([{ html: j.h }], prof, apiPay(host, j), j.t); S.jobs++; if (prof.canCount) S.canCount++; if (r.fallback) S.fb = (S.fb || 0) + 1;
    const o = text(j.h).length; S.orig += o; S.jd += r.jd.length; S.jdLens.push(r.jd.length); if (o) S.ratio.push(r.jd.length / o); if (r.pay.length) S.payJobs++; if (r.eligibility.length) S.eligJobs++;
    if (r.jd.length > 6000) S.over6k++; if (o > 6000) S.origOver6k++;
    if (r.jd.length < 400) { S.tiny++; if (S.tinyEx.length < 12 && o > 1500 && Math.random() < 0.05) S.tinyEx.push(`${j.b} | ${j.t} | orig ${o} jd ${r.jd.length}`); } if (!r.jd.length) S.empty++;
    const origKinds = blocks(j.h || "").filter(isHeading).map((h) => classify(norm(h.text).replace(/[: ]+$/, ""))); const had = origKinds.some((k) => k === "responsibilities" || k === "requirements");
    if (had) { S.hadJobKinds++; const keptKinds = r.kept.filter((x) => x.h).map((x) => classify(norm(x.t).replace(/[: ]+$/, ""))); if (!keptKinds.some((k) => k === "responsibilities" || k === "requirements")) S.lostJobKinds++; }
    for (const c of r.company) { S.setAside++; S.companyChars += c.t.length; S.kinds.set(c.k, (S.kinds.get(c.k) || 0) + c.t.length); const id = j.b + "|" + c.key; const e = S.companyStore.get(id); if (e) e.n++; else S.companyStore.set(id, { n: 1, len: c.t.length, k: c.k }); }
    if (dump.length < 60 && Math.random() < 0.0006) dump.push({ host, b: j.b, t: j.t, orig: o, jd: r.jd, pay: r.pay, elig: r.eligibility, company: r.company.map((c) => `[${c.k}] ${c.t.slice(0, 90)}`) }); });
  let storeChars = 0, once = 0, onceChars = 0; for (const e of S.companyStore.values()) { storeChars += e.len; if (e.n === 1) { once++; onceChars += e.len; } }
  out[host] = { jobs: S.jobs, postingsOnBoardsThatCanCount: pct(S.canCount, S.jobs), chars: { originalText: S.orig, newField: S.jd, newFieldShare: pct(S.jd, S.orig), setAsidePerJobIfStoredInEveryJob: S.companyChars, setAsideStoredOncePerCompany: storeChars, totalStoredShare: pct(S.jd + storeChars, S.orig) },
    newFieldLength: { p10: quant(S.jdLens, 0.1), p50: quant(S.jdLens, 0.5), p90: quant(S.jdLens, 0.9) }, over6000chars: { before: pct(S.origOver6k, S.jobs), after: pct(S.over6k, S.jobs) },
    payFound: pct(S.payJobs, S.jobs), eligibilityFound: pct(S.eligJobs, S.jobs), setAsideByKind: Object.fromEntries(top(S.kinds, 6).map(([k, v]) => [k, pct(v, S.companyChars)])),
    fallbackUsed: S.fb, warnings: { newFieldUnder400chars: pct(S.tiny, S.jobs), newFieldEmpty: S.empty, hadJobSectionsButLostThem: `${S.lostJobKinds} of ${S.hadJobKinds}`, setAsideBlocksSeenOnlyOnce: `${once} blocks, ${pct(onceChars, storeChars)}% of the company store` }, tinyExamples: S.tinyEx };
}
fs.writeFileSync("dump16.json", JSON.stringify(dump));
console.log(JSON.stringify(out, null, 1));
