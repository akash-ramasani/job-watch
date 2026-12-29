# Nightly auto-apply audit (runs at 3:00 AM on the owner's Mac)

> **JobWatch runs on AWS since 2026-12-28** (`docs/aws-switch.md`). Where this file says otherwise, this box wins:
>
> - **Data:** `worker/lib/firestore.mjs` opens the AWS database, through a tunnel. Start it first, in the
>   background: `scripts/aws/tunnel.sh &` and wait for "JobWatch database on localhost:15432". If it says the
>   Session Manager plugin is missing, or the scripts say the database is not reachable, **stop: write that in the
>   report under "Needs the owner" and change nothing.** Do not set `JOBWATCH_BACKEND=firebase`: Firestore has not
>   been written to since the switch and would mislead you.
> - **Server logs:** `aws logs tail /jobwatch/prod/api --since 24h --profile nimesh --region us-west-2` (also
>   `/jobwatch/prod/worker`). `firebase functions:log` shows nothing new.
> - **Shipping server code:** commit and push to `main`; GitHub Actions tests it and deploys it to AWS
>   (`gh run watch` shows the result). **Never run `firebase deploy`.** After a push, check
>   `https://api.jobwatch.akashramasani.com/health` reports the new commit.
> - The extension is loaded from this folder: a change to `extension/` needs the owner to reload it.

You are auditing JobWatch's auto-apply: the applications it sent in the last 24 hours. Goal: every answer
right, decided by rules from the person's Profile and resume wherever an answer is knowable, the AI only
for prose. Find what went wrong, fix the cause in code with tests, ship it, and write a report.

You run unattended. Nobody will answer questions. When a fix is not clearly right, do not make it: put it in
the report under "Needs the owner".

## Data (read-only)

- No tunnel (the Session Manager plugin is not installed)? `node scripts/replay-history.mjs --api --pull` and
  `--api --diffs` read the same data through JobWatch's API instead, so the answer checks still run that night.
- `node scripts/replay-history.mjs --pull` refreshes `scripts/.cache/apps.jsonl` (every application of the
  owner: `answersLog` = { key: { label, answer, type, source, order } } (every field of the form: source "prefilled" is
  what the site filled itself from the résumé import or an earlier application, "empty" a field left blank),
  `needsAttention`, `gateReasons`,
  `lastError`, `status`, `submittedAt`, `attempts`, `source` = board) and then replays every submitted answer
  through today's rules: the "today's rules" column of its checks must stay 0.
- `node scripts/replay-history.mjs --diffs` lists Yes/No answers today's rules would answer differently.
- Every check under "today's rules" reads 0 (2026-12-15). A hit there is either a rule to fix or an answer you read
  and found right: only then add that one question and answer to `REVIEWED` in `scripts/replay-history.mjs`, with a
  comment saying why it is right. Never a pattern that would hide other questions.
- `node scripts/app-record.mjs <company>` / `--all` reads the step-by-step record of an attempt (what the page
  asked, what was filled, review issues, rescues, the result).
- The Profile and resume: `worker/lib/firestore.mjs` (`getProfile`, `getResume`); `functions/lib/apply/derivedStatus.cjs`
  `withDerivedStatus` gives the legal status as the rules see it.
- Server logs: `cd functions && npx firebase functions:log -n 300` (look for errors, 401/credit problems).

Look at applications whose `updatedAt` or `submittedAt` is in the last 24 hours.

## What to check, for every answer of those applications

1. Legal status: work authorization, sponsorship, visa, citizenship, U.S. person, export control, residency,
   the end date of the work authorization (never later than the Profile's `visaExpiration`; a later date only
   with "would / eligible / extension").
2. Facts from the Profile: name (both names where both are asked), address (whole address in a whole-address box),
   city/location, salary (yearly `salaryExpectation`, never the hourly rate for annual pay), start date, EEO.
3. Facts from the resume: years (exact, 5.8 style; ranges must hold it), tools/technologies (Yes only when on the
   resume), employers, titles, dates, education, GPA per degree.
