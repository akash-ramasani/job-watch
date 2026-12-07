// Pay: structured fields vs text; forms; where it sits.
import { each, HOSTS, blocks, isHeading, norm, text, pct, top } from "./lib.mjs"; import { classify } from "./classes.mjs";
const CUR = "(?:US\\$|USD|CAD|C\\$|CA\\$|AUD|A\\$|GBP|EUR|SGD|S\\$|INR|\\$|£|€|₹|¥)";
const NUM = "\\d{1,3}(?:[,.]\\d{3})+(?:\\.\\d{2})?|\\d+(?:\\.\\d+)?\\s?[kK]\\b|\\d{2,6}(?:\\.\\d{2})?";
export const RANGE = new RegExp(`(${CUR})\\s?(${NUM})\\s*(?:${CUR})?\\s*(?:-|–|—|to|and|up to)\\s*(${CUR})?\\s?(${NUM})\\s*(USD|CAD|AUD|GBP|EUR|SGD|INR)?(?:\\s*(?:\\/|per|an?|a)\\s*(hour|hr|year|yr|annum|annually|month|week|day))?`, "gi");
const SINGLE = new RegExp(`(?:salary|pay|compensation|rate|wage|ote|base)[^.$£€]{0,60}(${CUR})\\s?(${NUM})`, "i");
const out = {};
for (const host of HOSTS) {
  const S = { jobs: 0, structured: 0, textRange: 0, either: 0, structOnly: 0, textOnly: 0, multi: 0, hourly: 0, cur: new Map(), under: new Map(), inWrapper: 0, singleOnly: 0, words: new Map(), ex: [], kNotation: 0, ote: 0, equityWord: 0, bonusWord: 0, locationSplit: 0 };
  await each(host, (j) => { S.jobs++;
    const html = host === "lever" ? [j.h, ...(j.lists || []).map((l) => `<h3>${l.text}</h3>${l.content}`), j.add, j.pay?.desc].filter(Boolean).join("\n") : j.h || "";
    const st = host === "greenhouse" ? Array.isArray(j.pay) && j.pay.length > 0 : host === "ashby" ? !!(j.pay && (j.pay.compensationTierSummary || j.pay.scrapeableCompensationSalarySummary || (j.pay.summaryComponents || []).length)) : !!(j.pay && (j.pay.range || j.pay.desc));
    if (st) S.structured++;
    let kind = null, found = 0, firstKind = null, wrap = false; const bl = blocks(html);
    for (const b of bl) { if (isHeading(b)) { kind = classify(norm(b.text).replace(/[: ]+$/, "")); }
      RANGE.lastIndex = 0; let m; while ((m = RANGE.exec(b.text))) { const lo = m[2], hi = m[4]; const v = (x) => parseFloat(x.replace(/[, ]/g, "")) * (/k/i.test(x) ? 1000 : 1); const a = v(lo), c = v(hi); if (!(c > a) || c > a * 6) continue; if (a < 10 && c < 10) continue;
        found++; if (!firstKind) { firstKind = kind || "(none/unknown)"; wrap = /content-(pay|conclusion|intro)/.test(b.cls) ? b.cls.match(/content-(pay|conclusion|intro)/)[0] : false; }
        const cur = (m[1] || "").toUpperCase(); S.cur.set(cur, (S.cur.get(cur) || 0) + 1); if (m[6] && /hour|hr/i.test(m[6])) S.hourly++; if (/k\b/i.test(lo + hi)) S.kNotation++; } }
    const tx = text(html);
    if (found) { S.textRange++; if (found > 1) S.multi++; S.under.set(firstKind, (S.under.get(firstKind) || 0) + 1); if (wrap) S.words.set(wrap, (S.words.get(wrap) || 0) + 1);
      if (/\bOTE\b|on[- ]target earnings/i.test(tx)) S.ote++; if (/\b(equity|stock options|rsus?)\b/i.test(tx)) S.equityWord++; if (/\bbonus\b/i.test(tx)) S.bonusWord++; if (found > 1 && /\b(new york|san francisco|california|colorado|washington|nyc|bay area|zone|tier|metro)\b/i.test(tx)) S.locationSplit++; }
    else if (SINGLE.test(tx)) S.singleOnly++;
    if (st || found) S.either++; if (st && !found) { S.structOnly++; } if (!st && found) S.textOnly++;
    if (!st && !found && S.ex.length < 8 && /\b(salary|pay range|compensation range)\b[^.]{0,80}\d/i.test(tx) && Math.random() < 0.01) S.ex.push(/[^.]{0,80}\b(salary|pay range|compensation range)\b[^.]{0,120}/i.exec(tx)[0].trim().slice(0, 190));
  });
  const n = S.jobs;
  out[host] = { jobs: n, pct: { payInApiField: pct(S.structured, n), rangeFoundInText: pct(S.textRange, n), either: pct(S.either, n), fieldButNotInText: pct(S.structOnly, n), textButNoField: pct(S.textOnly, n), singleFigureOnly: pct(S.singleOnly, n) },
    ofTextRanges: { moreThanOneRange: pct(S.multi, S.textRange), hourly: pct(S.hourly, S.textRange), writtenWithK: pct(S.kNotation, S.textRange), splitByLocation: pct(S.locationSplit, S.textRange), mentionsOTE: pct(S.ote, S.textRange), mentionsEquity: pct(S.equityWord, S.textRange), mentionsBonus: pct(S.bonusWord, S.textRange) },
    currency: Object.fromEntries(top(S.cur, 8).map(([k, v]) => [k, pct(v, [...S.cur.values()].reduce((a, c) => a + c, 0))])), firstRangeSitsUnder: Object.fromEntries(top(S.under, 9).map(([k, v]) => [k, pct(v, S.textRange)])), inGreenhouseWrapper: Object.fromEntries(top(S.words, 4).map(([k, v]) => [k, pct(v, S.textRange)])), missedExamples: S.ex };
}
console.log(JSON.stringify(out, null, 1));
