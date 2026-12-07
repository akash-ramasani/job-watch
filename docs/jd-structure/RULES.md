# Rules for the job description field

The outcome of the 20 passes in this folder. Measured on 137,779 Greenhouse
and Ashby postings downloaded on 2026-12-07; Lever, SmartRecruiters and
Workday were studied (pass 10) but the extractor was not run on them.

## What is stored

On each job:

| Field | Holds |
|---|---|
| `jd` | The job itself: role summary, responsibilities, requirements, preferred, team, location and conditions, eligibility sections, and any section the rules do not recognise. Plain text, word for word, in the original order. A heading is a line starting with `## `, a bullet a line starting with `- `. |
| `pay.text` | The company's pay wording, word for word, one entry per paragraph, plus the board's own pay field when it gives one. |
| `pay.min`, `pay.max`, `pay.currency`, `pay.period` | Only when the posting has one clear range. |
| `eligibility` | A list of `{ kind, sentence }`: every sentence that says who can apply (sponsorship, work authorisation, citizenship, clearance, export control, location requirement), word for word. |
| `companyBlocks` | Keys of the company blocks this posting contained, in order. |
| `jdFallback` | `true` when the floor (rule 9) was used. |

Once per company:

| Field | Holds |
|---|---|
| `blocks[key]` | `{ kind, heading, text }` where kind is `company` (about us, mission, values), `benefits`, `legal` or `process`. The key is a hash of the text. |

The existing full description is left as it is. Dropping it is a later decision.

## The rules, in the order they run

0. **Read the posting as blocks.** Unescape Greenhouse's HTML once. Split
   into headings, paragraphs and bullets. Remove inline tags without adding a
   space; block tags separate text. Decode entities and collapse whitespace.
   Change nothing else. Keep a board's own parts apart, each starting its own
   section: Lever's `description`, `lists` (the list name is a heading) and
   `additional`; SmartRecruiters' company, job, qualifications and additional
   sections; Oracle's corporate, description, responsibilities and
   qualifications fields. A part the board names "company" is marked; a part
   it names responsibilities or qualifications is a job section.
1. **A heading** is an h-tag, a short all-bold line, a short line ending in
   a colon, or a short line in capitals or starting with "About".
2. **A heading's kind** is found by pattern, narrow kinds first: "get to do"
   → responsibilities; "why you'll love this role", "about the work" → role;
   then legal, eligibility, compensation, benefits, process, preferred,
   requirements, responsibilities, team, role, company, location and
   conditions. A heading that fits none is unknown.
3. **Know the company.** From all of a company's current postings, count in
   how many DISTINCT job titles (seniority words and the location part
   removed) each paragraph appears. `shared` = in 3 or more titles;
   `repeated` = in half the titles or more (at least 3). A company with
   fewer than 5 distinct titles cannot be counted.
4. **Copy eligibility sentences** to the job, from anywhere in the posting,
   before anything is set aside.
5. **Lift pay.** A paragraph goes to the pay field when it states pay (a
   currency range, or pay words with a figure), wherever it sits; so does a
   short non-legal line inside a pay section when it has a pay word or a
   figure. A paragraph over 400 characters that mentions pay among other
   things stays in the job, and only its sentences with a figure are copied
   to the pay field. Budgets, stipends, relocation and revenue figures are
   not pay.
6. **Set aside a marked section as a whole.** A section is marked when its
   heading is company, benefits, legal or process, or when the board wraps
   it as intro or conclusion (Greenhouse) or names it the company section
   (SmartRecruiters, Oracle). A job heading is never marked, wherever the
   board put it. When at least half of the section's text is `shared`, its
   shared blocks and its lines under 80 characters are set aside; a longer
   paragraph found in no other job stays in the job. On a company that
   cannot be counted, only legal wording under a legal heading is set aside.
