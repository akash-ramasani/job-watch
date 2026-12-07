// Invariants on the final rules: nothing lost, nothing rewritten.
import { each, blocks, text, pct } from "./lib.mjs"; import { extract, buildProfile, isHeading } from "./extract.mjs";
const out = {};
for (const host of ["greenhouse", "ashby"]) {
  const boards = new Map();
  await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x) })) }); });
  const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps)); boards.clear();
  const S = { jobs: 0, blocks: 0, accounted: 0, lostBlocks: 0, notVerbatim: 0, keptBlocks: 0, orderBroken: 0, eligNotInOriginal: 0, elig: 0, jdChars: 0, companyChars: 0, payChars: 0, headChars: 0, origChars: 0 };
  await each(host, (j) => { const r = extract([{ html: j.h }], profiles.get(j.b), null); S.jobs++; const bl = blocks(j.h || ""); const flat = text(j.h);
    const want = new Map(); for (const b of bl) { S.blocks++; S.origChars += b.text.length; want.set(b.text, (want.get(b.text) || 0) + 1); }
    const got = new Map(); const add = (t) => got.set(t, (got.get(t) || 0) + 1);
    for (const k of r.kept) { add(k.t); S.keptBlocks++; S.jdChars += k.t.length; } for (const c of r.company) { add(c.t); S.companyChars += c.t.length; } for (const p of r.pay) { add(p); S.payChars += p.length; }
    for (const [t, n] of want) { if ((got.get(t) || 0) >= 1) S.accounted += n; else S.lostBlocks += n; }
    // every kept block is, word for word, a block of the original, and in the original order
    let pos = 0, ordered = true; const idx = bl.map((b) => b.text);
    for (const k of r.kept) { const i = idx.indexOf(k.t, pos); if (i < 0) { if (!idx.includes(k.t)) S.notVerbatim++; else ordered = false; } else pos = i; }
    if (!ordered) S.orderBroken++;
    for (const e of r.eligibility) { S.elig++; if (!flat.includes(e.sentence)) S.eligNotInOriginal++; } });
  out[host] = { postings: S.jobs, blocksInOriginals: S.blocks, blocksAccountedFor: pct(S.accounted, S.blocks), blocksLost: S.lostBlocks, keptBlocks: S.keptBlocks, keptBlocksNotWordForWord: S.notVerbatim, postingsWithOrderChanged: S.orderBroken, eligibilitySentences: S.elig, eligibilityNotFoundVerbatim: S.eligNotInOriginal,
    whereTheTextWent: { newField: pct(S.jdChars, S.origChars), companyStore: pct(S.companyChars, S.origChars), payField: pct(S.payChars, S.origChars) } };
}
console.log(JSON.stringify(out, null, 1));
