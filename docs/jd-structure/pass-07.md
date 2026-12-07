# Pass 7: pay

Carried in: pay must be lifted out before company text is set aside, because
it often sits inside that text (pass 2). Question: where is pay given, in
what forms, and what should the pay field hold?

## Measured

| | Greenhouse | Ashby |
|---|---|---|
| Pay in a separate API field | 29.6% | 45.8% |
| A pay range found in the text | 50.6% | 19.4% |
| Either | 53.1% | 56.0% |
| In the API field but not in the text | 2.5% | 36.6% |
| In the text but not in the API field | 23.5% | 10.2% |
| Only a single figure, no range | 6.5% | 3.8% |

Of postings with a range in the text:

| | Greenhouse | Ashby |
|---|---|---|
| More than one range | 15.4% | 12.5% |
| Ranges split by location or zone | 9.4% | 6.9% |
| Hourly | 4.1% | 8.3% |
| Written with "k" ($190-225K) | 2.0% | 16.1% |
| Mentions on-target earnings | 8.2% | 11.8% |
| Mentions equity / bonus | 54% / 40% | 69% / 30% |
| Currency is the dollar sign | 97.4% | 94.5% |

Where the first range sits, by the heading above it: compensation 33%
(Greenhouse) and 52% (Ashby); under requirements or preferred 29% and 13%
(a pay paragraph trailing after the last job section, with no heading of its
own); under benefits 10% and 11%; no heading 13% and 13%.

Forms the simple pattern missed: "$100,000- $120 ,000 OTE" (stray spaces),
"70,000 - 90,000 CAD" (currency after the numbers), "> $175,000 + equity",
"Bachelor's $40/hour Master's $45/hour PhD $50/hour", and non-numbers
("competitive salary and equity").

## Learned

1. More than half of postings state pay, but no single place has it: the API
   field and the text overlap only partly, in opposite directions on the two
   boards. Read both, always.
2. Pay cannot be reduced to two numbers without losing information: one
   posting in seven has several ranges (by city, by level, base against
   on-target), and equity or bonus is mentioned in half of them.
3. So the pay field holds two things: the company's own pay wording, word
   for word (the paragraph or block that states it), and, only when it is
   unambiguous, parsed numbers (low, high, currency, per hour or year). The
   wording is the truth; the numbers are for sorting and filtering.
4. A pay paragraph is recognised by its content (a currency range, or the
   words salary/pay/compensation range with a figure), not by its heading:
   a third to a half sit under no pay heading.
5. Once lifted into the pay field, the pay paragraph is removed from the job
   text (it would otherwise be stored twice).

## Do not

- Do not trust the API pay field alone, or the text alone.
- Do not store only numbers: "this varies by location", equity and OTE
  notes change what the numbers mean.
- Do not parse when there are several ranges or the form is unusual: keep
  the wording and leave the numbers empty.
- Do not treat every dollar figure as pay: learning budgets, relocation
  support and revenue figures appear in the same postings.
- Do not find pay by heading only.

## Next

Pass 8: legal and process wording that has no heading. Which sentences are
shared across many companies, and can they be recognised by wording?
