// derivedStatus.cjs — answers worked out from the Profile instead of asked.
//
// The Profile asks one thing about immigration status now: "Current visa status" (currentVisaStatus), with the
// visa's expiry (visaExpiration, YYYY-MM-DD) and, on F-1 OPT, whether the person can get the STEM extension
// (stemEligible). The older fields the answer code reads (onStudentVisa, currentlyH1B, optStage, visaStatus) follow
// from it, and so do "Are you a U.S. Person for export control purposes?", "Authorized to work?" (Yes for anyone
// with a status other than J-1, since 2026-12-12) and, for a U.S. citizen, green-card holder, asylee or refugee,
// "Need sponsorship?" (No):
//   - a U.S. citizen, a green-card holder, an asylee or a refugee is one: Yes;
//   - anyone else is not: No. Nothing saved on a record says otherwise (the owner, 2026-12-13: the answer is
//     worked out here, from the citizenship and the status the Profile asks; an older saved "Yes" is not read).
// An account saved before the status existed is read from its old answers (F-1 Yes + "STEM OPT" → F-1 STEM OPT).
// Every place the application code reads the user's Profile goes through withDerivedStatus.

const { standardAvailability } = require("./availability.cjs");

const US = /^\s*(u\.?\s?s\.?(\s?a\.?)?|usa|united states( of america)?|american|us citizen)\s*$/i;

/** The statuses the Profile offers, and what each means for the answers. */
const STATUSES = {
  "F-1 OPT": { student: true, stemOpt: false, says: "on F-1 OPT (the initial 12 months, not the STEM OPT extension)" },
  "F-1 STEM OPT": { student: true, stemOpt: true, says: "on F-1 STEM OPT (the 24-month STEM extension of OPT)" },
  "H-1B": { sponsored: true, says: "on an H-1B visa" },
  "H-1B1": { sponsored: true, says: "on an H-1B1 visa (Chile / Singapore)" },
  "E-3": { sponsored: true, says: "on an E-3 visa (Australia)" },
  TN: { sponsored: true, says: "on TN status (Canada / Mexico)" },
  "O-1A": { sponsored: true, says: "on an O-1A visa" },
  "L-1": { sponsored: true, says: "on an L-1 visa" },
  "H-4 EAD": { dependent: true, says: "on H-4 status with an EAD (work permit)" },
  "J-1": { exchange: true, says: "on a J-1 exchange visa" },
  "Green card": { permanent: true, says: "a lawful permanent resident (green card holder)" },
  "Asylee or refugee": { permanent: true, says: "an asylee or refugee, authorized to work" },
};

/** "United States", "USA", "US", "U.S.", "American": a U.S. citizen. */
function isUsCitizen(citizenship) { return US.test(String(citizenship || "")); }

const yes = (v) => v === true || /^y/i.test(String(v || ""));

/** The person's current status: the Profile's choice, else read from the older Yes/No answers. "" when unknown. */
function statusOf(u) {
  if (isUsCitizen(u.citizenshipCountry)) return "";
  if (STATUSES[u.currentVisaStatus]) return u.currentVisaStatus;
  if (yes(u.currentlyH1B)) return "H-1B";
  if (yes(u.onStudentVisa) || (u.onStudentVisa == null && u.visaStatus?.student === true)) return /stem/i.test(String(u.optStage || "")) ? "F-1 STEM OPT" : "F-1 OPT";
  return "";
}

/** The Profile with the derived answers filled in. */
/**
 * Answers that are the same for everyone, so the Profile does not ask them (2026-12-07): texts about the application
 * are welcome, the applications are the person's own work (they are not disclosed as AI-written), companies may use
 * AI to review them, and may consider the person for other roles. Also No for everyone, by the owner's decision
 * (2026-12-07): bound by a non-compete or similar agreement, worked for a government in the last 5 years, a board
 * seat / own business / second job, ever fired or asked to resign, a criminal conviction or indictment. And since
 * 2026-12-12 (the owner): no other names used (maiden or former names), and no name pronunciation given (left
 * empty, "N/A" where a form requires one: answer-engine.mjs); and Yes for everyone: willing to relocate, open to
 * hybrid or in-office work, willing to travel for work, holds a valid U.S. driver's license. Whatever an older
 * Profile saved is overridden.
 *
 * These live here and nowhere else (the owner, 2026-12-13: "whatever yes or no is common for all users, now and in
 * the future, … make that code level"): no account's record holds them (the old saved values were removed from
 * every account that day), no page asks them, and a new account gets them with nothing saved. Only what the Profile
 * page asks differs from one person to the next.
 */