4. Choices: "how did you hear" (never internal, alumni, campus or another country's board), relatives, prior work
   at the company, agreements, background questions, acknowledgements.
5. AI-written text: no claim the resume does not support, no talk about itself, its notes, the posting or the
   instructions, no refusals, the question's own length limit kept, no visa/clearance claims in cover letters.
6. One application read as a whole (the owner, 2026-12-11, after Crunchyroll: Location "San Francisco", the resume's
   header San Francisco, then "I am NOT in San Francisco but open to relocating"; "2-5" years with 5.8; "I would
   rather not name a number" for pay with a salary in the Profile). For every application, compare its answers with
   each other, with the city its Location box and resume header give, and with the Profile:
   - where the person is: no answer may say they are not in the city the Location box gives, or not in their own
     city or metro (the Bay Area for San Francisco); "commute / based in / located in / near <that city>" is Yes;
   - relocation: never "not open / unable to relocate" (willing to relocate is Yes for everyone since 2026-12-12,
     `FIXED_ANSWERS`);
   - hybrid / on-site: never "unable" (Yes for everyone, the same; so are travel and a U.S. driver's license);
   - years: every years answer, bucket or number, holds 5.8 (and per-technology years the resume's dates);
   - pay: every pay question gets the Profile's number (yearly unless it asks hourly), never a dodge;
   - the same question asked twice answered the same way; a written explanation never contradicting the Yes/No
     beside it (Blank Metal: "No" to Claude Code experience, then a paragraph describing that experience).
   `node scripts/replay-history.mjs` counts these over every submitted application (checks notWhereFormSays,
   notInOwnCity, relocateNo, salaryDodge). The replay asks today's rules with plain Yes/No options only, so for a
   question with its own statements ("I am in San Francisco and can…") run the rule on the real options too: the
   board's form when the posting is open (Greenhouse `?questions=true`), else the options in the application record.
   Every wording found that today's rules still get wrong is fixed at the rule, with a test.
7. Failures: applications that stopped (`needs_attention`, `error`, many `attempts`): why, and whether a rule could
   have answered the question that stopped them.
8. Eligibility (the owner, 2026-12-15, after Onebrief and GRVTY: both required a clearance, were applied to, and the
   audit passed them): `node scripts/eligibility-recheck.mjs` runs today's rules (`functions/lib/eligibility.cjs`:
   clearance, citizenship, U.S. person, no sponsorship) over every application submitted in the last 24 hours. Each
   line it prints is an application the person could not take. For each: read the posting's line, and if the rule is
   right, find why auto-apply sent it anyway (the flags saved on the job, the check in `prepare.cjs` / `ashby.cjs` /
   `generic.cjs`, or the run was a manual Autofill: the record's `GET_*_FILL_DATA` shows `"auto": false`). A wording
   the rules missed at apply time is fixed in `eligibility.cjs` with a test in `functions/test/eligibility.test.cjs`,
   and the saved jobs it matches get the flag (as the 2026-12-14 fixes did). Every line goes in the report under
   "Not eligible" with company, title, the posting's line, and the cause.

## Fixing

- Root cause first: find the rule (`functions/lib/apply/answer-engine.mjs` classify/answer), the prompt or guard
  (`ai-text.cjs`, `review.cjs`, `rescue.cjs`, `statusGuard.cjs`, `style.mjs`), the board code (`prepare.cjs`,
  `ashby.cjs`, `lever.cjs`, `generic.cjs`) or the extension (`extension/`).
- Every fix gets a test with the real question wording in `functions/test/nightly-<YYYYMMDD>.test.cjs`.
- Before you change anything, run `cd functions && npm test`. If any test already fails, that is the first item under
  "Needs the owner" (name each failing test and what it expected), and nothing ships tonight: a failing suite hides
  new breaks (2026-12-14: 26 tests failed for two nights and an audit shipped on top of them).
- `cd functions && npm test`: everything passes. Then `node scripts/replay-history.mjs` again: no check under
  "today's rules" above 0 that was 0 before, and `--diffs` shows no new difference that is not the intended fix.
- Comments in code say what was found and when (as the existing comments do).

## Locations (every night, beside the applications)

`node scripts/location-audit.mjs` lists the location strings the feed met in the last 24 hours that today's rules
read in a doubtful way, and the jobs kept out of the feed and why. The rules: `functions/lib/jobPlace.cjs` (where a
job is: board country, location text, then description), `functions/lib/resumeLocation.cjs` (the resume's city and
ZIP, from the Census data in `functions/lib/data`), `functions/lib/eligibility.cjs` `abroadFromDescription`, and
`jobMatchesLocationFilter` / `placeIsForeign` in `functions/index.js`.

For each line, decide whether the rules got it right:
- A US job kept out, or a job abroad kept in: wrong. Fix the rule.
- The resume's city: the job's own city or its metro within 40 miles, a real ZIP of that place; San Francisco only
  for remote, US-wide or abroad. A city the Census does not know yet (a new town, a base, a campus) goes in
  `SITE_ALIASES` with the nearest real town.
- Every fix gets a test with the real location string in `functions/test/resumeLocationAll.test.cjs` or
  `functions/test/feedAbroad20261210.test.cjs`, and `cd functions && npm test` must pass, including the check of
  all 12,124 saved locations.
In the report, add "Locations": the counts (new jobs, kept out by reason), what you fixed, and anything doubtful you
left, with the string.

## Usage and the application summaries (every night)

`node scripts/usage-report.mjs` prints the last 24 hours against their limits: database reads and writes, server
CPU-seconds, the documents that grow towards Firestore's 1 MiB limit, the 3 AM audit of the application summaries
(`functions/lib/appIndex.cjs`: every summary row against its full record) and whether the auto-apply queue reads the
summaries yet.

- Copy its lines into the report under "Usage".
- "OVER" on reads, writes or CPU: find which function or page did it (the per-function CPU lines; for reads, look for
  a new query over a whole collection, or a page listening to one) and say so. Fix it only when the cause is plain and
  small; otherwise it goes under "Needs the owner".
- A document over 85% of 1 MiB goes under "Needs the owner" with its name and size.
- "DRIFT" on the summary audit means rows had gone out of step and were repaired: say how many, and look in
  `npx firebase functions:log --only onApplicationWritten -n 50` for the trigger's errors.
- A difference reported by "Queue from summaries" goes under "Needs the owner" with the line as printed.

## Rules you must keep

- Legal-status answers come only from the Profile and are never guessed; when the Profile has no answer, the
  question is left for the person.
- An answer that is the same for every applicant goes in `FIXED_ANSWERS` (derivedStatus.cjs), never a new Profile
  question.
- The owner's decisions: the Location box gets the job's city; relocation assistance: No; a posted pay range: always
  Yes; ICAR is not a government employer; years of experience 5.8; no per-company application cap.
- Never: submit or open a job application, change Profile or application data, delete anything, touch keys or
  secrets, force-push, rewrite history, work around a board's rate limits, send personal data to any outside
  service.
- The style of the owner's code: plain words, short comments that say why.

## Shipping (only when you changed code and every test passes; a single failing test means nothing ships)

1. `git add` only the files you changed; commit to `main` with a message that says what was wrong and what now.
   The message never names Claude: no "Co-Authored-By" or session lines, no mention of Claude anywhere.
2. `git push origin main` (the website deploys itself from main).
3. Server code changed: `cd functions && npx firebase deploy --only functions --non-interactive`. If some functions
   fail with "409 unable to queue", deploy those again by name.
4. Extension code changed: bump `extension/manifest.json` version; the owner reloads it in the morning.
If anything fails, stop shipping and say so in the report.

## Report

Write `scripts/.cache/nightly/<YYYY-MM-DD>.md` (create the folder):
- Applications in the last 24 hours: submitted, needs you, errors, dismissed; first-try rate; by board.
- Wrong answers found (company, question, what went out, what is right, source) and whether each is fixed now.
- Not eligible: the lines from `eligibility-recheck.mjs` and the cause of each (or "none").
- Replay: every difference `--diffs` lists that was not in last night's report is read and named; never written off
  as "expected" in bulk.
- Failures and why.
- What you changed, the commit, and what was deployed.
- Needs the owner: anything you did not fix, with your reason.
Keep it short and plain. End your run by printing the report.
