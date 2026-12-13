# Job description structure: what to keep, and how

Goal (reached: the field is `jd` on each job, written by
`functions/lib/jdExtract.cjs`): a field on each job that holds only the parts of a posting worth
keeping (the role, responsibilities, qualifications and the like), word for
word as the company wrote them, with the company's "about us" stored once per
company and the pay range in a field of its own. Nothing is rewritten or
summarised.

Method: 20 passes over a fresh download of every posting on the tracked
Greenhouse, Ashby and Lever boards (140,950 postings from 3,927 boards,
2026-12-07), plus samples of the other boards. Each pass answers one question,
and writes down what it learned, the rules that follow, and what NOT to do.
Each pass starts from the documents before it.

- `pass-01.md` … `pass-20.md`: the passes, in order.
- `pass-21.md`: the error-rate test and the other 24 boards.
- `RULES.md`: the final rules (written by pass 20, revised by pass 21).

The corpus is not in the repository (about 1.6 GB of JSON). The scripts that
download and analyse it are in `scripts/jd-structure/`.