7. **Inside every other section:** a bullet under a job heading always
   stays. A `repeated` paragraph is set aside, except under a job heading
   (responsibilities, requirements, preferred, role, team, eligibility,
   location and conditions). A paragraph of legal wording that is not a
   bullet is set aside; under a job heading, only when it is also `shared`.
   Perks listed under a pay heading are set aside as benefits when `shared`.
   **Legal wording has two tests.** When the company repeats the paragraph,
   the broad word list decides. When it does not, the strict test decides:
   hard legal phrases only (equal opportunity, accommodation, E-Verify,
   privacy notice, recruiting fraud, agencies), in at least half of the
   paragraph, and no sign of job or pay content (a figure, "reports to",
   "applicants should submit", "this role"). For a job whose title is itself
   about equal opportunity, compliance, privacy, accessibility or law, only
   repeated legal wording is set aside.
8. **Keep everything else**, in order, with its heading. Unknown headings
   and text before the first heading are kept.
9. **Floor.** If the job text would be under 400 characters for a posting
   longer than 1,200, or under 200 for a posting of 500 or more, do not
   trust the rules for that posting: keep it
   whole, minus pay and legal wording, and set `jdFallback`.
10. **Label a set-aside block** by its own wording first (legal), then by
    its heading (company, benefits, process).

## What not to do (each was tried or measured)

| Do not | Because | Pass |
|---|---|---|
| Find headings by h-tags only | 60% of Greenhouse postings have none | 1 |
| Keep only sections with an approved heading | A third of headings are unique to one or two companies | 3, 4 |
| Set text aside because of its heading alone | It filed 94% of the wrongly removed text; "About Us" is sometimes followed by the whole job | 13 |
| Set text aside because it repeats, alone | Template jobs and repeated requirements repeat too | 5, 15 |
| Count postings | A quarter of a board's postings share a title with another; count distinct titles | 6 |
| Set aside a bullet under a job heading | 2% repeat and are still requirements | 6 |
| Drop a Greenhouse intro or conclusion unread | Half of all eligibility statements and a quarter of pay sentences are inside them | 2, 9 |
| Find eligibility by single words | "citizenship status" in an equal-opportunity list, "sponsor" of a trial, relocation as a perk | 8 |
| Trust the pay API field alone, or the text alone | They overlap only partly, in opposite directions on the two boards | 7 |
| Reduce pay to two numbers | One posting in seven has several ranges; equity and OTE change the meaning | 7 |
| Send text to pay because it is inside the pay block | Redwood's privacy notice sits there | 16 |
| Replace tags with spaces | "customers</span>." became "customers ." | 16 |
| Decide short lines one by one | Leaves orphan headings and stray bullets | 16, 17 |
| Summarise or rewrite with AI | Not word for word, and costs money per job | request |
| Translate headings or add per-language lists now | Under 2% of postings; unknown headings are kept anyway | 11 |
| Judge the rules by size removed | Every rule that removed more also removed job text somewhere | 12–15 |
| Ship without the floor and the word-for-word check | They caught what the numbers did not | 15, 19 |
| Set aside every block of a marked section | Lever and Greenhouse companies put one-off job paragraphs under "About us"; only shared blocks and short lines go | 21 |
| Trust a wrapper over a job heading | "Requirements" inside a Greenhouse conclusion was filed as company text | 21 |
| Use one legal word list for repeated and one-off text | 4 of 45 one-off "legal" paragraphs read by hand were job or pay text ("we encourage you to apply", a pay range, a job in the Equal Opportunity office) | 21 |
| Send every short line under a pay heading to pay | "Xero uses AI to screen applications" and a row of underscores landed in the pay field | 21 |
| Lift a long paragraph whole because it names a salary | Paycom and Workday put position details, visa rules and the salary in one paragraph | 21 |
| Call the rules checked from automatic counts alone | The automatic check uses the same legal test as the rules; only reading samples found the cases above | 21 |

## Result on the corpus (final rules, pass 21)

