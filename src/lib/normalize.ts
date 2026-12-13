// How text typed on the Profile and Settings pages is written down (the owner, 2026-12-12: "it has to be formatted
// correctly: a city always has a capital"). One rule per kind of box; each is applied when the person leaves the
// box, again when the card saves, and to what an account saved before the rules existed, so what is on screen and
// what is in the record are the same text. No React and no imports, so `npm test` runs it as it is
// (src/lib/normalize.test.ts).
//
// The rules only tidy: spaces, capitals, a state's own name, a ZIP's hyphen. They never change a word. Where a
// person's own capitals may be meant (a name, a company, a degree), text that already mixes capitals and small
// letters is left as typed: "McDonald", "van der Berg", "eBay", "PhD".

/** No spaces at the ends, one space between words. */
export function tidy(text: unknown): string {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

const hasLower = (s: string) => /\p{Ll}/u.test(s);
const hasUpper = (s: string) => /\p{Lu}/u.test(s);
/** Typed with no thought for capitals: all small letters, or ALL CAPITALS (of more than one letter). */
const oneCase = (s: string) => (hasLower(s) && !hasUpper(s)) || (hasUpper(s) && !hasLower(s) && s.replace(/[^\p{L}]/gu, "").length > 1);

// Small words inside a name of a place or a degree: "King of Prussia", "Master of Science".
const SMALL = new Set(["of", "the", "and", "in", "on", "at", "for", "du", "de", "la", "del"]);

/** "san" -> "San", "o'fallon" -> "O'Fallon", "winston-salem" -> "Winston-Salem". Other letters go small. */
function capWord(word: string): string {
  const small = word.toLowerCase();
  let out = "", capital = true;
  for (let i = 0; i < small.length; i++) {
    const ch = small[i];
    if (/\p{L}/u.test(ch)) { out += capital ? ch.toUpperCase() : ch; capital = false; }
    // A capital follows a hyphen, a slash or an opening bracket, and the apostrophe of O'Fallon and D'Iberville.
    else { out += ch; capital = ch === "-" || ch === "/" || ch === "(" || (ch === "'" && i === 1); }
  }
  return out;
}

/** Every word with a capital; the small words small unless first. */
function titleCase(text: string): string {
  return text.split(" ").map((w, i) => (i > 0 && SMALL.has(w.toLowerCase()) ? w.toLowerCase() : capWord(w))).join(" ");
}

/** A person's name: "akash" and "AKASH" become "Akash"; "McDonald" and "van der Berg" stay as typed. */
export function personName(text: unknown): string {
  const t = tidy(text);
  return oneCase(t) ? t.split(" ").map(capWord).join(" ") : t;
}

/**
 * A city: every word gets its capital, always ("san francisco", "SAN FRANCISCO" and "san Francisco" are all
 * "San Francisco"; "king of prussia" is "King of Prussia"). A word that already has a capital inside is the
 * person's own ("McAllen").
 */
export function cityName(text: unknown): string {
  const t = tidy(text);
  if (!t) return "";
  if (oneCase(t)) return titleCase(t);
  // Mixed typing: a word with a capital somewhere keeps its letters and gets its first one ("mcAllen" -> "McAllen").
  return t.split(" ").map((w, i) => (hasUpper(w) ? w.charAt(0).toUpperCase() + w.slice(1) : i > 0 && SMALL.has(w) ? w : capWord(w))).join(" ");
}

/** A street line: "123 main st apt 4b" -> "123 Main St Apt 4B", "po box 12" -> "PO Box 12", "55 nw 5th ave" -> "55 NW 5th Ave". */
export function streetLine(text: unknown): string {
  const t = tidy(text);
  if (!oneCase(t)) return t;
  return t.split(" ").map((w) => {
    const l = w.toLowerCase();
    if (/^(n|s|e|w|ne|nw|se|sw|po)\.?$/.test(l)) return l.toUpperCase();
    if (/^\d+(st|nd|rd|th)$/.test(l)) return l;
    if (/^#?\d+[a-z]$/.test(l) || /^[a-z]\d+$/.test(l)) return l.toUpperCase();
    return capWord(w);
  }).join(" ");
}

// ── U.S. states (the Profile's State box) ────────────────────────────────────
export const US_STATES: readonly (readonly [string, string])[] = [
  ["Alabama", "AL"], ["Alaska", "AK"], ["Arizona", "AZ"], ["Arkansas", "AR"], ["California", "CA"], ["Colorado", "CO"], ["Connecticut", "CT"],
  ["Delaware", "DE"], ["District of Columbia", "DC"], ["Florida", "FL"], ["Georgia", "GA"], ["Hawaii", "HI"], ["Idaho", "ID"], ["Illinois", "IL"],
  ["Indiana", "IN"], ["Iowa", "IA"], ["Kansas", "KS"], ["Kentucky", "KY"], ["Louisiana", "LA"], ["Maine", "ME"], ["Maryland", "MD"],
  ["Massachusetts", "MA"], ["Michigan", "MI"], ["Minnesota", "MN"], ["Mississippi", "MS"], ["Missouri", "MO"], ["Montana", "MT"], ["Nebraska", "NE"],
  ["Nevada", "NV"], ["New Hampshire", "NH"], ["New Jersey", "NJ"], ["New Mexico", "NM"], ["New York", "NY"], ["North Carolina", "NC"],
  ["North Dakota", "ND"], ["Ohio", "OH"], ["Oklahoma", "OK"], ["Oregon", "OR"], ["Pennsylvania", "PA"], ["Puerto Rico", "PR"], ["Rhode Island", "RI"],
  ["South Carolina", "SC"], ["South Dakota", "SD"], ["Tennessee", "TN"], ["Texas", "TX"], ["Utah", "UT"], ["Vermont", "VT"], ["Virginia", "VA"],
  ["Washington", "WA"], ["West Virginia", "WV"], ["Wisconsin", "WI"], ["Wyoming", "WY"],
];

/**
 * The state the typing is heading for, shown in grey in the box and taken with Tab: the first state whose name
 * starts with what is typed ("cal" -> California), or the state whose two letters were typed ("ny" -> New York).
 * `rest` is what the grey text adds after the typing when the name starts with it; a two-letter code that the
 * name does not start with has no `rest`, and the box shows the name beside it. Null when nothing fits, or the
 * name is already there in full.
 */
export function suggestState(typed: string): { name: string; rest: string | null } | null {
  const t = String(typed ?? "").replace(/\s+/g, " ").replace(/^ /, "");
  const key = t.trim().toLowerCase();
  if (!key) return null;
  const byName = US_STATES.find(([name]) => name.toLowerCase().startsWith(t.toLowerCase()));
  const byCode = key.length === 2 ? US_STATES.find(([, code]) => code.toLowerCase() === key) : undefined;
  // Two letters that are a state's code mean that state, unless they also begin its own name ("in" -> Indiana).
  const hit = byCode && !(byName && byName[0] === byCode[0]) ? byCode : byName;
  if (!hit) return null;
  if (hit[0] === t) return null;
  return { name: hit[0], rest: hit[0].toLowerCase().startsWith(t.toLowerCase()) ? hit[0].slice(t.length) : null };
}

/** A state by its name in any capitals or by its two letters: its own name ("ca", "CALIFORNIA" -> "California"). Anything else, as a place name. */
export function stateName(text: unknown): string {
  const t = tidy(text);
  const key = t.toLowerCase().replace(/\./g, "");
  const hit = US_STATES.find(([name, code]) => name.toLowerCase() === key || code.toLowerCase() === key);
  return hit ? hit[0] : cityName(t);
}

/** A ZIP code: "94109", "94109-1234" (from "941091234" or "94109 1234"). Anything else, tidied. */
export function zipCode(text: unknown): string {
  const t = tidy(text);
  const m = /^(\d{5})[\s-]?(\d{4})$/.exec(t);
  return m ? `${m[1]}-${m[2]}` : t;
}

/**
 * A name a person may capitalise their own way (a company, a school, a degree, a field of study): all small
 * letters become a title ("runn technologies" -> "Runn Technologies", "master of science" -> "Master of
 * Science"); anything with a capital in it is left as typed ("IBM", "eBay", "PhD in physics").
 */
export function titleIfLower(text: unknown): string {
  const t = tidy(text);
  return hasLower(t) && !hasUpper(t) ? titleCase(t) : t;
}

/** Several such names, separated by commas: "runn technologies,acme" -> "Runn Technologies, Acme". */
export function nameList(text: unknown): string {
  return String(text ?? "").split(",").map(titleIfLower).filter(Boolean).join(", ");
}

/** A web address: no spaces, the site's name in small letters, no slash left at the end ("YourName.com/ " -> "yourname.com"). */
export function webAddress(text: unknown): string {
  const t = tidy(text).replace(/ /g, "");
  if (!t) return "";
  const m = /^((?:https?:\/\/)?)([^/?#]+)(.*)$/i.exec(t);
  if (!m) return t;
  const rest = m[3] === "/" ? "" : m[3];
  return `${m[1].toLowerCase()}${m[2].toLowerCase()}${rest}`;
}

/** A place on a resume: "san francisco, ca" -> "San Francisco, CA"; "remote" -> "Remote". */
export function placeText(text: unknown): string {
  const parts = tidy(text).split(",").map((p) => p.trim()).filter(Boolean);
  return parts.map((p, i) => (i > 0 && /^[a-z]{2}$/i.test(p) ? p.toUpperCase() : cityName(p))).join(", ");
}

/** Several lines, each tidied, the empty ones left out. */
export function tidyLines(text: unknown): string {
  return String(text ?? "").split("\n").map(tidy).filter(Boolean).join("\n");
}

/** Sentences the person wrote: their words and line breaks, without stray spaces or more than one empty line. */
export function prose(text: unknown): string {
  return String(text ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
