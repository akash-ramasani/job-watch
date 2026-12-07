# Pass 18: where each piece is stored

Carried in: four kinds of output per posting (job text, pay, eligibility
sentences, company text). Question: one field or several, and what is saved?

## Options weighed

"About the company" in every job, or once per company?
- In every job: simple to read, but it is a third of every posting and
  identical across a company's jobs: 183.7 MB of Greenhouse text against
  6.8 MB stored once (27 times less).
- Once per company, with each job pointing at the blocks it had: almost all
  the saving, and still available whenever a job is used for scoring or for
  filling an application.
Chosen: once per company.

Format of the job field:
- HTML: keeps everything, but carries the paste artefacts measured in pass 1
  and is two to three times longer.
- Plain text with a marker for headings and bullets: readable by the scorer
  and by a person, and every word is the original's.
Chosen: plain text, a heading as a line starting with "## ", a bullet as a
line starting with "- ", paragraphs as lines. No other characters added.

## What is stored

On the job:
- `jd`: the job text (the new field).
- `pay`: `text` (the company's pay wording, word for word, one entry per
  paragraph, plus the API's pay field when given) and, only when there is a
  single clear range, `min`, `max`, `currency`, `period`.
- `eligibility`: a list of { kind, sentence }, each sentence word for word.
- `companyBlocks`: the keys of the company blocks this posting contained,
  in order.
- `jdFallback`: true when the floor was used.

On the company (one record per board):
- `blocks`: key → { kind (company, benefits, legal, process), heading, text }.
  The key is a hash of the text, so a second "about us" for another country
  is simply another block.

The existing full description is NOT removed by these rules. Whether to stop
storing it is a separate decision for after a trial.

## Measured

| | Greenhouse | Ashby |
|---|---|---|
| Original text | 552.7 MB | 241.1 MB |
| New job field | 356.1 MB (64.4%) | 168.4 MB (69.8%) |
| Company store | 6.8 MB (1.2%) | 3.8 MB (1.6%) |
| Job field + company store | 65.7% | 71.4% |
| Company store per board, average | 3.6 KB | 2.0 KB |

## Learned

1. If the new field replaced the full description, storage would fall by
   about 30%, not by 60%: two thirds of a posting really is the job.
2. The larger gain is for the scorer. It reads 6,000 characters; today 46%
   of Greenhouse postings are longer than that and lose their end. With the
   new field 10% are.
3. A company record of a few KB is far below any document size limit.

## Do not

- Do not store company text in each job.
- Do not store the job field as HTML.
- Do not delete the full description as part of this change.
- Do not key company blocks by position or heading; key them by content.

## Next

Pass 19: prove nothing is lost or rewritten.
