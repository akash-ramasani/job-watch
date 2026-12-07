# Pass 13: why the first extractor lost job content

Carried in: three warning signs from pass 12 (empty fields, lost job
headings, "company" text seen only once). Question: which rule caused each?

## Measured (Greenhouse)

Text that was set aside although it appears in only one posting, by the rule
that took it:

| Rule | Share of that text |
|---|---|
| The heading above it read as "company" | 68.7% |
| The heading above it read as "benefits" | 19.4% |
| Legal wording | 5.9% |
| The heading read as "legal" | 3.2% |
| The heading read as "hiring process" | 2.5% |
| Repetition counting, or wrappers | 0.2% |

Headings under which one-off text was set aside, most frequent first: "about
us" (2,339 postings), "who we are" (1,867), "what you'll get to do" (1,577),
"about lucid" (1,498), "what we offer" (1,371), "benefits" (1,015), "why
you'll love this role" (787), "what you get to do" (727), "about the work"
(391), "job's mission" (244).

515 postings came out empty. In 339 every heading read as company, benefits,
legal or pay; in 30 the whole posting sat inside a Greenhouse wrapper; 146
were mixed. Examples: Cloudflare ("About Us" followed by the entire job with
no further heading), Alo Yoga ("WHY JOIN ALO?" as the only heading), LG AI
Research ("About LG AI Research Center" then the role).

## Learned

1. Counting and wrappers are almost never wrong (0.2% of the suspect text).
   Headings are what fail (94%).
2. Two different heading failures:
   - Wrong kind. "What you'll get to do" and "what you get to do" matched
     the benefits pattern "what you'll get"; "why you'll love this role",
     "about the work" and "job's mission" are the role, not the company.
   - Right kind, wrong extent. "About Us" really is a company heading, but
     the company paragraph is followed by the whole job with no new heading.
     A heading says where a section starts; it does not say where it ends.
3. So a heading must never be the only reason to set text aside. Company,
   benefits and hiring-process text is set aside when the heading says so
   AND the same paragraph appears in other jobs of that company. A company
   paragraph that appears once stays in the job.
4. For text under such a heading the bar for "appears in other jobs" can be
   low (3 distinct titles), because two signals agree. For text with no such
   heading the bar stays at half the company's titles.
5. On a board too small to count, the heading cannot be checked, so the safe
   choice is to keep company text in the job. It costs little: such a board
   has only a handful of postings.

## Do not

- Do not set text aside because of its heading alone.
- Do not let a section run to the end of the posting because no further
  heading appears.
- Do not match "what you'll get" as benefits without ruling out "get to do".
- Do not set aside company-headed text on boards with fewer than 5 titles.

## Next

Pass 14: the extractor with these changes, run on everything again, with the
same warning signs.
