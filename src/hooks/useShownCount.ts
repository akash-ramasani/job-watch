import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * How many rows of a long list to put on the page.
 *
 * A list drawn whole costs for every row, seen or not: Jobs has up to 1,500 rows and Feeds one card for each of
 * 4,700 boards, and each update from the database drew all of them again. This starts with `first` rows and adds
 * `step` more each time the marker under the last row (give it `sentinel` as its ref) comes near the window, until
 * `total` are shown. Counts, totals and filters still work on the whole list: only the drawing is in steps.
 *
 * `resetKey`: when it changes (another filter, another tab) the list starts again from `first`.
 */
export function useShownCount(total: number, resetKey = "", first = 60, step = 60): { count: number; more: boolean; sentinel: RefObject<HTMLDivElement | null> } {
  const [state, setState] = useState({ key: resetKey, count: first });
  // Another list: back to the first rows (set while rendering, so no frame shows the old count).
  if (state.key !== resetKey) setState({ key: resetKey, count: first });
  const shown = state.key === resetKey ? state.count : first;
  const more = shown < total;
  const sentinel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return undefined;
    // Watched afresh after every step (`shown` below), so a marker that is still near the window adds the next one.
    const near = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setState((s) => ({ key: s.key, count: s.count + step })); },
      { rootMargin: "1500px 0px" },
    );
    near.observe(el);
    return () => near.disconnect();
  }, [more, shown, step]);

  return { count: Math.min(shown, total), more, sentinel };
}