| | Greenhouse | Ashby |
|---|---|---|
| Job field, share of the original text | 67.1% | 70.9% |
| Job field, median length | 3,785 characters (was 5,803) | 3,440 (was 4,985) |
| Longer than the 6,000 characters the scorer reads | 46.3% → 12.1% | 30.3% → 8.3% |
| Pay found | 57.0% | 57.5% |
| Postings with an eligibility statement | 31.2% | 20.3% |
| Company text if kept in every job / stored once | 173.5 MB / 4.8 MB | 68.8 MB / 2.8 MB |
| Fallback used | 0.14% | 0.08% |

### Error rate

A posting is an error when any of these holds: text under a job heading is
missing from the job field; a paragraph of 80+ characters found in fewer than
3 of the company's titles was set aside and is not legal wording; the job
field is under 200 characters although the posting has 600+ characters of
body; a kept block is not word for word from the original, or out of order.

| Board | Boards | Postings | Errors | Fallback used | One-off legal wording set aside |
|---|---|---|---|---|---|
| Greenhouse | all tracked | 91,708 | 0 | 127 | 0.7% of postings |
| Ashby | all tracked | 46,071 | 0 | 39 | 1.0% |
| Lever | all tracked | 3,171 | 0 | 3 | 0.4% |
| 24 other boards (sample) | 1,061 | 10,126 | 0 | 37 | 2.4% |

The automatic check cannot judge the last column, because it uses the same
legal test as the rules. That column was read by hand instead: 70 paragraphs
from it, none was job text (one was a benefits line labelled legal). With 0
wrong in 70, the true rate is most likely under 4% of those paragraphs, which
is under 0.1% of postings on the other boards and under 0.05% on Greenhouse,
Ashby and Lever. A wrongly set-aside paragraph is still stored, in the
company store, so it is misplaced, not lost.

50 pay entries were read as well: none was job text; three were benefit
blurbs under a pay heading (stored in `pay.text`, not lost).

### The other boards (sample: up to 12 postings from each company)

| Board | Companies | Postings | Job field share | Pay found | Fallback |
|---|---|---|---|---|---|
| Workday | 455 | 5,197 | 77% | 51% | 15 |
| NEOGOV | 111 | 818 | 91% | 20% | 0 |
| SmartRecruiters | 16 | 750 | 69% | 29% | 1 |
| Oracle | 66 | 662 | 77% | 20% | 4 |
| PeopleAdmin | 125 | 646 | 98% | 3% | 0 |
| Paycom | 64 | 439 | 86% | 49% | 1 |
| ADP | 51 | 345 | 88% | 17% | 0 |
| iCIMS | 27 | 203 | 84% | 49% | 0 |
| Cornerstone | 25 | 186 | 96% | 10% | 0 |
| UKG | 23 | 157 | 89% | 52% | 0 |
| Paylocity | 22 | 138 | 87% | 12% | 0 |
| Rippling | 19 | 118 | 84% | 37% | 0 |
| ApplicantPro, Interfolio, BambooHR, Workable, SilkRoad, JazzHR, PageUp, SuccessFactors, Avature, Phenom, Breezy, Netflix | 56 | 467 | 70–98% | 0–100% | 16 |

These boards keep more of the posting because a sample of 8–12 postings per
company shows less repetition than a full board does, and the rules keep
what they cannot prove is company text. With every posting of a company
counted, the share will fall towards the Greenhouse figure.

## Worked example: Redwood Materials, "Solutions Engineer, Energy Storage"

Original text 4,055 characters; job field 2,390. Redwood has 66 distinct
titles in 96 postings, so its company text can be counted.

`jd`:

