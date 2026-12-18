/**
 * functions/lib/eligibility.cjs
 *
 * Does a job description rule out someone who needs visa sponsorship?
 * Three explicit statements count, and only when stated as a requirement:
 *   - citizen:        US citizenship required ("must be a U.S. citizen",
 *                     "U.S. citizens only", "U.S. citizenship is contractually required")
 *   - clearance:      a security clearance required ("active TS/SCI required",
 *                     "Clearance Required: Secret", "Secret clearance post-start is required")
 *   - no_sponsorship: the employer won't sponsor ("unable to sponsor", "no visa
 *                     sponsorship", "without the need for current or future sponsorship",
 *                     "temporary visas including F-1 … H-1B … will not be considered")
 *
 * Built to never flag a legitimate job:
 *   - checked sentence by sentence ("U.S." no longer splits a sentence);
 *   - each kind has its own softeners: "preferred", "a plus", "not required"
 *     for all; "ability to obtain" only softens a clearance line; "we do
 *     sponsor", "sponsorship available" only soften a sponsorship line;
 *   - hedged or partial lines don't count ("may support federal work", "for
 *     certain roles", "not for every role", "unless");
 *   - a citizenship line that also accepts visa holders doesn't count;
 *   - questions from application forms don't count.
 * Boilerplate like "without regard to citizenship status" or "must be
 * authorized to work in the US" never matches. Tests: test/eligibility.test.cjs.
 */

const US = "(?:u\\.?\\s?s\\.?|united states|american)";
const re = (s) => new RegExp(s, "i");
// "… will not be considered", "… are not eligible", "… need not apply"
const NOT_CONSIDERED = "(?:should not apply|need not apply|(?:are |is )?not eligible|(?:will|would|can) ?not be considered|won't be considered|cannot be considered|can't be considered)\\b";

