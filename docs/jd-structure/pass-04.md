# Pass 4: sorting headings into kinds

Carried in: match headings by kind, with a safe answer for unknown ones
(pass 3). Question: how much of the heading vocabulary do twelve kinds
cover, and what is in the remainder?

## Measured (the 3,397 headings shared by 3+ boards, weighted by use)

| Kind | Share of heading uses | Distinct headings |
|---|---|---|
| Requirements | 23.7% | 551 |
| Responsibilities | 21.1% | 424 |
| Role (summary, overview, "about the role") | 13.0% | 138 |
| Preferred / nice to have | 8.2% | 209 |
| Benefits | 7.0% | 72 |
| Company (about us, mission, values) | 6.2% | 117 |
| Compensation | 4.0% | 56 |
| Legal (equal opportunity, privacy, notices) | 3.7% | 56 |
| Location and conditions | 2.7% | 110 |
| Team | 1.4% | 29 |
| Eligibility (ITAR, clearance, visa) | 1.0% | 19 |
| Hiring process | 1.0% | 24 |
| Not matched | 7.1% | 1,592 |

What the unmatched ones are: sub-topics inside a role ("cross-functional
collaboration", "team leadership", "example projects", "tech stack"), other
languages ("das bringst du mit"), country names used as headings for pay
("united states", "canada"), and creative company headings ("make your
move", "you belong here", "the bar").

Order matters when a heading fits two kinds. "Preferred qualifications" must
be read as preferred before requirements; "export control requirements" as
eligibility before legal; "compensation and benefits" as compensation (it
holds the pay range).

## Learned

1. Twelve kinds cover 93% of the shared headings by use. Role, work and
   requirement kinds alone are two thirds of all headings.
2. The unknown 7% (and the long tail of one-company headings) is mostly role
   content: sub-topics of the job. So the safe answer for an unknown heading
   is KEEP.
3. This turns the design around: do not pick what to keep, pick what to set
   aside. Only four kinds are ever set aside from the job's field: legal,
   hiring process, benefits and company. Everything else stays, word for
   word, in its original order.
4. Benefits and company are not thrown away: they are the company-level text
   to store once (pass 2).

## Do not

- Do not build the field from a whitelist of "good" headings.
- Do not test heading kinds in arbitrary order: test the narrow kinds
  (legal, eligibility, compensation, preferred) before the broad ones
  (requirements, role, company).
- Do not classify a heading as company because it starts with "about":
  "about the role", "about you" and "about the team" are the job.
- Do not treat a country name heading as noise; it usually labels a pay range.

## Next

Pass 5: companies whose postings carry no wrappers and whose boilerplate has
no heading. Find repeated text by counting, per company.
