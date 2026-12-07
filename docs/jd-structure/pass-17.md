# Pass 17: deciding a section as a whole

Carried in: block-by-block decisions leave stray lines and orphan headings
(pass 16). Rule tried: cut the posting into sections (a heading and what is
under it). A section that the heading or the board marks as company,
benefits, legal or process is set aside WHOLE, heading included, when at
least half of its text is found in the company's other jobs; otherwise it is
read block by block with the earlier rules.

## Measured (final rules, every posting)

| | Greenhouse | Ashby |
|---|---|---|
| New field, share of the original text | 64.4% | 69.8% |
| New field length: 10th / median / 90th percentile | 2,038 / 3,623 / 6,000 | 1,932 / 3,378 / 5,673 |
| Longer than 6,000 characters: before → after | 46.3% → 10.0% | 30.3% → 7.9% |
| Pay found | 57.6% | 57.7% |
| Eligibility statements found | 31.2% | 20.3% |
| What was set aside: company / legal / benefits / process | 48% / 35% / 16% / 1% | 58% / 26% / 15% / 1% |
| Fallback (kept whole) used | 238 postings (0.26%) | 48 (0.10%) |
| New field empty | 13 | 2 |
| New field under 400 characters | 0.1% | 0.1% |
| Company store, stored once per company | 6.8 MB | 3.8 MB |

## Learned

1. Whole-section decisions remove the orphan headings and stray lines, and
   move about one more point of text out of the job field.
2. Pay found fell by a point (58.5% → 57.6%): the lines no longer counted
   were benefit bullets, not pay. The lower number is the truer one.
3. The 15 empty results that remain are "talent community" and "general
   application" postings. Nothing to keep is the right answer for them.
4. A quarter of the company store is text seen in one posting only. By
   design now: it is the unique part of a section that is mostly shared, and
   one-off legal paragraphs. It is stored, not lost.

## Do not

- Do not set aside a marked section when less than half of it is shared: it
  is probably a job section under a misleading heading.

## Next

Pass 18: where each piece is stored, and what it costs.
