// The extractor: a posting -> { jd, pay, eligibility, company blocks }. Nothing is rewritten.
import crypto from "node:crypto"; import { blocks, isHeading as isH, norm } from "./lib.mjs"; import { classify } from "./classes.mjs"; import { eligibility } from "./elig.mjs"; import { LEGAL, legalStrict, legalTopicTitle } from "./pass08lib.mjs";
const PAY_WORD = /(\$|£|€)\s?\d|\b(salary|salaries|compensation|pay|paid|wage|hourly|bonus|equity|ote|commission|range|stipend|usd|cad|gbp|eur)\b/i;
export const hash = (t) => crypto.createHash("sha1").update(t).digest("base64url").slice(0, 12);
export const baseTitle = (t) => norm(String(t || "").replace(/\(.*?\)/g, " ").split(/\s[-–—|@]\s|,/)[0]).replace(/\b(senior|sr|junior|jr|staff|principal|lead|i{1,3}|iv|v|\d+)\b/g, " ").replace(/\s+/g, " ").trim();
const CUR = "(?:US\\$|USD|CAD|C\\$|CA\\$|AUD|A\\$|GBP|EUR|SGD|S\\$|INR|\\$|£|€|₹)";
const NUM = "\\d{1,3}(?:\\s?[,.]\\s?\\d{3})+(?:\\.\\d{2})?|\\d+(?:\\.\\d+)?\\s?[kK]\\b|\\d{2,6}(?:\\.\\d{2})?";
const RANGE = new RegExp(`(${CUR})\\s?(${NUM})\\s*(?:${CUR})?\\s*(?:-|–|—|to|and)\\s*(${CUR})?\\s?(${NUM})`, "i");
const RANGE_UNIT = new RegExp(`(${CUR})\\s?(${NUM})\\s*(?:\\/|per|an?)\\s*(?:hour|hr|year|yr|annum|month|week)\\s*(?:-|–|—|to|and)\\s*(${CUR})\\s?(${NUM})`, "i");
const RANGE_AFTER = new RegExp(`\\b(${NUM})\\s*(?:-|–|—|to)\\s*(${NUM})\\s?(USD|CAD|AUD|GBP|EUR|SGD)\\b`, "i");
const PAY_WORDS = /\b(salary|base pay|pay range|pay scale|compensation range|salary range|hourly (rate|range|wage)|annual (base|salary)|on[- ]target earnings|\bOTE\b|pay transparency|starting (pay|salary|rate)|target (base|salary|cash)|base (salary|compensation))\b/i;
const NOT_PAY = /\b(budget|stipend|reimburse|allowance|relocation|revenue|arr\b|funding|raised|valuation|series [a-f]\b|customers|learning|referral bonus|sign[- ]on)\b/i;
export function isPayPara(t) { if (t.length > 900) return false; const r = RANGE.test(t) || RANGE_AFTER.test(t) || RANGE_UNIT.test(t); if (r && (PAY_WORDS.test(t) || !NOT_PAY.test(t))) return true; return PAY_WORDS.test(t) && /\d/.test(t) && new RegExp(CUR).test(t) && !NOT_PAY.test(t); }
const PLAIN_HEAD = (b) => !b.li && b.text.length <= 60 && (/^[A-Z0-9][A-Z0-9 &/,'’:-]{4,}$/.test(b.text) || /^About [A-Z]/.test(b.text)) && !/[.!?]$/.test(b.text);
export const isHeading = (b) => isH(b) || PLAIN_HEAD(b);
const SET_ASIDE = new Set(["legal", "process", "benefits", "company"]);
const JOB_KINDS = new Set(["responsibilities", "requirements", "preferred", "role", "team", "eligibility", "logistics"]);
/** Per-company knowledge, built from all its postings: which paragraphs are the company's own repeated text. */
export function buildProfile(postings) {
  const titles = new Set(postings.map((p) => baseTitle(p.t))); const seenBy = new Map();
  for (const p of postings) { const bt = baseTitle(p.t); for (const b of p.blocks) { if (b.h || b.t.length < 25) continue; const k = hash(b.t); let s = seenBy.get(k); if (!s) seenBy.set(k, (s = new Set())); s.add(bt); } }
  const canCount = titles.size >= 5, half = Math.max(3, Math.ceil(titles.size * 0.5));
  const repeated = new Set(), shared = new Set(); // repeated: in half the titles; shared: in 3+ titles
  if (canCount) for (const [k, s] of seenBy) { if (s.size >= 3) shared.add(k); if (s.size >= half) repeated.add(k); }
  return { titles: titles.size, canCount, repeated, shared };
}
/** html parts -> ordered decisions. parts: [{ html, label? }] where label is the board's own name for the part. */
export function extract(parts, profile, apiPay, title = "") {
  const r = run(parts, profile, apiPay, title);
  // Floor: a posting that would keep almost nothing is not trusted to the rules. Keep it whole, minus pay and legal wording.
  const orig = r.kept.reduce((n, x) => n + x.t.length, 0) + r.company.reduce((n, c) => n + c.t.length, 0);
  if ((r.jd.length < 400 && orig > 1200) || (r.jd.length < 200 && orig >= 500)) return { ...run(parts, { titles: 0, canCount: false, repeated: new Set(), shared: new Set(), floor: true }, apiPay, title), fallback: true };
  return r;
}
function run(parts, profile, apiPay, title) {
  const legalJob = legalTopicTitle(title); // then only legal wording the company repeats is trusted
  const kept = [], company = [], pay = [], elig = []; let sawJobKind = false;
  // 1. Cut the posting into sections: a heading and the blocks under it (the text before the first heading is a section with no heading).
  const sections = [];
  for (const part of parts) {
    // A board's own part can carry a heading (Lever's lists, "Qualifications" on SmartRecruiters) and a label (company / job).
    const k0 = part.label === "company" ? "company" : part.head ? classify(norm(part.head).replace(/[: ]+$/, "")) || (part.label === "job" ? "role" : null) : part.label === "job" ? "role" : null;
    let cur = { head: part.head || null, kind: k0, blocks: [] }; sections.push(cur); if (JOB_KINDS.has(k0)) sawJobKind = true;
    for (const b of blocks(part.html || "")) {
      if (isHeading(b)) { cur = { head: b.text, kind: classify(norm(b.text).replace(/[: ]+$/, "")), blocks: [] }; sections.push(cur); if (JOB_KINDS.has(cur.kind)) sawJobKind = true; continue; }
      const key = hash(b.text);
      // Legal wording: the broad test when the company repeats the paragraph (two signals agree), the strict test when it does not.
      const legal = b.text.length >= 25 && profile.shared.has(key) ? LEGAL.test(b.text) : !legalJob && legalStrict(b.text);
      cur.blocks.push({ ...b, key, legal, payPara: isPayPara(b.text), wrapper: /content-(intro|conclusion)/.test(b.cls), payBlock: /content-pay-transparency/.test(b.cls),
        shared: b.text.length >= 25 && profile.shared.has(key), repeated: b.text.length >= 60 && profile.repeated.has(key) });
      for (const e of eligibility(b.text)) elig.push(e); // copied to the job wherever the sentence sits
    }
  }
  // 2. Decide section by section.
  for (const sec of sections) {
    const keep = [], aside = (b, k) => company.push({ k, t: b.text, key: b.key, head: sec.head || undefined });
    const total = sec.blocks.reduce((n, b) => n + b.text.length, 0) || 1, sharedChars = sec.blocks.reduce((n, b) => n + (b.shared ? b.text.length : 0), 0);
    const inWrapper = sec.blocks.length > 0 && sec.blocks.every((b) => b.wrapper);
    // Marked: the heading or the board says "company text". A job heading is never marked, wherever the board put it.
    const marked = !JOB_KINDS.has(sec.kind) && (SET_ASIDE.has(sec.kind) || inWrapper);
    // A marked section is company text when most of it is also found in the company's other jobs.
    // On a board too small to count, only a legal heading is trusted; in floor mode nothing is.
    const mostly = marked && !profile.floor && (profile.canCount ? sharedChars / total >= 0.5 : sec.kind === "legal");
    for (const b of sec.blocks) {
      // A long paragraph that mentions pay among other things stays in the job; only its pay sentences are copied to the pay field.
      if (b.payPara && !b.payBlock && b.text.length > 400) { const ps = b.text.split(/(?<=[.!?])\s+/).filter((x) => /(\$|£|€)\s?\d/.test(x)); pay.push(ps.length ? ps.join(" ") : b.text); if (b.legal && b.shared) aside(b, "legal"); else keep.push(b); continue; }
      if (b.payPara || ((b.payBlock || (sec.kind === "compensation" && PAY_WORD.test(b.text))) && !b.legal && !b.li && b.text.length <= 250)) { pay.push(b.text); continue; }
      // In such a section, what is shared goes, and so do its short lines; a long paragraph found in no other job stays in the job.
      if (mostly && (b.shared || b.text.length < 80 || (!profile.canCount && b.legal))) { aside(b, b.legal ? "legal" : SET_ASIDE.has(sec.kind) ? sec.kind : "company"); continue; }
      if (sec.kind === "compensation" && b.shared) { aside(b, b.legal ? "legal" : "benefits"); continue; } // perks listed under a pay heading
      if (b.li && JOB_KINDS.has(sec.kind)) { keep.push(b); continue; } // a bullet under a job heading always stays
      if (!profile.floor && b.repeated && !JOB_KINDS.has(sec.kind)) { aside(b, b.legal ? "legal" : "company"); continue; }
      // Legal wording: outside job sections it goes; inside one, only when the company repeats it (a trailing privacy line).
      if (!b.li && b.legal && (!JOB_KINDS.has(sec.kind) || b.shared)) { aside(b, "legal"); continue; }
      keep.push(b);
    }
    if (keep.length) { if (sec.head) kept.push({ h: true, t: sec.head }); for (const b of keep) kept.push(b.li ? { li: true, t: b.text } : { t: b.text }); }
  }
  const jd = kept.map((x) => (x.h ? `\n## ${x.t}` : x.li ? `- ${x.t}` : x.t)).join("\n").trim();
  return { jd, kept, company, pay: [...new Set([...(apiPay ? [apiPay] : []), ...pay])], eligibility: elig, sawJobKind };
}
