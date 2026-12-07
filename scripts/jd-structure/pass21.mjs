// Error rate. A posting is an ERROR when any of these holds:
//  E1 a block under a job heading (not pay, not legal wording the company repeats) is missing from the job field
//  E2 a block of 80+ characters found in fewer than 3 of the company's titles was set aside, and it is not legal wording
//  E3 the job field is under 200 characters although the posting has 600+ characters outside pay and legal wording
//  E4 a kept block is not word for word a block of the original, or kept blocks are out of order
// Reported separately: fallback used; legal wording set aside that the company does not repeat (to read by hand).
import fs from "node:fs"; import { each, blocks, norm, text, pct, top } from "./lib.mjs"; import { extract, buildProfile, isHeading, hash, isPayPara } from "./extract.mjs"; import { classify } from "./classes.mjs"; import { LEGAL, legalStrict, legalTopicTitle } from "./pass08lib.mjs";
const JOBK = new Set(["responsibilities", "requirements", "preferred", "role", "team", "eligibility", "logistics"]);
const partsOf = (host, j) => host === "lever" ? [{ html: j.h }, ...(j.lists || []).map((l) => ({ head: l.text, html: l.content })), { html: j.add }] : host === "other" ? j.parts : [{ html: j.h }];
const htmlOf = (parts) => parts.map((p) => (p.head ? `<h3>${p.head}</h3>` : "") + (p.html || "")).join("\n");
const out = {}; const hosts = process.argv.slice(2).length ? process.argv.slice(2) : ["greenhouse", "ashby", "lever"]; const legalUnique = [];
for (const host of hosts) {
  const boards = new Map();
  await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(htmlOf(partsOf(host, j))).map((x) => ({ t: x.text, h: isHeading(x) })) }); });
  const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps)); boards.clear();
  const S = { jobs: 0, E1: 0, E2: 0, E3: 0, E4: 0, any: 0, fallback: 0, legalUniqueJobs: 0, ex: { E1: [], E2: [], E3: [] }, bySrc: new Map() };
  await each(host, (j) => { const prof = profiles.get(j.b); const parts = partsOf(host, j); const r = extract(parts, prof, null, j.t); S.jobs++; if (r.fallback) S.fallback++;
    const kept = new Set(r.kept.map((k) => k.t)), payset = new Set(r.pay); const bl = blocks(htmlOf(parts)); let e1 = false, e2 = false, bodyChars = 0, lu = false;
    for (const part of parts) { // a board's part starts its own section, as in the extractor
      let kind = part.label === "company" ? "company" : part.head ? classify(norm(part.head).replace(/[: ]+$/, "")) || (part.label === "job" ? "role" : null) : part.label === "job" ? "role" : null;
      for (const b of blocks(part.html || "")) { if (isHeading(b)) { kind = classify(norm(b.text).replace(/[: ]+$/, "")); continue; }
        const key = hash(b.text), shared = b.text.length >= 25 && prof.shared.has(key), legal = shared ? LEGAL.test(b.text) : !legalTopicTitle(j.t) && legalStrict(b.text); if (!isPayPara(b.text) && !legal) bodyChars += b.text.length;
        if (kept.has(b.text) || payset.has(b.text)) continue;
        if (JOBK.has(kind) && !(legal && shared) && !isPayPara(b.text) && b.text.length >= 40) { e1 = true; if (S.ex.E1.length < 6) S.ex.E1.push(`${j.b} | ${j.t} | [${kind}] ${b.text.slice(0, 90)}`); }
        if (b.text.length >= 80 && prof.canCount && !shared) { if (!legal) { e2 = true; if (S.ex.E2.length < 6) S.ex.E2.push(`${j.b} | ${j.t} | [${kind}] ${b.text.slice(0, 90)}`); } else { lu = true; if (legalUnique.length < 600 && Math.random() < 0.03) legalUnique.push(`[${kind}] ${b.text.slice(0, 200)}`); } } } }
    const e3 = r.jd.length < 200 && bodyChars >= 600; if (e3 && S.ex.E3.length < 6) S.ex.E3.push(`${j.b} | ${j.t} | body ${bodyChars} jd ${r.jd.length}`);
    let pos = 0, e4 = false; const idx = bl.map((b) => b.text); for (const k of r.kept) { if (k.h && !idx.includes(k.t)) continue; const i = idx.indexOf(k.t, pos); if (i < 0) { e4 = true; break; } pos = i; }
    if (e1) S.E1++; if (e2) S.E2++; if (e3) S.E3++; if (e4) S.E4++; if (lu) S.legalUniqueJobs++;
    if (e1 || e2 || e3 || e4) { S.any++; if (host === "other") S.bySrc.set(j.src, (S.bySrc.get(j.src) || 0) + 1); } });
  out[host] = { postings: S.jobs, errors: { E1_jobTextMissing: S.E1, E2_uniqueTextSetAside: S.E2, E3_almostEmpty: S.E3, E4_notWordForWord: S.E4 }, postingsWithAnyError: S.any, errorRate: (S.any / S.jobs * 100).toFixed(3) + "%", fallbackUsed: `${S.fallback} (${pct(S.fallback, S.jobs)}%)`, postingsWithUnrepeatedLegalWordingSetAside: `${S.legalUniqueJobs} (${pct(S.legalUniqueJobs, S.jobs)}%)`, examples: S.ex, ...(host === "other" ? { errorsBySource: Object.fromEntries(S.bySrc) } : {}) };
}
fs.writeFileSync("legal-unique.json", JSON.stringify(legalUnique));
console.log(JSON.stringify(out, null, 1));
