import { each, blocks, norm } from "./lib.mjs"; import { extract, buildProfile, isHeading } from "./extract.mjs";
const partsOf = (host, j) => host === "other" ? j.parts : [{ html: j.h }];
const pay = [], legal = [];
for (const host of ["other", "ashby"]) { const boards = new Map();
  await each(host, (j) => { let b = boards.get(j.b); if (!b) boards.set(j.b, (b = [])); b.push({ t: j.t, blocks: blocks(partsOf(host, j).map((p) => p.html || "").join("\n")).map((x) => ({ t: x.text, h: isHeading(x) })) }); }, { limit: 12000 });
  const profiles = new Map(); for (const [k, ps] of boards) profiles.set(k, buildProfile(ps));
  await each(host, (j) => { const prof = profiles.get(j.b); if (!prof) return; const r = extract(partsOf(host, j), prof, null, j.t);
    for (const p of r.pay) if (Math.random() < 0.01) pay.push(`${host === "other" ? j.src : host}: ${p.slice(0, 150)}`);
    for (const c of r.company) if (c.k === "legal" && c.t.length >= 80 && !(prof.shared.has(c.key)) && Math.random() < (host === "other" ? 0.25 : 0.02)) legal.push(`${host === "other" ? j.src : host}: ${c.t.slice(0, 260)}`); }, { limit: 12000 }); }
const pick = (a, n) => a.sort(() => Math.random() - 0.5).slice(0, n);
console.log("PAY (" + pay.length + ")\n" + pick(pay, 50).join("\n")); console.log("LEGAL (" + legal.length + ")\n" + pick(legal, 70).join("\n"));