const FIXED_ANSWERS = Object.freeze({
  smsConsent: "Yes", aiUsageDisclosure: "No", aiConsent: "Yes", futureRolesConsent: "Yes",
  employmentAgreements: "No", priorGovernmentEmployment: "No", outsideActivities: "No", everTerminated: "No", criminalHistory: "No",
  otherNames: "No", namePronunciation: "",
  willingToRelocate: "Yes", willingToWorkHybrid: "Yes", willingToTravel: "Yes", driversLicense: "Yes",
  // How the person heard about the job: the same for everyone who uses JobWatch (the owner, 2026-12-14). A text box
  // gets these words; a list gets the first option HEARD_ABOUT_US_PICKS finds.
  heardAboutUs: "Google search, which led me to the job board.",
});

/**
 * The options a "How did you hear about us?" list may be answered with, best first (the owner, 2026-12-14: Google,
 * Google Search, Search engine, Indeed, LinkedIn and the like; any of them is fine). Tested on the option's label in
 * lower case. Options only an employee, a student of one school or another country's applicant could mean are left
 * out by the caller.
 */
const HEARD_ABOUT_US_PICKS = Object.freeze([
  /^google( search)?$/, /\bgoogle\b/, /\bsearch engines?\b|\b(internet|web|online) search\b/,
  /^(online )?job ?boards?\b|^(other )?job ?(board|site|posting)s?\b|\bjob (ad|post|board|site)s?\b/,
  /\bindeed\b/, /\blinkedin\b/, /\bglassdoor\b|\bziprecruiter\b|\bbuilt ?in\b|\bwellfound\b|\bdice\b|\bmonster\b/,
  /\b(online|internet|web)\b/, /(company|careers?|our) (web)?(site|page)|\bwebsite\b/, /\bsocial media\b/, /^other\b/,
]);
// Options only an employee, a student of one school or another country's applicant could mean, outside brackets (NOT_MINE)
// or anywhere in the option (ELSEWHERE). Shared by the engine and the Workday list, which had no such check and gave
// Dimensional "Campus Job Board" (nightly audit 2026-12-18).
// A person who told them is not how they heard either: Waymo's "A personal contact at Google/Alphabet told me about
// the opportunity" was taken for Google (nightly audit 2026-12-22).
const HEARD_NOT_MINE = /\bpersonal contacts?\b|\bcontact at\b|\btold me\b|\bword of mouth\b|\bfriends?\b|\bcolleagues?\b|\binternal\b|\bemployees?\b|\balumni\b|\bcampus\b|\buniversit|\bcollege\b|\bschool\b|career fair|\bhandshake\b|\bbootcamp\b|instahyre|naukri|\breferr|\bagency\b|\brecruiter\b|\bevent\b|\bconference\b|\bmeetup\b|\bhackathon\b|\bveteran|\bmilitary\b|\bnewspaper\b|\bradio\b|\btv\b|\bbillboard\b/;
const HEARD_ELSEWHERE = /\b(mexico|chennai|india|brazil|europe|emea|apac|latam|uk|germany|canada|poland|philippines|singapore|global)\b|\(grow\)|\bstate (job|jobs|work ?force|employment)\b/;
const heardOptionFits = (label) => { const t = String(label || "").toLowerCase(); return !HEARD_NOT_MINE.test(t.replace(/\(.*?\)/g, " ")) && !HEARD_ELSEWHERE.test(t); };
/** Names to type into a search-style "How did you hear" box (Workday), best first. */
const HEARD_ABOUT_US_SEARCH = Object.freeze(["Google", "Google Search", "Search Engine", "Internet Search", "Job Board", "Indeed", "LinkedIn", "Glassdoor", "Company Website", "Careers Website", "Online", "Social Media", "Other"]);

