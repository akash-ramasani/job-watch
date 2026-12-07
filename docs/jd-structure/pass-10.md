# Pass 10: boards that send a posting in parts, and boards read one job at a time

Carried in: use a board's own split before guessing (pass 1). Question: what
do Lever, SmartRecruiters, Rippling and Workday give, and do the rules so far
fit them?

## Measured

Lever (all 3,171 postings, 35 boards):
- Four parts, median length: `description` 1,513 characters, `lists` 2,279,
  `additional` 917, `opening` 733.
- `lists` is heading + bullets. Kinds of those headings: requirements 26%,
  responsibilities 23%, preferred 14%, benefits 14%, compensation 12%,
  unknown 9%.
- `description` has headings of its own in 67% of postings (a company
  paragraph, then the role).
- `additional` is the same text in at least half of a board's postings on
  only 14 of 29 boards. On the others it varies per job (pay, location,
  role-specific notes).

SmartRecruiters (58 postings from 16 companies, read one by one):
- Four named sections: `companyDescription` (in 88% of postings, median 765
  characters), `jobDescription` (100%, 2,161), `qualifications` (86%, 621),
  `additionalInformation` (93%, 1,220).
- A compensation field in 13 of 58; a named creator in 5 of 58.

Workday (12 tenants, one posting each; all 12 answered):
- One `jobDescription` field of HTML (median 5,633 characters), all 12 with
  headings, plus `location`, `timeType`, `postedOn`, `jobReqId`. No parts, no
  pay field: it is read like a Greenhouse posting without wrappers.

Rippling: the list of jobs was read for 8 boards but the single-job address
tried here returned nothing, so its structure is NOT measured in this pass.

## Learned

1. Lever's `lists` are the job (responsibilities, requirements, preferred)
   and can be kept as they are, heading by heading. But a quarter of them
   are benefits or pay, so the heading kinds from pass 4 still apply inside.
2. Lever's `additional` is not "the boilerplate part": on half the boards it
   changes per job. It gets the same treatment as any text (pay and
   eligibility lifted, repeated and legal paragraphs set aside, the rest kept).
3. SmartRecruiters names the company section itself. `companyDescription`
   goes to the company record, `jobDescription` and `qualifications` are the
   job, `additionalInformation` is mixed (benefits, legal, pay) and is read
   with the general rules.
4. Workday and the remaining boards send one block of HTML. Nothing new is
   needed: headings, counting and wording.
5. So there is one set of rules for text, plus a small adapter per board
   that says which parts exist and which of them the board itself labels as
   company or job.

## Do not

- Do not assume a part's name tells you what it holds (`additional`,
  `additionalInformation`): read it.
- Do not join a board's parts into one block before reading them: the part
  boundaries are information.
- Do not write rules for a board from one sample; Rippling stays on the
  general rules until measured.

## Next

Pass 11: postings with no headings, and postings not in English.
