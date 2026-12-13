# JD structure research scripts

The scripts behind `docs/jd-structure/`. They read a corpus that is not in
the repository; run them from a scratch folder.

1. `feeds.json`: a list of `{ src, company, url }` for the tracked boards.
2. `node fetch.mjs`: downloads every posting of the Greenhouse, Ashby and
   Lever boards into `corpus-<board>.jsonl.gz` (about 175 MB compressed).
3. `node passNN.mjs`: one analysis per pass (large ones need
   `--max-old-space-size=10000`).
4. `node one.mjs greenhouse redwoodmaterials "Solutions Engineer"`: run the
   extractor on one posting and print every output.

`extract.mjs` is the extractor the rules describe; `classes.mjs` the heading
kinds; `elig.mjs` the eligibility sentences; `legal.mjs` the legal wording.
`pass16.mjs` is the full run with the final rules (passes 14, 17, 18 and 20
have no script of their own: they are the same run at other states of
`extract.mjs`, or reading only). `fetch2.mjs` and `fetch3.mjs` download
samples of the other boards for pass 21 (Oracle and Taleo need their own
calls); `chk.mjs` and `sample.mjs` run the extractor over those samples;
`seed-profiles.mjs` starts each company's stored counts from the corpus.

What runs in production is `functions/lib/jdExtract.cjs`, written from these
rules.