```
## Solutions Engineer, Energy Storage
As a Solutions Engineer you will serve as a technical voice with Redwood’s energy storage customers. This role bridges commercial and engineering: the Solutions Engineer represents Redwood’s technical capabilities directly in customer conversations. The ideal candidate has a background in design or applications engineering and is eager to bring that expertise closer to the customer, helping Redwood’s commercial team operate with greater technical independence as the business scales.

## Responsibilities will include:
- Serve as a technical resource in customer conversations including on-site visits and technical feasibility discussions
- Work directly with customers on initial system design concepts, site integration requirements, and project scoping, translating their needs into actionable technical specifications and clear project expectations.
- Support commercial proposal development including Single-Line Diagrams (SLDs), system layout concepts, technical specifications, and inputs to pricing and capacity models.
- Build and maintain deep expertise in Redwood’s energy storage products — battery chemistry, pack configurations, system architecture, degradation characteristics, and performance parameters — and serve as the go-to technical resource for the commercial team.
- Partner with engineering teams to surface customer feedback, flag capability gaps, and inform the development roadmap based on field learnings and evolving customer needs.
- Enable the commercial team to operate independently on technical matters, reducing reliance on core engineering for routine customer questions and design decisions as Redwood scales.

## Desired Qualifications
- Bachelor’s degree in Electrical Engineering, Mechanical Engineering, or a related technical field.
- Hands-on, “get it done” mindset — willing to travel to a customer site, roll up your sleeves, and figure out what’s needed
- Ability to operate with a high degree of autonomy and make well-reasoned technology and product decisions without frequent guidance from engineering leadership.
- Ability to travel up to 30% of time
- Strong interpersonal and communication skills with the ability to work well cross-functionally but also to represent Redwood’s technical capabilities credibly to external customers and translate complex concepts for non-technical stakeholders.
```

`pay.text`:

```
California Pay Range:: 125000–165000 USD
In accordance with California pay transparency laws, the salary range for this position is listed below. Actual compensation may vary based on a variety of factors, including experience, education, and skills.
$125,000—$165,000 USD
The position is full-time. Compensation will be commensurate with experience.
```

`pay.min` 125000, `pay.max` 165000, `pay.currency` USD, `pay.period` year.

`eligibility`: none in this posting.

Company store (stored once for Redwood, referenced by this job):

```
[company] Redwood Materials was founded in 2017 by JB Straubel, co-founder and former CTO of Tesla, on a simple but radical idea: …
[legal] We collect personal information (PI) from you in connection with your application for employment with Redwood Materials,…
```

## In the app (2026-12-07)

- `functions/lib/jdExtract.cjs` is the extractor; `functions/test/jdExtract.test.cjs` tests it on the Redwood postings.
- The sync builds the fields for every job it writes whose board gives HTML (all boards except Eightfold):
  `jd`, `pay` (`text`, and `min`/`max`/`currency`/`period` when there is exactly one range),
  `jdEligibility`, `companyBlocks`, `jdFallback`. `fullDescription` is unchanged.
- The scorer, the resume tailor and the application answers read the job field (`aiJobText`: `jd` plus any
  who-can-apply sentence that sat in company text), cut at 8,000 characters for scoring and tailoring and 4,000 for
  answers. A job without the field is read as before (full description, 6,000). Measured on the download: 22% less
  text per scored job, and jobs cut off before their end fall from 45.2% to 2.8% (Greenhouse) and 29.5% to 2.2% (Ashby).
  The job-type and visa checks still read the full description.
- `users/{uid}/companyText/{feedId}`: the company's text, `blocks` is a JSON string of `{ key: { kind, heading, text } }`.
- `users/{uid}/jdProfiles/{feedId}`: the counts. The sync reads only a board's new postings, so the counts are
  kept between runs: for each paragraph, in how many distinct titles it was seen (a title is counted once).
  They were started from the research download (`scripts/jd-structure/seed-profiles.mjs`, 4,909 companies).
- Jobs stored before this date have no `jd`; anything reading it should fall back to `fullDescription`.

## Not covered, and open

- Taleo (18 companies): the app's own description reader returned nothing
  for every posting tried, so there was no text to test. This may mean the
  app is storing Taleo jobs without descriptions today; worth a separate look.
- Eightfold (3 companies other than Netflix): the list call returned nothing.
- The other boards were sampled (up to 12 postings per company), not read in
  full. Counting needs all of a company's current postings. Boards read in
  one request (Greenhouse, Ashby, Lever) give that for free; boards read one
  job at a time need the counts kept between runs.
- Parsing `pay.min`/`pay.max` is specified but only the detection of pay
  wording was measured.
- The scorer and the resume tailor have not been run on the new field, so
  the effect on scores is expected, not measured.
