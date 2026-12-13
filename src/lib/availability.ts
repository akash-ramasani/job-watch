// "Availability / start date" on the Profile page: a few standard answers, not a box for anything (the owner,
// 2026-12-12). No React and no imports, so `npm test` runs it as it is (src/lib/availability.test.ts).
//
// The same rules as the server's (functions/lib/apply/availability.cjs), which reads whatever an account saved
// before as the nearest of these. Both are checked against one list: functions/test/fixtures/availability.json.

export const AVAILABILITY_OPTIONS = ["Immediately", "1 week", "2 weeks", "3 weeks", "1 month", "2 months", "3 months"] as const;
const WEEKS: Record<string, number> = { "Immediately": 0, "1 week": 1, "2 weeks": 2, "3 weeks": 3, "1 month": 4.33, "2 months": 8.66, "3 months": 13 };
const WORD: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, twelve: 12 };

/** The standard answer nearest to what was saved, or "" when it names no time. */
export function standardAvailability(text: string | null | undefined): string {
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
    return AVAILABILITY_OPTIONS.reduce<string>((best, o) => (Math.abs(WEEKS[o] - weeks) < Math.abs(WEEKS[best] - weeks) ? o : best), "Immediately");
  }
  if (/\b(immediate(ly)?|asap|as soon as possible|right away|right now|now|today|anytime|any time|no notice|none)\b/.test(t)) return "Immediately";
  return "";
}
