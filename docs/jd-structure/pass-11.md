# Pass 11: postings with no headings, and postings not in English

Carried in: the rules lean on headings (passes 3–4) and on English wording
(passes 8–9). Question: what happens where neither is there?

## Measured

| | Greenhouse | Ashby |
|---|---|---|
| English | 98.2% | 98.5% |
| Korean / Japanese / Chinese | 0.6% | 0.4% |
| German | 0.5% | 0.4% |
| French | 0.3% | 0.6% |
| Portuguese, Spanish, Dutch | 0.5% | under 0.1% |
| Headings in non-English postings that the patterns recognise | 14% | 22% |
| No heading at all | 2.0% | 0.5% |
| Only one heading | 1.3% | |
| Has headings, but none is a job kind | 4.3% | |
| More than 1,500 characters before the first heading | 7.5% | |

Postings with no heading: median 2,820 characters in 22 paragraphs; half
have bullet lists. Read by hand they are of three sorts: a heading written as
plain text ("About THG Ingenuity", "ABOUT THE ROLE" with no bold), a short
"general application" notice, and a posting written as plain paragraphs.

Non-English headings seen most: "자격 요건", "우대 사항", "업무 내용", "Das
bringst du mit", "Deine Aufgaben", "Dein Profil", "Compétences requises",
"À propos de …".

## Learned

1. Under 2% of postings are not in English, and four fifths of their
   headings are unknown to the patterns. Because unknown headings are kept
   (pass 4), these postings lose nothing: they are simply stored with less
   set aside. Counting and the Greenhouse wrappers still work in any
   language. That is the right trade for 2%.
2. A posting with no headings is kept whole, minus what counting, wrappers,
   pay and legal wording identify. No attempt is made to invent sections.
3. A heading can be plain text: a short line in capitals, or a short line
   that starts with "About". Worth recognising, since it marks where company
   text begins.
4. In 7.5% of postings a long stretch precedes the first heading. It is
   usually the company paragraph followed by the role summary, with no
   heading between them; counting separates the two, headings cannot.

## Do not

- Do not translate headings or add per-language heading lists now: the gain
  is under 2% of postings and each list is a new way to be wrong.
- Do not drop text before the first heading as "intro": the role summary
  usually lives there.
- Do not force a section structure onto a posting that has none.

## Next

Pass 12: put the rules so far into one extractor and run it over every
Greenhouse and Ashby posting.
