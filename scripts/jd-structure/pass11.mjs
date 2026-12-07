import { each, blocks, isHeading, norm, text, pct, top, quant } from "./lib.mjs"; import { classify } from "./classes.mjs";
const LANG = { de: /\b(und|der|die|das|wir|mit|für|sie|nicht|deine|unser)\b/gi, fr: /\b(et|les|des|nous|vous|pour|avec|une|votre|notre)\b/gi, es: /\b(y|los|las|para|con|una|nuestro|tu|que|del)\b/gi, pt: /\b(e|para|com|uma|você|nosso|não|dos|que|em)\b/gi, nl: /\b(en|het|een|van|voor|met|wij|je|onze|niet)\b/gi, en: /\b(and|the|you|our|with|for|will|are|your|we)\b/gi };
const out = {};
for (const host of ["greenhouse", "ashby"]) {
  const S = { jobs: 0, noHead: 0, noHeadLen: [], noHeadParas: [], noHeadLists: 0, lang: new Map(), nonEnHeadKnown: 0, nonEnHeads: 0, nonEnTop: new Map(), cjk: 0, oneHead: 0, headsButNoJobKind: 0, firstHeadPos: [], longPreamble: 0, noHeadEx: [] };
  await each(host, (j) => { S.jobs++; const bl = blocks(j.h || ""); const heads = bl.filter(isHeading); const tx = text(j.h);
    let best = "en", bestN = 0; const words = Math.max(1, tx.split(/\s+/).length); for (const [l, re] of Object.entries(LANG)) { const n = (tx.match(re) || []).length; if (n > bestN) { bestN = n; best = l; } }
    if (/[぀-ヿ一-鿿가-힯]/.test(tx.slice(0, 600)) && (tx.match(/[぀-ヿ一-鿿가-힯]/g) || []).length > tx.length * 0.15) best = "cjk";
    S.lang.set(best, (S.lang.get(best) || 0) + 1);
    if (best !== "en") for (const h of heads) { S.nonEnHeads++; const k = norm(h.text).replace(/[: ]+$/, ""); if (classify(k)) S.nonEnHeadKnown++; else S.nonEnTop.set(`${best}: ${h.text.slice(0, 40)}`, (S.nonEnTop.get(`${best}: ${h.text.slice(0, 40)}`) || 0) + 1); }
    if (!heads.length) { S.noHead++; S.noHeadLen.push(tx.length); S.noHeadParas.push(bl.length); if (bl.some((b) => b.li)) S.noHeadLists++; if (S.noHeadEx.length < 5 && Math.random() < 0.01) S.noHeadEx.push(`${j.b}: ${bl.slice(0, 3).map((b) => b.text.slice(0, 70)).join(" ¶ ")}`); return; }
    if (heads.length === 1) S.oneHead++;
    const kinds = heads.map((h) => classify(norm(h.text).replace(/[: ]+$/, ""))); if (!kinds.some((k) => ["responsibilities", "requirements", "preferred", "role"].includes(k))) S.headsButNoJobKind++;
    const first = bl.findIndex(isHeading); const pre = bl.slice(0, first).reduce((a, b) => a + b.text.length, 0); S.firstHeadPos.push(pre / Math.max(1, tx.length)); if (pre > 1500) S.longPreamble++; });
  out[host] = { jobs: S.jobs, language: Object.fromEntries(top(S.lang, 7).map(([k, v]) => [k, pct(v, S.jobs)])), nonEnglishHeadingsRecognised: pct(S.nonEnHeadKnown, S.nonEnHeads), topUnrecognisedNonEnglish: top(S.nonEnTop, 14).map(([k, v]) => `${v} ${k}`),
    noHeadings: { pctOfPostings: pct(S.noHead, S.jobs), medianChars: quant(S.noHeadLen, 0.5), medianParagraphs: quant(S.noHeadParas, 0.5), haveBulletLists: pct(S.noHeadLists, S.noHead), examples: S.noHeadEx },
    onlyOneHeading: pct(S.oneHead, S.jobs), headingsButNoneIsAJobKind: pct(S.headsButNoJobKind, S.jobs), textBeforeFirstHeading: { medianShare: +quant(S.firstHeadPos, 0.5).toFixed(2), p90Share: +quant(S.firstHeadPos, 0.9).toFixed(2), over1500chars: pct(S.longPreamble, S.jobs) } };
}
console.log(JSON.stringify(out, null, 1));