const PHRASES = {
  citizen: [
    // A citizenship tag in a title or heading: "Software Engineer (US Citizen)", "US Citizens Only"
    re(`\\(\\s*${US} citizens?(?:hip)?(?: only| required)?\\s*\\)`),
    re(`\\bmust (?:be|hold|have|possess|maintain)(?: a| an)? (?:\\(i\\) )?${US} citizen(?:ship)?\\b`),
    re(`\\b${US} citizenship\\b[^.;]{0,25}\\b(?:required|mandatory|a requirement|needed|a must|is a condition)\\b`),
    re(`\\b(?:requires?|requiring|required:?) (?:active |current )?${US} citizenship\\b`),
    re(`\\b(?:requires?|requiring) (?:you|candidates|applicants|the candidate) to be (?:a )?${US} citizens?\\b`),
    re(`\\b${US} citizens? only\\b`),
    re(`\\bonly ${US} citizens\\b`),
    re(`\\b(?:open|available|limited|restricted) (?:only )?to ${US} citizens\\b`),
    re(`\\b(?:applicants|candidates|you) must be ${US} citizens?\\b`),
    re(`\\bcitizenship:?\\s*${US}(?: citizen)?(?: is)? required\\b`),
    re(`\\b${US} citizen\\s*\\(?\\s*(?:required|only)\\b`),
    re(`\\b${US} citizen(?:ship)? (?:or|and) (?:lawful )?permanent resident(?:s| status)? (?:only|required)\\b`),
    re(`\\b${US} citizenship (?:and|&) [^.;]{0,90}\\b(?:are|is) required\\b`),
    // A requirement line that states the citizenship: "Currently a US Citizen with capability to
    // obtain and maintain a US Q clearance." (General Matter, 2026-11-11), "US Citizen".
    re(`\\bcurrently (?:a |an )?${US} citizen\\b`),
    re(`^(?:[-•*]\\s*)?(?:must be |be )?(?:a |an )?${US} citizen(?:ship)?\\.?$`),
    // A DOE Q or L clearance is only granted to US citizens.
    re(`\\b(?:doe |us |u\\.s\\. )?(?:q|l)[- ]clearance\\b[^.;]{0,40}\\b(?:required|must)\\b|\\b(?:requires?|must (?:have|hold|obtain)|ability to obtain|able to obtain|capability to obtain)(?: and maintain)? (?:an? )?(?:active |current )?(?:doe |us |u\\.s\\. )?(?:q|l)[- ]clearance\\b`),
    // The export-control "U.S. person" list named without a "must": "we will ask you … whether you are a
    // U.S. Citizen or green card holder, or have asylum/refugee status in the U.S." (Echodyne, 2026-11-11).
    re(`\\b${US} citizens?(?:hip)?\\b[^.;]{0,80}\\b(?:green card|permanent resident)[^.;]{0,80}\\b(?:asylum|asylee|refugee)`),
    // The same list as a requirement: "U.S. citizenship, U.S. legal permanent resident status, or protected
    // person status under 8 U.S.C. § 1324b(a)(3) is required" (Momentus, 2026-12-01).
    re(`\\b${US} citizen(?:s|ship)?\\b[^.;]{0,60}\\b(?:permanent residen\\w*|green card|protected (?:person|individual))[^.;]{0,120}\\b(?:is|are) (?:required|mandatory|needed)\\b`),
    re(`^(?:[-•*]\\s*)?${US} citizen(?:ship)? (?:and\\/or|or) (?:${US} )?(?:lawful |legal )?permanent residen(?:t|cy)(?: of the ${US})?\\.?$`),
    // "Must be a U.S. Person", "U.S. Person status is required" (Anduril and others): citizens,
    // green card holders, refugees and asylees, never someone on a visa.
    re(`\\b(?:must|required to|need to|needs to)(?: \\w+){0,2} be (?:either )?(?:an? )?["“]?${US}[- ]persons?\\b`),
    re(`\\b${US}[- ]person(?:s|ship)?["”]?(?: status)?(?: \\([^)]{0,80}\\))?,? (?:is |are |as )?(?:an? )?(?:required|requirement|mandatory)\\b`),
    re(`\\b${US}[- ]person status(?: \\(?itar requirement|,? (?:since|because|due to|for access)\\b)`),
    re(`^(?:[-•*]\\s*)?(?:are |be |is )?an? ${US}[- ]person\\.?$`),
    re(`\\b(?:requires?|requiring|required:?) (?:an? )?${US}[- ]person(?:s|ship)?(?: status)?\\b`),
    re(`\\b(?:${US}[- ]persons? only|only ${US}[- ]persons?)\\b`),
    // "our policy is to only hire “U.S. persons” who are permitted to have access to our technology without an export
    // license" (Varda, 2026-12-09: listed for an F-1 applicant).
    re(`\\b(?:only|exclusively) (?:hire|hires|hiring|employ|employs|consider|considers|accept|accepts|recruit|recruits) ["“]?${US}[- ]persons?\\b|\\b(?:hire|employ|consider) only ["“]?${US}[- ]persons?\\b`),
    re(`\\b${US} visa does not qualify as an? ${US}[- ]person\\b`),
  ],
  clearance: [
    // "TS/SCI clearance on day one", "Secret clearance at time of hire"
    re(`\\b(?:ts\\/sci|top secret|secret)(?: security)? clearance\\b[^.;]{0,40}\\b(?:on day (?:one|1)|day one|day 1|at (?:the )?(?:time of )?(?:hire|start)|upon hire|to start|at hire|prior to start)\\b`),
    // A requirement line that is nothing but the clearance: "Active TS/SCI with CI poly", "TS/SCI clearance"
    re(`^(?:[-•*]\\s*)?(?:an? )?(?:active |current )?(?:ts\\/sci|top secret|secret)(?: security)?(?: clearance)?(?: w(?:ith|\\/) (?:a )?(?:ci |fs |full[- ]scope |fsp )?poly(?:graph)?(?: clearance)?)?\\.?$`),
    // A polygraph on top of TS/SCI is only ever a requirement: "a TS/SCI + Poly clearance" (GRVTY, 2026-12-14: applied to).
    re(`\\b(?:ts\\/sci|top secret)(?: clearance)?\\s*(?:\\+|&|and|w\\/|with)\\s*(?:an? )?(?:ci |fs |fsp |full[- ]scope )?poly(?:graph)?\\b`),
    re(`\\b(?:ts\\/sci|top secret)\\b[^.;]{0,60}\\b(?:required|is a must|mandatory)\\b`),
    re(`\\bmust (?:currently )?(?:have|hold|possess|maintain)(?: an?)? (?:ts\\/sci|top secret|secret)\\b`),
    re(`\\b(?:active|current|existing)\\b[^.;]{0,40}\\b(?:ts\\/sci|top secret|secret|security|dod|doe|q|l)\\b[^.;]{0,20}\\bclearance\\b[^.;]{0,30}\\b(?:required|needed|must)\\b`),
    re(`\\bmust (?:currently )?(?:have|hold|possess|maintain)(?: an?)? (?:active|current)\\b[^.;]{0,40}\\bclearance\\b`),
    re(`\\b(?:requires?|required:?|requiring) (?:an? )?(?:active|current)\\b[^.;]{0,40}\\bclearance\\b`),
    re(`\\bclearance(?: level)?(?: requirement| required)?:\\s*(?:active |current )?(?:ts\\/sci|top secret|secret)\\b`),
    re(`\\b(?:ts\\/sci|top secret|secret)(?: security)? clearance(?: with [^.;]{0,30})?(?: post[- ]?start)? (?:is )?required\\b`),
    re(`\\b(?:active|current) (?:ts\\/sci|top secret)(?: clearance)?(?: with (?:a )?(?:full[- ]scope |ci )?poly(?:graph)?)? (?:is )?required\\b`),
    re(`\\b(?:will )?requires? an? (?:active |current )?(?:security|secret|top secret|ts\\/sci|government) (?:security )?clearance\\b`),
    // "Security Clearance: Active U.S. TS/SCI clearance with Full Scope Poly" (Okta, 2026-11-10).
    re(`\\b(?:security )?clearance(?: level| requirement| required)?:\\s*(?:an? )?(?:active |current )?(?:us |u\\.s\\. )?(?:ts\\/sci|top secret|secret)\\b`),
    // The title's tag: "Senior Software Engineer (TS/SCI)", "(Top Secret w/ Poly)", "(Secret Clearance)".
    re(`\\((?:[^)]{0,20}\\b)?(?:ts\\/{1,2}sci|top secret|secret clearance|clearance required|(?:noaa |cac |dod |government |federal )?badge required)\\b[^)]{0,40}\\)`),
    re(`\\(\\s*(?:active |current )?secret\\s*\\)`),
    // The tag after a dash, bar or bracket: "Backend Software Engineer – TS/SCI" (Esri, 5 applied
    // to, 2026-12), "… - Secret Clearance", "… — TS/SCI w/ Poly", "… | TS/SCI | Warrenton VA",
    // "… - CTJ - Top Secret", "…-CTJ-Poly", "… - Active Clearance Required", "(Federal) TS/SCI w/CI Poly".
    // Never "– Secrets Portal" or "Secret Lair": the tag must end at a separator or the end.
    // A bare hyphen counts only with a space after it or before CTJ/TS ("security-clearance," in a
    // sentence is no tag); a bracket only before TS/SCI or Top Secret ("(NV2) security clearance" is not).
    re(`(?:\\s[-–—|]|[–—|]|-(?=\\s|ctj|ts\\/)|\\)(?=\\s*(?:ts\\/|top secret)))\\s*(?:ctj\\s*[-–—]\\s*)?(?:(?:active|current)\\s+)?(?:ts\\/{1,2}sci|top secret|secret|(?:ci |fs |full[- ]scope )?poly(?:graph)?|(?:security )?clearance)(?:\\s+(?:security\\s+)?clearance)?(?:\\s*(?:w\\/|with)\\s*(?:an? )?(?:ci|fs|fsp|full[- ]scope)?[\\s\\/]*(?:poly(?:graph)?|fsp|ci))?(?:\\s+(?:required|cleared|req'?d))?\\s*(?=$|[-–—|,(.)]|\\s+[-–—|(])`),
    // "…-Federal, Security Clearance", "…, Networking w/ active TS/SCI", "… - Must have active Secret clearance".
    re(`,\\s*(?:active |current )?(?:security clearance|ts\\/{1,2}sci|top secret)(?: required)?\\s*\\.?$`),
    re(`\\bw(?:ith|\\/)\\s*(?:an? )?(?:active|current) (?:ts\\/{1,2}sci|top secret|secret)(?:\\s+clearance)?\\s*(?=$|[-–—|,(.)])`),
    // Onebrief, 2026-12-14: "Required: Top Secret clearance", "You hold a current Top Secret clearance",
    // "Current Top Secret clearance, ability to access DoD facilities".
    re(`\\brequired:\\s*(?:an? )?(?:active |current )?(?:us |u\\.s\\. )?(?:ts\\/sci|top secret|secret)(?: security)? clearance\\b`),
    re(`^(?:[-•*]\\s*)?(?:you (?:must )?(?:hold|have|possess) )?(?:an? )?(?:active|current) (?:us |u\\.s\\. )?(?:ts\\/sci|top secret|secret)(?: security)? clearance\\b`),
  ],
  no_sponsorship: [
    re(`\\b(?:unable|not able|cannot|can ?not|can't|won't|will not|do not|does not|don't|doesn't|is not|are not|aren't|isn't|must not|should not)\\b[^.;]{0,70}\\bsponsor(?:ships?|ing|ed)?\\b`),
    // The 2026-12-09 audit of 26,086 jobs: refusals with words in between ("Sponsorship and future sponsorship are
    // not available", "Visa sponsorship through PayPal is not available", "No visa or immigration sponsorship",
    // "does not qualify for employer-sponsored work authorization", "will not be sponsored for work authorization",
    // "not require sponsorship for employment now or in the future", "not currently hiring ... who ... require sponsorship").
    re(`\\bsponsorships?\\b[^.;]{0,90}\\b(?:is|are|will be) not (?:currently )?(?:available|offered|provided|possible|supported|an option)\\b`),
    re(`\\bno (?:visa|immigration|work|employment)(?: (?:or|and|\\/) (?:visa|immigration|work|employment))+ sponsorship\\b`),
    re(`\\b(?:does|do|will) not (?:qualify|be eligible) for (?:an? )?employer[- ]sponsored\\b`),
    re(`\\bwill not be sponsored\\b[^.;]{0,40}\\b(?:work|visa|employment|immigration)\\b`),
    re(`\\b(?:and|or) not (?:require|need) (?:employer |visa |company )?sponsorship\\b`),
    re(`\\bnot (?:currently )?hiring\\b[^.;]{0,90}\\brequire\\b[^.;]{0,40}\\bsponsorship\\b`),
    re(`\\bnot (?:currently )?sponsoring\\b`),
    re(`\\bno (?:visa |immigration |h-?1b |employment |employer )?sponsorship\\b`),
    re(`\\b(?:visa |immigration |h-?1b |employment |work )?sponsorship (?:is |will )?(?:(?:not|n't) (?:be )?(?:available|offered|provided|possible|supported|an option)|unavailable)\\b`),
    // "Must be authorized to work in the U.S. without employer sponsorship now or in the future",
    // "eligible to work in the US and Canada without sponsorship" (2026-12-05).
    re(`\\b(?:authori[sz]ed|authori[sz]ation|eligible|able|permitted|legally)\\b[^.;]{0,80}\\bwithout (?:the )?(?:need (?:for )?|needing |requiring |requirement (?:for )?)?(?:any |current or future |now or in the future )?(?:an? )?(?:u\\.?s\\.? )?(?:employer |visa |immigration |company |employment |work |h-?1b )*sponsorship\\b`),
    re(`\\bnot (?:be )?(?:eligible|considered) for (?:u\\.s\\. |us )?(?:employer |visa |immigration |employment |work )*sponsorship\\b`),
    re(`\\bwithout (?:the )?(?:need|requirement|requiring|needing)(?: for)?(?: of)? (?:current or future |now or in the future |any )?(?:employer |visa |immigration |company )?sponsorship\\b`),
    re(`\\b(?:visa |work )?sponsorship:?\\s*(?:no|none|not (?:available|provided|offered))\\b`),
    re(`\\brequir\\w*[^.;]{0,60}\\bsponsorship\\b[^.;]{0,60}\\b${NOT_CONSIDERED}`),
    // "Individuals with temporary visas including F-1 (OPT, CPT, STEM), H-1B, H-2, or TN … will not be considered."
    re(`\\b(?:temporary (?:work )?visas?|f-?1|h-?1b|tn visas?)\\b[^.;]{0,160}\\b${NOT_CONSIDERED}`),
  ],
};

