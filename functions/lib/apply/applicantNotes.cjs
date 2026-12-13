// applicantNotes.cjs — the few things only the applicant can say in their own
// words, answered once on the Profile page (users/{uid}.applicantFacts),
// turned into one block of notes that every AI step reads: the answer writer
// and option picker (ai-text.cjs), the field rescue (rescue.cjs), the review
// before Submit (review.cjs).
//
// Only what the Profile page's cards (personal information, work authorization, application defaults, education) and the resume cannot
// hold. Name, contact, Yes/No work authorization, sponsorship, citizenship,
// start date, pay, relocation, pronouns, clearance, education and
// certifications each have their own box there and are not asked again here.
// src/components/SavedAnswersCard.tsx shows the same list.

const APPLICANT_QUESTIONS = [
  { key: "status", title: "Visa timeline", hint: "What the Yes/No answers can't say: your visa and its dates, for example on initial F-1 OPT since 2026, not yet on STEM OPT, eligible for a 24-month STEM extension, which would run to July 2029." },
  { key: "logistics", title: "Where and when you can work", hint: "Cities you would move to, office days a week, travel, evenings, weekends, early or late hours." },
  { key: "career", title: "Your career story", hint: "Why you are looking now, and the honest reason for any short job, gap or layoff." },
  { key: "stories", title: "Your best work, in your words", hint: "Two or three things you are proudest of: what you built, your part, the result. Used for \"proudest accomplishment\" and \"a time you…\" questions." },
  { key: "motivation", title: "What you want next", hint: "The problems, products and teams that excite you and why. Used for \"Why this company?\"." },
  { key: "other", title: "Anything else forms ask you", hint: "Languages, how you heard about jobs, or any answer you always want given." },
];

/**
 * "Connections and past history" is not asked: the answer is the same for everyone who uses JobWatch (the owner,
 * 2026-12-12), in these words. Whatever an older Profile saved under it (applicantFacts.ties) is not used. It
 * agrees with the fixed Yes/No answers (derivedStatus.cjs FIXED_ANSWERS: no employment agreements, no outside
 * activities, no criminal history).
 */
const FIXED_NOTES = [
  { title: "Connections and past history", text: "I have no relatives or close friends at the companies I'm applying to. I have no non-compete or other employment agreements, and no side work or outside business. There is nothing that would be an issue for a background check." },
];

/** One block of notes for every AI step: the Profile page's answers, then the notes that are the same for everyone. */
function applicantNotes(user) {
  const facts = user?.applicantFacts && typeof user.applicantFacts === "object" ? user.applicantFacts : {};
  const lines = [];
  for (const q of APPLICANT_QUESTIONS) {
    const a = String(facts[q.key] || "").replace(/\s+/g, " ").trim();
    if (a) lines.push(`${q.title}: ${a}`);
  }
  for (const n of FIXED_NOTES) lines.push(`${n.title}: ${n.text}`);
  return lines.join("\n").slice(0, 6000);
}

/**
 * The person's immigration status in one line, for every AI step. The Profile's "Visa you would need" (visaType)
 * was handed over as a bare "visaType: H-1B", and the AI read it as the visa held now: "I currently hold an H-1B
 * visa and would need a transfer", "H1B Transfer", "H1B" as the current visa and "TN Visa" went out for someone on
 * F-1 OPT (found 2026-12-07 reading every submitted answer).
 */
const { STATUSES, longDateOf } = require("./derivedStatus.cjs");

function immigrationFacts(p) {
  const u = p || {}; const vs = u.visaStatus || {}; const yes = (v) => /^y/i.test(String(v || "")), no = (v) => /^n/i.test(String(v || ""));
  const out = [];
  if (u.citizenshipCountry) out.push(`citizen of ${u.citizenshipCountry}`);
  if (no(u.usPersonExportControl)) out.push("NOT a U.S. citizen, permanent resident (green card holder), refugee or asylee, so not a \"U.S. person\"");
  const st = STATUSES[u.currentVisaStatus];
  if (st) out.push(`currently ${st.says}`);
  else if (vs.student) out.push(`in the U.S. on an F-1 student visa, working on ${/initial/i.test(String(u.optStage || "")) ? "initial OPT (not the STEM OPT extension)" : u.optStage || "OPT"}`);
  if (u.visaExpiration) out.push(`current status and work authorization valid through ${longDateOf(u.visaExpiration)}`);
  if (vs.student && !vs.stemOpt && yes(u.stemEligible)) out.push("eligible for the 24-month STEM OPT extension");
  if (vs.student && !vs.stemOpt && no(u.stemEligible)) out.push("NOT eligible for the STEM OPT extension");
  if (yes(u.currentlyH1B)) out.push("holds an H-1B now");
  else if (!(st && st.sponsored) && (vs.student || no(u.currentlyH1B))) out.push("does NOT hold an H-1B or any employer-sponsored visa now, so there is no visa to transfer");
  if (yes(u.workAuthorized)) out.push("authorized to work in the U.S. now");
  if (yes(u.requiresSponsorship)) out.push(`will need employer sponsorship in the future${u.visaType ? ` (a new ${u.visaType}, not a transfer)` : ""}`);
  else if (no(u.requiresSponsorship)) out.push("needs no sponsorship now or in the future");
  return out.join("; ");
}

module.exports = { immigrationFacts, APPLICANT_QUESTIONS, FIXED_NOTES, applicantNotes };
