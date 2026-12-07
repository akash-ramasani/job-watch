# Pass 2: Greenhouse's own wrappers

Carried in from pass 1: Greenhouse marks three kinds of block itself
(`content-intro`, `content-conclusion`, `content-pay-transparency`).
Question: can those marks be trusted as "the same in every posting of this
company", and is anything about the role ever inside them?

## Measured (91,708 Greenhouse postings; 1,788 boards with 3+ postings)

| | Share of postings | Share of the posting's text (mean) |
|---|---|---|
| Has an intro block | 56.4% | 7% (up to 19% at the 90th percentile) |
| Has a conclusion block | 68.1% | 17% (up to 39%) |
| Has a pay block | 29.6% | under 1% |
| Has none of the three | 25.5% | |
| What is left (the body) | | 74% on average; under 46% in a tenth of postings |

- Sameness: of 850 boards that use an intro, 849 use one intro in 90% or more
  of their postings. Of 982 that use a conclusion, 980 do.
- The pay block and the API's `pay_input_ranges` field always come together
  (29.6% each, never one without the other).
- What conclusions hold: equal-opportunity or legal text 80%, privacy 48%,
  benefits 46%, interview process 42%, about the company 24%, a pay sentence
  23%, a note to agencies 19%, a fraud warning 12%.
- What intros hold: about the company 27% by keyword (most are an unlabelled
  company paragraph), benefits 16%, pay 11%.
- 13% of intros contain role words ("responsibilities", "you will"). Almost
  all come from a few boards that put a whole job template in the intro
  (eosfitness alone: 2,906 postings).

## Learned

1. The wrappers are reliable company-level blocks: in 99.8% of boards the
   same text is in at least 90% of postings. They can be stored once per
   company, keyed by their text, and referenced from each job.
2. Removing them cuts a Greenhouse posting by about a quarter on average,
   and by more than half in a tenth of postings, with no judgement needed.
3. Pay must be read BEFORE the conclusion is set aside: 23% of conclusions
   and 11% of intros carry a pay sentence, outside the pay block.
4. A quarter of Greenhouse postings have no wrapper. For those (and for all
   of Ashby) the company's repeated text has to be found another way
   (pass 6).
5. "Same in 90%" is not "same in all": a company can have a second intro for
   one department or country. Store each distinct block once and let a job
   point at the one it had.

## Do not

- Do not treat an intro as boilerplate when it is unique to that posting or
  holds role sections: a few boards put the job itself there. Check that the
  block repeats across the company's postings before setting it aside.
- Do not drop the conclusion wholesale without first lifting pay, visa and
  location statements out of it.
- Do not assume one intro per company; key stored blocks by their content.
- Do not rely on wrappers alone: 25.5% of Greenhouse and all of Ashby have none.

## Next

Pass 3: the words companies use for section headings, across all three boards.
