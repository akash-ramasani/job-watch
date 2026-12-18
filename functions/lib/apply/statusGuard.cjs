// statusGuard.cjs — the last check on any answer that states the applicant's legal status.
//
// Whatever chose the answer (a rule, a saved answer, the AI, the review's fix), an option that says the person is a
// U.S. citizen, permanent resident or U.S. person, needs no sponsorship, or holds a visa they do not hold, when the
// Profile says otherwise, is not filled: the question is left for the person. Found by reading every submitted
// answer on 2026-12-07: "I am a U.S. person" (Snowflake, 8), "US Citizen" (General Matter, 7), "I do not and will
// not require sponsorship" (Mirage), "I currently hold an H-1B visa and would need a transfer" (Rogo), "H1B Transfer"
// (Mintlify), "TN Visa" (Assort Health), all for someone on F-1 OPT from India.

const { stemEndOf } = require("./derivedStatus.cjs");
const norm = (s) => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, " ").replace(/\s+/g, " ").trim();
const yes = (v) => /^y/i.test(String(v || "")), no = (v) => /^n/i.test(String(v || ""));
const US = "(?:u s(?: a)?|us|usa|united states|american)";

/** Why this answer contradicts the Profile, or "" when it does not. `answer` is the option's text (or a typed value). */
function statusConflict(profile, answer, question = "") {
  const p = profile || {}; const o = norm(answer); const q = norm(question);
  if (!o || o.length > 220) return "";
  const negated = /\b(not|non|no|none|neither|never|n a|other)\b/.test(o);
  const plainYes = /^(yes|true|y)$/.test(o);
  // U.S. citizen, permanent resident, U.S. person.
  if (no(p.usPersonExportControl)) {
    const says = new RegExp(`^(yes )?(i am |i'm )?(an? )?${US} (citizen|person|national)s?\\b|^(yes )?(i am |i'm )?(an? )?(lawful |legal )?permanent resident\\b|^green card( holder)?\\b|\\bi am an? ${US} (citizen|person|national)\\b|\\bi am an? (lawful |legal )?permanent resident\\b`).test(o);
    if (says && !negated) return "it says U.S. citizen, permanent resident or U.S. person, and the Profile says you are none of these";
    if (plainYes && new RegExp(`^(are|is) (you|the applicant) (currently )?(an? )?${US} (citizen|person|national)\\b|^are you (an? )?(lawful |legal )?permanent resident\\b|^do you (have|hold) (${US} citizenship|a green card)\\b`).test(q) && !/\b(or|and)\b.{0,60}\b(authori[sz]ed|visa|work permit)/.test(q))
      return "it says Yes to being a U.S. citizen, permanent resident or U.S. person, and the Profile says you are none of these";
  }
  // No sponsorship needed.
  if (yes(p.requiresSponsorship)) {
    const none = /\b(do|does|will|would) not\b.{0,40}\b(require|need)\b.{0,40}\b(sponsor|visa|work authori[sz]ation)|\bno (visa )?sponsorship (is )?(required|needed|necessary)\b|\b(do|will) not (require|need) (a )?(work )?(visa|authori[sz]ation)\b|\bn a\b.{0,20}\bdo not require work authori/.test(o);
    // "No, I do not have unrestricted work authorization (I require sponsorship to work)" says it is needed: Cape was held
    // four times on the one true option (nightly audit 2026-12-18).
    const saysNeeds = /\bi (will |would |do |currently |now )*(require|need) (visa |work |employment |employer |immigration )*sponsor/.test(o);
    if (none && !saysNeeds && !/\bbut\b|\bhowever\b|\bwill (require|need)\b|\bin the future\b.{0,20}\b(require|need)\b.{0,10}$/.test(o.replace(/(do|does|will|would) not (and will not )?(require|need)/, ""))) return "it says no sponsorship is needed, and the Profile says you will need it";
  }
  // A visa the person does not hold.
  const student = !!(p.visaStatus && p.visaStatus.student);
  if (student && !yes(p.currentlyH1B)) {
    if (/\b(hold|have|am on) (an? |the |my )?(valid |active |current )?h ?1 ?b\b/.test(o) && !/\bnot\b/.test(o)) return "it says you hold an H-1B now, and the Profile says you are on F-1 OPT";
    if (/\b(h ?1 ?b|visa) transfers?\b/.test(o) && !/\bopt\b|\bf ?1\b|\bnot\b|\bor\b/.test(o)) return "it says a visa transfer is needed, and you have no sponsored visa to transfer";
    const asksCurrent = /\b(current(ly)?|hold|held)\b/.test(q) && !/\b(require|need|will you|would you|sponsor)\b/.test(q);
    if (asksCurrent && /^(h ?1 ?b?|h1|tn|tn visa|l ?1|o ?1|e ?3)( visa)?$/.test(o)) return "it names a visa you do not hold as your current status";
    if (/^tn( visa)?$/.test(o) && !/canada|mexico/i.test(String(p.citizenshipCountry || ""))) return "TN is for citizens of Canada and Mexico";
  }
  return "";
}

