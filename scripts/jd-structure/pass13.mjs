// Why did the new field come out empty or lose job sections? Attribute each set-aside block seen once to the rule that took it.
import { each, blocks, norm, text, pct, top } from "./lib.mjs"; import { extract, buildProfile, isHeading } from "./extract.mjs"; import { classify } from "./classes.mjs";
const boards = new Map(); const host = "greenhouse";
await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x) })) }); });
const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps)); boards.clear();
const cause = new Map(), headTaken = new Map(), emptyCause = new Map(); const ex = []; let empties = 0;
const seen = new Map();
await each(host, (j) => { const prof = profiles.get(j.b); const r = extract([{ html: j.h }], prof, null);
  for (const c of r.company) { const id = j.b + "|" + c.key; seen.set(id, (seen.get(id) || 0) + 1); } });
await each(host, (j) => { const prof = profiles.get(j.b); const r = extract([{ html: j.h }], prof, null); const bl = blocks(j.h || "");
  for (const c of r.company) { if (seen.get(j.b + "|" + c.key) > 1 || c.t.length < 60) continue;
    const b = bl.find((x) => x.text === c.t); const wrapper = b && /content-(intro|conclusion)/.test(b.cls);
    const why = c.head !== undefined || ["benefits", "process"].includes(c.k) || (c.k === "company" && !c.where && !wrapper) ? `heading says ${c.k}` : wrapper ? (prof.canCount ? "wrapper+repeated" : "wrapper on a board too small to count") : c.k === "legal" ? "legal wording" : "repeated";
    cause.set(why, (cause.get(why) || 0) + c.t.length);
    if (c.head) headTaken.set(norm(c.head).slice(0, 50), (headTaken.get(norm(c.head).slice(0, 50)) || 0) + 1); }
  if (!r.jd.length && text(j.h).length > 1200) { empties++; const heads = bl.filter(isHeading).map((h) => `${h.text.slice(0, 28)}→${classify(norm(h.text).replace(/[: ]+$/, ""))}`); const inWrap = bl.filter((b) => /content-(intro|conclusion)/.test(b.cls)).length / Math.max(1, bl.length);
    const why = inWrap > 0.8 ? "whole posting inside a wrapper" : !heads.length ? "no headings; all paragraphs repeated or legal" : heads.every((h) => /→(company|benefits|legal|process|compensation)$/.test(h)) ? "every heading read as company/benefits/legal/pay" : "other";
    emptyCause.set(why, (emptyCause.get(why) || 0) + 1); if (ex.length < 10 && Math.random() < 0.06) ex.push(`${j.b} | ${j.t} | ${why} | canCount=${prof.canCount} titles=${prof.titles} | ${heads.slice(0, 7).join(" ; ")}`); } });
const tot = [...cause.values()].reduce((a, c) => a + c, 0);
console.log(JSON.stringify({ seenOnceSetAsideText_byRule: Object.fromEntries(top(cause, 8).map(([k, v]) => [k, pct(v, tot)])), headingsWhoseOnceOnlyTextWasSetAside: top(headTaken, 45).map(([k, v]) => `${v} ${k}`), emptyPostings: empties, emptyBecause: Object.fromEntries(emptyCause), examples: ex }, null, 1));
