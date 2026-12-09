"use strict";
/**
 * The job field of a posting: what the company wrote about the job, word for word, with the pay wording,
 * the who-can-apply sentences and the company's own repeated text (about us, benefits, legal, hiring process)
 * taken out and stored apart. Nothing is rewritten.
 *
 * The rules, what was tried and why, and the measurements are in docs/jd-structure/RULES.md.
 * This file is scripts/jd-structure/{lib,classes,elig,pass08lib,extract}.mjs joined, plus the stored
 * per-company counts (a board is not read whole on every run, so the counts are kept between runs).
 */
const crypto = require("node:crypto");

// ---------------------------------------------------------------- reading a posting as blocks
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", bull: "•", hellip: "…", middot: "·", trade: "™", reg: "®", copy: "©" };
const decode = (s) => String(s || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) && c > 0 && c < 0x10ffff ? String.fromCodePoint(c) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
// Inline tags vanish (so "customers</span>." stays "customers."); block tags become a space. Nothing else changes the words.
const text = (html) => decode(String(html || "").replace(/<\/?(span|strong|b|em|i|u|a|sub|sup|font|code|mark|small|s|abbr|label)\b[^>]*>/gi, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const BLOCK = "p|div|h[1-6]|li|ul|ol|section|article|table|tr|td|th|blockquote|hr|header|footer";
/** HTML -> ordered blocks: { tag, cls (classes of the nearest classed ancestor div), text, bold (whole block is bold/underlined), li } */
function blocks(html) {
  const out = []; const stack = [];
  const h = String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const re = new RegExp(`<(/?)(${BLOCK})\\b([^>]*)>`, "gi");
  let last = 0, cur = { tag: "p", cls: "" };
  const flush = (end) => {
    const raw = h.slice(last, end);
    for (const piece of raw.split(/\n{1,}/)) {
      const t = text(piece); if (!t) continue;
      // Empty or dangling italic/underline/span tags around a bold line do not make it a sentence (Otter, 2026-12-09:
      // "<strong>What you’ll do</strong><em><br></em>" was read as text and set aside with the company section above it).
      const inner = piece.replace(/<(?!\/?(strong|b|u|em|i|span)\b)[^>]+>/gi, "").replace(/<(em|i|u|span)\b[^>]*>\s*<\/\1>/gi, "")
        .replace(/(<(em|i|u|span)\b[^>]*>\s*)+$/i, "").replace(/^(\s*<\/(em|i|u|span)>)+/i, "").trim();
      const bold = /^(\s*<(span|em|i|u)[^>]*>)*\s*<(strong|b)\b[^>]*>[\s\S]*<\/(strong|b)>\s*(<\/(span|em|i|u)>\s*)*:?\s*$/i.test(inner) && !/<\/(strong|b)>[\s\S]*\S[\s\S]*<(strong|b)\b/i.test(inner.replace(/<\/(strong|b)>\s*<(strong|b)\b[^>]*>/gi, ""));
      out.push({ tag: cur.tag, cls: stack.map((s) => s.cls).filter(Boolean).join(" "), text: t, bold, li: stack.some((s) => s.tag === "li") });
    }
  };
  let m;
  while ((m = re.exec(h))) {
    flush(m.index); last = re.lastIndex;
    const tag = m[2].toLowerCase(), close = m[1] === "/";
    if (close) { const i = stack.map((s) => s.tag).lastIndexOf(tag); if (i >= 0) stack.length = i; cur = { tag: stack.at(-1)?.tag || "p" }; }
    else if (tag !== "hr") { const cls = /class\s*=\s*["']([^"']*)["']/i.exec(m[3])?.[1] || ""; stack.push({ tag, cls }); cur = { tag }; }
  }
  flush(h.length);
  return out;
}
/** Is this block a section heading? h1-h6, or a short all-bold line, or a short line ending in a colon. */
const isH = (b) => /^h[1-6]$/.test(b.tag) || (!b.li && b.text.length <= 80 && (b.bold || /^[A-Z][^.!?]{2,60}:$/.test(b.text)));
const norm = (s) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' &/+-]+/g, " ").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- heading kinds
// Canonical section classes, by heading text (normalised, lower case). First match wins, in this order.
const CLASSES = [
  ["responsibilities", /\b(what you(('| wi)ll)? get to (do|work on|build)|what you get to do|get to do every day)\b/],
  ["role", /\b(why you(('| wi)ll)? love (this|the) (role|job|position)|about the work|the work|job'?s mission|mission of (the|this) (role|job)|why this (role|job|team) (matters|exists))\b/],
  ["legal", /\b(equal (employment )?opportunit|eeo\b|e-?verify|privacy|accommodation|disclaimer|diversity|inclusion|\bdei\b|belonging|fair chance|background check|drug[- ]free|notice to (applicants|candidates|recruit)|recruit(ing|ment) (agenc|fraud|scam)|agenc(y|ies)|fraud|scam|pay transparency (notice|non)|affirmative action|at-will|export control(?! requirements)|code of conduct|candidate (privacy|data)|data (privacy|protection)|applicant privacy|ccpa|gdpr|know your rights|reasonable adjustment|vaccin|e verify)/],
  ["eligibility", /\b(itar|clearance|work authori[sz]ation|visa|sponsorship|citizenship|export (control|compliance) requirements|eligib|right to work|security requirements)/],
  ["compensation", /\b(compensation|salary|pay( range| scale| rate| band|\b)|total rewards?|base pay|wage|remuneration|ote\b|on-target|equity|stock options|rewards)/],
  ["benefits", /\b(benefits?|perks?|what we offer|we offer|what'?s in it for you|what you(('| wi)ll)? get|why you'?ll love|what we provide|our offer|in return|time off|wellness|what we give|how we (support|take care)|taking care of you)/],
  ["process", /\b(interview(ing)? process|hiring process|how to apply|application process|next steps|what to expect|recruit(ing|ment) process|our process|apply now|to apply|selection process|timeline)/],
  ["preferred", /\b(prefer(red|ably)?|nice[- ]to[- ]haves?|bonus|plus(es)?\b|desired|desirable|good to have|extra credit|ideal(ly)?|stand out|sets you apart|brownie|icing|would be (great|nice)|even better|advantage|not required)/],
  ["requirements", /\b(qualifications?|requirements?|required|what (we'?re|we are) looking for|who (we'?re|we are) looking for|who you are|about you|what you('ll)? bring|you bring|must[- ]haves?|you have|you(’|')?ve|what you('ll)? need|what you have|skills|experience|education|competenc|knowledge|background|you are|you might be|you should|you may be a (good )?fit|your profile|what it takes|we'?re looking for|looking for|credentials|certifications?|expertise|abilities|your (skills|experience|background)|who we look for|what we look for|minimum|basic|ideal candidate|the candidate|you'?ll need|profile|fit if)/],
  ["responsibilities", /\b(responsibilit|what you(('| wi)ll)? (do|be doing|own|work on|accomplish|drive|build|achieve|tackle|deliver|focus on)|you will|you'?ll|duties|key (activities|accountabilit|tasks|areas|deliverables)|accountabilit|day[- ]to[- ]day|a day in the life|your (role|impact|mission|responsibilities|work|day|tasks|job|contribution)|in this role|the job|what success looks like|success (in this role|looks like|measures)|how you(('| wi)ll)? (make an impact|contribute|spend)|essential (functions|duties)|scope|objectives|outcomes|first \d+ (days|months)|30[ /-]60[ /-]90|areas of (focus|ownership|responsibility)|tasks|functions|deliverables|impact you|what you('ll)? (be|get to))/],
  ["team", /\b(about the team|the team|our team|team overview|meet the team|your team|who you'?ll work with|the (group|org|department)|about (the )?(department|group|org))/],
  ["role", /\b(about the (role|job|position|opportunity)|about this (role|job|position|opportunity)|the (role|position|opportunity|job|challenge)|role (overview|summary|description|purpose)|job (summary|description|overview|purpose|title)|position (summary|overview|description|purpose)|overview|summary|opportunity|introduction|description|purpose|why this role|role|position|the gig|mission of the role|what is the role)/],
  ["company", /\b(about (us|the company|our company)|who we are|company (overview|description|profile|summary)|our (mission|values|culture|story|vision|company|purpose|principles|commitment|approach|product|tech|stack)|mission|values|culture|how we work|why (join|work)|why us|what we believe|what we do|life at|working (at|here|with us)|the company|we are|come work with us|join us|about [a-z0-9&.' -]{2,40}$|how we'?re different|our team values|vision)/],
  ["logistics", /\b(location|work (environment|location|schedule|arrangement|model|conditions|setting|hours)|physical (requirements|demands)|schedule|travel|logistics|language|hours|shift|hybrid|remote|on-?site|office|reporting (to|structure|line)|reports to|employment type|job type|start date|duration|contract|department|working (conditions|hours)|where you'?ll work|relocation|additional information|other duties|supervis)/],
];
function classify(h) { for (const [c, re] of CLASSES) if (re.test(h)) return c; return null; }

// ---------------------------------------------------------------- who can apply
// Strict eligibility statements: a sentence that states a condition of THIS job or company.
const EEO_LIST = /\b(race|color|religion|creed|sex|gender|sexual orientation|national origin|ancestry|disability|veteran|marital|age)\b[^.]{0,200}\b(race|color|religion|creed|sex|gender|sexual orientation|national origin|ancestry|disability|veteran|marital|age)\b/i;
const ELIG_STRICT = [
  ["sponsorship", /\b((will|does|do|can|is|are)(\s+not|n'?t)|unable to|cannot|no)\b[^.]{0,60}\b(sponsor\w*|visa)\b|\b(visa|immigration|employment|work) sponsorship\b[^.]{0,80}\b(not|unavailable|available|offered|provided|eligible|considered|required)\b|\bsponsor(ship)?\b[^.]{0,40}\b(h-?1b|visa|work authori[sz]ation|employment)\b|\bwithout (the need for |requiring )?(current or future )?(visa )?sponsorship\b|\b(we|company) (will|can|do|are able to) (offer|provide|consider) (visa|immigration) sponsor/i],
  ["work authorization", /\b(must|should|need to|required to|have to)\b[^.]{0,40}\b(be )?(legally )?(authori[sz]ed|eligible|permitted|entitled)\b[^.]{0,30}\bto work\b|\b(legal(ly)?|valid|current|proof of) (work authori[sz]ation|right to work|authori[sz]ation to work)\b|\bwork authori[sz]ation\b[^.]{0,40}\b(required|must|needed)\b|\bright to work in\b/i],
  ["citizenship", /\b(must|required|requires|need|only|limited to|restricted to)\b[^.]{0,60}\b(u\.?s\.?|united states|us|american|canadian|uk|british|australian) (citizen(s|ship)?|person(s)?|national(s)?)\b|\b(u\.?s\.?|united states) citizen(s|ship)?\b[^.]{0,40}\b(required|only|must|is a requirement)\b|\bu\.?s\.? person(s)?\b|\b(lawful )?permanent resident\b|\bgreen card (holder|required)/i],
  ["clearance", /\b(security )?clearance\b[^.]{0,60}\b(required|must|eligib|obtain|maintain|active|current|hold|ability to)\b|\b(must|ability to|able to|required to|eligible to)\b[^.]{0,40}\b(obtain|hold|maintain|possess|have)\b[^.]{0,30}\b(a |an )?(security |government )?clearance\b|\b(active|current) (ts\/sci|top secret|secret|public trust|dod|doe)\b|\bts\/sci\b|\b(top secret|secret) (security )?clearance\b|\bpolygraph\b/i],
  ["export control", /\bitar\b|\bexport[- ]control(led|s)?\b|\bear\b[^.]{0,30}\bregulations\b|\bexport administration regulations\b/i],
  ["location requirement", /\b(must|required to|need to|expected to|have to)\b[^.]{0,40}\b(be (located|based)|reside|live|relocate|work (on-?site|from (the|our) office|in[- ]person))\b|\b(on-?site|in[- ]office|in[- ]person)\b[^.]{0,30}\b(\d|five|four|three|two) days\b|\b(\d|five|four|three|two) days (a|per) week\b[^.]{0,30}\b(office|on-?site|in[- ]person)\b|\bnot (a )?remote\b|\brelocation (is )?(required|assistance (is )?(not )?(available|provided|offered))\b/i],
];
/** Sentences of a paragraph that state an eligibility fact: [{ kind, sentence }]. */
function eligibility(text) {
  const out = [];
  for (const s of String(text).split(/(?<=[.!?;])\s+(?=[A-Z("])|\s*[•·]\s*/)) {
    if (s.length < 15 || s.length > 600) continue;
    for (const [kind, re] of ELIG_STRICT) { if (!re.test(s)) continue; if (kind === "citizenship" && EEO_LIST.test(s) && !/\b(must|required|requires|only)\b/i.test(s)) continue; out.push({ kind, sentence: s.trim() }); break; }
  }
  return out;
}

// ---------------------------------------------------------------- legal wording
const LEGAL = /\b(equal[- ]opportunity|equal employment|affirmative action|without regard to|regardless of (race|gender|age)|protected (veteran|characteristic|class|status)|reasonable accommodation|request an? accommodation|accommodations? (for|to|during|are available)|e-?verify|fair chance|arrest and conviction|criminal (histor|record)|background (check|screen)|drug (test|screen|free)|privacy (notice|policy|statement)|privacy[- ]related|privacy@|we (collect|process|use|retain) (your )?(personal|pi\b)|collect personal information|personal (information|data) (we|is|will|you)|by (submitting|applying)[^.]{0,40}(you|application)|recruit(ment|ing) (fraud|scam)|fraudulent (job|offer|recruit)|never ask (for|you)|unsolicited (resumes?|cvs?|applications)|third[- ]party (recruit|agenc)|staffing agenc|search firms?|at-will|eeo is the law|know your rights|pay transparency nondiscrimination|we (celebrate|value|embrace|are committed to) diversity|committed to (building|creating|fostering) (a |an )?(diverse|inclusive)|all qualified applicants|qualified applicants will receive|do(es)? not discriminate|we encourage (you|everyone|people|candidates)[^.]{0,60}apply|don'?t meet (every|all|100%)|even if (you|your)[^.]{0,60}(don'?t|do not)[^.]{0,40}(meet|match|check))/i;

// Strict legal test, for a paragraph the company does NOT repeat: only hard legal phrases count (not "apply even if you
// don't meet every requirement"), most of the paragraph must be legal sentences, and it must not also say something about the job or pay.
const LEGAL_HARD = /\b(equal[- ]opportunity|equal employment|affirmative action|without regard to|protected (veteran|characteristic|class|status)|reasonable accommodations?|request an? accommodation|e-?verify|fair chance|arrest and conviction|privacy (notice|policy|statement)|we (collect|process|use|retain) (your )?(personal|pi\b)|collect personal information|recruit(ment|ing) (fraud|scam)|fraudulent (job|offer|recruit)|never ask (for|you)|unsolicited (resumes?|cvs?|applications|approaches)|third[- ]party (recruit|agenc)|staffing agenc|search firms?|do(es)? not discriminate|prohibits? discrimination|all qualified applicants|qualified applicants will receive|know your rights|eeo is the law|lie detector|polygraph)\b/i;
const JOB_SIGNAL = /(\$|£|€)\s?\d|\b(we are (looking|seeking|hiring)|looking to hire|is required|are required|you will|you'll|responsibilit|years? of experience|experience (in|with)|portfolio|this role|the role|reports? to|on-target|ote\b|pay range|salary|per hour|report(s|ing) (directly )?to|the mission of|applicants? (should|must) submit|to apply|letter of (interest|application)|curriculum vitae|cover letter|resume|transcripts?|references|work address|location:|position|duties|schedule|shift)\b/i;
function legalStrict(t) {
  if (JOB_SIGNAL.test(t)) return false;
  const sents = String(t).split(/(?<=[.!?])\s+/).filter((x) => x.length > 20); if (!sents.length) return LEGAL_HARD.test(t);
  const legalChars = sents.filter((x) => LEGAL_HARD.test(x)).reduce((n, x) => n + x.length, 0), all = sents.reduce((n, x) => n + x.length, 0);
  return legalChars / all >= 0.5;
}

// A job whose own subject is equal opportunity, compliance, privacy or accommodation: its description reads like legal wording.
const legalTopicTitle = (t) => /\b(equal opportunity|eeo|affirmative action|title ix|civil rights|compliance|privacy|accessibility|accommodations?|disabilit|diversity|inclusion|counsel|attorney|legal|paralegal|ombuds)/i.test(String(t || ""));

// ---------------------------------------------------------------- the extractor
// The extractor: a posting -> { jd, pay, eligibility, company blocks }. Nothing is rewritten.
const PAY_WORD = /(\$|£|€)\s?\d|\b(salary|salaries|compensation|pay|paid|wage|hourly|bonus|equity|ote|commission|range|stipend|usd|cad|gbp|eur)\b/i;
const hash = (t) => crypto.createHash("sha1").update(t).digest("base64url").slice(0, 10).replace(/[-_]/g, "x");
const baseTitle = (t) => norm(String(t || "").replace(/\(.*?\)/g, " ").split(/\s[-–—|@]\s|,/)[0]).replace(/\b(senior|sr|junior|jr|staff|principal|lead|i{1,3}|iv|v|\d+)\b/g, " ").replace(/\s+/g, " ").trim();
const CUR = "(?:US\\$|USD|CAD|C\\$|CA\\$|AUD|A\\$|GBP|EUR|SGD|S\\$|INR|\\$|£|€|₹)";
const NUM = "\\d{1,3}(?:\\s?[,.]\\s?\\d{3})+(?:\\.\\d{2})?|\\d+(?:\\.\\d+)?\\s?[kK]\\b|\\d{2,6}(?:\\.\\d{2})?";
const RANGE = new RegExp(`(${CUR})\\s?(${NUM})\\s*(?:${CUR})?\\s*(?:-|–|—|to|and)\\s*(${CUR})?\\s?(${NUM})`, "i");
const RANGE_UNIT = new RegExp(`(${CUR})\\s?(${NUM})\\s*(?:\\/|per|an?)\\s*(?:hour|hr|year|yr|annum|month|week)\\s*(?:-|–|—|to|and)\\s*(${CUR})\\s?(${NUM})`, "i");
const RANGE_AFTER = new RegExp(`\\b(${NUM})\\s*(?:-|–|—|to)\\s*(${NUM})\\s?(USD|CAD|AUD|GBP|EUR|SGD)\\b`, "i");
const PAY_WORDS = /\b(salary|base pay|pay range|pay scale|compensation range|salary range|hourly (rate|range|wage)|annual (base|salary)|on[- ]target earnings|\bOTE\b|pay transparency|starting (pay|salary|rate)|target (base|salary|cash)|base (salary|compensation))\b/i;
const NOT_PAY = /\b(budget|stipend|reimburse|allowance|relocation|revenue|arr\b|funding|raised|valuation|series [a-f]\b|customers|learning|referral bonus|sign[- ]on)\b/i;
// A long paragraph is pay only through one of its sentences (2026-12-09: Skydio's "The annual base salary range
// for this position is $105,000 - 125,000*" sits in a 1,100-character compensation paragraph and was lost).
function isPayPara(t) { if (t.length > 900) return t.split(/(?<=[.!?])\s+/).some((x) => x.length <= 900 && PAY_WORDS.test(x) && isPayPara(x)); const r = RANGE.test(t) || RANGE_AFTER.test(t) || RANGE_UNIT.test(t); if (r && (PAY_WORDS.test(t) || !NOT_PAY.test(t))) return true; return PAY_WORDS.test(t) && /\d/.test(t) && new RegExp(CUR).test(t) && !NOT_PAY.test(t); }
const PLAIN_HEAD = (b) => !b.li && b.text.length <= 60 && (/^[A-Z0-9][A-Z0-9 &/,'’:-]{4,}$/.test(b.text) || /^About [A-Z]/.test(b.text)) && !/[.!?]$/.test(b.text);
const isHeading = (b) => isH(b) || PLAIN_HEAD(b);
const SET_ASIDE = new Set(["legal", "process", "benefits", "company"]);
const JOB_KINDS = new Set(["responsibilities", "requirements", "preferred", "role", "team", "eligibility", "logistics"]);
/** Per-company knowledge, built from all its postings: which paragraphs are the company's own repeated text. */
function buildProfile(postings) {
  const titles = new Set(postings.map((p) => baseTitle(p.t))); const seenBy = new Map();
  for (const p of postings) { const bt = baseTitle(p.t); for (const b of p.blocks) { if (b.h || b.t.length < 25) continue; const k = hash(b.t); let s = seenBy.get(k); if (!s) seenBy.set(k, (s = new Set())); s.add(bt); } }
  const canCount = titles.size >= 5, half = Math.max(3, Math.ceil(titles.size * 0.5));
  const repeated = new Set(), shared = new Set(); // repeated: in half the titles; shared: in 3+ titles
  if (canCount) for (const [k, s] of seenBy) { if (s.size >= 3) shared.add(k); if (s.size >= half) repeated.add(k); }
  return { titles: titles.size, canCount, repeated, shared };
}
/** html parts -> ordered decisions. parts: [{ html, label? }] where label is the board's own name for the part. */
function extract(parts, profile, apiPay, title = "") {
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
      // LinkedIn's recruiter tags ("#LI-Onsite", "#LI-DNI") are no part of the job (Otter, 2026-12-09: the tag kept a
      // closing "Ready to join us…?" heading in the job text).
      if (/^(#LI-[\w-]+[\s,]*)+$/i.test(b.text)) continue;
      const key = hash(b.text);
      // Legal wording: the broad test when the company repeats the paragraph (two signals agree), the strict test when it does not.
      const legal = b.text.length >= 25 && profile.shared.has(key) ? LEGAL.test(b.text) : !legalJob && legalStrict(b.text);
      cur.blocks.push({ ...b, key, legal, payPara: isPayPara(b.text), wrapper: /content-(intro|conclusion)/.test(b.cls), payBlock: /content-pay-transparency/.test(b.cls),
        shared: b.text.length >= 25 && profile.shared.has(key), repeated: b.text.length >= 60 && profile.repeated.has(key) });
      for (const e of eligibility(b.text)) elig.push(e); // copied to the job wherever the sentence sits
    }
  }
  // 2. Decide section by section. A heading with nothing under it before the next heading ("What You’ll Do" right
  // above a bold sub-heading) is kept with the section that follows, when that section stays.
  let emptyHead = null;
  for (const sec of sections) {
    if (!sec.blocks.length) { if (sec.head) emptyHead = sec.head; continue; }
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
    if (keep.length) {
      if (emptyHead && JOB_KINDS.has(classify(norm(emptyHead).replace(/[: ]+$/, "")) || sec.kind)) kept.push({ h: true, t: emptyHead });
      if (sec.head) kept.push({ h: true, t: sec.head });
      for (const b of keep) kept.push(b.li ? { li: true, t: b.text } : { t: b.text });
    }
    emptyHead = null;
  }
  const jd = kept.map((x) => (x.h ? `\n## ${x.t}` : x.li ? `- ${x.t}` : x.t)).join("\n").trim();
  return { jd, kept, company, pay: [...new Set([...(apiPay ? [apiPay] : []), ...pay])], eligibility: elig, sawJobKind };
}

// ---------------------------------------------------------------- counts kept between runs
// A board is not read whole on every run, so what a company repeats is counted as postings arrive:
// for each paragraph, in how many DISTINCT job titles it was seen. A title is counted once (its first posting).
const MAX_TITLES = 3000, MAX_COUNTS = 6000, MAX_BLOCKS = 400, MAX_BLOCK_CHARS = 500000, JD_MAX_CHARS = 12000;
const titleKey = (t) => crypto.createHash("sha1").update(baseTitle(t)).digest("base64url").slice(0, 6);
/** The stored document -> { titles: Set, counts: Map }. */
function loadState(data) {
  const titles = new Set(String(data?.titles || "").split(",").filter(Boolean));
  const counts = new Map();
  for (const pair of String(data?.counts || "").split(";")) { const i = pair.lastIndexOf(":"); if (i > 0) counts.set(pair.slice(0, i), Number(pair.slice(i + 1)) || 0); }
  return { titles, counts };
}
/** { titles, counts } -> the fields to store (two strings: Firestore would index a map's every entry). */
function saveState(state) {
  let entries = [...state.counts.entries()];
  // Too many: paragraphs seen once are mostly one job's own text, then those seen twice. Dropping them only makes the rules keep more.
  for (const min of [2, 3]) if (entries.length > MAX_COUNTS) entries = entries.filter(([, n]) => n >= min);
  return { titles: [...state.titles].slice(-MAX_TITLES).join(","), counts: entries.slice(0, MAX_COUNTS).map(([k, n]) => `${k}:${n}`).join(";"), titleCount: state.titles.size };
}
const partBlocks = (parts) => parts.flatMap((p) => blocks(p.html || ""));
/** Count one posting. Returns true when the state changed (the title was new). */
function observe(state, title, parts) {
  const tk = titleKey(title);
  if (state.titles.has(tk)) return false;
  state.titles.add(tk);
  const seen = new Set();
  for (const b of partBlocks(parts)) { if (isHeading(b) || b.text.length < 25) continue; const k = hash(b.text); if (seen.has(k)) continue; seen.add(k); state.counts.set(k, (state.counts.get(k) || 0) + 1); }
  return true;
}
/** What extract() needs to know about the company, from the counts. */
function profileOf(state) {
  const n = state.titles.size, canCount = n >= 5, half = Math.max(3, Math.ceil(n * 0.5));
  return { titles: n, canCount, shared: { has: (k) => canCount && (state.counts.get(k) || 0) >= 3 }, repeated: { has: (k) => canCount && (state.counts.get(k) || 0) >= half } };
}

// ---------------------------------------------------------------- pay as numbers
const num = (s) => { const t = String(s).replace(/\s/g, ""); if (/k$/i.test(t)) return parseFloat(t) * 1000; return parseFloat(/[.,]\d{3}\b/.test(t) ? t.replace(/[.,](?=\d{3}\b)/g, "") : t); };
// Codes as whole words, US$ before S$ (2026-12-09: "academic" read as CAD, "US$ 116,633" as SGD).
const CUR_CODE = [[/\bUSD\b|\bUS\$/, "USD"], [/\bCAD\b|\bC\$|\bCA\$/, "CAD"], [/\bAUD\b|\bA\$/, "AUD"], [/\bGBP\b|£/, "GBP"], [/\bEUR\b|€/, "EUR"], [/\bSGD\b|\bS\$/, "SGD"], [/\bINR\b|₹/, "INR"], [/\$/, "USD"]];
// A range right after these words is not the job's pay: a 401(k) or HSA amount, insurance premiums, an award, a deal
// size, a donor gift, a stipend or relocation money. OTE, commission, bonus or total-compensation ranges count only
// when no base range is given beside them (2026-12-09 audit of 26,086 jobs).
const BENEFIT_BEFORE = /(401|\bhsa\b|health|premiums|insurance|award|\bacv\b|\bdeals?\b|donor|gift|stipend|relocation|sign[- ]on|reimburs|tuition)[^$€£]{0,40}$/i;
const VARIABLE_BEFORE = /(equity|commission|\bote\b|on[- ]target|bonus|total comp|incentive)[^$€£]{0,40}$/i;
const curOf = (cur) => (CUR_CODE.find(([re]) => re.test(cur)) || [null, null])[1];
/** Numbers only when the pay wording holds exactly one range; several ranges (by place, by level) stay as text. */
function payNumbers(texts) {
  let list = [];
  for (const t of texts) {
    const g = new RegExp(RANGE.source, "gi"); let m;
    while ((m = g.exec(t))) {
      const before = t.slice(Math.max(0, m.index - 60), m.index);
      if (BENEFIT_BEFORE.test(before)) continue;
      let min = num(m[2]); const max = num(m[4]);
      // "$200 - $300k", "$115-155k": the k of the top applies to the bottom.
      if (/k$/i.test(m[4].trim()) && !/k$/i.test(m[2].trim()) && min < 1000 && max >= 1000) min *= 1000;
      if (!(min > 0) || !(max >= min) || max > min * 20) continue;
      list.push({ min, max, cur: `${m[1]} ${m[3] || ""} ${t.slice(m.index, m.index + m[0].length + 12)}`, before, after: t.slice(m.index + m[0].length, m.index + m[0].length + 25) });
    }
    const a = RANGE_AFTER.exec(t);
    if (a) {
      let min = num(a[1]); const max = num(a[2]);
      if (/k$/i.test(a[2].trim()) && !/k$/i.test(a[1].trim()) && min < 1000 && max >= 1000) min *= 1000;
      if (min > 0 && max >= min) list.push({ min, max, cur: a[3], before: t.slice(Math.max(0, a.index - 60), a.index), after: t.slice(a.index + a[0].length, a.index + a[0].length + 25) });
    }
  }
  // OTE / bonus ranges drop out when a base range is there too; ranges in several currencies: the US dollar one.
  // "($160-$250k total comp)", "($202- 265k OTE)": the words after the range say it too.
  const variable = (r) => VARIABLE_BEFORE.test(r.before) || /^[^$€£.;]{0,12}\b(total comp|ote|on[- ]target|bonus|commission)/i.test(r.after || "");
  if (new Set(list.map((r) => curOf(r.cur))).size > 1 && list.some((r) => curOf(r.cur) === "USD")) list = list.filter((r) => curOf(r.cur) === "USD");
  if (list.some(variable) && list.some((r) => !variable(r))) list = list.filter((r) => !variable(r));
  const found = new Map(list.map((r) => [`${r.min}-${r.max}`, r]));
  if (found.size !== 1) return null;
  const { min, max, cur } = [...found.values()][0]; const all = texts.join(" ");
  const currency = curOf(cur);
  // A yearly figure stays yearly even when the text also offers an hourly range ("Salary/Hourly Range $165,000—$180,000").
  const period = min >= 15000 ? "year" : /\b(per hour|an hour|hourly|\/\s?h(ou)?r)\b/i.test(all) || max < 500 ? "hour" : /\b(per week|weekly|\/\s?w(ee)?k)\b/i.test(all) ? "week" : /\b(per day|daily|\/\s?day)\b/i.test(all) ? "day" : /\b(per month|monthly|\/\s?mo(nth)?)\b/i.test(all) ? "month" : /\b(per year|annual|annually|yearly|per annum|\/\s?y(ea)?r)\b/i.test(all) || min >= 15000 ? "year" : null;
  return { min, max, currency, period };
}

// ---------------------------------------------------------------- one posting
/**
 * { title, parts: [{ html, head?, label? }], apiPay? } and the company's state ->
 *   fields:    what goes on the job (jd, pay, jdEligibility, companyBlocks, jdFallback), or null when there is no text
 *   blocks:    the company text this posting held, { key: { kind, heading, text } }
 *   changed:   the state changed and should be stored
 */
function structure({ title, parts, apiPay = null }, state) {
  const ps = (parts || []).filter((p) => p && p.html);
  if (!ps.length) return { fields: null, blocks: {}, changed: false };
  const changed = observe(state, title, ps);
  const r = extract(ps, profileOf(state), apiPay, title);
  if (!r.jd) return { fields: null, blocks: {}, changed };
  const out = {};
  for (const c of r.company) if (c.t.length >= 25 && !out[c.key]) out[c.key] = { kind: c.k, ...(c.head ? { heading: c.head } : {}), text: c.t };
  const seen = new Set(); const elig = [];
  for (const e of r.eligibility) { const k = `${e.kind}|${e.sentence}`; if (!seen.has(k)) { seen.add(k); elig.push({ kind: e.kind, sentence: e.sentence }); } }
  const pay = r.pay.length ? { text: r.pay.slice(0, 12), ...(payNumbers(r.pay) || {}) } : null;
  return {
    fields: { jd: r.jd.slice(0, JD_MAX_CHARS), pay, jdEligibility: elig.slice(0, 12), companyBlocks: Object.keys(out).slice(0, 60), jdFallback: Boolean(r.fallback) },
    blocks: out,
    changed,
  };
}
/** Add this posting's company text to the stored blocks. Returns true when something was added. */
function mergeBlocks(stored, blocksIn) {
  let added = false, n = Object.keys(stored).length, size = Object.values(stored).reduce((t, v) => t + String(v?.text || "").length, 0);
  for (const [k, v] of Object.entries(blocksIn)) { if (stored[k] || n >= MAX_BLOCKS || size + v.text.length > MAX_BLOCK_CHARS) continue; stored[k] = v; n++; size += v.text.length; added = true; }
  return added;
}

// ---------------------------------------------------------------- what the AI is given
/** The job as the scorer, the resume tailor and the application answers read it: the job field, plus any who-can-apply sentence that sat in company text. Null when the job has no job field. */
function aiJobText(job) {
  const jdText = String(job?.jd || "");
  if (jdText.length < 200) return null;
  const extra = (Array.isArray(job.jdEligibility) ? job.jdEligibility : []).map((e) => String(e?.sentence || "")).filter((s) => s && !jdText.includes(s));
  return extra.length ? `${jdText}\n\n## Who can apply\n${[...new Set(extra)].map((s) => `- ${s}`).join("\n")}` : jdText;
}
/** The same from a posting's HTML when nothing is stored for it: pay and legal wording out, the rest word for word. */
function aiTextFromHtml(html) {
  const h = String(html || ""); if (!h.trim()) return null;
  try { const r = structure({ title: "", parts: [{ html: /<[a-z]/i.test(h) ? h : decode(h) }] }, loadState(null)); return r.fields ? aiJobText(r.fields) || r.fields.jd : null; } catch { return null; }
}

module.exports = { aiJobText, aiTextFromHtml, structure, loadState, saveState, observe, profileOf, mergeBlocks, payNumbers, extract, buildProfile, blocks, decode, isHeading, hash, baseTitle, classify, eligibility, isPayPara, legalStrict };
