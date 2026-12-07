# Pass 5: text a company repeats in its postings

Carried in: a quarter of Greenhouse postings and all Ashby postings have no
wrapper to mark company text (pass 2); headings alone cannot be trusted
(pass 3). Question: if we simply count, per company, which paragraphs appear
in most of its postings, how much text is that, and what is it?

Method: per board with 5+ postings, a paragraph of 60+ characters counts as
repeated when it is in at least half of the board's postings (and at least 3).

## Measured

| | Greenhouse (1,640 boards, 81,115 postings) | Ashby (1,498 boards, 42,678 postings) |
|---|---|---|
| Repeated text, share of a posting (mean) | 33.8% | 30.9% |
| Median posting | 33% | 30% |
| A tenth of postings have more than | 56% | 54% |
| Of the repeated text, inside Greenhouse wrappers | 76% | none (no wrappers) |
| Of the repeated text, bullet points | 12% | 18% |

Where the repeated text sits, by the heading above it:

| Heading above | Greenhouse | Ashby |
|---|---|---|
| No heading, or an unknown one | 30% | 31% |
| Company | 21% | 32% |
| Benefits | 11% | 12% |
| Legal | 11% | 8% |
| Requirements | 7% | 5% |
| Compensation | 5% | 3% |
| Preferred | 4% | 3% |
| Location and conditions | 3% | 1% |
| Responsibilities | 3% | 2% |
| Other job kinds | 4% | 5% |

About a fifth of repeated text sits under a job heading. Read by hand, that
is three different things:
- Boilerplate with no heading of its own, trailing after the last job
  section: a privacy line after the requirements, a company paragraph before
  the first bullets, perks listed under "location".
- Real requirements a company puts on every posting: physical demands,
  "does not sponsor employment visas", office attendance.
- The job itself, repeated because the company posts the same job many times
  (one posting per city).

## Learned

1. A third of every posting is text the company repeats. Counting finds it on
   boards with no wrappers, and it agrees with the wrappers where they exist
   (three quarters of Greenhouse's repeated text is inside them).
2. A third of the repeated text has no heading, so headings would miss it;
   counting catches it. The two methods are needed together.
3. Counting alone is wrong in two ways that would lose information:
   it would set aside real requirements that repeat (visa, physical demands,
   on-site rules), and it would set aside the whole job when a company posts
   one job in many places.
4. So a repeated paragraph is set aside only when it is not about
   eligibility, location or conditions, and repetition must be counted
   across different jobs, not across copies of one job.

## Do not

- Do not use "appears in half the postings" by itself as the test.
- Do not set aside repeated paragraphs that state visa, clearance, ITAR,
  citizenship, on-site, travel or physical requirements: keep them in the job.
- Do not count copies of the same job (same title in other cities) as
  separate evidence that a paragraph is company text.
- Do not judge a paragraph by the heading above it alone: boilerplate often
  trails under the last job heading.

## Next

Pass 6: how common are repeated jobs, and what counting rule separates "the
company says this everywhere" from "this job is posted many times"?