/**
 * Why a written answer (a sentence the AI wrote, a cover letter, a rescue's typed text) misstates the person's
 * status, or "". 2026-12-09 audit: "I am authorized to work in the U.S. through August 2029" (the Profile's permit
 * ends July 2027; 2029 is only where a STEM extension would run to), "I currently hold STEM OPT", "I hold an H-1B and
 * need a transfer" went out in about 60 answers. A later year is fine when the sentence says would, could, if,
 * eligible or extension.
 */
function statusTextConflict(profile, text) {
  const p = profile || {};
  // "U.S. Through August 2029" (the style cleanup's capital) must stay one sentence.
  const t = String(text || "").replace(/\bU\.\s?S\.(\s?A\.)?/gi, "US");
  if (!t) return "";
  const endYear = Number(String(p.visaExpiration || "").match(/\b(20\d\d)\b/)?.[1]) || 0;
  const student = !!(p.visaStatus && p.visaStatus.student);
  const stemNow = /stem/i.test(String(p.optStage || ""));
  for (const raw of t.split(/(?<=[.!?])\s+|\n+/)) {
    const s = raw.toLowerCase();
    if (!s.trim()) continue;
    const hedged = /\b(would|could|if|eligible|eligibility|extension|extend|can apply|may|might|plan to|once)\b/.test(s);
    if (endYear && /\b(authori[sz]|work permit|opt\b|visa|ead\b|employment authori|legally (work|able)|valid (through|until|till)|expires?)/.test(s)) {
      const years = [...s.matchAll(/\b(20\d\d)\b/g)].map((m) => Number(m[1])).filter((y) => y > endYear);
      if (years.length && !hedged) return `it gives ${years[0]} as the end of your work authorization, and the Profile says ${p.visaExpiration}`;
    }
    // Where a STEM extension would end: its month and year from the Profile (current permit + 24 months). "Through
    // August 2029" went out ~20 times for a July 2029 end (2026-12-09 Workday audit); hedging does not excuse a wrong date.
    const stemEnd = stemEndOf(p);
    if (stemEnd && /\b(stem|extension|authori[sz]|work permit|opt\b|sponsor)/.test(s)) {
      const [endMonth, endYr] = stemEnd.toLowerCase().split(" ");
      for (const m of s.matchAll(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:\d{1,2},?\s+)?(20\d\d)\b/g)) {
        const y = Number(m[2]);
        if (y > Number(endYr) || (y === Number(endYr) && m[1] !== endMonth)) return `it gives ${m[1][0].toUpperCase() + m[1].slice(1)} ${y}, and the latest your work authorization could run (with the STEM extension) is ${stemEnd}`;
      }
      if ([...s.matchAll(/\b(20\d\d)\b/g)].some((x) => Number(x[1]) > Number(endYr))) return `it gives a year after ${stemEnd}, the latest your work authorization could run`;
    }
    if (student && !stemNow && /\b(i (currently |now )?(hold|have|am on)|i'm on|my) (an? |the )?(f-?1 )?(with )?stem opt\b/.test(s) && !hedged && !/\bnot (yet )?(on|hold|have)\b/.test(s)) return "it says you are on STEM OPT now, and the Profile says initial OPT";
    if (student && !yes(p.currentlyH1B) && /\b(i (currently |now )?(hold|have|am on)) (an? |the )?(valid |active )?h-?1b\b/.test(s) && !/\bnot\b/.test(s)) return "it says you hold an H-1B now, and the Profile says you are on F-1 OPT";
    if (student && !yes(p.currentlyH1B) && /\bh-?1b transfer\b/.test(s) && !/\bnot\b/.test(s)) return "it says an H-1B transfer is needed, and you have no H-1B to transfer";
    if (no(p.usPersonExportControl) && /\bi am (an? )?(u\.?s\.?|united states|american) citizen\b|\bi am a (lawful |legal )?permanent resident\b|\bi (have|hold) a green card\b/.test(s) && !/\bnot\b/.test(s)) return "it says U.S. citizen or permanent resident, and the Profile says you are neither";
  }
  return "";
}

module.exports = { statusConflict, statusTextConflict };
