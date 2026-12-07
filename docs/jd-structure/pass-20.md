# Pass 20: the final rules

Carried in: everything from passes 1 to 19. This pass writes the rules down
in one place (`RULES.md`), checks them against the posting the work was
asked about, and lists what is still open.

## Checked

- The Redwood Materials posting gives exactly the split asked for: the title
  line with the role paragraph, "Responsibilities will include:" and
  "Desired Qualifications" in the job field; the pay range in its own field;
  "About Redwood Materials" and the privacy notice in the company store.
- The rules in `RULES.md` are the ones in `scripts/jd-structure/extract.mjs`,
  which produced the numbers in passes 17 and 19.

## What the 20 passes established

1. A posting is about two thirds job and one third company text.
2. No single signal is safe for telling them apart. Headings are wrong about
   extent, counting is wrong about template jobs, wording only knows legal
   text. Two signals that agree are safe: a heading or wrapper that marks a
   section, plus the same text in the company's other jobs.
3. What to keep is everything not positively identified as company text.
4. Pay and eligibility are lifted first, because they hide inside company text.
5. The gain is a job field that fits the scorer's window nine times in ten,
   pay for 58% of postings, eligibility sentences for a fifth to a third,
   and company text stored 20–27 times smaller. Storage falls by about 30%
   only if the full description is later dropped.

## Do not

- Do not build this into the sync without the floor, the fallback mark, and
  the word-for-word check running on real postings first.
- Do not treat the open points in `RULES.md` as done.

## Next (not part of this research)

Build the extractor into the sync behind the new fields, keep the full
description, run both side by side for a week, and compare scores.
