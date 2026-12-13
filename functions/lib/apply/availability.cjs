// availability.cjs — when the person can start, as one of a few standard answers.
//
// The Profile's "Availability / start date" was a free text box, and held whatever was typed (the owner,
// 2026-12-12: "users may enter random number or thing"). It is a list now (src/lib/availability.ts, the same
// rules), and whatever an account saved before is read as the nearest standard answer here, so every form gets
// one of them: "2 weeks" from "two weeks notice", "1 month" from "30 days", "Immediately" from "ASAP". Text that
// names no span of time ("12345", "January", "depends") is no answer: "", and the forms get the default
// (immediately, the next Monday for a date).
//
// The values are the words the answer rules already read (answer-engine.mjs weeksIn, ashby.cjs AVAIL_SPAN).

const AVAILABILITY_OPTIONS = ["Immediately", "1 week", "2 weeks", "3 weeks", "1 month", "2 months", "3 months"];
const WEEKS = { "Immediately": 0, "1 week": 1, "2 weeks": 2, "3 weeks": 3, "1 month": 4.33, "2 months": 8.66, "3 months": 13 };
const WORD = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, twelve: 12 };

/** The standard answer nearest to what was saved, or "" when it names no time. */
function standardAvailability(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!t) return "";
  const exact = AVAILABILITY_OPTIONS.find((o) => o.toLowerCase() === t);
  if (exact) return exact;
  const m = t.match(/(\d+(?:\.\d+)?|\b(?:an?|one|two|three|four|five|six|eight|twelve))[\s-]*(days?|weeks?|wks?|months?|mos?)\b/);
  if (m) {
    const n = WORD[m[1]] ?? Number(m[1]);
    const weeks = /^d/.test(m[2]) ? n / 7 : /^m/.test(m[2]) ? n * 4.33 : n;
    if (!Number.isFinite(weeks) || weeks > 26) return "";
    // The nearest standard span; a few days is "Immediately".
    return AVAILABILITY_OPTIONS.reduce((best, o) => (Math.abs(WEEKS[o] - weeks) < Math.abs(WEEKS[best] - weeks) ? o : best), "Immediately");
  }
  if (/\b(immediate(ly)?|asap|as soon as possible|right away|right now|now|today|anytime|any time|no notice|none)\b/.test(t)) return "Immediately";
  return "";
}

module.exports = { AVAILABILITY_OPTIONS, standardAvailability };
