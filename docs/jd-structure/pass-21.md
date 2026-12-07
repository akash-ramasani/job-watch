# Pass 21: error rate under 0.1%, and every other board

Asked for after pass 20: test once more, get the error rate under 0.1%, and
cover the boards the extractor had not been run on.

## Measured

- Defined an error per posting (four checks, in `RULES.md` under "Error
  rate") and ran it on every posting, not a sample: `pass21.mjs`.
- Downloaded a sample of every other board the app tracks, each read the way
  the sync reads it (`fetch2.mjs`, `fetch3.mjs`): 10,126 postings from 1,061
  companies on 24 boards, up to 12 per company.
- First run with the pass-20 rules: Greenhouse 0.013%, Ashby 0.009%, Lever
  3.4% (107 postings with job text missing), others 0.109%.
- After the changes below: 0 errors in 151,076 postings on all four groups.
- Read by hand: 45 + 36 + 70 one-off legal paragraphs across three rounds,
  and 40 + 50 pay entries.

## Learned

- Lever companies write one-off job paragraphs under company headings, and
  put "Requirements" lists after them. Setting aside a whole marked section
  took those with it. Only its shared blocks and short lines should go.
- A Greenhouse conclusion wrapper sometimes contains a job heading. The
  heading wins.
- The broad legal word list is right when the company repeats the paragraph
  and wrong about one time in ten when it does not: "we encourage you to
  apply even if...", a pay range with "equal" nearby, the description of a
  job in an Equal Opportunity office, a work address under a legal heading
  on a small board.
- Very short postings (500–1,200 characters) were below the floor's reach.
  Talent-community and student postings ended up nearly empty.
- Under a pay heading, short lines are often not pay. Long "position
  details" paragraphs on Paycom and Workday mix salary, schedule and visa
  rules.
- Oracle gives the company text, responsibilities and qualifications as
  separate fields; SmartRecruiters gives four sections. Using those as
  sections needs no guessing.
- The automatic error check shares the legal test with the rules, so it
  cannot find a wrong legal call. Reading samples found every case above.

## Do not

- Do not set aside every block of a marked section.
- Do not let a wrapper outrank a job heading.
- Do not use one legal test for repeated and one-off text.
- Do not send a line to the pay field because of its heading alone, or lift
  a long mixed paragraph whole.
- Do not report an error rate from automatic counts without a hand-read
  sample of what the counts cannot judge.

## Cost of being safer

The job field grew from 64.4% to 67.1% of the original on Greenhouse and
from 69.8% to 70.9% on Ashby. Postings over 6,000 characters: 12.1% and 8.3%
(were 10.0% and 7.9%).

## Still open

Taleo and three Eightfold boards returned no description text. The other
boards were sampled, not read in full. See `RULES.md`.
