import { each, blocks } from "./lib.mjs"; import { extract, buildProfile, isHeading } from "./extract.mjs";
const boards = new Map(); const bySrc = {};
await each("other", (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(j.parts.map((p) => p.html || "").join("\n")).map((x) => ({ t: x.text, h: isHeading(x) })) }); });
const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps)); let longPay = [];
await each("other", (j) => { const r = extract(j.parts, profiles.get(j.b), null, j.t); const s = (bySrc[j.src] = bySrc[j.src] || { n: 0, orig: 0, jd: 0, pay: 0, fb: 0, boards: new Set() }); s.n++; s.boards.add(j.b);
  s.orig += r.kept.reduce((n, x) => n + x.t.length, 0) + r.company.reduce((n, c) => n + c.t.length, 0) + r.pay.join("").length; s.jd += r.jd.length; if (r.pay.length) s.pay++; if (r.fallback) s.fb++;
  for (const p of r.pay) if (p.length > 400) longPay.push(`${j.src} ${p.length}: ${p.slice(0, 120)} ... ${p.slice(-160)}`); });
console.log("longPay", longPay.length); console.log(longPay.sort(() => Math.random() - 0.5).slice(0, 8).join("\n"));
for (const [k, s] of Object.entries(bySrc).sort((a, b) => b[1].n - a[1].n)) console.log(`${k}|${s.boards.size}|${s.n}|${(s.jd / s.orig * 100).toFixed(0)}%|${(s.pay / s.n * 100).toFixed(0)}%|${s.fb}`);
