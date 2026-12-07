# Pass 15: template postings, and a floor

Carried in: about 500 Greenhouse postings still lose job sections (pass 14).
Question: which rule takes them?

## Measured

600 of 91,708 Greenhouse postings (0.65%) either lost their job headings or
kept under 400 characters of a posting longer than 1,500. For those, what
happened to the text under their job headings:
- 156: set aside as "repeated in half the company's titles";
- 167: there was no text under the job headings at all (the heading was the
  last line, or the content sat in a table);
- 259 + 17: the text was kept, and only the heading line was missing from
  the count (a measuring artefact: the heading was a different kind);
- 1: legal wording.

Boards most affected: castelioncorporation (45 postings), monks (27),
fanaticscollectibles (20), nebius (19), opensesame (18).

Reading them: these companies post many different titles with one shared
body (a generic template, or "talent community" postings). The body is
genuinely the same across titles, so counting calls it company text.

## Learned

1. Repetition proves "the company says this in many jobs". It does not prove
   "this is not the job": a template job is both. Position settles it. Text
   under a responsibilities, requirements, preferred, role, team,
   eligibility or location heading stays in the job even when it repeats.
   Only pay and legal wording are taken out of such a section.
2. A floor is needed for whatever the rules still get wrong: if the new
   field would be under 400 characters for a posting longer than 1,200, the
   rules are not trusted for that posting. It is kept whole, minus pay and
   legal wording, and marked as a fallback so it can be reviewed.
3. After both changes: empty results 40 → 9 (Greenhouse) and 3 → 1 (Ashby);
   under 400 characters 0.3% → 0.1%; fallback used for 112 Greenhouse and
   30 Ashby postings.

## Do not

- Do not apply repetition counting inside job sections.
- Do not ship an extractor without a floor and a "fallback used" mark.
- Do not treat "talent community" and "general application" postings as
  failures: they have no job content to keep.

## Next

Pass 16: read real outputs by hand.
