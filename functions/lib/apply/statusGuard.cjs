// statusGuard.cjs — the last check on any answer that states the applicant's legal status.
//
// Whatever chose the answer (a rule, a saved answer, the AI, the review's fix), an option that says the person is a
// U.S. citizen, permanent resident or U.S. person, needs no sponsorship, or holds a visa they do not hold, when the
// Profile says otherwise, is not filled: the question is left for the person. Found by reading every submitted
// answer on 2026-12-07: "I am a U.S. person" (Snowflake, 8), "US Citizen" (General Matter, 7), "I do not and will
// not require sponsorship" (Mirage), "I currently hold an H-1B visa and would need a transfer" (Rogo), "H1B Transfer"
// (Mintlify), "TN Visa" (Assort Health), all for someone on F-1 OPT from India.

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
    if (none && !/\bbut\b|\bhowever\b|\bwill (require|need)\b|\bin the future\b.{0,20}\b(require|need)\b.{0,10}$/.test(o.replace(/(do|does|will|would) not (and will not )?(require|need)/, ""))) return "it says no sponsorship is needed, and the Profile says you will need it";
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

module.exports = { statusConflict };
