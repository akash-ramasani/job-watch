import fs from "node:fs"; import { each, blocks, text } from "./lib.mjs"; import { extract, buildProfile, isHeading } from "./extract.mjs";
const [host, board, titleRe] = process.argv.slice(2); const re = new RegExp(titleRe, "i"); const all = []; 
await each(host, (j) => { if (j.b === board) all.push(j); });
const prof = buildProfile(all.map((j) => ({ t: j.t, blocks: blocks(j.h || "").map((x) => ({ t: x.text, h: isHeading(x) })) })));
const j = all.find((x) => re.test(x.t)); if (!j) { console.log("not found among", all.length, all.slice(0, 5).map((x) => x.t)); process.exit(); }
const pay = Array.isArray(j.pay) && j.pay.length ? j.pay.map((p) => `${p.title ? p.title + ": " : ""}${p.min_cents / 100}–${p.max_cents / 100} ${p.currency_type}`).join("; ") : null;
const r = extract([{ html: j.h }], prof, pay, j.t);
fs.writeFileSync(`one-${board}.json`, JSON.stringify({ title: j.t, original: text(j.h), ...r }, null, 1));
console.log(`board titles=${prof.titles} postings=${all.length} | original ${text(j.h).length} chars -> jd ${r.jd.length} chars | fallback=${!!r.fallback}`);
console.log("=== JD FIELD ===\n" + r.jd);
console.log("=== PAY ===\n" + r.pay.join("\n"));
console.log("=== ELIGIBILITY ===\n" + r.eligibility.map((e) => `[${e.kind}] ${e.sentence}`).join("\n"));
console.log("=== SET ASIDE (company store) ===\n" + r.company.map((c) => `[${c.k}] ${c.t.slice(0, 120)}${c.t.length > 120 ? "…" : ""}`).join("\n"));
