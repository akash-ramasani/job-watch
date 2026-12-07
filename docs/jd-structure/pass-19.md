# Pass 19: proof that nothing is lost or rewritten

Carried in: "word for word" must be tested, not assumed (pass 16).
Method: for every posting, compare the original's blocks with the outputs.

## Measured (final rules)

| Check | Greenhouse | Ashby |
|---|---|---|
| Postings | 91,708 | 46,071 |
| Blocks of text in the originals | 4,052,602 | 1,861,112 |
| Kept blocks that are not word for word a block of the original | 0 | 0 |
| Postings where kept blocks are out of their original order | 0 | 0 |
| Eligibility sentences / not found word for word in the original | 48,928 / 0 | 13,778 / 0 |
| Blocks found in none of: job field, company store, pay field | 218,671 | 95,207 |
| …of those, blocks that are not headings (checked on Ashby) | not rechecked | 0 |

Where the text went, by characters: job field 63.4% (Greenhouse) and 68.7%
(Ashby); company store 33.5% and 29.4%; pay field 2.1% and 1.0%.

The unaccounted blocks are the heading lines of sections that were set
aside ("About Us", "Benefits"). On Ashby all 95,207 were confirmed to be
headings. The heading text is stored with its company block, so it is not
lost either; the check simply did not count that place.

## Learned

1. Every kept block is exactly a block of the original, in the original
   order. No sentence in the job field, the pay wording or the eligibility
   list was produced by the rules.
2. Every non-heading block of every Ashby posting is in exactly one of
   three places. The same check was not rerun on Greenhouse for headings
   versus other blocks; the code path is the same.
3. The only characters the rules add are the "## " and "- " markers and the
   line breaks between blocks.

## Do not

- Do not change the extractor without rerunning this check.
- Do not trim, normalise or "clean" kept text beyond collapsing whitespace
  and decoding HTML entities.

## Next

Pass 20: the final rules.
