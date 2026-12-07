# Pass 1: what the postings look like

Question: how is a posting formatted on each board, before any rule is tried?

## Measured (every posting)

| | Greenhouse | Ashby | Lever |
|---|---|---|---|
| Postings | 91,708 | 46,071 | 3,171 |
| Boards with at least one posting | 1,891 | 1,911 | 35 |
| Text length, median (characters) | 5,803 | 4,985 | 4,622 |
| Text length, 90th percentile | 8,868 | 7,953 | 7,012 |
| Has real heading tags (h1–h6) | 40% | 71% | 97% |
| Has a short all-bold line used as a heading | 82% | 62% | 47% |
| Has a short line ending in a colon as a heading | 29% | 16% | 13% |
| Has bullet lists | 97% | 97% | 98% |
| No heading of any kind | 2.0% | 0.5% | 0.1% |
| Mostly not English | 0.7% | 0.7% | 0.3% |
| Headings per posting, median | 6 | 6 | 5 |
| Pay given in a separate API field | 30% (27,100) | field present on all | 18% (562) |

Other facts:
- Greenhouse sends the description as HTML that is escaped once more
  (`&lt;p&gt;`); it must be unescaped before anything else. None was escaped twice.
- Greenhouse marks parts of a posting itself: `content-intro` (52,585 uses),
  `content-conclusion` (62,996), `content-pay-transparency` (27,121) with
  `pay-range` inside it. These are board-level blocks the company set once.
- Lever sends a posting in parts: `description`, `lists` (heading + bullets,
  in 97% of postings), `additional` (94%), `opening` (73%).
- Postings pasted from Word or Google Docs carry hundreds of thousands of
  `span` tags and class names such as `NormalTextRun`, `ace-line`, `BCX0`
  that mean nothing.

## Learned

1. Almost every posting has sections: 98–99.9% have at least one heading and
   97% have bullet lists. A section-based field is workable for nearly all.
2. A heading is NOT reliably a heading tag. On Greenhouse most headings are a
   short bold paragraph (82%) and only 40% of postings use h-tags at all.
   Heading detection has to accept three forms: h-tag, short all-bold line,
   short line ending in a colon.
3. Two boards already split boilerplate from the role for us (Greenhouse's
   intro/conclusion wrappers, Lever's `additional`). Use the board's own
   split before guessing.
4. Text contains U+2028/U+2029 line separators; a reader that splits lines on
   them corrupts postings (it broke the first run of this pass).

## Do not

- Do not find headings by h-tags alone: it misses most Greenhouse postings.
- Do not use CSS class names as structure, except the three Greenhouse
  wrappers. The rest are paste artefacts.
- Do not assume every posting has sections: 2% of Greenhouse postings have
  none and need a fallback that keeps the text whole.
- Do not strip tags before reading structure: the bold and list markup is
  the structure.

## Next

Pass 2: Greenhouse's own wrappers. How many boards use them, is what they hold
really the same in every posting of a board, and does role content ever sit
inside them?
