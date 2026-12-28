# The switch from Firebase to AWS

Written 2026-12-27. **Status: the switch was run on 2026-12-28, 06:20 to 06:34 UTC (Dec 27, 10:20 PM Pacific),
at the owner's word. JobWatch runs on AWS.** What happened is in "The switch as run" below; the owner's own steps
(a new password, reloading the extension) follow it.

## The switch as run (2026-12-28 UTC)

| Time | Step | Result |
|---|---|---|
| before | Sizes raised to `c7g.xlarge` and `db.t4g.medium` | Healthy after the restarts |
| 06:20:48 (T) | Firebase's four schedules paused | All PAUSED; no application in progress; no scoring queued |
| 06:21 to 06:27 | Export of Firestore, load with `--replace` | 115,918 documents, `"ok": true`, `"differ": []` (42 s to load) |
| 06:28 | Files, links, accounts | 5,673 files already there; six links repointed; three accounts already there |
| 06:30 | `live: true`, containers restarted | `schedules.started`; the worker deleted what had expired (860 jobs, 4,465 scores, 234 sync runs that Firestore's TTL had not yet removed) |
| 06:31 | First sync on AWS | 44 s (Firebase's took 44 s); triggers ran; a new job was scored |
| 06:33 | Site | `NEXT_PUBLIC_BACKEND=aws` on Vercel production; the live site's scripts name the AWS API and no Firebase host; its login offers email only and "forgot password" speaks of a 6-digit code |
| 06:34 | Extension 1.12.191 and the scripts set to AWS, pushed | The extension changes when the owner reloads it |

Board errors in the first ten minutes were the ones Firebase had in its last fifteen: Rippling answers 403 and
ApplicantPro 503 to everyone (also from the owner's laptop), a few boards are gone (404).

**The owner's steps:** (1) on the site, "Forgot password?", the code from the email, a new password, sign in;
(2) `chrome://extensions`, reload JobWatch (it should read 1.12.191); (3) open the site once so the extension
takes the sign-in, then Start; (4) tell the other two people to use "Forgot password".

**Still to do after it:** watch one application from open to submitted; a look at Firestore for anything the old
extension wrote after T (`node scripts/aws/export-firestore.mjs <dir> --since 2026-12-28T06:20:48Z`, then load it
without `--replace`); install the Session Manager plugin so the scripts and the nightly audit reach the database;
the MCP server; removing Firebase when the owner says so.

*(The text below is the plan as it was written before the switch.)*

Why it is not done without the owner: it signs everyone out (passwords cannot be copied from Firebase, so each
person sets a new one from a code sent to their email), and auto-apply stops until the owner has signed in again
and reloaded the extension. It takes about 30 minutes with him there. Done without him, JobWatch would stand
still until he came back.

## What is ready (checked on 2026-12-27)

| Part | State |
|---|---|
| The functions on AWS | All 37 load from the same code Firebase runs; callables and HTTP functions answer at `https://api.jobwatch.akashramasani.com/<name>` |
| Firestore's behavior | `server/compat/firestore.cjs` answers a 55-step script exactly as real Firestore does |
| A copy of the data | 116,239 documents loaded and read back identical; 5,673 files in S3 with their download tokens |
| The website | `NEXT_PUBLIC_BACKEND=aws` builds it with `src/aws/*` in place of the Firebase SDK. All seven signed-in pages were opened in Chrome as the owner on the copy: every page loaded its data from the API, none called Firebase |
| The rules | `firestore.rules` and `storage.rules` as code (`server/lib/rules.mjs`), a test for every line; the live API refused another person's profile, applications, settings, files and the user list |
| Sign-in | Cognito: sign-up, sign-in, a wrong password refused, tokens accepted by the API. Three accounts exist with each person's own id and a random password nobody knows |
| Live updates | A write reached an open page in 92 ms |
| The extension | Its AWS code (`BACKEND` in `extension/background.js`) ran against the live API: sign-in, renewal, its document helpers, the rules |
| Job boards from AWS | One manual sync of 57 feeds over 29 board types: all read. The two failures (ApplicantPro, 503) fail from Firebase and from the owner's laptop too; Workday's 429 to servers is why Chrome reads Workday on both backends |
| Expiry | The worker deletes expired jobs, scores and sync runs as Firestore's TTL did (starts with the switch) |
| The way back | `server/compat/export-changed.mjs` and `scripts/aws/import-to-firestore.mjs` |

Saving from a page: on the Settings page of the AWS build a company to skip was added in Chrome, was still there
after a reload, and was removed again (three writes, all accepted).

**Not checked yet:** the other saves in a browser (profile, feeds, invites, the resume upload, two-factor set-up)
on the AWS build; a password reset by emailed code end to end (it sends a real email); the
extension itself running in Chrome on AWS; the scripts through the tunnel (needs the Session Manager plugin);
pushes from AWS; a full day of syncing and scoring on AWS.

**Changes people will see:** sign-in by text message is gone until a sender is registered (email and password
only); "forgot password" sends a 6-digit code, not a link; the site's own browser notifications ("Job sync
complete") and Firebase Analytics are off (PostHog and Vercel Analytics stay).

## Before the day

1. Raise the sizes: in `infra/lib/config.ts` set `serverSize: "c7g.xlarge"`, `dbSize: "t4g.medium"`, then
   `cd infra && npx cdk deploy jobwatch-data jobwatch-box --profile nimesh` (the database restarts, about 10
   minutes; the server restarts, about 2).
2. The owner tries the AWS build at `https://jobwatch-on-aws.vercel.app` (a Vercel preview: it asks for his
   Vercel sign-in first; made with `vercel deploy --build-env NEXT_PUBLIC_BACKEND=aws` and
   `vercel alias set <url> jobwatch-on-aws.vercel.app`) on the copy: "Forgot password", the code
   from the email, a new password, then every page and a save on each. What he changes there is thrown away by
   the next copy.
3. For the scripts: `brew install --cask session-manager-plugin`, then `scripts/aws/tunnel.sh` in one terminal
   and `JOBWATCH_BACKEND=aws node scripts/stage-clock.mjs` in another.

## The switch (the owner present)

| # | Step | Check |
|---|---|---|
| 1 | Extension popup: Stop. Wait for the form in hand to finish | No application `in_progress` |
| 2 | Pause Firebase's four schedules: `for j in syncJobs syncHousekeeping sweepApplications dailyAggregationReconciliation; do gcloud scheduler jobs pause firebase-schedule-$j-us-central1 --location us-central1 --project greenhouse-jobs-scrapper; done` | `gcloud scheduler jobs list` shows PAUSED; note the time as T |
| 3 | Copy the data: `node scripts/aws/export-firestore.mjs /tmp/jw-export` (5 to 6 minutes), `aws s3 cp --recursive /tmp/jw-export s3://jobwatch-backups-413790913288-usw2/import/switch/ --profile nimesh`, then on the server `docker run --rm --env-file app.env $IMAGE_WORKER node server/compat/load.mjs import/switch/ --replace` | The loader prints `"ok": true` and `"differ": []` |
| 4 | Files and links: `AWS_PROFILE=nimesh node scripts/aws/copy-storage.mjs`; on the server `node server/compat/after-copy.mjs`, `node server/compat/migrate-users.mjs` | `failed 0`; six links repointed; three accounts "already there". Then `AWS_PROFILE=nimesh node scripts/aws/sync-signin-emails.mjs --write`: an account's email must be the one the person signs in with, which is not always the one on the profile |
| 5 | AWS on: `live: true` in `infra/lib/config.ts`; `npx cdk deploy jobwatch-box --profile nimesh`; then run the deploy workflow (`gh workflow run deploy.yml`) so the containers restart with the new settings | Worker log: `schedules.started`; within 2 minutes a sync run finishes |
| 6 | Site: `vercel env add NEXT_PUBLIC_BACKEND production` (value `aws`), `vercel --prod` | The site's login page loads; no request to `googleapis.com` in the network tab |
| 7 | Extension and scripts: `BACKEND = "aws"` in `extension/background.js` (and the manifest version), `"aws"` as the default in `worker/lib/firestore.mjs`; commit and push | |
| 8 | The owner: "Forgot password" on the site, sign in, reload the extension at `chrome://extensions`, open the site once so the extension takes the sign-in | Popup shows signed in |
| 9 | One application watched from open to submitted, then Start | It is on the Applications page as submitted, live |
| 10 | Tell the other two people to use "Forgot password" | |

Expected stand-still: about 20 minutes (steps 2 to 8).

## Going back (any time in the first days)

1. Extension Stop. `live: false`, deploy the box stack, run the deploy workflow.
2. On the server: `node server/compat/export-changed.mjs <T>`; on the laptop
   `AWS_PROFILE=nimesh node scripts/aws/import-to-firestore.mjs <the key it printed> --write`.
3. `vercel env rm NEXT_PUBLIC_BACKEND production`, `vercel --prod`; `BACKEND = "firebase"` in the extension and
   the scripts; resume the four schedules (`gcloud scheduler jobs resume …`); reload the extension.

Firebase stays untouched and paid for until the owner says to remove it.

## After it has run clean for a few days

Remove the Firebase build of the site and the extension's Firebase branch, `firebase.json` and the rules files,
the Firebase packages; update the README, the nightly audit prompt and `usage-report.mjs`; export a last
Firestore backup to S3; then the tables are remodelled one collection at a time behind `server/compat`, and the
speed work (Phase 9 of `docs/aws-migration-plan.md`) follows.
