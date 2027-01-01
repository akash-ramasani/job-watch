# JobWatch: status and open tasks

Last updated 2026-12-31 (the resume maker runs the owner's final prompt on the template, counts and bold held; extension 1.12.203: Ashby's chosen location is read as filled; the 30-day rule lets postings scoring 60+ through; the pipeline reads sooner; a job abroad kept as "Albany, NY"). Read this first in a new session.

## Where things stand

- **Workday when the Mac is asleep, and postings that were lost (Jan 1, 2027; the owner: "a permanent workday solution").**
  *What was measured.* wd12 and wd108 answer the server (48 companies, read every minute). wd1, wd3 and wd5 (437)
  answer it with a bot check every time, under an honest name too, on the API, robots.txt and the sitemap; it is not
  worked around. wd103, wd115 and wd501-504 (53) answer about half the time; left to Chrome. So Chrome is the only
  direct reader of nine in ten companies, and on Dec 31 it was not reading in 499 of 1,437 runs (lid closed).
  *Sitemaps exist after all* (robots.txt names one per site; the Dec 29 note below says none): one request lists the
  openings, without dates, behind the same bot check. Not used.
  *Changed:* (1) `lib/workdayFront.cjs`: a company unread for an hour is read by the server from the employer's own
  Phenom site where there is one (19 companies, about 18% of matching postings): same id, link and description
  (275 of 275 held postings matched). Once per 10 minutes a site, an hour's rest after a refusal. A backup only: those
  sites copy Workday every 1 to 4 hours, so Chrome is 30 to 250 minutes sooner. (2) `workdayReqIdFromRow`: eight
  employers (Nationwide, Raymond James, Thomson Reuters, Motorola, Wisconsin, Energy Transfer, Oregon State, Epicor)
  show a place or a deadline first, which was stored as the id, so later postings there counted as seen. (3) With more
  new postings than one read takes (15), the person's job types go first (CVS Health). (4) Two browsers of the owner's
  share one reading budget and never read the same company, so a second computer that stays on closes the gap.
  *Look:* `syncRuns.workday.front` / `frontFailed` while the Mac sleeps; `f`, `fn` in `syncState/workday`.
  *Tests:* `functions/test/workdayFront20270101.test.cjs`, `server/test/workday-front.test.mjs`.
- **75 cap-exempt H-1B boards added to the owner's feeds (Jan 1, 2027; `addedBy: "h1b-2027-01-01"`).** From USCIS's
  H-1B Employer Data Hub, fiscal years 2022-2026: 4,346 cap-exempt employers, 2,611 of them recent and not followed.
  Every decision is in `private/cap-exempt-h1b-2027-01-01.csv` (add / ask / left out, with the reason).
  *Waiting on the owner:* 136 boards marked "ask", nearly all hospitals (exempt only when tied to a university or a
  research body).
  *Not readable:* PageUp on a school's own address answers with a bot check (Columbia, Florida, Michigan State, Drexel
  and others), and it is not worked around; SuccessFactors refuses the reader at ORNL, Duke University and Weill Cornell.
  iCIMS: its shared address had no DNS record on Jan 1, so all 29 iCIMS feeds failed.
  *Deployed Jan 1:* `lib/boards.cjs` reads a Taleo section with its own portal number
  (`&portal=<number>` in the feed link). Temple and The College of New Jersey were
  added with it (4 feeds; 79 boards in all); three Stony Brook feeds
  (elih, sbsh, post_docs) read the main section's jobs until their links carry theirs.
  *Taleo places (Jan 1):* "Aurora", a building name and "Multiple Locations" were read as places abroad and the
  postings passed over: 89 of 100 at the University of Colorado, 25 of 28 at The College of New Jersey, 2 to 26 of
  a page at seven others. `taleoPlaces` in `lib/boards.cjs`; test `taleoPlaces20270101.test.cjs`.
- **The resume maker runs the owner's final prompt on the template, with the counts held (Dec 31, version 6,
  deployed).** Version 5 (the model wrote the LaTeX, deployed 07:47 UTC) made one resume in use: Ocrolus, 08:16 UTC,
  sent with the application. It had two bullets a company (the two achievements given), no summary, skills or
  projects, no bold; its first answer had no LaTeX at all and the correction only that. The checks found all of it
  but only counted as "still off", so it was sent. The job was read from its link and Ashby gives no company name, so
  the prompt said "the role at the company". The owner: "why there are only two points and where are the projects and
  why you are not using previous format and where are bold keywords … Fix it immediately". Now: sections 1-10 word
  for word; section 11 (`resumeSection11`) asks for the resume's content as JSON, which the template
  (`lib/resumeLatex.mjs`, the format before) typesets: summary and every bullet with **bold** keywords and metrics,
  skill categories, 5-6 bullets for the current company and 4-5 for each previous one, every Profile project kept. After
  the details comes "MY CURRENT RESUME" (every point, project and skill of the Profile). `lib/resumeContent.cjs`
  checks the answer and sends what is off back once; counts still short are made up with the user's own points not
  already said, and a project left out comes back with its own points. A posting read from its link with no company
  takes the board's name from the link ("ocrolus" → "Ocrolus"). Version 5's LaTeX resumes still download and preview
  as written; the warm-up document keeps every font size, style and symbol. Checked on a made-up person and job: the
  first answer had 3 bullets without bold, the correction fixed them; 6 and 4 bullets, the project, 5 skill groups, one
  page, 18 s. The AI's arithmetic is not checked (it wrote "3 hours to 40 minutes, a 92% reduction"; it is 78%).
  *The real cause of the two-bullet resumes (version 7, 08:4x UTC).* Version 6's first resume in use (Plenful, 08:27
  UTC) was the user's own resume: both answers were not JSON, 2.4 s for the two. Scoring (`getOrAssessFit`) wrote the
  score onto `users/{admin}/jobs/{jobId}` with merge, so a job read from its link ("posting|ashby|…") got a record
  holding only five score fields; that record counted as the job being held, so the posting was not read and the
  prompt had no title, no company and no description (Ocrolus too). Now a record is the job only with a title or a
  description (`jobHeld`), the score is written only onto a job's real record, and no resume is made for a job with
  under 200 characters of description (the application stops and is tried again). Version 7 so Plenful's cached one
  is made again (the saved ones stay, for "Download resume" of what was sent). Checked on Plenful's posting with a
  made-up person: 6 and 4 bullets, bold, the project, 6 skill groups, 25 s. The score-only records are left as they are.
- **Ashby's location read as empty by the check before Submit (Bland, Dec 30); fixed in extension 1.12.203 (pushed
  Dec 30 on the owner's "yes fix it"; runs once the extension is reloaded in Edge).** The change is in
  `extension/lib/rescue-dom.js`. The fill picked "San Francisco, California, United States" and Ashby's box held it (the form's own
  scan read it filled), but the review's reader (`formAnswers`/`valueIn`) skips every type-to-search box ("holds
  typing, not the choice"), so it sent the location as empty and the review called it wrong. The repair's snapshot
  (`openList`) then took the box's text for a search that found nothing, cleared it, and the AI's click on the right
  option did not hold across its next snapshot, which cleared it again; it gave up and the owner chose it by hand. Fix:
  `ashbyPick`: on Ashby, a search box with text that is not open and being typed in holds the choice (Ashby empties
  the box on leaving it with nothing chosen); the review, `valueOf`, the filled check and `openList` read it so. Other
  sites' pickers are unchanged. Checked in a page built like Bland's form (jsdom): the old code reads "", the new
  reads the location and leaves it in the box. Seen on 2 of 1,340 Ashby applications (Blank Metal Dec 8, Bland).
- **The 30-day rule now skips only postings that score under 60 (Dec 30, deployed).** Medallion updated all nine
  of its Greenhouse postings at 21:02-21:08 UTC; its "Senior/Staff Software Engineer, Infrastructure" (94, first
  published Feb 5) and "Senior Software Engineer" (75, first published Nov 24, 2025) were listed as new and left out
  of the queue as old postings. Owner: "change it score above 60". `STALE_OK_SCORE` (60) in
  `functions/lib/apply/autoApply.cjs`: a posting first published over 30 days ago is queued when its score is 60 or
  more, and is never marked fresh (it does not go ahead of new jobs). Live 21:24 UTC; the first queue after it had
  38 jobs (2 before), the backlog's older matches among them. Medallion's two were sent at 21:22 and 21:23 UTC,
  from tries started at 21:21, before the change was live (not by the queue).
  Test: `functions/test/repost20261209.test.cjs`.
