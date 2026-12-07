// Legal/process wording by pattern, and eligibility statements: prevalence, position, overlap.
import { each, blocks, isHeading, norm, pct, top } from "./lib.mjs"; import { classify } from "./classes.mjs";
export const LEGAL = /\b(equal[- ]opportunity|equal employment|affirmative action|without regard to|regardless of (race|gender|age)|protected (veteran|characteristic|class|status)|reasonable accommodation|request an? accommodation|accommodations? (for|to|during|are available)|e-?verify|fair chance|arrest and conviction|criminal (histor|record)|background (check|screen)|drug (test|screen|free)|privacy (notice|policy|statement)|personal (information|data) (we|is|will|you)|by (submitting|applying)[^.]{0,40}(you|application)|recruit(ment|ing) (fraud|scam)|fraudulent (job|offer|recruit)|never ask (for|you)|unsolicited (resumes?|cvs?|applications)|third[- ]party (recruit|agenc)|staffing agenc|search firms?|at-will|eeo is the law|know your rights|pay transparency nondiscrimination|we (celebrate|value|embrace|are committed to) diversity|committed to (building|creating|fostering) (a |an )?(diverse|inclusive)|all qualified applicants|qualified applicants will receive|do(es)? not discriminate|we encourage (you|everyone|people|candidates)[^.]{0,60}apply|don'?t meet (every|all|100%)|even if (you|your)[^.]{0,60}(don'?t|do not)[^.]{0,40}(meet|match|check))/i;
export const ELIG = /\b(visa|sponsor(ship)?|work authori[sz]ation|authori[sz]ed to work|right to work|citizen(ship)?|permanent resident|green card|security clearance|clearance (is )?required|\b(ts\/sci|secret clearance|top secret)\b|itar|export control|u\.?s\.? person|ead\b|opt\b|h-?1b|relocat)/i;
const PROCESS = /\b(interview process|our hiring process|what to expect|next steps|we aim to get back|business days|rounds? of interviews?|take[- ]home|application (review|deadline)|applications? (will be|are) (reviewed|accepted)|rolling basis)\b/i;
const out = {};
for (const host of ["greenhouse", "ashby"]) {
  const S = { jobs: 0, paras: 0, chars: 0, legal: 0, legalChars: 0, legalNoLegalHeading: 0, legalJobs: 0, elig: 0, eligJobs: 0, eligInLegalPara: 0, eligUnder: new Map(), eligInWrapper: 0, process: 0, processChars: 0, softApply: 0, legalUnder: new Map(), eligEx: [], legalInBullet: 0 };
  await each(host, (j) => { S.jobs++; let kind = null, hl = false, he = false;
    for (const b of blocks(j.h || "")) { if (isHeading(b)) { kind = classify(norm(b.text).replace(/[: ]+$/, "")); continue; } S.paras++; S.chars += b.text.length;
      const L = LEGAL.test(b.text), E = ELIG.test(b.text);
      if (L) { S.legal++; S.legalChars += b.text.length; hl = true; if (kind !== "legal") S.legalNoLegalHeading++; S.legalUnder.set(kind || "(none)", (S.legalUnder.get(kind || "(none)") || 0) + 1); if (b.li) S.legalInBullet++; }
      if (PROCESS.test(b.text)) { S.process++; S.processChars += b.text.length; }
      if (E) { S.elig++; he = true; if (L) S.eligInLegalPara++; S.eligUnder.set(kind || "(none)", (S.eligUnder.get(kind || "(none)") || 0) + 1); if (/content-(conclusion|intro)/.test(b.cls)) S.eligInWrapper++;
        if (S.eligEx.length < 10 && Math.random() < 0.0015) S.eligEx.push(`[${kind}] ${/[^.]{0,70}\b(visa|sponsor|clearance|citizen|itar|authori[sz]ed to work|relocat)[^.]{0,90}/i.exec(b.text)?.[0]?.trim()}`); } }
    if (hl) S.legalJobs++; if (he) S.eligJobs++; });
  out[host] = { jobs: S.jobs, legal: { postingsWithIt: pct(S.legalJobs, S.jobs), shareOfText: pct(S.legalChars, S.chars), notUnderALegalHeading: pct(S.legalNoLegalHeading, S.legal), isABullet: pct(S.legalInBullet, S.legal), sitsUnder: Object.fromEntries(top(S.legalUnder, 8).map(([k, v]) => [k, pct(v, S.legal)])) },
    process: { shareOfText: pct(S.processChars, S.chars) },
    eligibility: { postingsWithIt: pct(S.eligJobs, S.jobs), insideALegalParagraph: pct(S.eligInLegalPara, S.elig), insideGreenhouseWrapper: pct(S.eligInWrapper, S.elig), sitsUnder: Object.fromEntries(top(S.eligUnder, 9).map(([k, v]) => [k, pct(v, S.elig)])), examples: S.eligEx } };
}
console.log(JSON.stringify(out, null, 1));
