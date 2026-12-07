# Pass 16: reading outputs by hand

Carried in: the numbers look right (pass 15). Question: do real outputs read
right? Method: the Redwood Materials posting the request was written around,
plus random postings from both boards, read in full.

## Found

1. Words were being changed. Stripping tags put a space where an inline tag
   ended, so "customers</span>." became "customers ." That is a rewrite,
   however small. Fixed: inline tags (span, strong, em, a…) are removed
   without a space; only block tags separate text.
2. Redwood's privacy paragraph ("We collect personal information (PI)…")
   landed in the PAY field, because it sits inside Greenhouse's pay block.
   Being inside the pay block is not enough: a paragraph goes to pay when it
   states pay, or is a short non-legal line next to it ("The position is
   full-time. Compensation will be commensurate with experience.").
3. The privacy paragraph was then labelled "company". The legal wording list
   lacked "we collect personal information" and "privacy-related". Added.
4. Under "Compensation & Benefits" headings, every short bullet (401(k)
   match, tuition assistance, licensing fees) was going into pay. Bullets go
   to pay only when they state pay.
5. Headings were left behind with one stray line under them ("Benefits &
   Perks:" followed by a 20-character bullet too short to be counted), and
   an equal-opportunity paragraph was labelled "company" because of the
   heading above it.

What read right: Redwood's result is the title line and role paragraph,
"Responsibilities will include:" with its six bullets, "Desired
Qualifications" with its five bullets, all word for word; pay in its own
field; "About Redwood Materials" and the privacy notice in the company
store. Waymo's intern posting kept its three sections and both hourly rates.

## Learned

1. Numbers did not show any of these five problems; reading did. A hand
   audit belongs in the method, after every change to the rules.
2. "Word for word" has to be enforced by a test, not assumed (pass 19).
3. Deciding block by block leaves crumbs. A section should be decided as a
   whole: if most of it is the company's repeated text, all of it goes,
   including its short lines and its heading.
4. A block's label comes from its own wording first (legal), then from its
   heading.

## Do not

- Do not replace tags with spaces indiscriminately.
- Do not send text to the pay field because of where it sits.
- Do not label by heading when the paragraph's own wording says legal.
- Do not decide short lines one at a time.

## Next

Pass 17: decide sections as a whole.
