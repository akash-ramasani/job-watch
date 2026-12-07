# Pass 6: one job posted many times

Carried in: counting repeated paragraphs finds company text, but a company
that posts one job in many cities makes the job itself look repeated
(pass 5). Question: how common is that, and which counting rule is safe?

## Measured

- Postings that share a title with another posting of the same company
  (after dropping seniority words and the location part): median board 25%
  on Greenhouse and 20% on Ashby; a tenth of boards are above 59% and 51%.
- Boards where 30% or more of postings share a title: 698 of 1,640
  (Greenhouse), 499 of 1,498 (Ashby).

Three rules, judged by how much text they set aside and by how many bullet
points under a job heading (responsibilities, requirements, preferred, role)
they would wrongly set aside:

| Rule: a paragraph is company text when it is in… | Text set aside (GH / Ashby) | Job bullets set aside (GH / Ashby) | Boards it can judge |
|---|---|---|---|
| half of the postings | 33.8% / 30.9% | 3.6% / 2.5% | all with 5+ postings |
| half of the distinct titles | 33.6% / 30.0% | 2.0% / 1.9% | 1,559 / 1,393 |
| a third of distinct titles, in 2+ departments | 35.1% / 30.0% | 2.5% / 1.2% | 1,559 / 1,393 |

## Learned

1. Repeated jobs are normal, not an edge case: a quarter of a typical
   board's postings share a title with another. Counting must be per
   distinct title.
2. Counting by distinct title removes almost the same amount of text (33.6%
   against 33.8%) while cutting the job bullets it touches nearly in half.
   The company text is still found; the copies stop counting as evidence.
3. No counting rule gets job bullets to zero: about 2% of bullets under job
   headings really do repeat across different jobs (shared requirements,
   and perks listed as bullets under the wrong heading). Counting cannot
   tell those apart, so position decides: a bullet under a job heading is
   never set aside, whatever its count.
4. Boards with fewer than 5 distinct titles (about 300 Greenhouse and 500
   Ashby boards, a few thousand postings) cannot be judged by counting.
   They rely on wrappers, headings and wording patterns only.

## Do not

- Do not count postings; count distinct job titles.
- Do not set aside a bullet point that sits under a responsibilities,
  requirements, preferred or role heading, even when it repeats.
- Do not apply counting to a company with fewer than 5 distinct titles.
- Do not require "all postings": company text differs by country and
  department, so a half is the right order of size.

## Next

Pass 7: pay. Where it is given, in what forms, and how to lift it into its
own field before anything is set aside.