- **A job in Europe was kept as "Albany, NY" and its form opened four times (Dec 29); fixed (deployed
  Dec 31 UTC on the owner's "push everything to prod").** Its application record was closed from the app at 16:34
  UTC (no reason written, so not by the sweep), so the form is not opened again. After the push, the 03:00
  Pacific re-check removes the job and its score; take this paragraph out then. Ruby Labs' "Senior
  Backend Engineer" (Ashby) listed 25 countries, none the US, as addresses and as the location text alike. "Malta"
  was read as Malta, NY (a town the place index knows), which stopped the list from counting as abroad, and
  "Georgia" passed as the state; a US place in the text outranked the board's own countries. Found 09:09 UTC,
  scored 87, opened 09:12 to 09:58 UTC; each try stopped at a required question the profile has no answer for, so
  nothing was sent. The Dec 15 fix for the same company's earlier list named "Georgia" alone.
  *Two rules in the fix, each enough alone.* (1) The board's countries: when a board gives countries and none is the US,
  a piece of the location text that is one of them by name is that country; if nothing US is left, the job is
  abroad (`withoutBoardCountries` in `functions/lib/jobPlace.cjs`; codes GE, MT, SM count for boards that give
  codes). This reading is only made for a job the whole text put in the US, so it can take a job out and never
  let one in. (2) The text: Georgia, Malta and San Marino (the three country names that read as a US place when
  every country's name was tried alone) are the country when two or more other countries stand beside them, and
  one such name no longer counts as a US state beside another (`COUNTRY_NAMESAKE_RE` in
  `functions/lib/resumeLocation.cjs`). "Malta, NY", "Atlanta, Georgia", "Georgia" alone and "Georgia; Florida; …"
  read as before.
  *The nightly re-check closes what it removes (same fix).* A job `recheckJobPlaces` removes as abroad has its unsent
  applications dismissed ("the job is outside the United States"); the retry sweep reads the posting, not the
  job's place, and could have opened such a form again. Submitted ones stay.
  *Checked:* all 9,428 saved jobs read with the old and the new rules: one changes, this job. It was also the only
  saved job whose board countries leave out the US, and the only in-US job whose location names a country or a
  region abroad without a US place. Tests: `functions/test/placeBoardCountries20261229.test.cjs`,
  `server/test/place-recheck.test.mjs` (the re-check against the in-process database).
  *Seen and not changed (no saved job is affected):* "Remote" beside a region or small country the lists do not
  hold is read as a US remote job when the board gives no country and the description does not say: "Remote -
  EU", "Remote - CET", "Remote - Nordics", "Remote - DACH", "Remote - Balkans", "Remote, North Macedonia",
  "Remote - Monaco", "Remote - Bermuda". The lists are `NON_US_LOCATION_RE` and `NON_US_REMOTE_RE` in
  `functions/index.js`.

- **Workday outside working hours is read at 16 a minute again (Dec 29, 13:20 UTC); 9 brought refusals.** Ten
  companies answered the browser 429 between 10:21 and 13:01 UTC, on three of Workday's data centres. Every one
  had gone unread for 52 minutes or more, and each answered normally when asked again minutes later. At 9 a
  minute a full turn of the 464 companies took 52 minutes, and the browser's 15-minute pause after two refusals
  in a round (12:42, 13:01) pushed a quarter of them past an hour, which brought the next refusals. 16 a minute
  is what ran at every hour for weeks with none (a 29-minute turn). `WD_RATE_OTHER` in
  `functions/lib/syncPipeline.cjs`, where the history is written down.
  *The day's rate of 34 has not run yet.* The refusals set the server's one-day rest (16 at most,
  `syncState/workday.slowUntil`), so Dec 29 is read at 16 all day, as before today.
  *One more refused round at 16 a minute, 15:57 UTC:* 2 companies answered 429, 11 of the round's 16 were read
  (`slowWhy`). That moved the end of the rest to Dec 30 15:57 UTC (07:57 Pacific), so 34 starts then and not at
  06:00, unless the rest is cleared sooner (an owner's call: it is another site's refusals). Not yet looked
  into: which two companies, and how long each had gone unread.
  *Extension 1.12.202 has sent real applications* (seen 17:25 UTC): Ashby, Greenhouse, Lever and Workday, all
  recorded as submitted between 13:41 and 17:12 UTC.

- **The whole code base read for scale (Dec 29, at the owner's request); the first round is fixed.** Six
  read-throughs (extension, site, AWS, request paths, scheduled work, the data layer) against the day's numbers:
  3 accounts, one of them active; about 75 API calls a minute (55 of them the extension's signal read); server
  CPU 4%, database CPU 5%, 2 of 20 GB used. Nothing is near a limit today. These are the things that would have
  given way first as accounts are added.
  *Fixed (server and site deployed 12:47 UTC; extension 1.12.202 running since 12:51). Checked live: migrations
  004 to 006 applied in 5 s with no write held; no 5xx or 403 since; expiry finds its rows through the index;
  `server/test/e2e-site.mjs` passes against production (a change reaches an open page in 96 ms through the new
  hub) and so does `e2e-extension.mjs`; the Workday reader runs on 1.12.202.*
  1. *Database.* A lookup by `externalId`, `formKey`, `jobId`, `companyName`, `status` or `sig` uses an index
     (migrations 004, 005; `INDEXED_EQ` in `server/compat/firestore.cjs`). Only `(parent, id)` was indexed, so
     each one read its whole collection. Expired documents are found through one index (006) in place of three
     scans of the whole table every five minutes, and a pass is no longer capped at 5,000. A migration can
     now build an index without stopping writes (`-- outside a transaction` as a file's first line, `create
     index concurrently`; `migrationPlan` in `server/migrate.mjs`); these three do.
  2. *Live reads* (`LiveHub`, `server/lib/data-api.mjs`). A changed document is read once and the same text goes
     to everyone watching it (it was read, encoded and kept in memory once per open page: the job list, 0.3 to
     0.6 MB, about every minute). A write finds its subscriptions by path. One run at a time per subscription. A
     failure of the server's own is tried again for about a minute; it used to end the subscription, and the
     page stayed empty until reloaded. Open pages per process: a setting (`LIVE_MAX_SOCKETS`, 1,500; it was 500
     in the code), and past it the page is told 503.
  3. *Connections.* 30 for the api and 20 for the worker (10 and 12; `API_DB_POOL`, `WORKER_DB_POOL`). A
     statement on the api may run 60 s and a transaction may sit open 60 s (120 s on the worker). A connection
     the database ends in the middle of a transaction fails that transaction; with nobody listening it would
     have ended the process.
  4. *Worker and deploy.* A place among the four tasks is taken before the task is claimed (more than four
     could run). A failed bulk write reaches its handler and is retried (the handler was never called, and the
     rejection could end the worker). One expiry pass at a time. `/health/live` answers 503 when
     `functions/index.js` did not load, so a deploy that cannot load it is not put into service, and the worker
     sends no heartbeat then, so its alarm rings.
  5. *Scoring.* At most 24 AI calls in flight and 8 accounts at once in a batch. The AI-enabled accounts are
     listed by a filtered query (it read every account's whole document every two minutes), and one that is
     deactivated or past its trial is not scored. An earlier assessment is found by `sig`, indexed.
  6. *Who may call what.* Nine calls that cost processor time, storage or a board's goodwill ask for an invited
     account (`requireInvited`); they asked only for a sign-in, which can be made without an invite. The saved
     resume is fetched only from JobWatch's own files or Firebase Storage, 10 MB and 10 s at most
     (`lib/apply/savedResume.cjs`); it was fetched from whatever address the profile held.
  7. *Smaller.* Three PDF compiles at once. The sweep asks a board about a record nothing will retry once an
     hour, not every five minutes. The scans of scored jobs held in the api's memory are bounded (200, half an
     hour; they were kept for the life of the process).
  8. *Extension 1.12.202.* One renewal of the sign-in at a time, and a refused one is tried again after 2 s,
     4 s, ... two minutes at most (a dead sign-in was sent every second). A signal read the server did not
     answer is not "no signal": no queue fetch for it, and the watcher asks less often until the server is back
     (every browser would have fetched its whole queue the moment the server returned). The quiet refetch is at
     13 to 17 minutes. Only the owner's browser asks for the Workday plan; another account's browser reads the
     control document every half hour, not every minute. Workday and Oracle traces end after 45 days. A job
     page's look-ahead reads the shared job list (it looked under the person's own account, where only the
     owner has it).
  9. *Deploys.* A worker told to stop lets a run of the boards finish (60 s, it was 25) and Docker gives it
     100 s (30): a deploy early in a run cut the run off with its lock held, and the next worker read no boards
     for about 3.5 minutes. In force from the deploy after this one (the container stopped is the old one).
  10. *Site* (`src/aws/core.ts`). A renewed sign-in for the same account asks for nothing again (once an hour
     every subscription was asked for and sent whole, the 3 MB Applications list among them). A tab nobody has
     looked at for ten minutes lets its connection go and takes it up when looked at. The wait before a new
     connection has chance in it.
  *Not changed: each needs a decision or is larger, with roughly where it starts to matter (estimates).*
  - *No limit per account on what costs money* (AI answers, tailored resumes, PDF compiles) and none on what an
    account may store under its own path. Matters with the first account that is not trusted.
  - *AI scoring grows as accounts times new jobs*, in the board reader's process. From about 20 AI-enabled
    accounts a busy minute's jobs no longer fit in the minute at 24 calls at once.
  - *The extension reads the apply signal once a second* (every 10 s when pushes arrive). About 300 browsers
    with auto-apply on and no push would be a third of what one api process serves. The fix is one request the
    server holds open until the signal moves.
  - *Each account's scores and applications are kept as whole documents, rewritten whole* (`myJobScores`, the
    Applications list), and `getAutoApplyQueue` loads the account's whole history (0.8 s today, 8 s at worst).
    Grows with each account's history; rows in place of one document from about 50 active accounts.
  - *The job list is sent whole to every open page each minute*, and a page that comes back gets every result
    whole again. Changes only, from about 200 open pages.
  - *One api process, one worker, one server.* The api does its heavy work (large lists, PDF compiles) on one
    core. A second api process from about 100 people at once; the worker's scoring apart from the reader then.
  - *Workday is read by the owner's browser alone*: closed browser, no Workday postings, at any size.
  - *Database*: 20 GB that does not grow by itself (deliberate; the alarm is at 70%), one zone, a burstable
    size. Letting it grow is one line in `infra/lib/data-stack.ts`; there is no alarm on connections.
  - *Sign-up mail goes through Cognito's own sender*: 50 a day.
  - *Application record files and traces before 1.12.202 are kept for good* (no expiry rule on the bucket).
- **Left from the owner's "do everything" of Dec 29, and why.**
  1. *Score a Workday posting the moment the browser finds it.* **Done after all, another way** (11:50 UTC):
     the inbox was read once, as a run began, so a posting found a second later waited for the next run (up to
     a minute, 30 s on average). The run now looks in the inbox again every 2 s while it reads the boards and
     takes what has come in through the same steps, inside the run (`syncUserRecentJobs` `lateInbox`,
     `readFeed`): one writer of the run's state, as before, and a posting not taken stays in the inbox for
     the next run. A run lasts about 43 of every 60 seconds, so the wait is about 4 s on average. A second run
     started on arrival would have raced the minute's run on three whole-document writes, which is why it is
     done inside. Tested end to end against the in-process database (`server/test/late-inbox.test.mjs`: the
     whole scheduled function, a slow local board, a posting added 1.2 s in: written within 4.5 s, scored,
     removed from the inbox, the Workday state intact). The run's record counts them (`syncRuns.workday.late`).
  2. *The 19 Rippling boards through the browser.* Four applications came from Rippling in seven weeks. A second
     browser reader (an endpoint, the extension's reader, an inbox) is not worth that; say so if it is wanted.
  3. *Workday form: dates (20 s), the step loop's polling (18 s), the AI page check beside the walk (10 s).* To be
     measured again on the first real forms of 1.12.200 before more is changed in that script.
  4. *Seen and fixed on the way:* a targeted sync (`?feedIds=`) of a Workday feed would have written the
     Workday state back holding only that feed (`keep` in the run's last transaction); it now keeps every
     company's entry. Not known to have happened.
  5. *Workday's refusals of Dec 29, as of 11:38 UTC:* six in all (10:21, 11:00, 11:16, 11:17, 11:30 and one
     more), every one a company on the wd3 data center that had gone unread for one to two and a half hours;
     the three asked again after their 15-minute rest answered as usual. 179 companies were still unread past
     55 minutes then (the first night's 6 a minute); at 9 a minute that clears in about 20 minutes. **Look:**
     no `cn` marks in `syncState/workday` once every company is inside 55 minutes; if wd3 companies still
     refuse then, it is not the idle time.
- **Extension 1.12.201 (Dec 29): Ashby and Greenhouse fill the form while the tailored resume is made, and the
  resume goes in last.** The answers used to wait for the resume (`withTailoredResume`): 11 to 15 s with the form
  open and nothing typed. Now the page asks for the answers with `deferResume`, gets them at once
  (`resumePending`), fills every other field, and asks for the resume when it gets to the upload
  (`GET_TAILORED_RESUME`; it is the one already being made, one request per job). By hand, when no tailored
  resume comes, the saved one stays as before. In auto-apply the saved resume is never sent in its place: the
  upload is left empty, Submit is not pressed without a resume, and the runner ends the job as it always did
  when its resume fails. Also: the pauses that only show a field's mark are short in the runner's own tab (Ashby
  60 + 20 ms from 260 + 80, Greenhouse 60 + 30 from 100 + 120), and after Submit the confirmation is looked for
  every 0.7 s at first (it was every 2 s). **Expected:** Ashby about 38 s to about 25, Greenhouse about 54 s to
  about 38. The note of Dec 27 that nothing under 30 s had been tried is out of date: `submit-flow.js` records
  131 Ashby and 90 Greenhouse applications opened and submitted within 30 s that went through, and 9 Ashby
  forms of Dec 21-27 took under 20 s. **Not seen on a real form yet.** Lever and the other boards are unchanged.
- **Greenhouse's limit for this server is found (Dec 29, 11:10 UTC).** The hourly tries went 797, 837, 879, 923;
  the run at 784 per 2 minutes (392 boards a minute) was refused, the one before at 373 a minute was not. The
  budget settles at 85% of the refused level, 666 per 2 minutes (333 boards a minute): where it was (339). So
  there is no more reading to be had from Greenhouse; the tries are every six hours again (`CEIL_SURE` 1).
- **Extension 1.12.200 (Dec 29, the owner: "do everything"): two Workday forms at once, a first retry after 3
  minutes, and the first Workday form speed-ups.** None of it has run on a real form yet: look at the first
  Workday applications of the day (`applicationRecords` on S3, the stage clock's Workday "form open").
  1. **Two Workday forms at once**, each on a different company's site (`WORKDAY_MAX_PARALLEL` 2; the runner
     already kept one tab per site). One at a time left 46% of Workday applications waiting over a minute for
     their turn, 24% over 5 minutes. It was 1 since Nov 11, when Workday shared the quick boards' three slots;
     it has had its own lane since Dec 11. The Queue tab plays two out (`QueueList.tsx` `LANE_SLOTS`).
     To go back: `WORKDAY_MAX_PARALLEL = 1`.
  2. **An application that stopped on an error is tried again after 3 minutes**, then 30 minutes and 2 hours
     (four tries; `AUTO_ERROR_RETRY_MS`). One that needs the person keeps 30 minutes and 2 hours (three
     tries). A job that had already stopped after three tries before the update stays stopped.
  3. **Workday, the check before each step's button runs without its animation in the runner's own tab**
     (`highlight.js` `runCheck` `quiet`; the tab is never hidden to the page, so 74 fields spent 46 s in a
     scroll and a frame nobody saw). What is read, fixed and reported is the same (scratch test with a
     stand-in page); the short settle after a fix or an AI answer is kept.
  4. **Workday, shorter pauses between fields in the runner's own tab** (60 + 30 ms, from 220 + 80), **the
     skills box picks each skill as soon as Workday shows it** (the waits end on the list and on the pick, up
     to the old times; about 1.3 s a skill on a quick page in the stand-in test, from about 3), and **after
     Add the section is typed into once its new entry shows** (1.5 s at most, as before).
  **Expected on a Workday form** (from the Dec 21-28 timings): about 46 s less for the check, 15 s for the
  pauses, 20 s for skills, 5 s for added sections: near 300 s down to about 215. **Not done on Workday:**
  dates (20 s), the step loop's polling (18 s), the AI page check beside the walk (10 s).
- **Before the form, the next three pieces (Dec 29, the owner: "do everything").**
  1. **The late score, traced and fixed.** 18 of 515 applications in two weeks were scored 10 to 22 minutes
     after they were seen. The trace of one (a Workday posting of Dec 28, 23:32 UTC): its AI answer could not
     be parsed twice in a row (7.5 s, no "Scored" line, nothing logged), the job kept a rule score "waiting for
     the AI", and the backlog, which leaves a job alone for its first 10 minutes, scored it at 23:42. The
     answer is limited to 900 tokens and a posting with many must-haves can overrun it: cut, it does not parse,
     and asked the same way it is cut again. Now (`jobFit.cjs`) an answer cut at the limit is asked once more
     with twice the room, an answer that cannot be used says why in the log (`assessJobFit: the answer ...
     could not be used`), and the backlog takes a job the scorer has left waiting for the AI at its next pass,
     two minutes at most (`syncPipeline.backlogMayTake`). **To confirm:** that log line with "cut at the token
     limit" is the cause seen in production; if it reads "not the JSON asked for", the cause is another.
  2. **How late Workday postings are found is now counted** (`syncPipeline.addFinds`; Workday gives a day, not
     a time). For each posting of the owner's job types that the browser finds: how long that company had gone
     unread, so the posting appeared within that gap (half of it ago on average). Per Pacific day in
     `syncState/workday`: `find` = { n, sumMin, in5, in15, in30, in60, maxMin }, `findDays` the 14 before.
     The companies the server reads itself (44, every minute) are not in it.
  3. **Ashby's other boards are read again after an old copy too** (`staleReread.OTHER_REREADS`, 220 a run at
     most, on top of the share; the 180 busiest already were). About 180 of the 720 other boards read in a run
     answered with a copy up to two minutes old and it was used. The run's log line and `syncRuns.ashby.others`
     count them (stale, asked, fresh, changed). They run in their own lane of 60.
- **Workday from the browser: one company's refusal no longer stops the whole reader (Dec 29, extension
  1.12.199; the owner: "do everything").** At 10:21 UTC, 68 minutes after the day's changes and at 6 companies a
  minute, one company's site (LSEG or Mount St. Mary's; a round did not say which) answered the browser 429.
  The reader stopped for 15 minutes, as it always had at a 429, and the new safety rule capped the rate at 16
  for a day. In the 23 hours before there was no such stop (reader calls per 5 minutes in the API log); asked
  again 16 minutes later the company answered as usual, and so did the next 45 companies that had gone unread
  for about two hours. So a single 429 is one site's own check, not Workday refusing the browser. Now
  (`syncPipeline.cjs` "A company that refuses Chrome"): the extension names the company and reads on, and
  stops only when a second company refuses in the same round; the server rests the named company 15 minutes,
  doubling to a day (`c`, `cn` in `syncState/workday`), and a round retries one such company at most. The
  cap of that morning (`slowUntil`) was cleared by hand after the deploy so the 34-a-minute rounds start at
  14:00 UTC as approved.
  **A second refusal at 11:00 UTC, from another company, changed the reading of it:** both refusals were of
  companies unread for over an hour (64 to 129 minutes), which could not happen before Dec 29 (every company
  was read at least every 55 minutes): 2 refusals in about 440 such reads, against none in 22,000. So the
  rate outside working hours is 9 a minute, not 6, and no company goes unread past 55 minutes
  (`WD_RATE_OTHER`, `WD_MAX_AGE_MS`, `WD_TURN_MS`): outside working hours that is every company in turn,
  about every 51 minutes, as before Dec 29. It is 12% more requests a week than 16 all the time (the 34 / 6
  split was the same). The extension was reloaded to 1.12.199 at 11:04 UTC (no application was in flight) and
  the cap cleared at 11:04:38.
- **Finding a job sooner: what changed on Dec 29 (the owner: "do all of it and deploy"), and what it rests on.**
  *No push exists.* Greenhouse, Ashby, Lever and Workday tell only the employer's own account when a job is
  posted. Checked: no host publishes a sitemap (404 on all four); Greenhouse's own cross-company search
  (my.greenhouse.io) needs a sign-in and its alerts are one email a day; Workday's alerts are daily or weekly;
  third-party "new jobs" feeds read the same public lists on a timer. Headers on one board each: Greenhouse
  `max-age=0, private` (the live list, an ETag, no rate-limit header), Lever the live list, Ashby
  `max-age=60, stale-while-revalidate=60`. `jobs.ashbyhq.com/robots.txt` disallows `/api/`, so the hosted
  page's own data is not an alternative to the posting API. So the gain is in how the boards are read again.
  *Live now:*
  1. **Workday from the browser: a company whose reads keep failing rests** (`syncPipeline.cjs` "A company
     Chrome cannot read"). A failed read left no "last read" time, so three companies (umd, nxp, westernunion)
     were handed out in every round: 3 of the 16 reads a minute. A hand-out is counted, a good read clears the
     count; after three in a row the company rests 5 minutes, doubling to an hour.
  2. **Workday's rate goes by the Pacific clock** (`workdayRate`): 34 companies a minute on weekdays 06:00 to
     18:00, 6 otherwise (9 since 11:20 UTC the same day, see the bullet above): the same requests a week as 16
     all the time. 89% of the Workday postings applied to
     were first seen in those hours, 3% at a weekend. The same browser fills the Workday forms, so after a
     round that was refused (429) or mostly failed the rate is 16 at most for 24 hours
     (`syncState/workday.slowUntil`, `slowWhy`; `rate` and `resting` are in the same document, the last
     round in `system/workdayReader.lastRound`). No extension release: the server decides the round.
  3. **Workday's round is chosen by time unread x the square root of the rate** (`workdayPlan`,
     `boardSchedule.pickMixed` with no hot boards, allowance 1).
  4. **Greenhouse reads by the mixed rule** (`hostBudget.HOSTS.greenhouse.rule`, `pickMixed`): the 80 boards
     with the highest learned rate every run (a quarter of a run at most), the rest by time unread x sqrt(rate).
     On the board state of that morning a quiet board's turn is every 9 to 10 minutes (it was 11.3 to 12.9) and
     80 boards are read every run.
  5. **Greenhouse's ceiling is tried 5% higher every hour until it has been refused twice** (`ceilN`), then
     every six hours as before. The 797 came from one burst after a deploy. The host's configured top is still
     1,000 boards per 2 minutes (`max`): if nothing is refused up to there, raising it is the next decision.
  6. **A new Greenhouse posting counts once** towards its board's rate and towards "found within 2 minutes"
     (on the read that first stores it). Until now it counted again on every read whose list had changed in its
     first 15 minutes, so five large boards carry rates in the hundreds or thousands (they decay by half a
     week; they are among the 80 either way). `fresh` is clean from the Pacific day Dec 29 on.
  *What the replays of the shipped rules said* (scratch replays of the postings applied to in the last 14 days;
  (a) rates learned from the applications of the 35 days before, (b) the rates stored in production, fixed,
  which hold those days' own postings; average / median / slowest tenth, minutes; under about 0.3 is noise):
  Greenhouse at 339 reads a minute, the old rule (a) 2.7 / 0.9 / 8.0, 53% within a minute, (b) 1.8 / 1.0 / 4.1,
  51%; the mixed rule (a) 2.3 / 1.5 / 5.7, 44%, (b) 1.75 / 1.2 / 4.0, 47%. So production should see the same
  or a better average and tail, and 4 to 9 points fewer found in the first minute. At 425 a minute both rules
  give about 1.3 / 0.9 / 2.9 on (b). Workday at 34 / 6, the old rule (a) 8.1 / 3.0 / 18.9, (b) 8.3 / 3.9 /
  24.7; the square-root rule (a) 6.2 / 4.0 / 11.9, (b) 7.3 / 3.8 / 11.0; at 16 all day the old rule gave 12.4
  / 7.0 / 32 and at the 13 good reads of that morning about 15.8 / 7.0 / 45.
  *The costs, plainly:* a Workday posting outside weekday working hours (one in nine) is found in about 30
  minutes on average, not about 16 to 20, and a quiet company is read every two hours then; on Greenhouse fewer
  postings are found in their first minute.
  *Look again after a working day:* `system/hostBudget/hosts/greenhouse` (`budget`, `ceil`, `ceilN`,
  `last.turnMin`, `last.refused`, `fresh`), `syncState/workday` (`rate`, `resting`, `slowUntil`),
  `system/workdayReader.lastRound` (34 planned by day, whether a round finishes inside its minute), and the
  stage clock's Greenhouse "seen" at the slowest tenth.
  *To go back:* Greenhouse, drop `rule: "mixed"`; Workday, `WD_RATE_DAY` and `WD_RATE_OTHER` to 16.
  *Checked live at 09:27 UTC (`481bf5c`, server and site deployed):* Workday rounds of 6 planned, 6 read, 0
  failed, the three failing companies resting (count 4, tried again after 5 minutes, then 10); Greenhouse 373
  boards a run with nothing refused, its ceiling 837 -> 879 at 09:15 and its budget 747; the 80 busiest boards
  read every run, ranks 81 to 300 last read 1.0 min ago at the median, 301 to 700 2.0 (5.0 at most), the rest
  4.0 (8.0 at most), `turnMin` 8 (it was 11); the home page, `index.md` and `llms-full.txt` hold no pricing.
  **Not yet seen:** a Workday round of 34 (they start at 14:00 UTC on a weekday): if one does not finish inside
  its minute the next is skipped and the rate is 17 a minute, no harm, but then the round needs a third
  reader in the extension to reach 34.
  **Not done, the owner's call:** second reads for every old Ashby copy (about 180 more requests a minute) or
  every Ashby board every minute; two Workday forms at once; why Ashby's busiest boards still take about a
  minute (the second read can miss a refresh when its wait would pass 20 s).
- **The landing page shows no pricing for now (Dec 29, the owner).** Commented out, not deleted:
  `<PricingSection />`, its import and the header link in `src/views/LandingPage.tsx`, and the two links to it
  in `src/components/landing/sections.js` (marked "pricing hidden for now": the Developers section's "See
  pricing" and the footer's "Pricing"). The Pricing paragraphs are out of `public/index.md`, `llms.txt` and
  `llms-full.txt` (they are served as text, where a comment would still be read); `git show` of this commit
  has them. The page's structured data still says the app is free.
- **Before the form: where the minutes go (Dec 29, 06:30 UTC; Dec 28 was the first full working day on AWS, 30
  applications).** Runs start every 60 s (720 of 720 in the working day) and take 43 s. Dec 28, median /
  slowest tenth, minutes: *Ashby* posted → seen 1.5 / 2.9, scored 0.0, form open 0.1; *Greenhouse* seen 1.7 /
  7.5, scored 0.0, form open 0.1; *Workday* seen not measurable (the clock assumes 3), scored 0.1, form open
  0.6 / 12.6. *Workday finding:* the browser reads 16 companies a minute over 464 (the server reads 44 itself);
  by learned rate the top 20 were last read 1 to 5 min ago, 21 to 60 4 to 14 min, 61 to 150 23 to 41 min, the
  rest 44 to 55 min; of 191 Workday applications in 14 days 10% came from the server's companies, 19% from the
  top 20, 32% from 21 to 60, 28% from 61 to 150, 10% from the rest. *Workday queue:* one form at a time: 46% of
  Workday applications wait over a minute for the form, 24% over 5 minutes, 8% over 30. *Greenhouse:* 339 of
  1,963 boards a minute (budget 677 per 2 min, ceiling 797 from one burst, nothing refused since); by the
  board's rank, top 100 (39% of applications) seen in 1.5 min, 101 to 300 (25%) 4.2, 301 to 700 (32%) 7.3,
  the rest 17.8. *Ashby:* 2,089 boards, 900 a run plus about 142 second reads; boards ranked 181 to 500 (38%)
  2.0 / 2.9. *Scoring:* 18 of 515 took over 2 minutes, most 10 to 12 (the backlog's 10-minute wait after a
  first score that did not happen; cause not traced). *Form open, Ashby and Greenhouse:* 5 to 8% wait over 5
  minutes (a retry's 30 minutes, or the browser closed).
- **Where the time goes, measured again with the gaps named (Dec 29, 03:40 UTC; forms of Dec 21 to 28: 74
  Ashby, 72 Greenhouse, 74 Workday, from the S3 records).** Median form: Ashby 38 s, Greenhouse 54 s, Workday
  300 s. New in this pass, per form: *Workday* idles 131 s between actions, of which the check before each
  page's button is 46 s (74 fields, 0.45 s each: the glide and the 320 ms frame wait in `highlight.js runCheck`,
  skipped only when the tab is hidden, which a Workday tab never is), the step loop's polling 18 s, and the
  1.5 s wait after each added job or school section 11 s; its actions: skills 62 s (20 at about 3 s), dates 20 s
  (9.3 at 2.6 s), search boxes 18 s, the AI check of each page 15 s (4.1 calls), sign-in and first page 33 s.
  *Ashby*: the answers-and-resume call blocks 13 s before any field, the Submit sequence waits 6 s, scrolling
  between fields 5 s, typing 5.7 s. *Greenhouse*: the same call 16 s, typing 8.9 s (8.2 boxes at 1.0 s), gaps
  of 0.5 s between fields 8 s, lists 5.4 s. Before the form (Dec 15 to 28, minutes, median / slowest tenth):
  Ashby seen 1.5 / 2.9, Greenhouse seen 2 to 8 / 6 to 23, Workday form open 0.6 to 1.3 / 5 to 31 (one Workday
  form at a time). First try: 91 to 98%. **Proposed, not built:** a quiet check for auto-apply, fields filled
  while the resume is made, shorter skill and date fills, waiting on the page instead of fixed times, two
  Workday forms at once on different companies.

- **Answer rules: six fixes from re-reading every submitted application (Dec 29, 02:30 UTC; the owner asked).**
  4,847 applications and 10,477 distinct questions were read locally. Fixed in `answer-engine.mjs` (tests
  `audit20261228`): the "address" of a LinkedIn profile got the street; a postal code asked "if you are based in
  the U.S." got "Yes"; "Non-U.S. based candidates, please enter 00000" got 00000; an "essential functions"
  question got the same answer whichever way it was asked; a text question that merely names a university got a
  school name; a list of options written as whole sentences was left for the person. On the stored questions
  9 of 10,477 answers change, all intended. The 22 older kinds in `scripts/replay-history.mjs` all read 0 under
  today's rules. The findings themselves are in `private/application-audit-2026-12-28.md` (git-ignored).
  **Second round (the owner: "fix everything"):** (1) an accommodation question asked without the words
  "essential functions" had no rule and went to the AI: now answered from the Profile's own box, or left for
  the person (11 stored questions change, all intended). (2) A retry of a job that had expired stopped three
  times on "no tailored resume" (Wolters Kluwer): Workday answers the server's posting request with a bot check,
  so `tailoredResumeFile` now falls back to the resume already saved for that posting. (3) Workday keeps the
  Country an earlier application in the same account chose: the box is asked again each time and changed only
  when it shows another country (extension 1.12.196, `fillWanted`; not run on a live form). (4)
  `scripts/replay-history.mjs --api` reads through JobWatch's API (`scripts/lib/admin-api.mjs`), so the answer
  checks no longer need the tunnel; its file argument is fixed. Ran tonight: 4,847 submitted, every check 0
  under today's rules. **Still needs the owner:** `brew install --cask session-manager-plugin` for the other
  nightly scripts, and `claude setup-token` for the nightly sign-in.
  **Wolters Kluwer's retry, after (2):** it reached the form at 02:34 UTC and stopped again on My Information,
  as on Dec 23: "How Did You Hear About Us?" is a category list whose "Website" category holds only "Candidate
  Job Alert" and "Corporate Website", and the rule left the required box empty ("no fitting board in the
  category"). Extension 1.12.197: with no board of the person's and no "Other" in the category, the company's own
  careers site is taken (`heardLeaf`, `OWN_SITE`).
  **Checked live (1.12.197, 02:58 UTC):** My Information passed in 50 s (it had taken six minutes and failed);
  the owner, watching, saw it type "LinkedIn" after "Indeed" had already been picked. Cause: `fillTypeahead`
  looked for Workday's pick 0.4 s after Enter; this site answers after about a second, so the pick was missed,
  the next name typed, and the late pick then judged against that next name and removed, for every name, and
  the whole fill was repeated twelve times a page by the retry and the check. **1.12.198:** it waits for the
  pick or a changed list (up to 2.5 s), a pick that is any of the names asked for is taken, and a search the
  list refused is not repeated. **Not checked live:** Edge was closed at 03:02 UTC with that run on My
  Experience, so 1.12.198 has not run on a form, and the Wolters Kluwer application is unfinished. Edge loads
  1.12.198 when it opens; the retry is still marked.

- **A lapsed Gmail sign-in no longer parks a job in silence (Dec 29, 01:20 UTC; extension 1.12.194).** The owner
  asked why Washington State University's "Web/Mobile Application Developer" (Workday, score 71) sat in the Queue
  tab at "In about 4 min". JobWatch had started it twice (23:42 and 00:13 UTC, the first 33 s after it scored).
  WSU needed a new Workday account, Workday emailed a verification link, and the extension could not read Gmail:
  Google answered the silent sign-in with `interaction_required` (not checked: when Gmail last worked). The
  job ended twice as "Workday verification email: interaction_required", the same
  note twice made it person-only, and nothing reached the server (a Workday job that stops before its form has
  no application record), so the page kept its estimate. **Changed:** (1) a Gmail refusal on Workday's
  verification or reset email, like Oracle's PIN before, uses no try: the job waits (`gmailWait` on its result)
  and starts again once a silent Gmail token works (asked at most every five minutes) or the moment Reconnect is
  pressed in the popup; at most three such waits per job, then it is an ordinary stop. Results parked by the old
  note are converted on the first read, so WSU comes back by itself. (2) One "reconnect Gmail" notification for
  all boards; the popup's Gmail pill says "Reconnect needed" with the count of waiting applications (it said
  "Connected" whenever an address was saved). (3) The extension writes what each stopped job waits on to
  `users/{uid}/syncState/autoStops` (one write when it changes: gmail, retry at a time, person, tries used up,
  closed, on Review) and the Queue tab lists those jobs last with that reason instead of a start time; this also
  explains the queued retries that never start. **Needs the owner:** press Reconnect under Gmail in the popup.
  If it lapses about weekly, the Google Cloud OAuth app is probably still in "Testing" (Google ends such
  sign-ins after 7 days); publishing it ends that. Not checked: which of the two it was. Tests: the runner's
  own functions read out of `background.js` (parked job converted, not started while Google refuses, due when it
  answers, no try used, three waits then counted, one notice) and the page's ordering with and without stops.
  **What happened:** the owner reloaded the extension at 01:30 UTC while it was still being written (it read
  1.12.193 without the three-waits guard and without the notice at the first refusal, hence 1.12.194 for the
  finished code). That reload converted WSU to a Gmail wait, Gmail answered, and WSU's form opened at 01:31.
  **WSU was submitted at 01:37:22 UTC, with two wrong answers of JobWatch's own** (read from its record and
  Review page): (a) the master's degree went out as "Master of Health Science (MHS)". The degree list was not
  read, "Master of Science" was not among the options the dropdown showed, and the last fallback name "Master"
  took the first "Master of…" not on the block list (J&J's "Master of Medical Science", twice on Dec 23, is the
  same fault; 3 of 762 submitted Workday applications). **Fixed (1.12.195):** a "Master of X" / "Bachelor of X"
  option fits only when X is the person's own subject or science, engineering, technology or computing;
  otherwise the field is left for the person. Checked against all 69 degree options submitted so far: none is
  newly refused. Not known: why WSU's dropdown showed no "Master of Science" (the first pass's record was lost
  in the reload). (b) "…please list all relevant position titles you have held with the average weekly hours
  worked" went out as the number of years. The years rule answered a paragraph question (the only such case in
  762). **Fixed** (`answer-engine.mjs`, test `wsu20261228`): a years question that asks for titles held or
  weekly hours goes to the AI. (c) Three questions JobWatch had left for the person ("Only you can answer")
  were answered in the tab by hand during the run: its record shows no action of its own on them, and each
  value appeared between two of its reads. JobWatch then pressed Submit because nothing was left empty. What
  they say was told to the owner and is not written here (this repository is public). **Not done, proposed:**
  a list whose options are whole sentences is matched to the Profile's Yes or No, so such a question is not
  left for a person at all.
  **Every submitted application searched for a wrong degree (the owner asked how many said "Master of Health
  Science"):** 4,847 submitted, 1,422 with a degree or education-level answer. Master of Health Science: 1
  (WSU). Others that name the wrong field: Johnson & Johnson 2 (Workday, "Master of Medical Science", Dec 23,
  same fault as WSU), Latitude AI 2 (Greenhouse, "Master of Arts (M.A)", Nov 13), Kairos Power 2 (Greenhouse,
  "highest level of education" answered "Master of Business Administration (MBA)", Nov 16 and Dec 2; its Dec 9
  applications say "Master's Degree", so that one was already fixed). Unclear: HPE 1 ("Other (other type of
  degree or diploma)", Nov 16). **Latitude's fault was still live and is fixed** (`prepare.cjs` `bestDegree`,
  tests in `wsu20261228`, commit `03900c5`): on a Greenhouse list that names fields (Master of Arts / MBA /
  Master of Science) the first entry beginning with "master" was taken; now the person's own field is, then
  the plain level, then a neighbouring field, and never another field's (the box stays empty for the person).
  Run against Latitude's and Kairos Power's live lists: "Master of Science (M.S)" and "Master's Degree".

- **46 feeds added from sf-startups-map.vercel.app (Dec 28, 23:44 UTC; the owner asked).** The site lists 796
  San Francisco startups (its data is `data/startups.json` and `data/details.json`); 244 are hiring. Boards
  found three ways: named in the site's own job links (71 companies), linked from a company's own careers page
  or website (4), and the company's name tried on Ashby, Greenhouse and Lever (59 boards answered; kept only
  when the board states the company's own website: 12, plus Kana, whose Greenhouse board is named "Kana.ai").
  JobWatch already followed 41 of these companies. **Added 46:** 43 Ashby, 1 Greenhouse (Kana), 1 Lever (Humble),
  1 Breezy (Treeline), written with `addedBy: "discover"` through `/db/write`. **Not added:** 2 Rippling boards
  (Feltsense, Different; the server cannot read Rippling), 45 same-named boards that belong to another company
  or could not be tied to the startup (for example "Harbor" is an animal hospital, "Elite" a physical therapy
  chain), and the 125 companies whose jobs are only on Y Combinator's job pages, plus Notion, Gusto, Dover and
  Wellfound pages: JobWatch has no reader for those. Litmus (`litmushiring`) and Hopper (`hopper-inference`)
  were added although feeds named "Litmus" and "Hopper" exist: those are other companies (litmus.io,
  hopper.com). **Checked:** the next run read 5,324 feeds (5,278 before), run time unchanged at 43 s, no failed
  read among the new feeds. **What a new feed brings in:** only postings published from now on (Ashby and
  Greenhouse keep what changed in the last 20 minutes; Lever and Breezy keep today's on the first read). The
  253 postings already open on these boards were not saved, except 2 from Treeline: 7 are from the last 3 days,
  4 from 4 to 7 days, 44 from 8 to 30 days, 198 older. **Not done:** a catch-up of those open postings
  (`scripts/harvest-week.mjs` needs the tunnel, so `session-manager-plugin`; and it would score and auto-apply,
  so it waits for the owner's OK). The list with every decision is `private/discovered-feeds-2026-12-28-sf-startups-map.csv`
  (git-ignored).

- **Health check, Dec 28 at 22:30 UTC (the first full day on AWS).** 26 applications submitted since the move
  (11 Ashby, 8 Greenhouse, 7 Workday), every one on the first try, none failed. Median form today: Ashby 29 s,
  Greenhouse 41 s, Workday 267 s. Published to submitted, median: Ashby 2.1 min, Greenhouse 2.0 min; "seen" for
  Greenhouse is now 1.2 min median and 4.6 for the slowest tenth (it was 2.4 to 3.5 and 12 to 18 in the two weeks
  before the step-1 changes). Server: every alarm OK, box CPU 4% average, database CPU 5% with 17.8 of 20 GB
  free, sync runs 43 s median (longest 47), Greenhouse budget 797 per two minutes with a ceiling of 938 and no
  refused run in the last 239. The API logged no errors in 12 hours. The worker logged 31,180 "Feed failed"
  lines in 12 hours, all from boards already listed below as unreadable from the server (Rippling 15 boards,
  iCIMS 29, governmentjobs.com 17, PeopleAdmin 14, ApplicantPro 15) plus occasional timeouts (Lever 66 boards
  and Ashby 226 boards, about 1% of their reads). **Waiting on a person:** Verkada "Backend Engineer - Intercom"
  (Greenhouse, score 86; the form requires an undergraduate transcript file, tried 3 times), Citizens "Sr Data
  Engineer" (Oracle, score 60; Submit refused twice, Oracle said fields need fixing but the record lists none;
  not traced). **Still unstarted:** the Wolters Kluwer retry (stopped Dec 23 on "My Information: Save and
  Continue did not move on"). Cadence was dismissed by the 7-day expiry at 20:36. The queue lists these four
  items (Verkada twice, as a retry and as backlog) and starts none of them. **Not done:** stop re-reading the
  61 boards that have failed every read since before the move (they are 88% of the error lines).

- **Where the time goes, Dec 7 to 28 (measured Dec 28 from every submitted auto-apply record in
  `applicationRecords/` on S3: 330 Ashby, 421 Greenhouse, 331 Workday; each record's entries carry a time, so a
  form splits into its parts).** Median form, by week (Dec 7-13, 14-20, 21-27): Ashby 58, 45, 38 s; Greenhouse 90,
  54, 54 s; Workday 283, 293, 300 s. Typing dropped after week 1 (Ashby 30 to 6 s a form, Greenhouse 34 to 10,
  Workday 39 to 10); nothing else moved. Mean seconds a form in Dec 21-27:
  - *Ashby (43.5):* waiting for the answers and the tailored resume 11.1 (nothing is filled meanwhile; the resume
    is two AI calls and a PDF, about 14 s from the signal), pauses between fields 7.5, typing 6.3, Submit and its
    confirmation 5.1, AI help on a field 4.8, AI final check 2.2, the rest 6.5.
  - *Greenhouse (54.4):* pauses 15.6 (about 0.85 s a field, 18 fields), resume wait 15.2, typing 10.0, lists 6.4,
    AI final check 3.6, the rest 3.6.
  - *Workday (291.6):* pauses between fields 82.3 (the same every week), skills 48.4 (20 skills, 3 s each),
    sign-in and first page 31.9, waiting for the next page 22.7, dates 20.3, search boxes 18.9, AI check of each
    page 14.9, reading the page 14.0, typing 11.6, the rest 26. My Experience is 173 s of the form at the median.
  - *Before the form (minutes, median; Dec 14-27, job records older than two weeks are gone):* Ashby seen 1.4 to
    1.8, scored 0.2, form open 0.2. Greenhouse seen 2.4 to 3.5 (slowest tenth 12 to 18), scored 0.2, form open
    0.2. Workday gives no publish time; scored 0.2; form open 0.8 to 1.3 with the slowest tenth at 10 to 23,
    because one Workday form runs at a time.
  **Not started:** filling the fields while the resume is made, halving Workday's and Greenhouse's pauses, the
  skills count (the owner's call).
- **Auto-apply on AWS, first day (Dec 28, checked 15:20 UTC).** Running from the owner's Edge on extension
  1.12.192: four applications submitted since the move (Visa and CACI on Workday, Astra and HUMAN on Ashby), none
  failed. HUMAN, end to end: published 15:13:13, seen 2 min 54 s later, scored and signalled 3.0 s after that
  (board read 1.0 s into the run, queued 1.2 s, scored 4.0 s), queue fetched 1.5 s after the signal, form open
  1.9 s later, filled in 20 s, submitted 7 s later: 3 min 28 s from the board, 33.5 s from seen. Workday takes
  about 5 min 25 s from the signal, and its form started 25 s (Visa) and 64 s (CACI) after the signal: not traced
  yet. Edge refuses web push ("Registration failed - permission denied"), so the extension reads the signal every
  second, which is what gave the 1.5 s. Nine signals named ten jobs: 4 applied; 3 were postings already applied
  to in November that the board edited (Reddit, Pathward, Exiger SET); 2 were JPMorgan Chase, which the owner hid
  on the Jobs page; 1 was skipped by the 30-day rule (`STALE_MS`): Exiger "Senior Software Engineer (L4)",
  scored 93, first published Nov 5, first seen Dec 28, never applied to. **Open:** (a) the owner's word on the
  30-day rule; (b) no signal or resume head start for a job the queue will skip (hidden company, posting already
  applied to): 5 of 9 signals woke the extension for nothing; (c) two Workday retries sit at "ready" and are not
  started: Wolters Kluwer (81, at the front of the queue since 10:04) and Cadence (asked for by the owner Dec 23);
  (d) the Workday start delay. Chrome's Workday reader reports its rounds (last: 14 of 16 read, 1 new job).
- **Apply speed, step 2 (seen → scored → handed to the extension), Dec 28** (`e979cf6`). Measured on AWS first:
  the scorer picks a batch up 12 ms after it is queued (it was up to 3 s of a function waking on Firebase) and one
  AI score takes 2.3 s at the median (1.7 to 3.9 s; Haiku with the profile cached). What was left around it, and
  what changed:
  - *The wave.* A new job waited up to 3.25 s in the run before it was written and queued (`WAVE_MS`). Now a new
    job of the owner's job types is written and queued at once (`urgent` in the run), any other within 1 s.
  - *Its place in the run.* The boards read every run came LAST within their host ("longest ago first"), behind
    every other Greenhouse board at ten at a time: about 10 s at 425 boards. Now the boards with the highest
    learned rate are read first (`orderFeeds` weight), and Greenhouse has its own lane so its queue does not hold
    the shared lane's places.
  - *Batches.* 8 AI scores at a time (4), and every user's batch is scored at the same time (the others waited
    for the owner's batch and then for each other).
  - *Measuring.* Each apply signal now logs, from its run's start: board read, handed to the scorer, scoring
    began, scored, signal sent (ms), and keeps them in `syncState/applySignal.t`. No job has scored at or above
    the owner's minimum (60) since the move, so there is no real sample yet.
  - **Not changed:** the AI score itself (the floor of this step, about 2.3 s); the extension's part (a push,
    then `getAutoApplyQueue`: 0.2 s when called twice in a row, 0.8 to 1.1 s otherwise, not yet broken down).
  - **Owner decision open:** start the tailored resume before the AI score, on the rule score. Over the last 3
    days, of 152 jobs with a rule score of 60 or more, 102 passed the AI (67%), and they were 51% of all that
    passed: half the applications would get their resume about 2.3 s sooner for about 17 unused resumes a day.
- **Apply speed, step 1 (a board publishes → the sync sees it), Dec 28.** The owner is going through the pipeline
  step by step. Two fixes are live (`f1e5db8`, `6adb8e9`), both inside the request rates already in use:
  - *Ashby's old copies* (`functions/lib/staleReread.cjs`). Ashby's API is cached ("max-age=60,
    stale-while-revalidate=60"): a read 60 to 120 s after the last refresh gets the OLD list and only sets off a
    refresh. From the server, 29 of the 40 busiest boards answered that way (copy 76 s old at the median). The 180
    boards with the highest learned rate (a fifth of the run's share) are now read every run and read again 2.5 s
    after an old copy; in production 80 to 146 a run answered old and all but one second read came back current, 0
    refused. The second reads come out of the same share (900 a run), so the other Ashby boards get 540 first reads
    a run instead of about 720 (a quiet board's turn about every 7 minutes instead of 4.5). Counts per run are in
    `syncRuns.ashby` and the worker log. **Not yet measured:** the effect on "published → seen" (median 1.4 min over
    the last 7 days in `syncState/stageClock`); look again after a working day.
  - *Boards that are gone* (`hostBudget.goneNow`). A board answering 404 never got a "last read" time, so it came
    first in every run: 18 of Greenhouse's 150 reads a run and 23 of Ashby's. Now asked again after 6 hours.
    Greenhouse reads 150 of 150 a run.
  - **Owner said "fix it for all job boards" (Dec 28), so both open decisions were taken:** Ashby's second reads
    are now ON TOP of its share (`staleReread.plan`, `onTop`; up to 180 more requests a minute on 900; the quiet
    boards are back to 720 first reads a run). Greenhouse's remembered ceiling (352 per 2 minutes, learned on
    Google's shared addresses) was cleared at 09:14 UTC (`ceil: 0` in `system/hostBudget/hosts/greenhouse`) so the
    budget finds the limit from the server's own address: it grows 25 boards a run until a refusal, which rests
    the host 5 minutes and settles the budget at 85% of that level. It ran at 425 boards a minute (from 150) for
    many runs with nothing refused. The refusal that set the ceiling came from a burst, not from that rate: a
    deploy left a 4-minute gap, the next run (10:23 UTC) was allowed four minutes' worth at once (1,700 boards)
    and was refused at the 498th. `ceil` is now 850 per 2 minutes, so the budget settles at 722 (361 boards a
    minute, 2.4 times the old 150). Fixed the same hour (`hostBudget.elapsedFor`, `27ff6d3`): a run after a gap
    asks a quarter more than a usual run, never several minutes' worth. **Look again after a working day**
    (`budget`, `ceil`, `last.refused` in that document).
  - **Workday from the server** (`syncPipeline.cjs` "Workday from the server", `f6467b9`). The server's "429" from
    Workday is not a rate limit: it is Cloudflare's bot check (`cf-mitigated: challenge`) on a company's site, from
    the first request. It is not worked around. But it is per company, not everywhere: wd12, wd108 and some of
    wd115/wd504 answer the server normally. The server now reads every company that answers it, every run,
    whether the Mac is on or not, and tries 20 unknown companies a run to learn which those are (a company behind
    the check is tried again after 7 days; marks `s`/`b`/`t` in `syncState/workday`). The rest stay with Chrome
    (`workdayReader`), whose plan leaves out what the server reads. Extension 1.12.192: Chrome's rounds are every
    minute instead of every 5, at the same request rate (16 companies a minute), so a busy company is read within
    a minute or two; each round reports what it did to `system/workdayReader.lastRound`. After the first pass
    (25 minutes): the server reads 47 of the 508 companies (wd12 and wd108, which are not behind Cloudflare); 453
    answer it with the bot check, including a few that answered at first and began checking after some minutes of
    reads. So Workday still depends on the Mac for nine companies in ten. Before: every Workday
    company was read from the Mac only, a median 32 minutes since its last read. **The owner must reload the
    extension** for the one-minute rounds.
  - **Boards that cannot be read from the server at all** (checked from the laptop and the server): Rippling (19,
    Cloudflare's bot check; fine from a home address), governmentjobs.com (17 NEOGOV boards, the server's
    connections time out; schooljobs.com works), 12 PeopleAdmin sites (Incapsula, 503 from both), ApplicantPro
    (15, 503 from both since about an hour before the move), iCIMS (29, their host names have had no address on
    any public resolver since Dec 17). Not worked around. Rippling and governmentjobs.com could be read by Chrome
    the way Workday is; not built.

- **Page speed on AWS, measured before remodelling anything, Dec 28** (the owner asked for "proper database
  tables" to make Jobs and Applications quick). What the pages cost was not the tables: every signed-in page pulled
  3.9 MB of JSON over the WebSocket (the Applications list 3.2 MB in 89 day-documents, `recentJobs` 329 KB,
  `myJobScores` 388 KB), uncompressed, and every application event sent the whole 3.2 MB list again to every open
  tab (the live hub re-sent a query's full result). Fixed: the socket is compressed (3,922 KB arrives as 660 KB, in
  434 ms instead of 1,205 ms from the owner's laptop), and a query's result goes whole once and then as the changed
  documents only (`delta` in `server/lib/data-api.mjs` and `src/aws/core.ts`; a page loaded before the change still
  gets whole results). The database itself is not the slow part at the final sizes: `applicationCounts` 87 ms,
  `getAutoApplyQueue` 842 ms of which 206 ms is the database (13 reads of the large summary documents).
  **Not done:** real typed tables with the pages asking for 50 rows. That means rewriting how the two largest pages
  and the functions get their data (the summary documents `allJobs`, `myJobScores`, `applicationIndex` go away);
  after the fix above it would save a few hundred milliseconds on first load. The owner decides whether to do it.
- **"Copy code" in the code email, and the health page after the switch, Dec 28** (the owner asked). An email
  cannot run a script, so the button is a link to `/forgot-password#code=…` (after the `#`: never sent to a server);
  the page copies the code, fills it in and removes it from the address. In the browser that asked for the code it
  opens on step 2; in another one it asks whose code it is and sends no new one (`jw_reset_email` in the browser
  remembers the address for an hour). Run in Chrome with a throwaway mailbox, both ways. The health page
  (`/health`) lost its "being moved" note, says what the worker does now, and has a "Job boards" row: when they were
  last read and how many jobs that run added; ten minutes without a run turns the headline to "The job boards have
  not been read lately".
- **The code email is drawn like the site, Dec 28** (`infra/lib/email.ts`; the owner asked after the first one
  arrived as one plain line). It is the only email JobWatch's sign-in sends (password reset and address check share
  it): wordmark, "Your verification code", the code alone in a bordered monospace block, one line of what to do, a
  muted note for someone who did not ask. Checked by sending one to a throwaway mailbox: the HTML arrives whole with
  one code in it. The "Code requested / Copy code" box above it in Gmail is Gmail's own; it had guessed the word
  "email" as the code from the plain version. Whether it now picks the digits can only be seen in the owner's Gmail.
  Still from `no-reply@verificationemail.com`: sending from a JobWatch address needs Amazon SES and DNS records for
  the domain (not set up). The alarm emails from AWS are AWS's own format.
- **The owner got no reset email, Dec 28: fixed.** `server/compat/migrate-users.mjs` made the Cognito accounts from
  the email on each profile; the owner signs in with a different address than the one on his profile, so "Forgot
  password" for his sign-in address matched no account and (as for any unknown address) sent nothing.
  `scripts/aws/sync-signin-emails.mjs --write` set each account's email to the person's Firebase sign-in email
  (one of three changed). AWS's record shows his request at 06:44 UTC was accepted, which is how the cause was found.
- **Forgot password is three steps, Dec 28** (the owner asked): the address, the 6-digit code, and only when the
  code is right the new password (typed twice). Cognito has no call that checks a code alone, so
  `verifyPasswordResetCode` in `src/aws/auth.ts` offers the code with a five-character password no policy accepts:
  a wrong code is refused for the code, a right one for the password, and it is not used up (tried on a throwaway
  account: wrong code refused; right code accepted twice, then the same code set a real password). The whole page was
  run in Chrome with a throwaway mailbox: wrong code stays on step 2 with "That code is not right", right code opens
  step 3, two different passwords are refused, the new password signs in. The email now reads "Your JobWatch code"
  (it said "your new account"). This also checks the reset by emailed code end to end, which was open.
- **JobWatch runs on AWS since Dec 28, 06:30 UTC (Dec 27, 10:30 PM Pacific).** The switch was run at the owner's
  word (`docs/aws-switch.md`, "The switch as run"): Firebase's four schedules are paused (not removed), 115,918
  documents copied and read back identical, AWS live (`live: true` in `infra/lib/config.ts`), the production site
  built for AWS (`NEXT_PUBLIC_BACKEND=aws` on Vercel), extension 1.12.191 and the scripts set to AWS. First sync on
  AWS: 44 s, triggers and scoring working, no alarm. **Waiting on the owner:** a new password ("Forgot password?" on
  the site; the same for the other two people), reloading the extension, then Start. **Open:** one application
  watched end to end on AWS; a check of Firestore for writes after 06:20:48 UTC; `brew install --cask
  session-manager-plugin` so the scripts and the 3 AM audit reach the database (the audit's prompt now says to stop
  and report if they cannot); the MCP server; removing Firebase when the owner says so. Going back:
  `docs/aws-switch.md`.
- **AWS: everything is built except the switch itself, Dec 27** (`docs/aws-switch.md` has what is ready, what is
  not checked yet, and the switch step by step). Firebase still runs JobWatch. Added since the entry below: the
  website on AWS behind `NEXT_PUBLIC_BACKEND=aws` (`src/aws/*` answers every `firebase/*` import; Cognito sign-in;
  the access rules as tested code in `server/lib/rules.mjs`; live updates over the WebSocket), the extension's AWS
  branch (`BACKEND` in `extension/background.js`, still "firebase"; extension 1.12.190), the worker's expiry of old
  jobs, the scripts' way in (`scripts/aws/tunnel.sh`, `JOBWATCH_BACKEND=aws`), the way back
  (`server/compat/export-changed.mjs`, `scripts/aws/import-to-firestore.mjs`), three Cognito accounts with random
  passwords. Checked live: `server/test/e2e-site.mjs` (9 steps) and `server/test/e2e-extension.mjs` (5 steps) pass
  against the API; all seven signed-in pages load in Chrome on the AWS build; 57 feeds of 29 board types read from
  the AWS address. **The switch waits for the owner** (it signs everyone out; each person sets a new password from
  an emailed code; he reloads the extension). An idea that was refused and dropped: an admin SQL endpoint on the
  public API for the scripts; they use a Session Manager tunnel instead.
- **Moving everything to AWS, Dec 27 (in progress; Firebase still runs everything).** The owner asked for the whole
  move. Changed approach, recorded at the top of `docs/aws-migration-plan.md`: the functions move unchanged on a
  layer that gives them Firestore's API on PostgreSQL (`server/compat/`), and the tables are remodelled after the
  switch. Done and checked: the layer answers 55 recorded steps exactly as real Firestore; `functions/index.js` loads
  on the AWS server (37 functions) and answers at `https://api.jobwatch.akashramasani.com/<name>`; a rehearsal copy
  of 116,239 documents read back identical, and 5,673 files are in S3; on that copy the real code returned the
  owner's application counts and auto-apply queue, computed a full Greenhouse application for a live posting and
  made a tailored resume PDF. Schedules, triggers and pushes on AWS are **off** (settings `SCHEDULES`, `TRIGGERS`,
  `PUSH`). **Next, in order:** the website's data API and access rules, live updates, sign-in on Cognito; the
  extension; the scripts and nightly audit; a shadow run; the switch. Tools: `node server/compat/call.mjs <function>
  '<json>' --uid <uid>` inside an api container calls a function as a person; `scripts/aws/export-firestore.mjs`,
  `scripts/aws/copy-storage.mjs` and `server/compat/load.mjs` redo the copy.
- **API status page, Dec 27:** `https://api.jobwatch.akashramasani.com/health` in a browser is a page in the site's
  own system (`server/lib/status-page.mjs`: Instrument Sans and JetBrains Mono served from the API, the page colour,
  hairline cards, square tags, the header's wordmark): a headline and tag for the overall state, one row each for the
  API, database, worker, background tasks and live connections, and the running version. It refreshes itself every
  10 seconds. Programs still get JSON (`curl`, or `?format=json`), now with the worker's last heartbeat and the oldest
  waiting task. A note on the page says the site and extension still run on the previous backend: remove it at the
  switch.
- **AWS setup built, Dec 27** (account 413790913288, `us-west-2`; Firebase is untouched and still runs everything).
  Six CDK stacks from `infra/`: network, PostgreSQL 18 (`jobwatch`, private), two buckets, the image registry,
  Cognito pool `jobwatch-prod` (email and password, authenticator codes, no text messages), one server
  (`35.83.17.90`, small size for now), alarms + dashboard + $220 budget tripwire + audit trail, and the GitHub deploy
  role. `server/` is the api and worker skeleton (health, echo WebSocket, task table, heartbeat, weekly dump); a push
  that touches `server/`, `infra/box/` or the `Dockerfile` builds and swaps the image by itself
  (`.github/workflows/deploy.yml`). The three secrets were copied from Firebase without being printed. Checks run
  (results in `docs/aws-setup-plan.md` 3.1): only 80/443 open, deep check green, task round trip 7 ms, a deploy with 0
  of 820 requests failed, crash back in 5 s, reboot back in 17 s, point-in-time restore and dump restore both read
  back, worker alarm after 136 s, `cdk diff` clean. `https://api.jobwatch.akashramasani.com` answers with a Let's Encrypt
  certificate (the owner added the DNS record) and `wss://…/live` echoes from the laptop in 80 ms. The root user has a passkey as MFA and no access keys, the alarm
  emails are confirmed, and the temporary database copy of the restore test is deleted (all Dec 27). **Open:** three
  Phase 0 tests (boards from this address,
  Tectonic on the final size, the extension's socket for 24 hours). Running cost now: about $37 a month.
- **AWS setup plan, Dec 27** (`docs/aws-setup-plan.md`; nothing created yet). The owner settled: the `nimesh`
  account, one server (not Fargate), the extension keeps its pairing code, the move before the speed work. Still
  open: sign-in by text message (to decide Dec 28; only the Cognito pool waits for it). The setup is built first, at
  small sizes (about $37 a month), and proven by nine checks before any application code moves; the final sizes
  (about $180) go in before the shadow run. The owner's part: MFA on the root user, one DNS record at Hostinger
  (`api.jobwatch.akashramasani.com`), the alarm email's confirmation link.
- **Where an Ashby / Greenhouse application's time goes, Dec 27** (from the functions' logs, 39 Ashby and 16
  Greenhouse applications of Dec 23-27; nothing changed yet). *Form opens → filled:* the fill waits for the tailored
  resume, which takes about 20 s to make (about 16 s of AI, about 4 s of PDF) and is started with the apply signal, so
  it was ready in time 33 of 146 times; it arrives 11 s (Ashby) / 14 s (Greenhouse) after the form opens. The answers
  take 1.1 s (Ashby) / 6.1 s (Greenhouse). Then 17 s (Ashby) / 39 s (Greenhouse) in the browser, not yet split per
  field. *Filled → submitted:* the AI review 1.2 s / 3.7 s, a 1 to 2 s pause, then confirmation is looked for every
  2 s. *Published → seen:* Ashby serves a stale 60 s cache copy while it refreshes, so each read is one interval late
  (fix: read again 2-3 s after a stale answer); Greenhouse is bound by its rate limit (335 boards per 2 minutes for
  2,039 boards). Proposed fixes and what each saves: `docs/aws-migration-plan.md` section 3.1 and the chat of Dec 27.
  Nothing below 30 s from form open to Submit has been tried, so a board's spam check is the open risk of going faster.
- **AWS plan, version 2, Dec 27** (`docs/aws-migration-plan.md`; a plan only, nothing built). The owner's brief:
  apply as fast as possible, a bill with a ceiling, no auto scaling. Design: one always-on EC2 instance
  (`c7g.xlarge`) running `api` and `worker` containers, RDS PostgreSQL (`db.t4g.medium`), S3, Cognito; no Lambda, queue
  service, NAT or load balancer; about $175-185 a month, flat (the owner, later that day: no monthly limit, speed
  first; these are the sizes past which more money buys no more speed). Account 413790913288 (CLI profile `nimesh`, empty on
  Dec 27). Measured Dec 21-27 (195 applications, median): published to submitted 3.1 min Ashby, 3.7 Greenhouse, 8.9
  Workday; form opens to filled 33 s / 45 s / 257 s; scoring 12 s; signal 12 s. Most of it is not server time, so the
  plan's gains are a continuous board poller, in-process scoring, a WebSocket apply signal, and preparing answers
  before the form opens. The owner, later that day: the move first, the speed work after it (Phase 9 of the plan). Target about 1.5 min on
  Ashby / Greenhouse / Lever (an estimate until the marks exist).
- **Bain & Company feed, Dec 27:** `https://careers.bain.com/jobs/SearchJobs/` (avature). Bain's own job search API
  refuses direct calls; its jobs live on an Avature "folder" site, now read by the Avature reader (article--result rows,
  10 a page, FolderDetail fields, "Description & Requirements", posted day from JSON-LD). All 228 Bain jobs are read;
  the US filter and job-type scoring replace the link's filters (tech work area, US offices, full-time). Autofill runs on
  careers.bain.com (extension 1.12.189). No Bain tech job was posted Dec 21-26, so the week's backfill added none.
- **Follow-up questions on Ashby, Dec 27 (extension 1.12.184, functions):** Ocrolus's sponsorship "Yes" opens
  "Current visa type" (required), and F-1 OPT then "Visa expiration date" (a calendar), "Extension available", "First
  visa or extension" (optional). They are not in Ashby's public schema and were not on the page when it was read, so
  they were never filled. After the fill the form is read again (3 rounds); new questions go to
  `prepareAshbyApplication` as `revealed` (only they are answered, optional ones too: rules, then the AI pick; no
  resume, cover letter or survey again) and are filled in page order. Also: a bare "Current visa type" list now takes
  the Profile's status (it parked as "not in the Profile"). The cursor now looks like runnsmart.com's hero cursor
  (blue gradient arrow, blue click ring, no label) and the outline frame is hidden on Ashby and Greenhouse. While it fills, a soft blue
  haze breathes along the tab's inner edges (1.12.185). Motion (1.12.187): long moves are one eased arc (0.3 to 0.6 s), the
  text end is followed softly while typing; the fill passes the answer it will choose (`hl.focus(..., { answer })`) so the
  cursor heads for that option, and waits for the cursor (`await hl.arrive()`, at most 0.65 s, on-screen tabs only)
  before typing or clicking; the click ring appears where the cursor lands. In auto-apply the cursor and haze now stay on Submit after the
  check (`holdAtSubmit`, `__jwHL.hold`) until the press (submit-flow.js), then ring and fade (1.12.188); a flow that
  stops for the person releases them.
- **Agent cursor on Ashby and Greenhouse, Dec 27 (extension 1.12.183):** a pointer labelled "JobWatch" glides to each
  field with the outline, follows the end of the text as it is typed and ripples on every click the fill makes
  (`content/highlight.js`, watching the page's input and click events; the fill code is unchanged). Typing is now
  character by character when the tab is on screen (up to 40 keystrokes, about half a second a field,
  `lib/wait-main.js __jwTypePlan`); a hidden tab still types in 6 pieces. Other boards: turn it on with `CURSOR_ON`.
- **Every matched job is applied to; only the same posting is skipped, Dec 27:** Salesforce "Software Engineer"
  JR373412 (New York, scored 100 on Dec 21) was never applied to: the queue skipped it as "applied: role", the
  "Software Engineer" JR371805 (San Francisco) having been submitted Dec 11. The owner: "its okay even if it applies
  twice, dont keep limits like these. Apply all matched jobs." Removed every company + title check: the queue
  ("applied: role", "role waiting under another posting", "same role earlier in the queue"), the sweep's "submitted in
  another record" by role, the apply start's "same role" (`recordEvent`) and the extension's `roleTaken` (1.12.182).
  Only the same job id or form stops a job now. The company cap stays off (none set). Test:
  `test/requisitionDedupe20261227.test.cjs`.
- **Fortune 500 feeds, Dec 26:** the 2019 list (github.com/cmusam/fortune500) matched to the feeds: about 95 were
  feeds already. For the other 409 each careers page was read for its job system's links and every site found was
  checked live: 70 added (40 Workday and 15 Oracle in the rosters `scripts/workday_companies.csv` /
  `oracle_companies.csv`, category "Fortune 500"; Eightfold: Boston Scientific, Fortive, John Deere, Northrop Grumman,
  Whirlpool; Taleo: Valero, D.R. Horton; BrassRing: Walgreens, Best Buy, U.S. Steel). Not added: about 290 whose
  careers pages build their links in JavaScript (not found this way), SuccessFactors career4/career8 sites (no
  reader: Exxon, Halliburton, Aflac, Nucor, DTE, Dominion, PG&E and 12 more), iCIMS and Avature sites that did not
  answer (Northwestern Mutual, EMCOR, Berkley, MasTec, Quanta, Delta, Ross, Xerox, NextEra), Taleo sites with no
  readable list (UnitedHealth, Textron, Bath & Body Works, Weyerhaeuser), Nordstrom (Workday 500), Navient (0 jobs),
  Chevron / American Express / Fluor (Eightfold search off).
- **Eightfold feeds, Dec 26:** 6 added (Eaton, Lam Research, Qualcomm, AstraZeneca, Bristol Myers Squibb, Lockheed
  Martin), each checked to answer its PCSX search with US jobs. About 110 other likely names were tried: most answer
  403 "PCSX is not enabled" or have no Eightfold site. Left out because a faster feed already exists: HP, Micron,
  Applied Materials, Citi, Autodesk, Dexcom (Workday) and Ford (Oracle); Starbucks and Tailored Brands (retail).
  Eightfold jobs show on the Jobs page but auto-apply does not open Eightfold forms.
- **Workday in the site's design, Dec 20 (extension 1.12.160):** `extension/content/workday-skin.css`, loaded on
  *.myworkdayjobs.com / *.myworkdaysite.com at document start, restyles Workday's fields, pick lists, search lists
  and chips, dates, radios and check boxes, buttons (ink pill / hairline pill), upload box, open lists, errors and
  step progress on the site's tokens. Look only: no display, visibility, position or width, so the extension's
  field finding and visibility checks are unchanged. Written against Workday's data-automation-ids and checked on a
  local copy of a step; not yet seen on a live Workday form (the public pages sit behind a bot check and the test
  account's pw.txt is gone). If a part looks wrong live, a screenshot of it is what's needed to adjust.
  1.12.161 (owner's screenshot, same day): while an application is open, one white page with no card shadow, a
  sticky header, one 680px column with the back link, title, steps, step name, sections and fields on one left
  edge, full-width fields, ink step dots, a white footer. Layout taken from a live step's saved markup.
  1.12.162: on workday.wd5 the form box itself drew the card edge (two lines beside the form) and the step's name
  stayed centred: the box and its wrappers lose edge and shadow (not the footer or a field's own box), every
  heading in the form is left-aligned, and the gaps around the steps are tighter.
  1.12.163: the header from its live markup (logoLink, headerTitle, navigationContainer, utilityButtonBar,
  navigationItem-…): one 64px row (the nav spilled 24px below it), no brand bar, the site's type and colours.
  1.12.164: a 1040px column; on My Information and My Experience fields sit on a grid (cells of 280px or more:
  three across, two, one on a phone), radios, check boxes, text areas, skills and the upload take the row, From and
  To share two cells; 32px and a hairline between sections and between work experiences.
  1.12.165: the header as the site's (SiteHeader scrolled + AccountMenu): one 56px row, nav as quiet links with the
  sliding underline, an "Account" pill whose square panel holds Workday's own email, Language and Settings buttons
  (CSS only, opens on hover or keyboard focus). The form's wrappers capped it at ~535px: uncapped within three levels.
  1.12.166–172: header 48px, panel rows fixed, language list readable (ink, not white text-fill); dropdowns in the
  site's design: search-list fields are one box with a square chip, open lists (State, phone code) lose Workday's
  blue frame and sit as the site's panel 4px below the field, icons grey. Verified on mocks only, owner checks live.

- **Clearance rule, Dec 14 (deployed, 6796476):** auto-apply applied to Onebrief's Forward Deployed Infrastructure
  Engineer though it requires "Top Secret clearance with SCI eligibility" (the rule read "eligibility" as optional).
  Fixed in `lib/eligibility.cjs`; 27 saved jobs flagged; no other of them was applied to. Same day, GRVTY's AI/ML
  Engineer ("Active TS/SCI with Polygraph Clearance", "will not be eligible for consideration" read as soft): fixed
  (71c0fff), 17 more saved jobs flagged. `npm test` has 26 failures
  that predate this (from 79d83d9, deployed untested): testing that commit is still owed.
- **Nightly audit of Dec 23** (`scripts/.cache/nightly/2026-12-23.md`): 52 submitted in 24 h, `npm test` all green
  (941). Fixed: Stevens' "How many years of supervisory experience" with only "1-2 / 3-5 / 6+" (the AI picked a
  bucket beside "No" supervisory experience, and the fourth try sent "3-5"): now left for the person; "How many direct
  reports" is a rule. Feed: "san-mateo" and "United Sates" were kept out as not US; resume cities for Shaw, Joint Base
  Langley-Eustis, Ballantyne, Studio City, Westworth, Pecan Island, "Delaware County". Waiting on the owner: Ford's kept
  $120,000 (5 forms since Dec 11), optional pay boxes on Workday left blank (Allstate, Broadridge), OpenArt's city box
  that empties itself, Exiger (citizenship line added to the posting after the application went out).
- **Nightly audit of Dec 22 (extension 1.12.180, reload it)** (`scripts/.cache/nightly/2026-12-22.md`): 62 submitted
  in 24 h, `npm test` all green (936). Fixed: Waymo's "A personal contact at Google/Alphabet told me" as how-heard,
  Trove Brands' 0 years "in a related field", Telnyx's Location "Dublin, California" (from "Dublin, Ireland"),
  Zillow's empty "Street and House Number", Equinix's work-authorization details box, Texas A&M's relocation text,
  Amgen's Master's entered as a Bachelor's (extension). Waiting on the owner: Equinix's Country "India", which
  Workday filled in itself and the extension never replaces.
- **Nightly audit of Dec 20 (145854e, deployed)** (`scripts/.cache/nightly/2026-12-20.md`): a quiet Saturday, 3 submitted in
  24 h, `npm test` all green (929). Fixed: Manta Cares' "so I will not make one up" (the "write it simpler" rewrite
  skipped the refusal check), Cohere's Location "Canada" (a posting that names only a country), "sponorship" answered
  by the AI, ClickHouse's "I have not done much with React". Waiting on the owner: Cohere's Canada-only job, opened by
  hand and then retried by auto-apply; the open items of Dec 19.
- **Nightly audit of Dec 19 (3f0fe9a and the commit after it, deployed, extension 1.12.159, reload it)**
  (`scripts/.cache/nightly/2026-12-19.md`): 80 submitted in 24 h, `npm test` all green (925). Fixed: a posting naming only
  a state put a place abroad in Greenhouse's Location box (BambooHR twice: India; Flatiron: Sudan), SimSpace's
  spouse-dependent authorization (Yes), Mattermost's deployed code (No), "NYC" beside Location New York (Lyra, Flatiron),
  AI instructions in an answer (Recorded Future), "my last role at Oracle", the review changing right answers (Mednet,
  Ncontracts), CME's U.S. person list. Waiting on the owner: UCSF's kept "Career Fair" and $140,925.2, Goldman's "Latest
  Employer", Arcfront (Bangalore, sent a second time), forms that say "no sponsorship" (1Password, Ally).
- **Nightly audit of Dec 18 (8494348, deployed, extension 1.12.158, reload it)** (`scripts/.cache/nightly/2026-12-18.md`):
  83 submitted in 24 h, `npm test` all green (915). Fixed: LVT's relatives question (job-board sentence), GEICO's "I have
  not read", UT Health's sponsorship details "N/A", HRT's friend name, Lantern (location No, data years 5), StubHub and
  Lumin Digital (SQL, reports, Terraform answered No), Black Duck (citizenship asked only on its form; support years),
  Cape's true "No, I do not have unrestricted…" held, Dimensional's "Campus Job Board", WorkWhile's Location Toronto,
  DTCC's "If yes, when?". Waiting on the owner: Arcfront (form says Bangalore), insitro's EAD category code, Nike's "type
  of sponsorship now", Lumin's biometric consent, forms that say "no sponsorship" (LVT, Verifone).
- **Nightly audit of Dec 17 (03fc70e, deployed, extension 1.12.157)** (`scripts/.cache/nightly/2026-12-17.md`): 79
  submitted in 24 h, `npm test` all green (899). Fixed: Partly's London job posted at an Austin address (applied to;
  title + "📍 Location London, UK" now abroad), Agave "1-6 years … If 6+", Akuna "Kubernetes experience in a
  professional production environment", Next Insurance commute to Waltham with Location Boston, Re:Build manufacturing
  years, Trimble's "Yes, with restrictions and/or for a fixed time period", hyphenated "export-controlled" lists,
  Goldman Sachs' old Oracle street and "Name of Latest Employer", NVIDIA's "Google Cloud Next 2026" how-heard.
  Waiting on the owner: plain "authorized to work for any employer" answered both ways; student-loan default question.
- **Nightly audit of Dec 16 (1694f68, deployed)** (`scripts/.cache/nightly/2026-12-16.md`): 100 submitted in 24 h,
  `npm test` all green (887). Fixed: BillionToOne's code answer stripped of its symbols, Guidehouse's government
  question turned to Yes by the review (ICAR), Databricks' Spark option, Labcorp's +91 phone code, Impiricus "Where are
  you based?" against the Location box, Fashion Nova's "two (2) years" with Fabric/Power BI/GCP not on the resume,
  Aircall's state list. Waiting on the owner: "2 years in AI/ML product sectors" now Yes (3.6 years of ML jobs).
- **Nightly audit of Dec 15 (c381adc, deployed)** (`scripts/.cache/nightly/2026-12-15.md`): 106 submitted in 24 h.
  Fixed by rule: Vercel's "authorization to work in the country where you live" (the rescue AI had clicked "do not
  need a company to sponsor"; the rescue now checks options it clicks against the Profile's status), StockX's "within
  35 miles of Detroit" and ENFOS's "relative to our Durham office" (against the Location box), Chalk's "if you're a
  human, leave this blank" bot trap, "State Job Board", Bowery's "$180k–$200k ... fit your expectations?" (went out
  no), "Passport Country". Feed: Berlin DE / Hilversum NH / Georgia-the-country abroad, a mixed US+abroad comma list
  kept. The same 26 old test failures remain.
- **Oracle lists, Dec 15 (fbefbd8, extension 1.12.156, reload it):** a list read while Oracle redraws a section
  keeps the options it showed before (Emerson: "5.8" and AI text wiped 5-10 Years and Master's Degree); "highest level
  of completed education" is the education level. The list part has no automated test: watch the next Oracle runs.
- **Audit follow-through, Dec 15 (deployed):** the 26 failing tests are fixed (4 real bugs: years for "analysis, ...,
  software development" lists, a named language not on the resume, mobile counted as software, Oracle search lists
  typing the how-heard sentence; the rest updated to the Dec 14 decisions). The nightly audit now runs
  `scripts/eligibility-recheck.mjs` (found Onebrief, GRVTY, and Pinwheel "no sponsorship", a manual Autofill), ships
  nothing while a test fails, and the replay checks read 0 (`REVIEWED` in replay-history.mjs). Locations (owner's call):
  Puerto Rico gets its town or San Juan; "City, County, United States" is read (`data/usCounties.json`); a town with no
  state stays San Francisco. **Owner to do:** `claude setup-token`, save it to `~/.config/jobwatch/claude-token`
  (chmod 600) before Dec 21, or the nightly audit stops. Still not done on Dec 21: that night's audit ran on the
  Mac's login, which can end any day up to Dec 24.
- **Rippling feeds blocked, Dec 21 (owner's call):** `ats.rippling.com/api/v2/board/<board>/jobs` now answers a
  Cloudflare "Just a moment..." page (403) for 15 boards (Sanas, Boom Supersonic, Arbor, ...); on Dec 20 only Sanas.
  Rippling's public `api.rippling.com/platform/api/ats/v1/board/<board>/jobs` still answers 200. Switching the reader
  to it was left for the owner, as it could count as getting round a block.
- **Production is current.** `main` is pushed, all server functions were deployed on Dec 13 at 03:17 PT (nightly
  audit), and the extension is **1.12.151** (reload it).
- **Auto-apply** submitted 6 applications in the 24 hours to the Dec 13 audit (3 automatic, 3 started by hand), all on
  the first try. A quiet Saturday: 277 new jobs, and the queue is empty (its two leftover jobs are closed postings).
- **Nightly audit of Dec 13** (`scripts/.cache/nightly/2026-12-13.md`): "U.S." with dots is US wording in the feed;
  a list of military affiliations is answered by rule; a form embedded on a company's page gets its tailored resume
  (1.12.151, not yet watched on a live page); "Lake Nona" is Orlando and two UNC Charlotte buildings are Charlotte.
- **Nightly audit** runs at 3:00 AM from a launch agent on the owner's Mac
  (`~/Library/LaunchAgents/com.jobwatch.nightlyaudit.plist`, `scripts/nightly-audit/`). It skips the run if the
  working tree is not clean. Reports: `scripts/.cache/nightly/<date>.md`.

## Done on 2026-12-14: accuracy for every account (live, NOT yet tested)

The owner asked to push first and test later: no replay, no `forms.mjs` run and no `npm test` were done for these.
**Next: `node scripts/replay-history.mjs` (+ `--diffs`), Riti's `private/riti-local-test/forms.mjs` / `forms-ai.mjs`,
and both test suites; expect old tests to fail where they held the old answers (how you heard, commas, years).**

| Area | Change (all accounts) |
|---|---|
| Years in a field | Only the jobs in that field count (`FIELD_GROUPS`, `fieldYearsFor` in `answer-engine.mjs`): product management, project/program, analysis (BA = DA), software (SSE = backend), DevOps/SRE, data engineering, ML, QA, security, design, sales, marketing, support, consulting. None in the field: 0 / No. Whole career for "years of experience" with no field. The review counts the same way. |
| How you heard | One answer for everyone, `FIXED_ANSWERS.heardAboutUs`: "Google search, which led me to the job board." Lists: `HEARD_ABOUT_US_PICKS` (Google, Search engine, job board, Indeed, LinkedIn, …, Other); Workday search: `HEARD_ABOUT_US_SEARCH`. The "software engineering roles" sentence is gone. Extension 1.12.155 (Oracle fallback). |
| Self-ID | Never left for the person: the Profile's option, else the form's decline option, else No for veteran / disability. A military-service question with no veteran answer: decline, else No. |
| Start date | "How much notice do you need…" is the notice period (it got the employer). A text box naming a format (MM/DD/YYYY, …) gets that format. Date pickers: the Monday on or after 14 days, as before. |
| Links | A website saved without https:// gets it. No GitHub: bare github.com (as before); required website with none: LinkedIn (as before); the review no longer flags either. |
| Other rules | Pay range "align with your expectations": Yes (wider wording). "Worked remotely?": from the resume's job locations, else No. Ashby name box labelled First Name: the first name only. Work-authorization words are whole words and never a written question (Tailscale). "Name and the date": both. |
| AI | Commas allowed (`style.mjs`). Only the resume's skills and verbs; small talk gets a short plain line. The review sees whole answers, flags claims the resume does not show, and no longer flags a two-word first name or a street-only box beside its own city / ZIP boxes. |

## Done in the session of 2026-12-12, evening (all live)

| Area | Change |
|---|---|
| Profile | The Education card (`src/components/EducationCard.tsx`) has four headed groups (Schools, Test scores, Certifications, High school results), and each school is a block of its own under a solid tag ("SCHOOL 1 OF 2", "LATEST"). "Add school" is at the foot of the list and the new school opens above it; a school left empty goes when you move on and is never saved; removing a school asks first; arrows change the order (the first school answers "University", "Major" and "GPA"). Start and End are picked by month (`kit/MonthField.tsx`), saved as "Aug 2024". |
| Header | The black pill at the right is the account menu (`src/components/header/AccountMenu.tsx`): Profile, Settings, Log out (on phones, three pills under the page links). |
| Settings | New page `/settings` (`src/views/Settings.tsx`): notifications, AI features, job types, companies to skip, user ID, sign-in methods, password, two-factor, login history, delete account. They were the lower half of Profile, which keeps what applications are filled with. |
| Extension | 1.12.148: a form embedded on a company's own careers page gets the Autofill card (Ashby on orionsleep.com, Greenhouse on careers.airbnb.com). The Ashby script is on every Ashby page and frame and offers the card whenever a form is on it (also after a posting's "Application" tab); the card of a form in a frame is drawn by the tab's top page (`content/notify.js`, `content/notify-host.js`, `cardToTop` in `background.js`), so it stays in view. Tried in a test browser without a JobWatch sign-in: the card appears and its button reaches the frame; a real fill of an embedded form has not been watched yet. |
| Profile | Phone number and Country are shown, not typed, as the email is (the phone is the one linked under Settings, Sign-in methods). Availability / start date is a list of standard answers (`src/lib/availability.ts`; the server reads an older typed answer as the nearest one, `functions/lib/apply/availability.cjs`). A school's Start and End boxes are as wide as "Sep 2024", and the line with the school's name is gone. "Connections and past history" is not asked: the same words for everyone (`FIXED_NOTES` in `applicantNotes.cjs`). |
| Profile | Typed text is written down properly (`src/lib/normalize.ts`): capitals for a name, a city and a street, a state's own name, a ZIP's hyphen, capitals for a school or company typed with none. Applied when the person leaves a box, when a card saves, and to what the record held before (shown that way; `scripts/normalize-profiles.mjs --write` did the two saved boxes that differed). Pay is only tidied: a plain number goes into a pay box as it is. The State box shows the state the typing is heading for in grey, and Tab takes it (`kit/SuggestInput.tsx`). |
| Applications | On a phone the tabs (Queue, Needs attention, Retrying, Ready, Submitted) are one row that scrolls, with a round button on each side that has more tabs; the tab a person is on is kept in view (`kit/ScrollRow.tsx`). |
| iPhone status bar | The first-load cover of a signed-in browser (`#jw-restoring-skeleton` in `src/app/layout.tsx`) is no longer a fixed full-window layer: iPhone Safari took its colour for the strip under the status bar and kept the strip solid until the phone menu was opened and closed. **Not tested on an iPhone here (no simulator on this Mac): the owner checks it.** |
| Feeds | 54 companies from a16z's portfolio board (jobs.a16z.com, 716 companies) added on Dec 13: 30 Ashby, 12 Greenhouse, 12 Lever. Of the 716, 268 boards were already feeds; the rest had no board on those three, no US posting, or no posting of the Profile's job types. `scripts/discover-ats-feeds.mjs` reads Lever boards now (`--sources ashby,greenhouse,lever`). The checked list is `private/discovered-feeds-a16z-2026-12-13.csv`. |
| Profile | On an F-1 status the date box reads "Work authorization ends (EAD)" (it was "Current visa expiration"): it is the EAD's end date, which is what forms are answered with, not the visa stamp's. Other statuses keep the old label. |
| Resume upload | `parseResume` reads a long resume whole (40,000 characters, 8,000 tokens of answer; it was 12,000 and 2,048) and refuses an answer that was cut short, where it used to save it: a 12,698-character resume was saved without its third job and its education (another account, Dec 13; that saved resume was rebuilt from its PDF: header, education, 15 named skill groups, each job's place, the third job). It also asks for each job's place. |
| Profile, Your resume | The card is drawn with the page's own parts, as the Education card is (`src/components/Resume/ResumeProfileSection.tsx`): a heading and hairline per group, each job, project and school as a block under a tag ("Job 1 of 3", "Current") with arrows to reorder and Remove, labelled fields, Start and End as month pickers (a job's End can be "Present": `present` on `kit/MonthField`), "Add" at the foot of each list, and Cancel and Save in the card's footer strip, which stays at the foot of the window (`stickyFooter` on `kit/SectionCard`). The saved view lists the jobs and schools under the same headings. No red, amber or white left in it; the Download menu matches too. |
| Header | Log out tints a slight red under the pointer, in the account menu and as the phone menu's pill (`logoutCls` in `src/components/header/AccountMenu.tsx`, `danger` on a `MenuButton`). |
| Motion | Every animation follows four rules (the owner, Dec 13): ease-out by default (`cubic-bezier(0.33, 1, 0.68, 1)`), ease-in-out only for what travels (the header's change of shape on scroll); 120ms for hover and press, 200ms for menus and tooltips, 280ms for dialogs and panels, and exits quicker than entrances (menus close in 150ms, dialogs in 200ms); only transform and opacity animated (the expanding panels on Jobs, Applications and History no longer animate their height, the header's underline and the extension card's progress wash scale instead of growing, the map's dots scale on hover); reduced motion keeps the fades and drops the movement everywhere (a rule at the end of `src/index.css`, `MotionConfig reducedMotion="user"` in `src/app/providers.tsx`). Tokens: `@theme` and `:root` in `src/index.css`, `src/lib/motion.ts` for Framer Motion. Exceptions: the header's change of shape on scroll is a 1s glide (`EASE` in `SiteHeader.tsx`; the owner asked for the slow glide back the same day, the 280ms version snapped, then for 1s; going back to full width, its hairline and shadow fade out in the first 350ms, so no line is left at full width), and the extension's field frame still moves on a spring, now settling in about 0.28s. Extension 1.12.153. |
| Page headings | Every signed-in page opens with the same title block (`kit/PageHeader.tsx`): Jobs, Feeds, History and Users used an older `.page-header` style (36px, at 104px from the top) and Applications, Profile and Settings this one (48px, centred in a 96px block, so it moved with what was under it). Now all are top-aligned, 48px from 1024px, at the same point (measured: x 64, y 116 on all six pages tried; the first chart below at y 260), with actions on the right, centred on the heading's line (the Jobs time window, New invite), and under the text on phones. `.page-header` is gone. |
| Header | The extension dot has a soft pulse when the extension is on the page and a tooltip on hover or keyboard focus: "Extension connected / Version 1.12.154 · ready to auto-apply", or "Extension not installed / Install it to auto-apply" (`kit/Tooltip.tsx`, CSS only, 200ms in, 150ms out; the version comes from `<html data-jw-ext-version>`, set by `content/jobwatch-bridge.js` from 1.12.154). |
| Kit | Seven new shared parts, and every page built from them (Dec 13): `Page` (wrapper + title block: every signed-in page but the Dashboard), `Modal` (the one dialog; `ConfirmDialog`, the two Users dialogs, Delete account, the tailored resume and the signed-out dialog are all it now; the signed-out one cannot be dismissed and starts on Sign in again), `IconButton`, `SegmentedControl` (Jobs' time window, the sign-in form's Email / Phone), `EmptyState`, `ListCard` / `ListRow` (Jobs, Feeds, History, Users lists), `DarkCard` (the ink card under DarkPanel and the Dashboard's speed card). Jobs, Feeds, History and Users dropped their older white rounded boxes, tiny bold labels and colours for the kit's cards, labels and greys. Fixed on the way: row dividers drew in full ink (Tailwind 4's divide-y takes each row's own border colour; `cardDivideCls` in `kit/tokens.ts`), Settings' sign-in history included; a stale note that only 10 companies could be filtered on Jobs. Checked in a browser at 1440 and 390px with a stand-in user (no data), not with a real account. |
| Buttons | Icon motion on hover (src/index.css, "Icon motion on buttons"): only the icon moves, by transform, over 150ms on cubic-bezier(0.25, 1, 0.5, 1), and comes back the same way; the label and the button's size never change (measured on Start tracking free: the arrow 0 → 4px, the label and the 199 x 56 button unmoved). One motion per kind: forward 4px right (calls to action, the pricing buttons, Add your first company), back 4px left, external 4px up-right (Open application, the resume links), download 4px down (Download), upload 4px up, add a quarter turn (New invite, Add school, Add job), refresh a half turn (Retry), copy lifts 2px, delete tips 12deg (Delete invite, Archive feed), close a quarter turn (dialogs, chips, Remove), and in the account menu Profile's person lifts 2px, Settings' gear turns a quarter, Log out's arrow steps 4px right. The phone menu's icon buttons (menu toggle, Log out / Settings / Profile) share one: the icon sinks to 85% while pressed. Buttons say it with `data-icon-motion` (`iconMotion` on ActionButton, `motion` on IconButton); disabled buttons and reduced motion keep icons still. The landing page's buttons were listed from the live site (REA). |
| Tailored resume dialog | In the site's look and greys only (`src/components/Resume/TailoredResumeModal.tsx`): the match figure (48px, ink) with the same four tiers, words and shades as the score beside each job on the Jobs page (80+ Strong match in ink, 60+ Good match, 40+ Partial match, below Weak match, lighter greys; it was green from 75, amber from 50, red below), three counts (covered, partly, missing), a thin bar, what is not on the resume; the details as hairline rows with ✓ ~ ✗ in greys and a Nice to have badge; group headings for the city, the points left out and the points kept in your own words; the resume as a white sheet under a "The resume" label; Make a new version with its turning arrow. |
| Sign-in | Logging out and straight back in on one tab showed "You've been signed out" naming the phone (the owner, Dec 13). endSession (sent in the background on Log out) and registerSession each read the session list, changed it and wrote it back; the sign-out's later write put back its copy without the new session. Both now read and write in one Firestore transaction (`functions/index.js`). Reproduced on the Firestore emulator: the old code left only the phone's session, the new one keeps both. Deployed (registerSession, endSession). |
| Answers the same for everyone | They live in the code only (`FIXED_ANSWERS` in `functions/lib/apply/derivedStatus.cjs`; the owner, Dec 13: every Yes/No that no Profile box asks is the same for every account, now and later). The old saved copies were removed from all three accounts (48 fields; a copy of each record is in `private/backups/`), and `functions/test/fixedAnswers20261213.test.cjs` holds the list and proves a saved value never wins. "U.S. person" comes from citizenship and status only, on the server, the website and the extension (1.12.152): a saved "Yes" is no longer read anywhere. |
| Extension | 1.12.150: after the extension is updated or reloaded, the JobWatch tabs already open are linked to it again (`rebridgeOpenTabs` in `background.js`). Before, such a tab's sign-in or sign-out never reached the extension until the page was refreshed: on Dec 12 a Log out in Edge left the popup showing the account. |
| Header | Many links (the admin's six) switch to the menu icon below 1024px, where they ran into the wordmark at 768px. On phones under 360px the three account pills show their icons. |
| Answers | Yes for everyone, and gone from the Profile: willing to relocate, open to hybrid or in-office work, willing to travel, a valid U.S. driver's license (`FIXED_ANSWERS`). Authorized to work in the US is Yes for anyone with a visa status chosen other than J-1 (`withDerivedStatus`); the Profile asks it only while no status is chosen, or on J-1 (an exchange visitor works only as their program's sponsor authorizes). Sponsorship stays the person's own answer. |
| Header | The account menu closes when the page is scrolled. |
| Answers | Other names used: No for everyone. Name pronunciation: left empty, "N/A" where a form requires it. Both are in `FIXED_ANSWERS` and gone from the Profile; `generateNamePronunciation` is removed. |
| Profile | The resume editor's list is headed "Education on your resume" and says which list forms use. Removing a job, project or school there asks first; empty rows are not saved. |
| Profile | What each card saves and what a reload does to the form is `src/lib/profileSections.ts`, with tests. A card autosaves only when what it would write differs from the record. |
| Names | `syncRecentJobsHourly` is `syncJobs` (it runs every minute). `requireOpenAI` is `requireAiClient`, `OPENAI_FAST_MODEL` / `OPENAI_CHAT_MODEL` are `FAST_MODEL` / `CHAT_MODEL` (the old env names are still read). On the site: `SiteHeader`, `SyncHistory`, `Users`, `landing/sections`. |
| Removed | The answer bank (`learnAnswers`, `lib/apply/savedAnswers.cjs`, the extension's learning hook: nothing was learned since 2026-11-09), ten one-off server scripts from May, unused components, exports and dependencies. |
| Docs | README, the headers of `functions/index.js` and of the extension's scripts, `worker/` and `mcp-server/` now describe what the code does (Claude for every AI feature, the sync every minute, Oracle and Rippling auto-apply). |
| Tests | `npm test` at the root runs the website's tests (56); `cd functions && npm test` the server's (847, 3 skipped). |
| Repository | `extension/rules/block-mygreenhouse.json` is tracked (the manifest loads it; it was ignored by `*.json`). |

## Done in the session of 2026-12-11 / 12 (all live)

| Area | Change |
|---|---|
| Oracle | 1.12.139: a required answer the page showed but read as empty is asked for again (Emerson's Gender). 1.12.140: "You already applied for this job" counts as submitted (Mayo Clinic). |
| Oracle | Preferred Location (JPMorgan's office list) is left as the site set it; the manual filler no longer types the person's city into it. |
| Dashboard | "Posted" in How fast you apply is a job's first publication, not the date an edit moved (Glean read as 3.5 hr). |
| Dashboard | New cards: How quickly they go in (share in within 15 min, one split bar), Applications behind each day (two lines), Job board by job board (a tile per board). "9 in 10 within" is gone. The server now keeps `bands` (counts per span of time) in `syncState/stageClock`. |
| Users page | Online with a pulsing green dot (as on RunnSmart's admin) or "Active 3h ago", and the last sign-in place. Pages send a heartbeat every 4 minutes (`src/hooks/usePresence.ts`); `registerSession` keeps `lastLogin`. |
| Reads | `functions/lib/readMeter.cjs` logs reads per function and line; `node scripts/read-report.mjs 60` adds them up. The sync no longer reads each ID-tracked board's seen-ID list when the board's first page is unchanged: about 17,800 reads an hour down to about 1,500. |
| Push | Server sends a silent web push to the extension when the apply signal moves (`functions/lib/extPush.cjs`, `registerExtensionPush`, secret `JW_PUSH_VAPID_PRIVATE`). **It does not work in Microsoft Edge**, the owner's browser ("Registration failed - permission denied"), so the extension still reads the signal every second. In Chrome it would switch on by itself (subscribe, "hello", then a 10-second net). |
| Docs | `docs/aws-migration-plan.md`: the full AWS plan (RDS PostgreSQL, Lambda, Cognito, AppSync Events, S3, CDK), phases, cut-over, rollback. |
| Records | JPMorgan "Lead Software Engineer - Python/Django" (the hand-filled record) set to dismissed at the owner's request. |

## Next up (the owner, Dec 13: "we will work on it today")

Work through this list with the owner, in this order. Items 1 and 2 change answers: start them when the owner says go
(on Dec 13 they asked for no answer-code changes until they approve), then replay the history before and after.

1. **Answer accuracy for accounts other than the owner** (Riti's local test, `private/riti-local-test/REPORT.md`:
   91.5% right on the first try with the AI on, 774 of 846; aim for 98%+). Re-run `forms.mjs` / `forms-ai.mjs` there
   and `node scripts/replay-history.mjs` (+ `--diffs`) before and after each fix.
   - Location: a remote Greenhouse Location box gets "San Francisco" (`REMOTE_LOCATION_DEFAULT`, step 5b in
     `functions/lib/apply/prepare.cjs`) and on-site jobs get the job's city; "live near X" / "current location" is
     answered from the job's place, not the person's (`answer-engine.mjs`). Her own city went in 8 times of 52.
   - Years in a named field (product management, software, construction) are taken from the whole career.
   - An empty link box gets a bare `github.com`; empty boxes must stay empty.
   - The work-authorization sentence lands in a written box (Tailscale); Yes to a pay range below the ask ($75-90k);
     the name without the date where both are asked; the fixed "software engineering roles" sentence
     (`answer-engine.mjs` ~1552); the full name in an Ashby First Name box; the old veteran wording "I am not a
     protected veteran" unmapped.
   - The AI: claims not on the resume (Python, "built" dashboards, remote work), invented hobbies; the review's false
     flags (her first name, the Kin address).
2. **Values a site fills in itself** (Workday, Oracle) checked against the Profile before Submit (Dell veteran, Ford
   salary, Comcast "Landline").
3. **Decisions below** (sponsorship 12 months, "no sponsorship" forms, 5 years in this field, Red Hat, 30-day rule,
   Edge reads, AWS, Oracle cap, two school lists, Comcast pay row, pricing, one-click Gmail).
4. **Proposed on Dec 13, not started:** prepare each form's answers when a job scores high, before the form opens
   (about a minute faster per application) and check the busiest boards every 15-20s with conditional requests;
   a 20-job test of applying from a server (Ashby and Greenhouse only, compare confirmation emails with the
   extension's); outcome tracking from Gmail; the nightly audit in the cloud; a UX audit of every page (desktop and
   phone, a new user and the owner); a user's own MCP saving resumes and scores into their account (auto-apply already
   uses a saved tailored resume first, `tailoredResumeFile`).

## Decisions waiting on the owner

These change answers or behavior; do not guess them.

**Decided 2026-12-16 (live):** sponsorship "now / within 12 months" is Yes (as it already answered); "at least N years in
this field / role / area" counts the whole career (Pronto and Atoms had gone out No); "any work authorization outside
your current location" is Yes for a citizen of another country, No for a U.S. citizen, from the Profile's citizenship
(Red Hat). Items 1, 3 and 4 below are settled.

1. **Sponsorship "now / within 12 months"** (Citi, Fanatics). Today it answers Yes; under the owner's OPT rule the
   near-term answer would be No. Legal-status answer: owner decides.
2. **Forms that say "no sponsorship" in a question** (1Password, Rainforest; about 20 past applications such as
   KAYAK, Peloton, Chainguard) are still applied to, answering that sponsorship is needed. Stop applying to them?
3. **"At least 5 years in this field"** (Pronto went out No; General Motors' similar question went out Yes). Should
   "in this field" count the whole career?
4. **Red Hat: "work authorization outside your current location?"** went out Yes (true for India). Confirm.
5. **30-day rule**: answered Dec 30, a posting scoring 60 or more is applied to whatever its age (see "Where
   things stand").
6. **Apply-signal reads in Edge**: keep reading every second (about 75,000 reads a day, about $1-2 a month), read
   every 3 seconds, or run the extension in Chrome so push takes over.
7. **AWS move** (`docs/aws-migration-plan.md` section 13; the setup is `docs/aws-setup-plan.md`): settled Dec 27:
   the `nimesh` account, one server, the pairing code stays, speed work after the move. Open: sign-in by text message
   (to decide Dec 28), stay on Vercel, the one-night switch, whether Workday can run one form per employer at a time,
   and whether to run the 20-job server-apply test.
8. **Oracle**: cap applications per company (for example 3 an hour, 10 a day) so JPMorgan's bot check is not
   tripped, and turn off the Oracle test runner (it starts forms at random Oracle employers and fills the inbox
   with "Continue to apply" emails).
9. **Older open items**: queue order (best match or newest first), reading Oracle's PIN emails on the server, adding
   spoken languages to the Profile.
10. **Two lists of schools**: the Education card fills forms; the resume keeps its own list, printed as written
    (`functions/lib/apply/applicationResume.cjs`). They are labelled now. Make them one list (the resume would then
    print the card's schools), or keep both?

13. **Comcast's pay list** has "120,000 to 130,000" and "130,000 to 140,000"; both hold 130,000 and the rule takes
    the first (seven applications since Dec 9). Keep the lower row, or take the row that starts at the number?

11. **Landing-page pricing**: still the template's Free / Pro $9 / Team $29. No plans or prices are written
    anywhere; the owner said (Dec 12) to skip it for now. Needs the plans, the prices and what the paid button does.
12. **One-click Gmail in the extension**: today each user pastes their own OAuth client ID. One JobWatch client
    needs, from the owner: the Gmail API on, the consent screen published ("In production"; in "Testing" a
    connection ends after 7 days), one Web client, and the same extension ID for everyone (a fixed key in the
    manifest, or the Edge and Chrome stores). Then the client ID box comes out of the popup.

## Things the owner should do

- **Reconnect Gmail** in the JobWatch extension popup (three JPMorgan applications stopped on Oracle's PIN email).
- **Fix the Dell careers profile**: it says "I identify as a veteran, just not a protected veteran", which Dell
  fills in itself.
- **Fix the Comcast careers profile**: its Phone Device Type is "Landline", which Workday fills in itself (it went
  out on Dec 12 beside a Yes to texts on the mobile number).
- **Interviews**: brightwheel Mon Dec 14, 9:00-9:30 AM (Google Meet, voice only); Vercel recruiter screen Tue
  Dec 15, 4:30-5:00 PM (Zoom). Clara's two video interviews (Tech Lead MarTech, Senior Backend ClarOps) are open
  until Dec 30 (both roles are Remote, LATAM).
- **Tenon**: the Dec 11 email to Joel went to `joel.moser@tenon.hq`, which does not exist; Maggie writes from
  `@tenonhq.com`.

## Open engineering work (no decision needed)

- **The replay's "today's rules" column is not all 0** (`node scripts/replay-history.mjs`, on the cached
  applications, Dec 12 evening): usPerson 6, unrestricted 3, sponsorNo 8, currentLocation 2, ackNo 13. Seen, not
  yet looked into; the same before and after that evening's rule changes. Legal-status checks: for the nightly audit.
- **The 3 AM read spike** (110,000-126,000 reads in that hour): the nightly rebuild and the audit's own reads. The
  read meter will attribute tonight's; then make the rebuild cheaper.
- **Watch the reads settle** after the sync change: `node scripts/read-report.mjs 60`; expected about
  10,000-14,000 an hour overnight (target under 25,000).
- **Values a site fills in itself are never checked against the Profile** (Dell's veteran answer, Ford's old salary
  120000, Comcast's "Landline" on Workday). Needs testing on live Oracle and Workday pages.
- **A town with no state on a US board** ("Twinsburg", "Ocala" on Clera's board) gets San Francisco on the resume.
  "A name only one state has" is not safe (Rutgers' "Pittstown" is in New Jersey; the Census knows New York's).
- **AI prose contradicting itself** (Block: "work on Bank Rails" beside "have not worked on banking rails").
- **Oracle reliability**: about 2.7 tries per submission; 13 of 27 dismissals were JPMorgan's bot check.
- **Outcome tracking** (proposed, not started): match replies in Gmail (rejections, interviews) to applications and
  show reply rates on the Dashboard.
- **Nightly audit in the cloud** (proposed): it only runs when the Mac is awake at 3 AM.
- **Store titles classed as software** (found Dec 30 while counting every feed's roles for the owner's report):
  `functions/lib/jobFamilies.cjs` puts grocery "Front End Entry Level" (Albertsons, about 780 postings) and "Mobile
  Dog Groomer" under software, so production may score them. The report excluded titles like these unless the title
  also has a tech word; the same rule belongs in `jobFamilies`. Not changed in production.
- **Every Rippling feed fails on the server** (25 of 25, `HTTP 403`, a bot check, since Dec 18; the same boards
  answer from the owner's Mac). Their postings are not synced. Reading Rippling through the browser (as Workday is)
  would be the way; not built.
- **65 feeds added Dec 30 from boston-is-hiring.pages.dev** (the owner asked; `addedBy: "boston-is-hiring"`): 213
  companies listed there; 103 were feeds already (2 of them archived); 45 have no board found: most run their own careers sites JobWatch has no reader for (Amazon,
  Apple, Google, IBM, Meta, MIT, MathWorks, Takeda, Sanofi, GE Vernova and others). Six of the new ones are Rippling
  boards (see above). Workday boards of Moderna, Novartis, Takeda, Liberty Mutual, iRobot, Vertex, Mass General
  Brigham, DraftKings were not looked for (Workday was being read from the Mac at the time).
- **Place rules leave out a few US postings** (found Dec 30 by recounting every Ashby, Lever and Greenhouse board):
  `abroadFromDescription` reads "New England based projects" as England (Apex Companies' remote Water/Wastewater
  Project Manager, "candidates must be located in the US"); "Manchester" on an Ashby board whose address country is
  the United States is read as the UK (SonderMind); a Greenhouse posting with no location at all is `not-us-text`
  even when its title names a US place (Axsome, "Fort Worth S, TX"). Not changed in production.
- **Workday rest extended by the Dec 30 overnight count** (read from the Mac, not the server): a burst of NVIDIA job
  pages at 09:14 UTC was refused, the owner's browser round in the same second was refused too, and `slowUntil` moved to
  Dec 31 09:14 UTC (16 companies a minute until then). Not cleared; the owner's call. Reads of other sites' boards for
  a report go one request at a time per job system and stop at the first refusal.

## Standing rules (from the owner)

- Deploy tested fixes without asking; never deploy production Firestore rules without an explicit OK.
- Never work around a CAPTCHA or a site's rate limits.
- Legal-status answers come only from the Profile, never guessed. Universal answers go in `FIXED_ANSWERS`.
- Commit messages and anything pushed never name Claude (no Co-Authored-By or session trailers).
- Never fabricate experience. Monochrome look. Speed before cost.

## Useful commands

```
cd functions && npm test                                   # server tests (857, 3 skipped)
npm test                                                   # website tests (56)
cd functions && npx firebase deploy --only functions --non-interactive --force
npm run build                                              # website
node scripts/read-report.mjs 60                            # reads by function and line, last hour
node scripts/usage-report.mjs                              # yesterday's usage against the limits
```

Extension reload from the server side: write `{ cmd: "reload", token: "<new>" }` to
`users/{ADMIN_UID}/settings/orcControl`; the extension reloads after its current application.
