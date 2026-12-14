// eeo.cjs — the voluntary self-identification answers (gender, Hispanic/Latino, race, veteran, disability), matched
// to whatever wording a form uses.
//
// The person's answers come from Profile > Voluntary self-identification. Each form words its options its own way
// ("Man" / "Male", "Asian (Not Hispanic or Latino)" / "South Asian", "No, I am not a veteran or active member"), and the
// old matcher declined whenever its text match was not unique: 187 of 2,745 answers sent from 2026-11-20 to 12-07 were
// "I don't wish to answer" for someone whose Profile held Male, Asian, not a veteran and no disability. An answer is
// only given when exactly one option says it; otherwise the caller declines, never a guess.

const nrm = (s) => String(s || "").replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
const DECLINE = /decline|prefer not|do not wish|don't wish|not wish|choose not|rather not|not to (say|disclose|answer|state|indicate|self)|elect not|not specified|not declared|no answer/;

/** Which self-ID question a label asks, or null. */
function eeoKind(label) {
  const l = nrm(label);
  // About someone else (a spouse's service, a family member's disability), or a request rather than a status
  // ("willing to authorize the release of your service records"): not the person's self-identification.
  if (/\b(spouse|partner|husband|wife|family|relative|child|parent|dependent)s?\b|authori[sz]e|release of|records?\b|dd-?214|discharge/.test(l)) return null;
  if (/\b(hispanic|latin[oax]|latine)\b/.test(l) && !/\brace\b|racial|identify .{0,20}as|select all|mark all|describe/.test(l)) return "hispanic";
  if (/\bgender\b|\bsex\b(?!ual)/.test(l) && !/assigned at birth|transgender|same as|pronoun/.test(l)) return "gender";
  if (/\b(race|races|racial|ethnicity|ethnicities|ethnic (background|origin|group|identity))\b/.test(l)) return "race";
  if (/\bveteran|armed forces|military (service|member)|served in the (u\.?s\.? |united states )?military/.test(l)) return "veteran";
  if (/\bdisabilit/.test(l)) return "disability";
  return null;
}

/** The one option (by label) the first regex with a single hit finds; null when none or several. */
function only(labels, regexes) {
  for (const re of regexes) {
    const hits = labels.filter((o) => re.test(nrm(o)) && !DECLINE.test(nrm(o)));
    if (hits.length === 1) return hits[0];
  }
  return null;
}

// Southeast first: "southeast asian" contains "east asian".
const ASIAN_GROUP = { "southeast asian": /\bsouth ?-?east asian\b/, "south asian": /\bsouth asian\b|indian subcontinent/, "east asian": /(?<!south ?-?)\beast asian\b/ };
// A plain Asian option: "Asian", "Asian (Not Hispanic or Latino)", "Asian or Asian American", not a sub-group.
const PLAIN_ASIAN = /^(?!.*\b(south|east|southeast|south-east|other|central|west(ern)?) asian\b)(?=.*\basian\b)/;

/** The option for the person's race (Profile > Race / ethnicity), or null. */
function racePick(labels, e) {
  if (/^asian\b/.test(e)) {
    const group = Object.keys(ASIAN_GROUP).find((g) => e.includes(g));
    // "Asian (South Asian)": the sub-group, else a plain Asian option ("Asian / Asian American").
    if (group) return only(labels, [ASIAN_GROUP[group], PLAIN_ASIAN]);
    return only(labels, [/^asian\b(?!.*\b(south|east|southeast)\b)/, PLAIN_ASIAN]);
  }
  if (/^white/.test(e)) return only(labels, [/^white\b/, /\bwhite\b/]);
  if (/^black/.test(e)) return only(labels, [/^black\b/, /\bblack\b|african/]);
  if (/^hispanic|^latin/.test(e)) return only(labels, [/^(hispanic|latin)/, /(?<!not )(hispanic|latin[oax]|latine)/]);
  if (/hawaiian|pacific/.test(e)) return only(labels, [/hawaiian|pacific islander/]);
  if (/american indian|alaska/.test(e)) return only(labels, [/american indian|alaska|native american|indigenous/]);
  if (/two or more/.test(e)) return only(labels, [/two or more|multiracial|multi-?ethnic|mixed/]);
  return null;
}

