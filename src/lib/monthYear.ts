// A month of a year as the schools list holds it: "Aug 2024". That is the wording already saved on every account
// and the one the server reads when a form asks for a school's dates (functions/lib/apply/prepare.cjs dateParts,
// answer-engine.mjs). No React and no imports, so `npm test` runs it as it is (src/lib/monthYear.test.ts).

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export interface MonthYear {
  /** 0 for January … 11 for December. */
  month: number;
  year: number;
}

/** "Aug 2024". */
export function formatMonthYear({ month, year }: MonthYear): string {
  return `${MONTHS[month]} ${year}`;
}

const yearOk = (y: number) => y >= 1900 && y <= 2100;

/**
 * The month and year in what a person typed before the picker existed: "Aug 2024", "August 2024", "Sept. 2024",
 * "2024-08", "08/2024", "8/2024". Null for anything else ("2024" alone, "Present", ""): the picker then shows the
 * text as it is and opens on today's year (or on that year, see yearIn).
 */
export function parseMonthYear(text: string | null | undefined): MonthYear | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const named = /^([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(t);
  if (named) {
    const month = MONTHS.findIndex((m, i) => named[1].toLowerCase() === m.toLowerCase() || named[1].toLowerCase() === MONTH_NAMES[i].toLowerCase() || (i === 8 && named[1].toLowerCase() === "sept"));
    const year = Number(named[2]);
    return month >= 0 && yearOk(year) ? { month, year } : null;
  }
  const iso = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(t);
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(t);
  const year = iso ? Number(iso[1]) : slash ? Number(slash[2]) : NaN;
  const month = iso ? Number(iso[2]) : slash ? Number(slash[1]) : NaN;
  return yearOk(year) && month >= 1 && month <= 12 ? { month: month - 1, year } : null;
}

/** The year named anywhere in the text ("2024", "Expected 2027"), for the picker to open on; null when there is none. */
export function yearIn(text: string | null | undefined): number | null {
  const m = /\b(19|20)\d{2}\b/.exec(String(text ?? ""));
  return m ? Number(m[0]) : null;
}
