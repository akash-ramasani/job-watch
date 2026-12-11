// What the Applications page and its chart both use. No chart library here: the page loads this at once and the
// chart (recharts, a large library) only when it is drawn.

/** Submitted applications on one day, split by board. */
export interface DayCount {
  key: string;
  total: number;
  boards: Record<string, number>;
}

// The daily count starts here (local midnight, the day tracking began).
export const DAILY_FROM = "2026-11-03T00:00:00";
export const BOARD_NAME: Record<string, string> = { ashby: "Ashby", greenhouse: "Greenhouse", lever: "Lever", workday: "Workday", rippling: "Rippling", oracle: "Oracle" };