/** The option for one self-ID question, or null (the caller then declines). */
function eeoPick(kind, options, profile, label = "") {
  const labels = (options || []).map(String);
  const p = profile || {};
  const g = nrm(p.eeoGender), e = nrm(p.eeoEthnicity), v = nrm(p.eeoVeteran), d = nrm(p.eeoDisability);
  if (kind === "gender") {
    if (/^male$|^man$/.test(g)) return only(labels, [/^(male|man)$/, /^(male|man)\b/, /^(cis(gender)?[ -]?)(male|man)\b/]);
    if (/^female$|^woman$/.test(g)) return only(labels, [/^(female|woman)$/, /^(female|woman)\b/, /^(cis(gender)?[ -]?)(female|woman)\b/]);
    if (/non-?binary/.test(g)) return only(labels, [/non-?binary/]);
    return null;
  }
  if (kind === "hispanic") {
    if (!e || DECLINE.test(e)) return null;
    const hisp = /^(hispanic|latin)/.test(e);
    return hisp ? only(labels, [/^yes\b/, /^(hispanic|latin)/]) : only(labels, [/^no\b/, /^not (hispanic|latin)/, /\bnot (hispanic|latin)/]);
  }
  if (kind === "race") {
    if (!e || DECLINE.test(e)) return null;
    const pick = racePick(labels, e);
    if (pick) return pick;
    // "Indicate Ethnic group: Hispanic or Latino / Not Hispanic or Latino": the Hispanic question in other words.
    if (labels.some((o) => /^not (hispanic|latin)/.test(nrm(o)))) return eeoPick("hispanic", labels, p);
    return null;
  }
  if (kind === "veteran") {
    const protectedNo = /\b(not|do not|don't)\b.{0,40}\bprotected\b|do not fall into|not a protected|none of the above (categories|classifications)/;
    // Never served: never an option that says the person is a veteran ("I identify as a veteran, just not a protected
    // veteran", "I previously served ... but none of the above apply").
    // Travelers on Workday (2026-12-08): "a veteran, but I am not a protected veteran" was picked for "I am not a veteran".
    const served = /\b(i am|i'm|identify as) an? (u\.?s\.? )?veteran\b|^an? (u\.?s\.? )?veteran\b|previously served|\bi (have )?served\b|veteran,? (just |but )?((i am|i'm) )?not a protected|^yes\b/;
    if (/^i am not a veteran|^not a veteran|^never served/.test(v))
      return only(labels.filter((o) => !served.test(nrm(o))), [/^no\b|\b(not|never)\b(?:(?!protected).){0,15}\b(a )?(veteran|served|member)|no military service|have not served/, protectedNo]);
    // "Have you served?" / "Are you a veteran or active member?" (not about protected status): a veteran says Yes.
    const general = label && !/protected/.test(nrm(label));
    if (/^i am a veteran/.test(v)) return only(labels, general ? [/^yes\b/, /\bi (am a|identify as a) veteran\b/] : [protectedNo]);
    // An older Profile's "I am not a protected veteran": the not-protected option, and No to a plain "Are you a
    // veteran?" (the owner, 2026-12-14: any answer is fine, none is left for the person).
    if (/not a protected veteran/.test(v)) return only(labels, general ? [protectedNo, /^no\b/] : [protectedNo]);
    if (/protected veteran/.test(v)) return only(labels, general ? [/^yes\b/, /identify as (one or more|a protected)|i am a protected veteran/] : [/identify as (one or more|a protected)|i am a protected veteran|^yes\b.{0,40}protected/, /^yes\b/]);
    return null;
  }
  if (kind === "disability") {
    if (/^no\b|don't have|do not have/.test(d)) return only(labels, [/^no\b/, /\b(do not|don't|not) have a disability/]);
    if (/^yes\b/.test(d)) return only(labels, [/^yes\b/]);
    return null;
  }
  return null;
}

module.exports = { eeoKind, eeoPick };