function withDerivedStatus(user) {
  const u = { ...(user || {}), ...FIXED_ANSWERS };
  // When the person can start: one of the standard answers, whatever an older Profile typed (availability.cjs).
  if ("availability" in u) u.availability = standardAvailability(u.availability);
  const us = isUsCitizen(u.citizenshipCountry);
  const status = statusOf(u);
  const s = STATUSES[status] || {};
  const out = { ...u, currentVisaStatus: status };
  // A U.S. citizen, green-card holder, asylee or refugee can work for any employer, with no sponsorship ever:
  // the Profile does not ask them.
  if (us || s.permanent) { out.workAuthorized = "Yes"; out.requiresSponsorship = "No"; }
  // Anyone who holds one of the statuses the Profile offers is authorized to work in the U.S. (the owner,
  // 2026-12-12): the Profile no longer asks them, and an older No is not used. Whether they need sponsorship is
  // still their own answer. With no status chosen, "Authorized to work?" stays the person's own answer too.
  // Not J-1 (the owner, the same day): an exchange visitor may work only as their program's sponsor authorizes,
  // for some a job elsewhere (Academic Training) and for others none, so the Profile still asks them.
  else if (status && !s.exchange) out.workAuthorized = "Yes";
  // A U.S. person is a citizen, a green-card holder, an asylee or a refugee; everyone else is not. From the
  // Profile's citizenship and status only: a "Yes" an older page saved is not read (one account on F-1 held one).
  out.usPersonExportControl = us || s.permanent ? "Yes" : "No";
  if (status) {
    out.onStudentVisa = s.student ? "Yes" : "No";
    out.currentlyH1B = status === "H-1B" ? "Yes" : "No";
    out.optStage = s.student ? (s.stemOpt ? "STEM OPT" : "Initial OPT") : "";
    out.visaStatus = { student: !!s.student, sponsored: !!s.sponsored, type: status, ...(s.student ? { stemOpt: !!s.stemOpt } : {}) };
    // On STEM OPT already: the extension was granted.
    out.stemEligible = s.stemOpt ? "Yes" : s.student ? u.stemEligible || "" : "";
  }
  if (us) { out.onStudentVisa = "No"; out.currentlyH1B = "No"; out.optStage = ""; out.visaStatus = { student: false, sponsored: false, type: "U.S. citizen" }; out.stemEligible = ""; out.visaExpiration = ""; }
  out.visaExpiration = /^\d{4}-\d{2}-\d{2}$/.test(String(out.visaExpiration || "")) ? out.visaExpiration : "";
  return out;
}

/** "August 14, 2027" from "2027-08-14". */
function longDateOf(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return "";
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[+m[2] - 1]} ${+m[3]}, ${m[1]}`;
}

/** The status in one sentence, for a question that asks for it in words. "" when the Profile names none. */
function statusSentence(p) {
  const u = p || {};
  if (isUsCitizen(u.citizenshipCountry)) return "I am a U.S. citizen.";
  const status = u.currentVisaStatus;
  const s = STATUSES[status];
  if (!s) return "";
  const until = longDateOf(u.visaExpiration);
  const name = s.student ? `on ${status}` : s.permanent ? s.says : `on ${status === "TN" ? "TN status" : `an ${status} visa`}`;
  let t = `I am ${name}${until ? `, authorized to work in the U.S. through ${until}` : s.permanent ? ", authorized to work in the U.S. with no time limit" : ""}.`;
  if (status === "F-1 OPT" && yes(u.stemEligible)) t += " I am eligible for the 24-month STEM OPT extension.";
  if (status === "F-1 OPT" && /^n/i.test(String(u.stemEligible || ""))) t += " I am not eligible for the STEM OPT extension.";
  return t;
}

/** "July 2029": the end of a 24-month STEM OPT extension that would start when the current OPT ends. "" when unknown. */
function stemEndOf(p) {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(p?.visaExpiration || ""));
  if (!m) return "";
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[+m[2] - 1]} ${+m[1] + 2}`;
}

/**
 * For a box asking about the sponsorship needed ("Please describe the type of sponsorship and/or support you may
 * require", "Please specify your timeframe for needing sponsorship"): the status sentence, when a STEM extension would
 * end, and the sponsorship needed after. Written from the Profile, never by the AI: the AI wrote "through August 2029"
 * about 20 times (2026-12-09 Workday audit). "" when the Profile names no status.
 */
function sponsorshipSentence(p) {
  const u = p || {};
  const base = statusSentence(u);
  if (!base) return "";
  if (!yes(u.requiresSponsorship)) return base;
  const visa = /^(h-?1b|tn|e-?3|o-?1a?|l-?1)$/i.test(String(u.visaType || "").trim()) ? String(u.visaType).trim() : "H-1B";
  const stem = u.currentVisaStatus === "F-1 OPT" && yes(u.stemEligible) && stemEndOf(u);
  return stem
    ? `${base.replace(/ I am eligible for the 24-month STEM OPT extension\.$/, "")} I am eligible for the 24-month STEM OPT extension, which would keep me authorized through ${stemEndOf(u)}. I will need ${visa} sponsorship to keep working in the U.S. after that.`
    : `${base} I will need ${visa} sponsorship to keep working in the U.S. after that.`;
}

module.exports = { FIXED_ANSWERS, heardOptionFits, HEARD_ABOUT_US_PICKS, HEARD_ABOUT_US_SEARCH, isUsCitizen, withDerivedStatus, statusOf, statusSentence, sponsorshipSentence, stemEndOf, longDateOf, STATUSES };
