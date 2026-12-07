import { each, blocks, isHeading, norm, pct, top } from "./lib.mjs"; import { classify } from "./classes.mjs"; import { eligibility } from "./elig.mjs"; import { LEGAL } from "./legal.mjs";
const out = {};
for (const host of ["greenhouse", "ashby"]) {
  const S = { jobs: 0, with: 0, kinds: new Map(), kindJobs: new Map(), inLegalPara: 0, inWrapper: 0, n: 0, under: new Map(), bullet: 0, ex: {} };
  await each(host, (j) => { S.jobs++; let kind = null; const seen = new Set();
    for (const b of blocks(j.h || "")) { if (isHeading(b)) { kind = classify(norm(b.text).replace(/[: ]+$/, "")); continue; }
      for (const e of eligibility(b.text)) { S.n++; S.kinds.set(e.kind, (S.kinds.get(e.kind) || 0) + 1); seen.add(e.kind); if (LEGAL.test(b.text)) S.inLegalPara++; if (/content-(conclusion|intro)/.test(b.cls)) S.inWrapper++; if (b.li) S.bullet++;
        S.under.set(kind || "(none)", (S.under.get(kind || "(none)") || 0) + 1);
        const ex = (S.ex[e.kind] = S.ex[e.kind] || []); if (ex.length < 5 && Math.random() < 0.004) ex.push(e.sentence.slice(0, 150)); } }
    if (seen.size) S.with++; for (const k of seen) S.kindJobs.set(k, (S.kindJobs.get(k) || 0) + 1); });
  out[host] = { jobs: S.jobs, postingsWithAStatement: pct(S.with, S.jobs), postingsByKind: Object.fromEntries(top(S.kindJobs, 8).map(([k, v]) => [k, pct(v, S.jobs)])), ofStatements: { insideALegalParagraph: pct(S.inLegalPara, S.n), insideGreenhouseWrapper: pct(S.inWrapper, S.n), inABullet: pct(S.bullet, S.n) }, sitsUnder: Object.fromEntries(top(S.under, 8).map(([k, v]) => [k, pct(v, S.n)])), examples: S.ex };
}
console.log(JSON.stringify(out, null, 1));