// Softeners for every kind.
const SOFT = /\b(preferred|a plus|is a plus|nice to have|desired|desirable|bonus|ideally|advantageous|not required|not a requirement|is not necessary|isn't required|no clearance|(?:does|do|will|would) not (?:require|need)|doesn't (?:require|need)|don't (?:require|need)|not needed)\b/i;
// Hedged or partial statements.
const HEDGES = /\b(may|might|could|possibly|(?:for|in|to) certain|certain (?:roles|positions|other|restricted|jobs|assignments|programs|projects)|if required (?:for|by)|work[- ]study|some roles|some positions|positions with|roles with|remote roles|every role|every candidate|all roles|case[- ]by[- ]case|unless|usually|typically|generally|uncleared|are welcome|is welcome)\b/i;
const SOFT_BY_KIND = {
  citizen: /\bnot (?:be )?required to be (?:a )?(?:us|u\.s\.) citizen\b|\brequired for tenure\b/i,
  clearance: /\b(ability to obtain|able to obtain|eligib\w* (?:to|for)(?! consideration)|obtain and maintain|willing(?:ness)? to (?:obtain|acquire)|fast[- ]tracked|or have the ability|clearance required:?\s*none|public trust)\b/i,
  no_sponsorship: /\b((?:cpt|opt|f-?1)\b[^.;]{0,25}\b(?:is |are )?(?:accepted|welcome|eligible|ok)|no (?:visa |immigration )?sponsorship (?:is )?(?:required|needed) for|we (?:do|can|will|are able to) (?:offer|provide|sponsor|support)|(?<!no (?:visa |immigration )?)sponsorship (?:is )?(?:available|offered|provided)(?! for this)|visa sponsorship: ?yes|open to sponsor|will consider sponsor|sponsored programs?|sponsor(?:ed|s)? (?:events?|programs?|research|projects?|by)|corporate sponsor|executive sponsor)\b/i,
};
// Eligibility for SCI or an upgrade on top of a clearance already held is no way in: "Top Secret clearance with SCI
// eligibility" still requires the Top Secret (Onebrief, 2026-12-14: applied to). Removed before a clearance line
// is read, so "eligib… for" softens only a clearance still to be obtained.
const HELD_PLUS_ELIGIBILITY = /,?\s*\bwith (?:the )?(?:ability to obtain )?(?:(?:sci|ts|top secret) eligibility|eligibility for (?:an? )?(?:(?:sci|ts|top secret)(?: upgrade| access)?|upgrade(?: to (?:sci|ts|top secret))?))\b/gi;
// A citizenship line that also accepts visa holders doesn't rule them out.
// "Or be eligible to obtain the required authorizations from the U.S. Department of State" (an export licence) is
// NOT a way in: employers do not get one to hire someone on a visa, and SpaceX's 3,373 postings all carry that
// clause (the person's call, 2026-12-07: anyone who is not a U.S. citizen cannot meet ITAR or a clearance).
const VISA_ALTERNATIVE = /\b(or|and)\b[^.;]{0,80}\b(visa|f-?1|opt|cpt|h-?1b|work authori[sz]ation|authorized to work|eligible to work|employment authori[sz]ation|valid work|lawfully authorized|authorized non-?(?:us |u\.s\. )?citizens?)\b/i;
const otherWayIn = (s) => VISA_ALTERNATIVE.test(s);
// A rule that also admits green-card holders, asylees or refugees, or says "U.S. person" (ITAR/EAR): a bar for
// someone who is none of these, not for a permanent resident.
const US_PERSON_RULE = /permanent residen|green card|\basyl|\brefugee|protected (?:person|individual)|\b(?:us|u\.s\.|united states)[- ]persons?\b|\bitar\b|export (?:control|regulation)/i;
// Export rules that name the only citizenships allowed ("you may be
// ineligible for this role if you do not hold citizenship of Australia,
// Japan, ... or a country that is part of NATO", Rocket Lab ITAR): a bar for
// a visa holder even though the line says "may".
const NATIONALITY_ONLY = /\b(?:ineligible|not eligible)\b[^.;]{0,60}\bif you do not hold citizenship of\b|\bmust hold citizenship of\b[^.;]{0,120}\b(?:nato|european union|five eyes)\b/i;
// Questions (from application forms pasted into descriptions) aren't statements.
const QUESTION = /\?\s*$/;

function sentencesOf(description) {
  const text = String(description || "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#39;|&rsquo;|&#8217;/g, "'").replace(/&quot;|&#34;/g, '"').replace(/&#xa;/gi, "\n")
    .replace(/<\s*(br|\/p|\/li|\/h\d|\/div)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")
    // Abbreviations with periods would split a sentence in two.
    .replace(/\bU\.\s?S\.\s?A\.?/g, "USA").replace(/\bU\.\s?S\.(?=\s|,|\))/g, "US").replace(/\bU\.S\.(?=[-\/])/g, "US").replace(/\bU\.\s?S\.\s?C\./g, "USC").replace(/\bC\.\s?F\.\s?R\./g, "CFR").replace(/\b(e\.g|i\.e|etc|Inc|Corp|Co|No)\./g, "$1");
  return text.split(/\n+|(?<=[.!?])\s+(?=[A-Z(])/).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s.length > 8);
}

/**
 * @returns {{ flags: string[], evidence: Record<string,string> }}
 *   flags ⊆ ["citizen", "clearance", "us_person", "no_sponsorship"]; evidence = the sentence that matched.
 */
function eligibilityOf(description) {
  const evidence = {};
  for (const sentence of sentencesOf(description)) {
    if (QUESTION.test(sentence)) continue;
    if (!evidence.citizen && NATIONALITY_ONLY.test(sentence)) { evidence.citizen = sentence.slice(0, 300); continue; }
    // A citizenship rule stands on its own when the soft part is about something else: "Must be a US
    // Person …; US clearance eligibility may be required", "(future security clearance may be required)".
    if (!evidence.citizen && !otherWayIn(sentence)) {
      const parts = sentence.replace(/\([^)]*\bclearance\b[^)]*\)/gi, "").split(";").map((x) => x.trim());
      // A bare "A US citizen;" piece is an item of a definition list, not a rule (Teledyne FLIR).
      if (parts.some((x) => (parts.length === 1 || /\b(?:must|requir\w*|only|status)\b/i.test(x)) && !SOFT.test(x) && !HEDGES.test(x) && !SOFT_BY_KIND.citizen.test(x) && PHRASES.citizen.some((p) => p.test(x)))) evidence.citizen = sentence.slice(0, 300);
    }
    if (SOFT.test(sentence) || HEDGES.test(sentence)) continue;
    for (const [flag, patterns] of Object.entries(PHRASES)) {
      const s = flag === "clearance" ? sentence.replace(HELD_PLUS_ELIGIBILITY, "") : sentence;
      if (evidence[flag] || SOFT_BY_KIND[flag].test(s) || !patterns.some((p) => p.test(s))) continue;
      if (flag === "citizen" && otherWayIn(sentence)) continue;
      // Green-card sponsorship not offered still leaves a work visa (Nebraska:
      // "not eligible for employment-based permanent residency sponsorship").
      // Sponsoring a security clearance is not a visa ("Bluestaq will sponsor eligible
      // candidates through the clearance process"), and "does not guarantee" is no refusal.
      if (flag === "no_sponsorship" && (/\bsponsor\w*\b[^.;]{0,60}\bclearance\b/i.test(sentence) || /\b(?:not|cannot|can't) guarantee\b/i.test(sentence)
        // 2026-12-09: a generated summary ("does not specify ... visa sponsorship", "details were not provided") is no
        // refusal; "uwpd will sponsor you to go through the police academy" is no visa.
        || /\bdoes not specify\b|\b(?:details|information|policy|figures)\b[^.;]{0,20}\b(?:were|was|is|are) not (?:provided|stated|specified|included)\b|\bnot included in this sample\b/i.test(sentence) || /\bwill sponsor you\b/i.test(sentence)
        // "not ... sponsored to act on behalf of", "company-sponsored benefits": no word about visas or work authorization.
        || !/\bsponsor(?:s|ing|ships?)?\b|visa|immigra|work authori|employment authori|h-?1|\bopt\b|\bf-?1\b|\btn\b/i.test(sentence))) continue;
      if (flag === "no_sponsorship" && /\b(?:permanent residen\w*|green card) sponsorship\b/i.test(sentence) && !/\b(?:visa|h-?1b|work authori[sz]ation|opt|tn)\b/i.test(sentence)) continue;
      evidence[flag] = sentence.slice(0, 300);
    }
  }
  // An export-control or permanent-resident list is a U.S.-person rule, not citizenship only.
  if (evidence.citizen && US_PERSON_RULE.test(evidence.citizen) && !NATIONALITY_ONLY.test(evidence.citizen)) {
    evidence.us_person = evidence.citizen;
    delete evidence.citizen;
  }
  return { flags: Object.keys(evidence), evidence };
}

const REASONS = {
  citizen: "Requires US citizenship",
  clearance: "Requires a security clearance",
  us_person: "Requires U.S. person status (ITAR / export control)",
  no_sponsorship: "No visa sponsorship",
};

/** Does this user need sponsorship? From the Profile form (users/{uid}.requiresSponsorship). */
const needsSponsorship = (userDoc) => /^y(es)?$/i.test(String(userDoc?.requiresSponsorship || "").trim());

/**
 * Who the person is, for these rules: a U.S. citizen (citizenship or clearance), a U.S. person (citizen, green
 * card, asylee or refugee: ITAR), and whether they need sponsorship. With no citizenship saved, citizenship and
 * U.S.-person rules bar exactly those who need sponsorship (as before).
 */
function standingOf(userDoc) {
  const { withDerivedStatus, isUsCitizen } = require("./apply/derivedStatus.cjs");
  const u = userDoc || {};
  const needs = needsSponsorship(u);
  if (!String(u.citizenshipCountry || "").trim() && !u.currentVisaStatus) return { needsSponsorship: needs, usCitizen: !needs, usPerson: !needs };
  const usCitizen = isUsCitizen(u.citizenshipCountry);
  return { needsSponsorship: needs, usCitizen, usPerson: usCitizen || withDerivedStatus(u).usPersonExportControl === "Yes" };
}

/**
 * The reason this job is ruled out for the person, or null. `who` is standingOf(user), or (older callers) a
 * boolean "needs sponsorship". Citizenship and clearance bar anyone who is not a U.S. citizen; a U.S.-person rule
 * anyone who is not a U.S. person; "no sponsorship" anyone who needs it.
 */
function blockedReason(flags, who) {
  if (!Array.isArray(flags) || !flags.length || !who) return null;
  const st = typeof who === "object" ? who : { needsSponsorship: true, usCitizen: false, usPerson: false };
  const bars = { citizen: !st.usCitizen, clearance: !st.usCitizen, us_person: !st.usPerson, no_sponsorship: !!st.needsSponsorship };
  const first = ["citizen", "clearance", "us_person", "no_sponsorship"].find((f) => flags.includes(f) && bars[f]);
  if (first) return REASONS[first];
  // A flag this code does not know (an older name): treated as citizenship, never ignored.
  const unknown = flags.find((f) => !(f in bars));
  return unknown && (st.needsSponsorship || !st.usCitizen) ? REASONS.citizen : null;
}
/** Can any flag bar this person at all? (Not for a U.S. citizen who needs no sponsorship.) */
const restricted = (st) => !!st && (st.needsSponsorship || !st.usCitizen);

// A form's own required question can say it when the posting does not:
// "This job requires a US Q security clearance—a minimum requirement of which
// is to be a US Citizen. Can you confirm…" (General Matter, applied to and
// held, 2026-11-12), or a required pick of only US-person statuses ("US
// Citizen", "Lawful Permanent Resident", "Qualifying Asylee") with no true
// answer for a visa holder. "US Citizen / Non-US Citizen" is not such a list.
// "…this position requires U.S. citizenship. Can you confirm that you meet this requirement?" (Black Duck, applied to with
// No; its posting does not say it, nightly audit 2026-12-18).
const FORM_CITIZEN = /requires? (an? )?(us |u\.s\. )?(doe )?(q|l)[- ]?(security )?clearance|minimum requirement of which is to be a (us|u\.s\.) citizen|(must|required to) be an? (us|u\.s\.|united states) citizen|\b(position|role|job) requires (us|u\.s\.|united states) citizenship\b/i;
const US_PERSON_STATUS = /citizen|permanent resident|green card|asylee|asylum|refugee|\bdaca\b|deferred action/i;
const NOT_US_PERSON = /\b(non|not|no|none|other|visa|foreign|neither)\b|n\/a/i;

/** Greenhouse form questions ({ label, required, fields: [{ values: [{ label }] }] }) -> ["citizen"] or []. */
function formEligibility(questions) {
  for (const q of Array.isArray(questions) ? questions : []) {
    if (!q || !q.required) continue;
    if (FORM_CITIZEN.test(String(q.label || ""))) return ["citizen"];
    const usPersonOnly = (q.fields || []).some((f) => {
      const vals = (f.values || []).map((v) => String(v.label || ""));
      return vals.length >= 2 && vals.every((v) => US_PERSON_STATUS.test(v) && !NOT_US_PERSON.test(v));
    });
    if (usPersonOnly) return ["citizen"];
  }
  return [];
}

// ── A job that is outside the US by its description ────────────────────────────────────────────────────────────
// A posting whose location says only "Remote" (or nothing) but whose description says where the work is: "must be
// based in Canada", "right to work in the UK", "LATAM-based", "Remote (Europe)", pay only in CAD/EUR/GBP. Clara's
// three LATAM roles and Storyblok's Europe role were applied to on "Remote" (2026-11-23, 2026-12-10). A sentence that
// also names the US ("based in the US or Canada") is a US job.
const ABROAD = "canada|the uk|uk|united kingdom|great britain|england|scotland|ireland|europe|the eu|eu|european union|the eea|emea|latam|latin america|south america|mexico|brazil|argentina|colombia|chile|peru|costa rica|india|the philippines|philippines|germany|france|spain|portugal|poland|the netherlands|netherlands|sweden|denmark|norway|finland|italy|switzerland|austria|belgium|romania|ukraine|israel|australia|new zealand|singapore|japan|south africa|nigeria|kenya|egypt|turkey|türkiye|the uae|uae|united arab emirates|apac|asia";
const ABROAD_RULES = [
  // "must be based in Canada", "you need to be located in Europe", "should reside in LATAM"
  new RegExp(String.raw`\b(?:must|need to|needs to|required to|should|have to|has to|will need to)\s+(?:be\s+)?(?:currently\s+|physically\s+|permanently\s+)?(?:based|located|living|residing|reside|live|resident)\s+(?:full[- ]time\s+)?(?:in|within)\s+(?:one of\s+)?(?:the following\s+)?(?:${ABROAD})\b`, "i"),
  // "candidates must be residents of the UK", "applicants based in Mexico only"
  new RegExp(String.raw`\b(?:candidates|applicants|you)\s+(?:must|need to|should)\s+(?:be\s+)?(?:legal\s+)?(?:residents?|citizens?)\s+of\s+(?:${ABROAD})\b`, "i"),
  // "the right to work in the UK", "eligible to work in Canada", "authorized to work in the EU"
  new RegExp(String.raw`\b(?:right|eligib\w*|authori[sz]\w*|permission|legally entitled|entitlement)\s+to\s+(?:live and\s+)?work\s+in\s+(?:${ABROAD})\b`, "i"),
  // "this role is open to candidates in Canada", "the position is only available to those based in Europe"
  new RegExp(String.raw`\b(?:this|the)\s+(?:role|position|job|opportunity|vacancy)\s+is\s+(?:only\s+)?(?:open|available)\s+(?:only\s+)?to\s+(?:candidates|applicants|residents|people|those|individuals)\s+(?:who are\s+)?(?:based\s+|located\s+|residing\s+|living\s+)?in\s+(?:${ABROAD})\b`, "i"),
  // "LATAM-based", "Canada-only", "EU-based", "UK only"
  new RegExp(String.raw`\b(?:${ABROAD})[- ](?:based|only)\b`, "i"),
  // "Remote (LATAM)", "Remote - Europe", "fully remote within Canada"
  new RegExp(String.raw`\bremote\s*(?:\(|-|–|—|,|within|in|across)\s*(?:${ABROAD})\b`, "i"),
  // "This role is based in the UK" (Gen Digital, "GBR - Remote", 2026-12-10), "the position is located in Canada"
  new RegExp(String.raw`\b(?:this|the)\s+(?:role|position|job|opportunity|vacancy)\s+(?:is|will be)\s+(?:fully\s+|primarily\s+)?(?:based|located|remote)\s+(?:in|within|from)\s+(?:${ABROAD})\b`, "i"),
  // "Location: United Kingdom", "Location: Remote - Canada"
  new RegExp(String.raw`^\s*(?:job\s+)?location\s*:\s*(?:remote\s*[-–—,(]?\s*)?(?:${ABROAD})\b`, "i"),
  // "📍 Location London, UK." (Partly, nightly audit 2026-12-17): a city, then the country, with no colon.
  new RegExp(String.raw`(?:^|[^A-Za-z\s]\s*)(?:job\s+)?location\s*:?\s*[A-Z][\w'-]*(?:\s+[A-Z][\w'-]*){0,2},\s*(?:${ABROAD})\s*(?:\.|$)`, "i"),
  // "a Sales Development Representative based in Latin America" (GoFasti, 2026-12-10): the person hired, not the company
  new RegExp(String.raw`\b(?:candidates?|applicants?|someone|you|representative|engineer|developer|designer|talent|professional|specialist|manager|consultant|administrator|associate|hire)\b[^.;:]{0,80}?\b(?:based|located|living|residing)\s+in\s+(?:${ABROAD})\b`, "i"),
];
// ("Latin America" and "South America" are not the US; "North America" is, in part.)
const US_NAMED = /\b(?:us|u\.s\.|usa|united states|(?<!latin |south |central )america(?!s)|(?<!latin )american)\b/i;
// "São Paulo or remote in Brazil, OR based in SF Bay Area": the US city is one of the choices (nightly audit 2026-12-18).
const OR_US_CITY = /\bor\b[^.;]{0,30}\b(?:sf|san francisco|bay area|new york|nyc|seattle|austin|boston|chicago|los angeles|denver|miami)\b/i;
// Pay: amounts in other currencies, and none in US dollars.
const FOREIGN_PAY = /(?:(?<![A-Za-z])(?:CAD|C\$|CA\$|A\$|AUD|GBP|EUR|MXN|MX\$|BRL|R\$|INR|SGD|S\$|NZD|CHF|SEK|PLN)\s?\d|[£€₹]\s?\d|\d[\d,.]*\s?(?:k\s)?(?:CAD|AUD|GBP|EUR|MXN|BRL|INR|SGD|NZD|CHF|SEK|PLN)\b)/;
const US_PAY = /(?:\bUSD\b|(?<![A-Za-z])\$\s?\d)/;

/** Where the description puts the job outside the US: the sentence, or "". */
// A posting that also hires in the US ("For US based hires: …", "United States: $150,000") is a US job too.
const US_HIRES = /\bfor\b[^.:]{0,40}\b(?:us|u\.s\.|usa|united states)\b[^.:]{0,25}\b(?:based|hires|candidates|applicants|employees)\b|\b(?:us|u\.s\.|usa|united states)(?:[- ]based)?\s*(?:pay|salary|base|compensation)?\s*(?:range)?\s*:\s*(?:USD\s?)?\$\s?\d/i;
function abroadFromDescription(description) {
  if (US_HIRES.test(String(description || ""))) return "";
  // A "📍 Location" heading and the line under it ("London, UK.") are read as one: "Location: London, UK."
  const lines = sentencesOf(description);
  const joined = lines.map((x, i) => (/^[^A-Za-z]*(?:job\s+)?location\s*:?\s*$/i.test(x) && lines[i + 1] ? `Location: ${lines[i + 1]}` : x));
  for (const sentence of joined) {
    if (QUESTION.test(sentence) || US_NAMED.test(sentence) || OR_US_CITY.test(sentence)) continue;
    if (ABROAD_RULES.some((re) => re.test(sentence))) return sentence.slice(0, 300);
  }
  const text = String(description || "");
  if (FOREIGN_PAY.test(text) && !US_PAY.test(text.replace(/\b(?:C|CA|A|MX|R|S)\$/g, "X"))) return (text.match(FOREIGN_PAY) || [""])[0];
  return "";
}

module.exports = { eligibilityOf, formEligibility, blockedReason, needsSponsorship, standingOf, restricted, sentencesOf, abroadFromDescription, REASONS };
