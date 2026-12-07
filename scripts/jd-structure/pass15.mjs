// Postings that still lose their job sections or come out tiny: why?
import { each, blocks, norm, text, pct, top } from "./lib.mjs"; import { extract, buildProfile, isHeading, hash, baseTitle, isPayPara } from "./extract.mjs"; import { classify } from "./classes.mjs"; import { LEGAL } from "./legal.mjs";
const host = "greenhouse"; const boards = new Map();
await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x) })) }); });
const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps)); boards.clear();
const why = new Map(); const ex = []; let n = 0; const boardsHit = new Map();
await each(host, (j) => { const prof = profiles.get(j.b); const r = extract([{ html: j.h }], prof, null); const bl = blocks(j.h || ""); const o = text(j.h).length;
  const kinds = bl.filter(isHeading).map((h) => classify(norm(h.text).replace(/[: ]+$/, ""))); const had = kinds.some((k) => k === "responsibilities" || k === "requirements");
  const keptKinds = r.kept.filter((x) => x.h).map((x) => classify(norm(x.t).replace(/[: ]+$/, ""))); const lost = had && !keptKinds.some((k) => k === "responsibilities" || k === "requirements");
  if (!lost && !(r.jd.length < 400 && o > 1500)) return; n++; boardsHit.set(j.b, (boardsHit.get(j.b) || 0) + 1);
  // what took the text under job headings?
  let kind = null; const took = new Map();
  for (const b of bl) { if (isHeading(b)) { kind = classify(norm(b.text).replace(/[: ]+$/, "")); continue; } if (!["responsibilities", "requirements", "preferred", "role"].includes(kind)) continue;
    const key = hash(b.text); const c = isPayPara(b.text) ? "read as pay" : b.text.length >= 60 && prof.repeated.has(key) ? (b.li ? "kept (bullet)" : "repeated in half the titles") : LEGAL.test(b.text) && !b.li ? "legal wording" : "kept"; took.set(c, (took.get(c) || 0) + b.text.length); }
  const main = top(took, 1)[0]?.[0] || "no text under job headings"; why.set(main, (why.get(main) || 0) + 1);
  if (ex.length < 8 && Math.random() < 0.03) ex.push(`${j.b} | ${j.t} | ${main} | titles=${prof.titles} | ${bl.filter(isHeading).slice(0, 6).map((h) => h.text.slice(0, 24)).join(" ; ")}`); });
console.log(JSON.stringify({ postings: n, mainReason: Object.fromEntries(top(why, 8)), boardsMostAffected: top(boardsHit, 10), examples: ex }, null, 1));
