// Greenhouse wrappers: content-intro, content-conclusion, content-pay-transparency.
import { each, text, pct, quant, top, norm } from "./lib.mjs";
const part = (h, cls) => { const out = []; const re = new RegExp(`<div[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>`, "gi"); let m;
  while ((m = re.exec(h))) { let depth = 1, i = re.lastIndex; const tag = /<(\/?)div\b[^>]*>/gi; tag.lastIndex = i; let t;
    while (depth && (t = tag.exec(h))) depth += t[1] ? -1 : 1; out.push(h.slice(i, t ? t.index : h.length)); } return out.join("\n"); };
const boards = new Map(); let jobs = 0; const share = { intro: [], concl: [], pay: [], body: [] }; const has = { intro: 0, concl: 0, pay: 0, none: 0, payField: 0, payFieldNoBlock: 0, payBlockNoField: 0 };
const kinds = new Map(); const K = [["eeo/legal", /equal opportunity|accommodat|without regard|e-?verify|protected|discriminat/i], ["privacy", /privacy|personal (information|data)|gdpr|ccpa/i], ["benefits", /benefits|401|health|pto|parental|perks|stipend/i], ["about company", /\babout (us|the company|[A-Z])|our mission|we are |founded/], ["pay", /\$\s?\d|salary|compensation/i], ["fraud warning", /scam|fraud|phishing|imperson/i], ["agencies", /agenc|recruiters|unsolicited/i], ["process", /interview|application process|next steps/i]];
const introKinds = new Map(); const roleInIntro = []; const samples = [];
await each("greenhouse", (j) => {
  jobs++; const h = j.h; const intro = text(part(h, "content-intro")), concl = text(part(h, "content-conclusion")), pay = text(part(h, "content-pay-transparency")); const all = text(h);
  if (intro) has.intro++; if (concl) has.concl++; if (pay) has.pay++; if (!intro && !concl && !pay) has.none++;
  const pf = Array.isArray(j.pay) && j.pay.length; if (pf) has.payField++; if (pf && !pay) has.payFieldNoBlock++; if (pay && !pf) has.payBlockNoField++;
  if (all.length) { share.intro.push(intro.length / all.length); share.concl.push(concl.length / all.length); share.pay.push(pay.length / all.length); share.body.push(1 - (intro.length + concl.length + pay.length) / all.length); }
  const b = boards.get(j.b) || { n: 0, intro: new Map(), concl: new Map() }; b.n++;
  if (intro) b.intro.set(intro, (b.intro.get(intro) || 0) + 1); if (concl) b.concl.set(concl, (b.concl.get(concl) || 0) + 1); boards.set(j.b, b);
  for (const [k, re] of K) { if (concl && re.test(concl)) kinds.set(k, (kinds.get(k) || 0) + 1); if (intro && re.test(intro)) introKinds.set(k, (introKinds.get(k) || 0) + 1); }
  if (intro && /responsibilit|qualification|requirements|what you.ll do|you will/i.test(intro)) roleInIntro.push(j.b);
});
let bIntro = 0, bConcl = 0, bSameIntro = 0, bSameConcl = 0, bMultiIntro = 0; const variants = [];
for (const [k, b] of boards) { if (b.n < 3) continue;
  if (b.intro.size) { bIntro++; const topN = Math.max(...b.intro.values()), tot = [...b.intro.values()].reduce((a, c) => a + c, 0); if (topN / tot >= 0.9) bSameIntro++; else { bMultiIntro++; variants.push(b.intro.size); } }
  if (b.concl.size) { bConcl++; const topN = Math.max(...b.concl.values()), tot = [...b.concl.values()].reduce((a, c) => a + c, 0); if (topN / tot >= 0.9) bSameConcl++; } }
const big = [...boards.values()].filter((b) => b.n >= 3).length;
const ri = new Map(); for (const b of roleInIntro) ri.set(b, (ri.get(b) || 0) + 1);
console.log(JSON.stringify({ jobs, pctJobs: { intro: pct(has.intro, jobs), conclusion: pct(has.concl, jobs), payBlock: pct(has.pay, jobs), noWrapperAtAll: pct(has.none, jobs), payField: pct(has.payField, jobs), payFieldButNoBlock: pct(has.payFieldNoBlock, jobs), payBlockButNoField: pct(has.payBlockNoField, jobs) },
  shareOfText: { intro: { mean: +(share.intro.reduce((a, c) => a + c, 0) / share.intro.length).toFixed(3), p90: +quant(share.intro, 0.9).toFixed(2) }, conclusion: { mean: +(share.concl.reduce((a, c) => a + c, 0) / share.concl.length).toFixed(3), p90: +quant(share.concl, 0.9).toFixed(2) }, body: { mean: +(share.body.reduce((a, c) => a + c, 0) / share.body.length).toFixed(3), p10: +quant(share.body, 0.1).toFixed(2) } },
  boardsWith3plusJobs: big, boards: { useIntro: bIntro, introSameIn90pct: bSameIntro, introVaries: bMultiIntro, variantsWhenVaries: { p50: quant(variants, 0.5), p90: quant(variants, 0.9) }, useConclusion: bConcl, conclusionSameIn90pct: bSameConcl },
  conclusionHolds: Object.fromEntries(top(kinds, 10).map(([k, v]) => [k, pct(v, has.concl)])), introHolds: Object.fromEntries(top(introKinds, 10).map(([k, v]) => [k, pct(v, has.intro)])),
  introWithRoleWords: { jobs: roleInIntro.length, pctOfIntros: pct(roleInIntro.length, has.intro), topBoards: top(ri, 8) } }, null, 1));
