# Pass 12: the first extractor, run on everything

Carried in, as rules:
1. Lift pay (API field, pay block, any pay paragraph) into the pay field.
2. Copy eligibility sentences to the job.
3. Set aside what the board or a heading marks as company, benefits, legal
   or hiring process; and Greenhouse wrappers when their text repeats.
4. Never set aside a bullet under a job heading.
5. Set aside a paragraph the company repeats across half its distinct
   titles, or one with legal wording, unless it states who can apply.
6. Keep everything else, in order, word for word.

## Measured (every Greenhouse and Ashby posting)

| | Greenhouse | Ashby |
|---|---|---|
| Postings | 91,708 | 46,071 |
| Postings on boards with enough titles to count | 97.7% | 95.9% |
| New field, share of the original text | 59.7% | 64.9% |
| New field length: 10th / median / 90th percentile | 1,841 / 3,385 / 5,610 | 1,791 / 3,162 / 5,305 |
| Longer than 6,000 characters (what the scorer reads): before → after | 46.3% → 7.3% | 30.3% → 5.9% |
| Pay found | 58.8% | 58.8% |
| Eligibility found | 31.2% | 20.3% |
| Text set aside, if it were stored in every job | 190.7 MB | 79.5 MB |
| The same text stored once per company | 14.6 MB | 8.5 MB |
| Everything stored (new field + company store), share of original | 62.4% | 68.5% |

What was set aside, by kind: company 68%, benefits 17%, legal 13–16%,
hiring process 2%.

Warnings from this run:
- The new field came out EMPTY for 527 Greenhouse postings, and under 400
  characters for 1.0% (0.6% on Ashby).
- 489 of 84,709 Greenhouse postings that had a responsibilities or
  requirements heading lost it.
- Of the blocks in the company store, more than half of the text (56%) was
  seen in only one posting. Company text should repeat; text seen once is
  suspect.

## Learned

1. The approach works at scale: the job's own text is about 60% of the
   posting, the scorer's 6,000-character window now fits 93% of postings
   instead of 54%, and storing company text once costs 3–4% of the original
   instead of a third.
2. Pay is found in 59% of postings on both boards, against 30% and 46% from
   the API field alone.
3. The run is not safe yet. Three signals say job content is being set
   aside: empty fields, lost job headings, and "company" text that never
   repeats.

## Do not

- Do not ship rules judged only by how much they remove.
- Do not accept a set-aside block that was seen once without a second reason.

## Next

Pass 13: read the failures and find which rule caused each.
