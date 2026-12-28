# JobWatch on AWS: architecture and migration plan

Version 2, written 2026-12-27. Status: proposed, nothing built yet. It replaces the Lambda design of 2026-12-12
(commit `a9427c6` has it).

**Why a second version.** The owner's brief on 2026-12-27: (1) apply to jobs as fast as possible, (2) the best
design for that, (3) costs kept sensible, (4) no auto scaling. Later the same day: there is no monthly limit,
speed comes first; so the sizes below are the ones past which more money buys no more speed. The first design was built around Lambda, which
scales by itself, starts cold, and cannot run a loop or hold a connection. This one is built around the apply path
and fixed capacity. The data model, the API shape, the repo changes and the night of the switch carry over.

## How the move is being done (changed 2026-12-27, when the owner said "move everything to AWS")

**The functions move as they are; the tables are remodelled afterwards.** Rewriting about 300 database calls into
SQL before anything could move (Phase 1 and 2 below) was most of the 4 to 5 weeks. Instead:

- `server/compat/firestore.cjs` is Firestore's server API on PostgreSQL: one table, `docs`, a row per document
  with its fields as jsonb. It is held to Firestore's own behavior by a 55-step script recorded from real
  Firestore (`server/test/compat-scenario.mjs`, its answers in `server/test/fixtures/firestore-transcript.json`).
- `server/compat/runtime.cjs` gives `functions/index.js` its `firebase-admin` and `firebase-functions` on that
  table, S3 and the server's own tokens. The file and everything under `functions/lib` run on AWS **unchanged**,
  from the same commit that Firebase deploys, so the two backends cannot drift while both exist.
- Data is copied as documents (`scripts/aws/export-firestore.mjs`, `server/compat/load.mjs`): no mapping to get
  wrong, and the loader reads everything back and compares it.
- Sections 4 (data model) and the store refactor of section 6 become the work **after** the switch, one
  collection at a time behind the same layer. What that costs meanwhile: the summary documents Firestore needed
  (`allJobs`, `applicationIndex`, feed shards) stay for now, and pages are no faster than today until then.

| Step | State on 2026-12-27 |
|---|---|
| AWS setup (`docs/aws-setup-plan.md`) | Done |
| Firestore's API on PostgreSQL | Done; all 55 steps answer as Firestore does |
| Functions served from AWS | Done: 37 functions load; callables and HTTP functions answer at `https://api.jobwatch.akashramasani.com/<name>`; schedules and triggers are built and **switched off** |
| Rehearsal copy | Done: 116,239 documents (25 collections) in 92 s, identical on read-back; 5,673 files to S3 |
| The real code on the copy | Works: `applicationCounts`, `getAutoApplyQueue`, `getAdminUsersList`; a full Greenhouse application computed for a live posting (38 fields, 32 answered, 10 s); a tailored resume PDF made (20 s, the AI's time) |
| The website on AWS | Built behind `NEXT_PUBLIC_BACKEND=aws` (`src/aws/*`); all seven signed-in pages load in Chrome on the copy; saving from the pages not yet tried in a browser |
| The extension on AWS | Built behind `BACKEND` in `extension/background.js`; its AWS code passes against the live API; not yet run in Chrome |
| Scripts, nightly audit, MCP server | Scripts: `JOBWATCH_BACKEND=aws` through `scripts/aws/tunnel.sh` (not run yet: needs the Session Manager plugin). The audit prompt and the MCP server change with the switch |
| The switch | **Waits for the owner**: `docs/aws-switch.md` |

Numbers marked "measured" were read from the code and the live project on the date given. AWS prices are from
memory and are marked "to verify"; Phase 0 checks them in the AWS calculator before anything depends on them.

---

## 1. Summary

**Goal:** the shortest time from a job being published to its application being submitted. One region, one SQL
database, fixed capacity, a flat bill.

**Not in scope:** changing the answer rules, the scoring, or the look of the site. Bot checks, CAPTCHAs and rate
limits are never worked around to go faster.

### What the measurements say (195 submitted applications, 2026-12-21 to 12-27)

| Stage (median) | Ashby | Greenhouse | Workday | Where the time is spent |
|---|---|---|---|---|
| Published → seen by the sync | 1.4 min | 2.4 min | not given by Workday | The board, and a sync that starts once a minute |
| Seen → scored | 12 s | 12 s | 12 s | A database trigger starts a function |
| Scored → form opens | 12 s | 12 s | 48 s | The extension is told by push or by polling |
| Form opens → filled | 33 s | 45 s | 257 s | The browser, plus the wait for the server's answers |
| Filled → submitted | 8 s | 6 s | 11 s | Checks before Submit, then the site |
| **Published → submitted** | **3.1 min** | **3.7 min** | **8.9 min** | |

Three things follow:

1. **Most of the time is not server time.** Finding the job and working the form in the browser are the two large
   parts. Moving the same code to another cloud would save seconds.
2. **The gains come from four design changes:** read the boards in a continuous loop, score in the same process,
   push the "apply now" signal over an open connection, and prepare the answers before the form opens. An
   always-on server makes all four simple; Lambda makes all four awkward.
3. **Order (the owner, 2026-12-27): the move first, the speed work after it.** The switch carries today's
   behavior over unchanged. The loop, the in-process scoring and the WebSocket signal arrive with the move because
   they are how the new server works; everything that changes what the sync reads or how a form is filled
   (prepare early, fill before the resume arrives, Ashby's stale-copy read, Greenhouse's budget split) is Phase 9.

**Target after Phase 9 (estimate, to confirm with its timing marks):** about 1.5 minutes from published to submitted on
Ashby, Greenhouse and Lever, down from 3.1 to 3.7. Workday and Oracle walk the site's own pages in the browser;
expect about a minute off, not a halving.

### The design in one table

| Area | Today | On AWS | Why |
|---|---|---|---|
| Region | `us-central1` (Iowa) | `us-west-2` (Oregon) | Closest full region to San Francisco |
| Server | 38 Cloud Functions, about 10 kept warm | **One EC2 instance, two always-on containers** (`api`, `worker`) | No cold start, open connections, loops, fixed price |
| Scaling | Functions scale by themselves | **None.** Sizes and pool sizes are set by hand | Owner's rule; work queues when capacity is full |
| Database | Firestore | **RDS for PostgreSQL**, `db.t4g.medium`, single-AZ, fixed storage | Filters, sorts, counts and joins; backups |
| Board reads | A function every minute | **A loop in `worker`**; busy boards every 15 to 20 s | Removes the one-minute floor |
| Scoring, PDFs | Firestore triggers | **Task table in PostgreSQL**, fixed worker pools | Enqueued in the same transaction as the data |
| "Apply now" signal | Web push, or polling every second | **WebSocket from `api`** to the extension | About 1 s; ends the polling reads |
| Live updates on the site | 24 Firestore listeners | The same WebSocket + refetch | One connection |
| Sign-in | Firebase Auth | **Cognito user pool** | Email and password, SMS codes, two-step sign-in |
| Files | Firebase Storage | **S3** | Direct equivalent |
| Secrets | Firebase secrets | **SSM Parameter Store** (encrypted) | Free |
| Web address | function URLs | `api.<domain>` on one Elastic IP, TLS by Caddy | No load balancer, no gateway |
| Website | Vercel | **Vercel**, region `pdx1` | Not on the apply path |
| Infrastructure | `firebase.json`, console clicks | **AWS CDK** in `infra/` | Reviewable and repeatable |
| Deploys | `firebase deploy` from the laptop | **GitHub Actions** (OIDC role), one container image | No long-lived keys in CI |

**Not used, on purpose:** Lambda, API Gateway, AppSync, SQS, EventBridge, NAT gateway, load balancer, Aurora,
DynamoDB. Each either scales by itself, bills by use, or adds a network hop to the apply path.

**Cost:** about $175 to $185 a month, flat (section 12). **Work:** about 4 to 5 focused weeks (section 9).

---

## 2. What exists today (measured 2026-12-12)

### Server (`functions/`)

- 23,699 lines; `index.js` alone is 6,921.
- **38 functions:** 21 callable, 9 HTTP, 4 scheduled, 4 Firestore triggers.
- **Schedules:** job sync every 1 minute, housekeeping every 2 minutes, application sweep every 5 minutes,
  reconciliation daily at 03:00 Pacific.
- **Triggers:** `scoreQueuedJobs` (new `scoreQueue` document), `warmTailoredResume` (new `resumeWarm` document),
  `onApplicationWritten` and `onFeedWritten` (both only keep summary documents up to date).
- **Database calls:** about 300 call sites in 22 files; 177 of them in `index.js`. 33 transactions or atomic
  field operations.
- **Longest timeouts:** 540 s (`runSyncNow`, `rescoreJobs`, `scoreQueuedJobs`, sweep), 300 s (account deletion,
  housekeeping), 120 s (the four `prepare*Application` calls).
- **Kept warm:** functions marked `HOT` run with one instance always up.
- **Special parts:** the Tectonic LaTeX engine (v0.17.0) for resume PDFs, downloaded at build or first run; OpenAI
  and Anthropic keys; FCM web push.
- **Tests:** 91 files, 806 tests. Only 14 files touch the database, so most logic is already pure.

### Website (`src/`, Next.js on Vercel)

- 35 files import Firebase. No server-side route handlers or server actions: every page talks to Firebase from the
  browser.
- **24 live listeners**, 27 one-time reads, 29 writes, 6 callable functions.
- Sign-in: email and password, phone code, two-step sign-in, invite codes, one desktop and one mobile session.

### Extension (`extension/`, 16,412 lines)

- 19 direct Firestore REST calls (profile, apply signal, Oracle control, application queries).
- 17 function endpoints.
- Signs in with a one-time pairing code that becomes a Firebase custom token; refreshes it against Google.
- Gmail is read in the browser through `chrome.identity` (this does not involve Firebase and does not change).

### Data

| Collection (owner's account) | Documents | Notes |
|---|---|---|
| `jobScores` | 49,908 | Another account holds 49,628 more; expire by TTL |
| `jobs` | 35,045 | About 10,000 new a day; kept about 3 days by TTL |
| `syncRuns` | 21,257 | Expire by TTL |
| `workdayTraces`, `oracleTraces` | 18,658 and 11,423 | Debug traces |
| `feeds` | 5,286 | About 30 kinds of job board |
| `jdProfiles`, `companyText`, `companies` | 4,970 / 2,432 / 1,336 | |
| `applications` | 4,344 | The record that must never be lost |
| `tailoredResumes`, `tailoredResumePdfs` | 4,232 / 235 | |
| `feedState`, `sessionHistory` | 1,181 / 410 | |
| Summary documents | `aggregations` 7, `applicationIndex` 75, `syncState` 14 | Exist only because of Firestore |

Top level: 3 users, 1 invite, 2 system documents. Files: 4,559 application records (28 MB), 4 avatars, 3 resumes.

**The whole database is well under 2 GB.** This is a small dataset; the design below is sized for that and leaves
room to grow 100 times without changing shape.

### Why Firestore is costing effort

Firestore cannot filter on several fields, count, or join, and it bills per document read. To live with that, the
code keeps hand-made summaries: `allJobs` and `recentJobs` (the newest 1,500 jobs in one document, 66% of the 1 MiB
limit), `myJobScores`, `feedList` (70% of the limit), `applicationIndex` (75 day pages), sharded feed caches, two
triggers to keep them current, a daily job to repair drift, and a nightly check on document sizes and read counts.
On 2026-12-11 the project read 4.0 million documents against a limit of 1.5 million and nobody could say which
function did it. All of that goes away with SQL.

---

## 3. Target architecture

```mermaid
flowchart LR
  subgraph Clients
    W[Website<br/>Next.js on Vercel]
    X[Chrome extension]
    M[MCP server / scripts]
  end

  subgraph AWS["AWS us-west-2"]
    CG[Cognito user pool]
    subgraph VPC
      subgraph BOX["EC2 c7g.xlarge, Elastic IP"]
        CD[Caddy<br/>TLS :443]
        API[api<br/>routes + WebSocket]
        WK[worker<br/>poller, scorer, prepare, PDF, sweeps]
      end
      DB[(RDS PostgreSQL<br/>data + task table)]
    end
    S3[(S3 files)]
    PS[Parameter Store]
    CW[CloudWatch logs, alarms, budget]
  end

  OUT[Job boards, OpenAI, Anthropic]

  W -- sign in --> CG
  X -- sign in --> CG
  W & X & M -- HTTPS + token --> CD --> API
  API <-- WebSocket: apply now, changed --> X
  API <-- WebSocket: changed --> W
  API --> DB
  WK --> DB
  DB -- NOTIFY --> API
  DB -- NOTIFY --> WK
  API & WK --> S3
  WK --> OUT
  API --> OUT
```

### 3.1 The apply path

This is the part the design exists for. Stage by stage, for a board with a public form (Greenhouse, Ashby, Lever):

| Stage | Today (median) | What changes | Target (estimate) |
|---|---|---|---|
| Find | 1.4 to 2.4 min | Ashby: read again after a stale copy. Greenhouse: the request budget spent on busy boards | Ashby about 35 s; Greenhouse 1.2 to 1.5 min |
| Score | 12 s | Scored in the same process, the moment the job is saved | 3 to 6 s (one AI call) |
| Signal | 12 s | Pushed over an open WebSocket | about 1 s |
| Prepare | inside "fill" today | Starts at scoring time, runs while the tab loads | off the path |
| Fill | 33 to 45 s | Fill data is one lookup; resume upload starts first | 20 to 30 s |
| Submit | 6 to 8 s | Unchanged checks | 6 to 8 s |
| **Total** | **3.1 to 3.7 min** | | **about 1.5 min** |

**Find: the poller (`worker`).** Each feed has its own timer; there is no batch run and no one-minute start.

- **What sets the time, per board (looked at on 2026-12-27; version 2 first said "busy boards every 15 to 20 s",
  which neither board allows):**
  - *Ashby* answers from a 60-second cache that hands out the old copy while it refreshes
    (`cache-control: max-age=60, stale-while-revalidate=60`; seen live: age 62 `UPDATING`, then age 11). A read
    every minute therefore gets the copy made by the read before it, a whole interval late (measured 40 to 113 s,
    median 69 s). Fix: when a read comes back `UPDATING` / `STALE` or with age 60 or more, read that board again
    2 to 3 seconds later. Floor: Ashby refreshes once in 60 seconds, so about 30 seconds on average.
  - *Greenhouse* is not cached; the delay is how often a board is read, and that is set by Greenhouse's rate
    limit: the learned budget is 335 boards per 2 minutes (ceiling 395) for 2,039 boards. Fix: spend more of it on
    the boards that post matches (`TURN_SHARE` 0.5 → about 0.25, replayed first with
    `scripts/simulate-board-schedule.cjs`) and archive boards that never match. Whether a dedicated AWS address
    gets a different limit from Google's shared ones is a Phase 0 measurement, not a promise.
  - Both fixes are Phase 9. At the switch the poller keeps today's cadence and budgets.
- *Other feeds:* the cadence `boardSchedule.cjs` works out today.
- Connections to each board host stay open, so a read is one round trip with no TLS handshake.
- Conditional requests (`If-None-Match`, `If-Modified-Since`) and a body hash: an unchanged feed costs no parsing
  and no database write.
- The limits stay: `hostBudget.cjs` budgets per host, back off on 429, nothing is done to get round a limit.
- A new job is saved, rule-scored and queued for its AI score in **one transaction**.
- Part of this stage belongs to the board (the delay between its "published" time and its feed showing the job).
  Phase 0 measures that floor per board; no design removes it.

**Score (`worker`).** A fixed pool of AI calls (4 at a time, set from the provider's rate limit) takes jobs off the
task table as they are committed. When a score qualifies under the rules of `autoApply.cjs`, the same transaction
queues a `prepare` task and notifies `api`.

**Signal (`api`).** The extension keeps one WebSocket open. On the notification, `api` sends
`{ kind: "apply", jobId, applyUrl }` and the extension opens the tab. A ping every 20 seconds keeps the connection
and the extension's service worker alive (Chrome and Edge 116 or newer). Web push stays as the wake-up for a
stopped service worker, and the extension asks `/ext/state` whenever it wakes, so a missed message is caught.

**Prepare (`worker`), new, Phase 9.** Until then the form asks for its answers when it opens, as today. It extends what `warmTailoredResume` does today for the resume to the whole form:

1. Read the form's questions from the board's public API.
2. Answer engine, then AI text for open questions, then the review.
3. Tailored resume, compiled to PDF (Tectonic is inside the image), and the cover letter when the form wants one.
4. Store the result in `prepared_applications` and the files in S3; `api` keeps it in memory for 10 minutes.

When the extension calls `prepare*Application`:

- ready: one lookup, tens of milliseconds;
- still running: the call waits on that same task, so nothing is done twice;
- the page shows questions the board's API did not (follow-up questions): only those are answered, through the
  `revealed` path that exists today (about 1 second, measured on Ocrolus).

Workday, Oracle and the other boards have no public form. For them the tailored resume and the company's saved
answers are prepared; pages are answered as they appear, as today.

Unchanged rules: legal-status answers come only from the Profile; a prepared form is thrown away when the Profile
changes (`profile_stamp`); a job is prepared once, for the exact posting.

**Fill (extension), Phase 9.**

- The background script asks for the fill data when the signal arrives, not when the page has loaded, and hands it
  to the form's script as soon as the form exists.
- The resume upload starts first and runs beside the text fields.
- Every step writes a timing mark (tab opened, form ready, fill data asked, received, first field, last field,
  checks done, Submit pressed, confirmed) into `applications.timings`. The stage clock shows them.
- Fixed waits are shortened only after the marks show which ones matter. The cursor animation runs in visible tabs
  only, as now.

**What this does not shorten:** bot checks and CAPTCHAs, a board's own listing delay, the page-by-page forms of
Workday and Oracle, and the time the browser is closed. Applying from a server without the browser is a separate
20-job test (section 13).

**The long waits of that week** (25 of 201 applications waited over 3 minutes between scoring and the form
opening; looked at on 2026-12-27): 11 were a backlog released on Dec 27, when the same-title rule was removed;
most of the rest were Workday jobs waiting 5 to 34 minutes for the one-at-a-time Workday lane
(`WORKDAY_MAX_PARALLEL = 1`), and three Ashby jobs waited about an hour on Dec 27 for a reason not yet known.
None of these is server capacity. Whether Workday can run one form per employer at the same time is an extension
question to answer in Phase 1.

### 3.2 Compute: one instance, two containers, fixed size

- **Instance:** `c7g.xlarge` (4 vCPU, 8 GB, arm64, not burstable, so speed does not depend on CPU credits). Four
  cores so that the poller, `api` and several PDF compiles never share one when a burst of jobs qualifies together.
  Amazon Linux 2023, Docker, 30 GB gp3. Shell access by SSM Session Manager; there is no SSH port.
- **One image, two commands** (Node.js 22; Tectonic and its cache baked in, nothing downloaded at run time).

| Container | Replaces | Does |
|---|---|---|
| `caddy` | function URLs | TLS for `api.<domain>`, proxies to `api`, switches between old and new on deploy |
| `api` | 21 callable + 9 HTTP functions | Every route, the WebSocket, token checks. Keeps Profiles, answers and prepared forms in memory |
| `worker` | 4 schedules + 4 triggers | Poller, scorer pool (4), prepare and PDF pool (4), housekeeping (2 min), application sweep (5 min), nightly (03:00 Pacific) |

**Why always-on is faster than functions.** Open connections to the boards, the AI providers and the database;
Profiles and answers already in memory; loops with no start-up time; a socket to push through. A function has none
of these between calls.

**What "no auto scaling" means here.**

- The instance size and every pool size are numbers in the repo, changed by hand and deployed.
- When more work arrives than the pools take, it waits in the task table. An alarm fires when a `score` or
  `prepare` task has waited over 30 seconds; the owner then decides whether to raise a size.
- Nothing in the design can grow the bill by itself. Only S3 storage, logs and data transfer vary with use, and
  together they are a few dollars.

**When something fails.**

- A process crashes: Docker restarts it (seconds).
- The hardware fails: the EC2 auto-recovery alarm moves the instance (minutes), same address, same disk.
- The instance is lost: CDK builds a new one from the image in ECR. All state is in RDS and S3, so nothing on the
  box needs saving.
- An application in progress resumes: its state is in the database, and the extension retries its calls.

**Deploys.** `api`: the new container starts beside the old one, passes a health check, Caddy switches, the old one
finishes its requests and stops; sockets reconnect. `worker`: the old one stops taking tasks, the new one takes the
loop locks (PostgreSQL advisory locks, so two workers never run one loop).

**The step up, if ever wanted:** the same image on ECS Fargate behind a load balancer: no server to patch, about
$75 a month more, no faster.

### 3.3 Database: RDS for PostgreSQL

- **Engine:** PostgreSQL, the current default major version at build time (18 on 2026-12-27).
- **Instance:** `db.t4g.medium` (2 vCPU, 4 GB), single-AZ, 20 GB gp3, **storage autoscaling off** (alarm at 70%
  full). The whole database is under 2 GB, so all of it stays in memory. Changing size is a restart, not a
  migration.
- **Safety:** automated backups with 14 days of point-in-time recovery, deletion protection, encryption at rest,
  TLS required.
- **Extensions:** `pg_stat_statements` (which query costs what), `pg_trgm` (fuzzy title and company search).
- **Connections:** `api` pool of 10, `worker` pool of 10, opened at start and kept. No RDS Proxy.
- **Task table** in place of queues and triggers:

```sql
create table tasks (
  id          bigserial primary key,
  kind        text not null,            -- score | prepare | resume_pdf | rescore | sync_now
  key         text not null,            -- one live task per (kind, key); a second enqueue is a no-op
  payload     jsonb not null,
  run_at      timestamptz not null default now(),
  attempts    smallint not null default 0,
  locked_until timestamptz,
  last_error  text,
  created_at  timestamptz not null default now(),
  unique (kind, key)
);
create index on tasks (kind, run_at) where locked_until is null;
```

  A worker takes tasks with `for update skip locked` and is woken by `NOTIFY`, so a task starts within
  milliseconds of its commit. A task that fails 5 times stays in the table with its error and raises an alarm.
- **Not Aurora Serverless or DynamoDB on-demand:** both scale and bill by themselves. Not DynamoDB at all: every
  new filter would need a new index or a precomputed copy, which is today's problem again.

### 3.4 Network

- One VPC. The instance sits in a public subnet with one **Elastic IP**. Its security group allows port 443 in
  and nothing else.
- The database sits in private subnets with no route to the internet; its security group allows port 5432 from
  the instance only.
- **No NAT gateway and no load balancer.** A free S3 gateway endpoint keeps file traffic inside AWS.
- Every board read leaves from the one fixed address. Phase 0 reads one feed of each board type (about 30) from
  it, and three busy boards at the 15-second cadence for an hour, watching for refusals. A board that refuses the
  address is reported to the owner; it is not approached from other addresses.
- The database from the laptop (scripts, the nightly audit): an SSM port-forward through the instance.

### 3.5 Sign-in: Cognito

- One user pool. Email and password; phone number with an SMS code; two-step sign-in by SMS or an authenticator
  app.
- **User ids do not change.** `users.cognito_sub` maps Cognito's id to today's id (`7Tojjo8l…`); `api` keeps the
  map in memory. No trigger functions. `ADMIN_UID` stays as it is.
- **The 3 accounts** are created with verified email and phone and set a new password through "forgot password"
  (Firebase password hashes cannot be imported).
- **SMS:** US text messages need a registered sender (toll-free or 10DLC). Approval takes days to weeks (to
  verify), so the request goes in during Phase 0.
- **Sessions:** the one-desktop-one-phone rule moves to a `sessions` table. A new sign-in revokes the older
  device's refresh token and sends "signed out" to it over the WebSocket.
- **Extension:** today's pairing code stays (the owner, 2026-12-27). The site asks `api` for a one-time code; the
  extension exchanges it at `api` for its own tokens (a short-lived access token signed with a key in Parameter
  Store, and a refresh token stored hashed in `sessions`). `extensionAuthCodes` becomes a table; the custom-token
  step and the refresh against Google go away.
- Tokens are checked inside `api` against the pool's public keys, cached: no network call on the apply path.

### 3.6 Live updates: the WebSocket on `api`

- One endpoint, `wss://api.<domain>/live`, opened with the Cognito token. A connection hears only its own user's
  topics and the shared ones.
- Topics: `applications`, `queue`, `session`, `profile`, `scores` per user; `jobs` and `sync` shared.
- **Messages carry no data, only "this changed"** (`{ kind, id, at }`), except the apply signal. The page then
  refetches through the API. A lost message is healed by the next refetch (on focus, on reconnect, on a slow
  timer).
- `worker` reaches the sockets through PostgreSQL `NOTIFY`, sent in the transaction that made the change.

### 3.7 Files: S3

- One private bucket: `resumes/{uid}/…`, `avatars/{uid}.svg`, `application-records/{uid}/{date}/…json.gz`,
  `tailored-pdfs/{uid}/…`, `traces/{uid}/…`.
- Downloads use short-lived signed links. Uploads use signed upload links, then a small API call with the key.
- Lifecycle rules: traces deleted after 30 days; old application records moved to a cheaper storage class.
- `tailoredResumePdfs` documents (PDF bytes inside Firestore) become files with a row pointing to them.

### 3.8 Everything else

- **Parameter Store** (encrypted): OpenAI key, Anthropic key, VAPID keys. The database password is managed by RDS.
- **Web push:** the `web-push` library in `api`, with a `push_subscriptions` table.
- **Sentry, PostHog, Vercel Analytics:** unchanged.

---

## 4. Data model

### 4.1 Principles

1. **Keep every existing id.** Job ids (`greenhouse|<companyKey>|<externalId>_<hash>`), application ids (the form
   key), user ids and feed ids become primary keys unchanged. References keep working, the extension needs no id
   changes, and the copy can be run again safely (upserts).
2. **Columns for what is filtered, sorted or joined; `jsonb` for what is only read back** (answer logs, fit
   details, saved profile fields).
3. **Shared data is shared.** Jobs, feeds and companies live under the owner's account today
   (`users/{ADMIN_UID}/jobs`). They become plain tables with no owner column.
4. **No summaries.** Lists and counts are queries. Where a result is expensive and changes slowly (stage clock, map
   clusters), a worker computes it and stores one row.

### 4.2 Where each collection goes

| Firestore | PostgreSQL | Notes |
|---|---|---|
| `users/{uid}` | `users` | Typed columns for status, account type, AI access, trial dates, invite; `profile jsonb` for the rest |
| `invites` | `invites` | Claiming a code and creating the account happen in one transaction; replaces the 15-minute rule in `firestore.rules` |
| `users/{uid}/settings/*` | `user_settings (user_id, name, data)` | `preferences`, `scoring`, `orcControl` |
| `users/{uid}/resume/profile` | `resume_profiles` | |
| `users/{uid}/sessionHistory` + `activeSessions` | `sessions` | |
| `users/{admin}/feeds`, `feedState` | `feeds`, `feed_state` | |
| `users/{admin}/companies`, `companyText` | `companies`, `company_text` | |
| `users/{admin}/jobs` | `jobs` | See below |
| `users/{admin}/jdProfiles` | `jd_profiles` | |
| `users/{uid}/jobScores` | `job_scores (user_id, job_id)` | |
| `users/{uid}/applications` | `applications (user_id, id)` | See below |
| application `records` + Storage files | `application_records` + S3 | |
| `companyAnswers`, saved answers, `needsReview` | `company_answers`, `saved_answers`, `needs_review` | Legal-status answers are never stored here; they still come only from the Profile |
| `tailoredResumes`, `tailoredResumePdfs` | `tailored_resumes` (+ S3) | |
| `syncRuns` | `sync_runs` | |
| `syncState/*`, `system/*`, host budgets | `sync_state (key, data)`, `host_budgets` | The sync lock becomes a database advisory lock |
| `oracleTraces`, `workdayTraces` | S3 `traces/` (+ a small index table) | Debug data; 30-day life |
| `chatHistory` | `chat_messages` | |
| `scoreQueue`, `resumeWarm` | `tasks` (section 3.3) | Rows that are deleted when done |
| (new) | `prepared_applications (user_id, job_id)` | Fills, review, file keys, form hash, `profile_stamp`; section 3.1 |
| `extensionAuthCodes` | removed | With the extension's own sign-in |
| `aggregations/*`, `applicationIndex`, feed cache shards, `queueParity` | **removed** | Replaced by queries |
| `aggregations/mapClusters`, `companyStats`, `syncState/stageClock` | `computed (key, user_id, data, updated_at)` | One row each, written by `worker` |

### 4.3 The three tables that matter most

```sql
create table jobs (
  id                  text primary key,              -- unchanged job id
  source              text not null,
  company_key         text not null references companies(key),
  company_name        text not null,
  title               text not null,
  location_name       text,
  city                text, state text, is_remote boolean,
  state_codes         text[] not null default '{}',
  lat double precision, lng double precision,
  external_id         text not null,
  job_url             text,
  pay_min integer, pay_max integer, pay jsonb,
  families            text[] not null default '{}',
  jd                  text,
  jd_search           tsvector generated always as (to_tsvector('english', coalesce(title,'') || ' ' || coalesce(jd,''))) stored,
  eligibility         jsonb, place jsonb, meta jsonb,
  first_published_at  timestamptz,
  source_updated_at   timestamptz not null,
  first_seen_at       timestamptz not null,
  fetched_at          timestamptz not null,
  expire_at           timestamptz not null
);
create index on jobs (source_updated_at desc, id desc);
create index on jobs (company_key, source_updated_at desc);
create index on jobs (city, source_updated_at desc);
create index on jobs using gin (state_codes);
create index on jobs using gin (jd_search);
create index on jobs using gin (title gin_trgm_ops);
create index on jobs (expire_at);

create table job_scores (
  user_id   text not null references users(id) on delete cascade,
  job_id    text not null,
  score     smallint not null,
  reason    text, fit jsonb,
  version   smallint, profile_stamp bigint,
  scored_at timestamptz not null,
  expire_at timestamptz not null,
  primary key (user_id, job_id)
);
create index on job_scores (user_id, score desc, scored_at desc);

create table applications (
  user_id          text not null references users(id) on delete cascade,
  id               text not null,                   -- unchanged form key
  status           text not null,                   -- in_progress | ready | needs_attention | error | submitted | dismissed
  source text not null, org text, posting_id text, job_id text, role_key text,
  company_name text, job_title text, job_url text,
  attempts         integer not null default 0,
  started_at timestamptz, last_started_at timestamptz, filled_at timestamptz,
  submitted_at timestamptz, applied_at timestamptz, dismissed_at timestamptz, posted_at timestamptz,
  dismiss_reason   text, last_error text,
  retry_requested_at timestamptz, retry_priority boolean, retry_apply_url text, retry_score smallint,
  needs_attention  jsonb not null default '[]',
  answers_log      jsonb,                           -- large; never selected by list queries
  again            jsonb,
  extension_version text, flow text,
  updated_at       timestamptz not null,
  primary key (user_id, id)
);
create index on applications (user_id, status, updated_at desc);
create index on applications (user_id, submitted_at desc) where status = 'submitted';
create index on applications (user_id, role_key);
create index on applications (user_id, posting_id);
create index on applications (user_id, job_id);
```

Jobs are deleted by `delete from jobs where expire_at < now()` in `worker`'s housekeeping loop. At 10,000 rows a day no
partitioning is needed.

### 4.4 What this does to the pages

- **Jobs page:** today it downloads `allJobs` (about 0.66 MB) and `myJobScores` (about 0.37 MB) and filters in the
  browser. It becomes one indexed query returning 50 rows, a few tens of kilobytes.
- **Applications page:** today the browser loads about 2.8 MB of summaries. It becomes a page of 50 rows plus one
  `group by status` for the tab counts. `applicationCounts` becomes that query.
- **Charts:** "Applications submitted per day" and "Jobs added per sync" become `group by` queries.
- **Auto-apply queue:** the same rules in `lib/apply/autoApply.cjs`, fed by two queries instead of scans of score
  documents and summary pages.

### 4.5 Access rules

`firestore.rules` and `storage.rules` become checks in the API, in one module (`functions/authz.cjs`):

| Rule today | In the API |
|---|---|
| A person reads and writes only their own data | Every store call takes `uid` from the token, never from the request |
| Only the owner sees feeds, companies, sync history, the user list | `requireAdmin()` on those routes |
| Any signed-in member reads the shared job lists | `requireMember()` (active or trial account) |
| A person cannot change AI access, account type or trial dates | Those columns are written only by admin routes; a person may deactivate themselves |
| Invite: readable by its code, used once, not after expiry | One transaction: `update invites … where used = false and (expires_at is null or expires_at > now()) returning *`, then the insert into `users` |
| Landing-page map is public | One public, cached route |
| Server-only writes to application records | Only the server holds the S3 permission; browsers get signed links |

---

## 5. API

- **Same names, same payloads.** Every callable keeps its name and its request and response shape at
  `POST /fn/{name}` with `{ data }` in and `{ result }` out, the envelope Firebase callables use. The site and the
  extension change the base address and where the token comes from, not the calls. This is the main thing that
  keeps the switch low-risk.
- **New read routes** replace direct database reads: `/me`, `/settings/{name}`, `/jobs`, `/jobs/{id}`,
  `/applications`, `/applications/{id}`, `/applications/counts`, `/queue`, `/feeds`, `/sync/runs`, `/sessions`,
  `/chat`, `/admin/users`, `/public/map`, and `/ext/state` for the extension.
- **Handlers** get `ctx = { uid, isAdmin, store, files, tasks, live, log }` and never import a cloud SDK.
- **The apply calls** (`prepare*Application`, `tailoredResumeFile`, `rescueField`, `reviewApplication`,
  `recordApplication`) answer from what `worker` prepared (section 3.1). There is no request time limit, so a
  call that waits on the AI is not cut off.
- **Long work:** `runSyncNow` and `rescoreJobs` put a task in the table and return at once; progress arrives on
  the `sync` topic.
- **Caching:** list routes send an `ETag`; the public map is cached by Vercel.
- **Version gate:** every response carries `minExtensionVersion`; an older extension stops and asks to be reloaded.

---

## 6. Changes in this repo

**The AWS setup itself (what is created in the account, in what order, and how it is proven) is
`docs/aws-setup-plan.md`.**

The directory names stay. Renaming `functions/` would touch the tests, the nightly audit and every script for no
gain.

```
job-watch/
  infra/                       NEW  AWS CDK app
    bin/jobwatch.ts
    lib/network-stack.ts            VPC, subnets, S3 endpoint, security groups
    lib/data-stack.ts               RDS, S3 bucket, parameters
    lib/auth-stack.ts               Cognito pool and clients
    lib/box-stack.ts                EC2 instance, Elastic IP, ECR, auto-recovery
    lib/observability-stack.ts      alarms, dashboard, budget
    lib/ci-stack.ts                 GitHub OIDC deploy role
  functions/
    handlers/                  NEW  one file per route or job; plain functions (ctx, input) => output
    store/                     NEW  the data layer
      index.cjs                     picks the implementation from STORE=firestore|pg
      firestore/*.cjs               today's database code, moved here (deleted after the switch)
      pg/*.cjs                      the PostgreSQL implementation
    db/
      migrations/*.sql         NEW  schema, in order
      migrate.cjs              NEW  applies them; records them in schema_migrations
    server/                    NEW  entry points: api.mjs (router, WebSocket), worker.mjs (poller, pools, loops), tasks.cjs
    authz.cjs                  NEW  the access rules of section 4.5
    lib/                            unchanged logic (answer engine, boards, scoring, fit, resume)
    index.js                        becomes thin Firebase wrappers around handlers/ (deleted after the switch)
    Dockerfile                 NEW  Node + Tectonic + warmed cache; one image for api and worker
  compose.yml                  NEW  PostgreSQL, api and worker for the laptop; caddy, api and worker on the instance
    test/                           existing tests, plus store contract tests run against both implementations
  src/
    lib/api.ts                 NEW  typed client: base address, token, errors, retries
    lib/auth/                  NEW  sign-in, sign-up, phone codes, two-step, sessions (Cognito)
    lib/realtime.ts            NEW  WebSocket client (reconnect, refetch on "changed")
    data/                      NEW  hooks the pages use: useJobs, useApplications, useQueue, usePreferences, …
    firebase.ts, firestore.ts, firebaseStorage.ts, firebaseMessaging.ts, lib/liveStore.ts,
    contexts/DataCacheContext.tsx      deleted after the switch
  extension/
    lib/backend.js             NEW  token, call(name, data), state(), socket: the only file that knows the backend
    background.js                   its 19 Firestore calls and 17 function calls go through backend.js
  scripts/
    migrate/                   NEW  export, load, verify, delta, and the reverse copy for rollback
    lib/                            scripts use functions/store instead of firebase-admin
    usage-report.mjs                reads CloudWatch and pg_stat_statements instead of Google Cloud Monitoring
    nightly-audit/PROMPT.md         deploy and log commands updated
  mcp-server/                       uses functions/store (no code change beyond the import)
  .github/workflows/deploy.yml NEW  test, build image, migrate, swap containers
  firebase.json, firestore.rules, firestore.indexes.json, storage.rules   deleted after the switch
```

### The two refactors that make the move safe

Both are done **first, on Firebase, in production**, with no change in behavior. They are the bulk of the work,
and they are useful even if the move stopped there.

1. **`functions/handlers/` + `functions/store/`.** `index.js` is split into handlers that take a `ctx` and never
   import Firebase. All of the roughly 300 database calls move behind store methods named for what they mean
   (`applications.recordEvent`, `applications.list`, `applications.counts`, `jobs.upsertMany`, `jobs.search`,
   `scores.forUser`, `queue.inputs`, `feeds.active`, `syncState.get`). The Firestore implementation keeps its
   summaries inside itself; the PostgreSQL one will not have them. Many library functions already take `db` as an
   argument (`ledger.recordEvent(db, …)`, `buildAutoApplyQueue(db, …)`), so this is mostly moving code.
2. **`src/data/` hooks and `extension/lib/backend.js`.** Pages stop importing Firebase and use hooks; the
   extension stops building Firestore addresses and calls `backend`. After this, switching backends touches about
   25 hook files and one extension file instead of 35 pages and a 16,000-line script.

The frontend moves to **TanStack Query** inside the hooks. Firestore shows a person's own write instantly; to keep
that feel, the 29 write paths use optimistic updates.

---

## 7. Infrastructure, environments and deploys

- **Account:** 413790913288 (the `nimesh` CLI profile), region `us-west-2`. On 2026-12-27 it held no resources and
  had cost $0 for three months.
- **One stage, `prod`.** Development runs on the laptop with Docker Compose: PostgreSQL, `api` and `worker` from
  the same image. It costs nothing and matches production.
- **CDK stacks:** network, data, auth, box, observability, ci.
- **Access:** the laptop's `macbook-pro-cli` key bootstraps CDK once. After that, deploys come from GitHub Actions
  through an OIDC role, and the laptop needs only read access and SSM sessions.
- **Deploy on every push to `main`:** run the tests (unit tests plus the store contract tests against PostgreSQL
  in a container), build the arm64 image, push it to ECR, apply database migrations, then an SSM command on the
  instance swaps the containers (section 3.2). Going back is the same command with the previous image tag.
- **Migrations:** plain `.sql` files, applied in order before new code goes out. A change is made in two steps
  when needed (add, then remove later), so the old code keeps working during a deploy.
- **Patching:** Amazon Linux security updates applied weekly by SSM Patch Manager in a set window, with auto-apply
  paused for the reboot.

---

## 8. Watching it

- **Apply clock:** the stage clock gains the new marks (prepared, signalled, form ready, fill data received,
  filled). This is the number the project is judged by; it is on the dashboard per board, median and 90th
  percentile.
- **Logs:** JSON lines to CloudWatch, 14-day retention, one line per request with route, user, duration, database
  time and query count.
- **Database:** `pg_stat_statements` shows the slowest and most frequent queries.
- **Alarms** (email and push):
  - the poller has not completed a round for 2 minutes;
  - a `score` or `prepare` task has waited over 30 seconds; any task has failed 5 times;
  - `api` errors above 2% for 5 minutes; the health check fails;
  - instance CPU above 80% for 10 minutes, memory above 85%, disk above 80%;
  - database CPU above 80%, storage above 70%, any surplus CPU credit charge.
- **Money:** an AWS Budget alarm at $220 a month, as a tripwire for something unexpected, not as a limit. The account already has a
  cost-anomaly monitor.
- **Nightly audit:** `usage-report.mjs` reports queries and time by route instead of unexplained read counts.

---

## 9. The order of work

Each phase ends with something that runs in production or can be checked. About 4 to 5 focused weeks to the switch, then Phase 9.

### Phase 0: account, decisions, and five tests (2 to 3 days)

- Budget alerts, CDK bootstrap in `us-west-2`, the GitHub OIDC role, MFA on the root user.
- Request the SMS sender registration (long lead time).
- **Five tests, each small and throwaway:**
  1. **Boards from the AWS address:** one feed of each board type; three busy boards every 15 seconds for an
     hour. Also record each board's own listing delay (the floor of the "find" stage).
  2. **Tectonic** in the arm64 image on a `c7g.xlarge` and a `c8g.xlarge` (newer, faster cores, about $10 a month
     more): compile time for the resume template beside today's. The faster one is used.
  3. **The extension's WebSocket:** stays connected for 24 hours in Chrome and in Edge, reconnects after sleep,
     and the signal arrives in about a second.
  4. **The extension's tokens:** the pairing code exchanged at `api`, and the token refreshed from the service
     worker after a day asleep.
  5. **A copy of the data:** export Firestore once and load it into PostgreSQL on the laptop with a first draft of
     the schema, to find the fields and shapes the schema of section 4 has missed.
- **Done when:** all five pass or have a chosen fallback, prices are checked in the AWS calculator, and the
  decisions in section 13 are made.

### Phase 1: reshape the code, still on Firebase (5 to 8 days)

- Split `index.js` into `handlers/`; add `store/` with the Firestore implementation; add `authz.cjs`.
- Add `src/data/` hooks over Firebase; move pages onto them. Add `extension/lib/backend.js`.
- Deployed to production in small steps, as usual.
- **Done when:** no file outside `functions/store/firestore/`, `src/data/`, `src/lib/auth/` and
  `extension/lib/backend.js` imports or calls Firebase; all tests pass; the nightly replay
  (`scripts/replay-history.mjs`) shows no changed answers; a day of auto-apply runs clean.

### Phase 2: the database (4 to 6 days)

- Schema and migrations. The PostgreSQL store and the task table. **Contract tests:** one suite of store tests,
  run against both implementations, so they are held to the same behavior (transactions, counters, upserts,
  ordering).
- `scripts/migrate/`: export from Firestore, load, verify. First full rehearsal into the laptop's PostgreSQL.
- **Verification checks,** all automatic:
  - row counts per table equal document counts;
  - a hash of every application, saved answer, profile and setting equals its source;
  - the auto-apply queue built from PostgreSQL equals the one built from Firestore (the same idea as today's
    `queueWithParity`);
  - application counts by status and by day are equal; the stage clock is equal;
  - `replay-history.mjs` against the PostgreSQL store: every audit check 0, no answer different.
- **Done when:** a rehearsal copy passes every check twice in a row.

### Phase 3: the AWS runtime (4 to 6 days)

- CDK stacks. The image. `api` (router, WebSocket) and `worker` (poller, pools, loops; shipped **switched off**
  in `prod`). Caddy. Parameters. Logs and alarms. The deploy pipeline.
- **Done when:** on copied data in `prod`, every route answers; a prepare-only call succeeds for Greenhouse,
  Ashby, Workday and Oracle; a resume PDF compiles; one poller round writes jobs; a deploy drops no request.

### Phase 4: sign-in (3 to 4 days)

- Cognito pool and clients. `src/lib/auth/` on Cognito behind the same functions the pages already call.
  Sessions. Extension sign-in. The 3 accounts.
- **Done when:** sign up with an invite, sign in by email and by phone code, two-step sign-in, the second-device
  sign-out, password reset, account deletion, and the extension staying signed in for 24 hours all work.

### Phase 5: live updates and the site (3 to 5 days)

- "Changed" messages from `api` and `worker`. Hooks switched to the API and TanStack Query behind a build flag
  (`NEXT_PUBLIC_BACKEND=firebase|aws`). A Vercel preview deployment points at AWS.
- **Done when:** every page works on the preview; the Applications page updates within 2 seconds of an extension
  event; the Firebase SDK is absent from the `aws` bundle.

### Phase 6: shadow run and second rehearsal (3 to 5 calendar days, little work)

- The AWS poller runs against the real boards for a **rotating 15% of feeds** (so boards do not see double
  traffic), writing to the production PostgreSQL. Each night: compare the jobs it found, and **when** it found
  them, with Firebase's for the same feeds.
- A second full rehearsal of the copy, timed, including the delta step.
- **Done when:** three nights in a row the sampled feeds match, AWS sees new jobs no later than Firebase does, no
  board refuses the AWS address, and the rehearsal's full copy plus checks takes under 30 minutes.

### Phase 7: the switch (one night) and a week of watching

See section 10.

### Phase 8: clean up (2 days)

- Delete `functions/store/firestore/`, `index.js`'s Firebase wrappers, the summary code (`appIndex.cjs`, most of
  `aggregations.cjs`, `feedCache.cjs` shards, `queueWithParity`, the reconciliation job), the Firebase packages,
  `firebase.json` and the rules files.
- Update the README, the nightly audit prompt, `usage-report.mjs`, `worker/`, and the MCP server's setup notes.
- Export a final Firestore backup to S3. After 30 days, delete the Firebase project.

### Phase 9: speed (after the move; 1 to 2 weeks, in small releases)

Each item is measured by the stage clock before and after. What was found on 2026-12-27 is in `docs/STATUS.md`.

1. **Timing marks** in the forms (tab opened … confirmed), per field on Greenhouse.
2. **Fill first, attach the resume when it arrives** (the fill waits 11 to 14 s for it today).
3. **Start the tailored resume when a job passes the rule score,** and compute the form's answers at scoring time
   ("prepare", section 3.1).
4. **Review while the check runs; look for the confirmation every quarter second.**
5. **Ashby:** read a board again 2 to 3 s after a stale copy.
6. **Greenhouse:** replay and change the budget split; archive boards that never match.
7. **Workday:** one form per employer at the same time, if the sites allow it.
8. Step the form-open-to-Submit time down gradually; no application has yet gone in under about 30 s, and a
   board's spam check is the open risk.

---

## 10. The night of the switch

**Before the night:** Phase 6 is green; the Firebase project is untouched; the previous image tag is known;
the extension build that can talk to both backends is installed.

| Step | Action | Check |
|---|---|---|
| 1 | Stop auto-apply (extension `stop`); wait for the current application to end | No application `in_progress` |
| 2 | Turn off the 4 Firebase schedules; put the site in read-only mode (banner) | No writes for 2 minutes |
| 3 | Run the delta copy (everything changed since the rehearsal) | Verification checks of Phase 2 all pass |
| 4 | Copy new files to S3 | File counts equal |
| 5 | Set Vercel's backend flag to `aws`; redeploy | Site loads; sign in on desktop and phone |
| 6 | Switch the extension's backend (remote setting) and reload it | Extension shows signed in; `/ext/state` answers |
| 7 | Switch on `worker`'s loops | A sync run completes; new jobs appear on the Jobs page |
| 8 | One prepare-only call per board; then one real application, watched from open to submit | Recorded as submitted; appears live on the Applications page |
| 9 | Start auto-apply | First three applications go through |

Expected freeze: under one hour. Jobs and scores do not need to be complete at step 3: they refill from the boards
within a day, and the shadow run has already filled most of them.

**Going back** (any time in the first 7 days):

1. Stop auto-apply; switch off `worker`'s loops.
2. Run `scripts/migrate/reverse-applications.mjs`: copies applications, saved answers, profile and settings changed
   on AWS back into Firestore. These are the only records a person would miss; jobs and scores regenerate.
3. Set the backend flag back to `firebase`, switch the extension back, turn the Firebase schedules on.

Firebase stays intact and paid for until day 30. Password changes made on AWS during those days would not carry
back; with 3 accounts that is handled by a reset.

---

## 11. Risks

| Risk | How likely | What limits it |
|---|---|---|
| A board refuses or throttles the one AWS address | Medium | Phase 0 test 1; shadow run; per-host budgets; the board is reported, not worked around |
| The single instance is down (hardware, a bad deploy) | Low, and it stops everything for minutes | Auto-recovery, Docker restarts, deploy health check, roll back by image tag, state only in RDS and S3 |
| Work outgrows the fixed size | Low at 3 accounts | Queue-age alarm; sizes are one-line changes |
| The extension's socket drops or its service worker is stopped | Medium | Reconnect with backoff, web push wake-up, `/ext/state` on every wake |
| A prepared form differs from the page | Medium | Compared field by field when the page loads; only differences are re-answered; a mismatch never submits unchecked |
| SMS sender approval is late | Medium | Requested in Phase 0; email-and-password and authenticator codes work without it |
| A Firestore behavior is missed (merge writes, counters, transaction retries, server timestamps, TTL) | Medium | Store contract tests against both implementations; queue and count parity checks |
| The site feels slower on writes without Firestore's instant local echo | Medium | Optimistic updates on all 29 write paths |
| An old extension talks to the wrong backend | Low | One backend file, remote switch, `minExtensionVersion` |
| A legal-status answer changes | Low, but the cost is high | Answers still come only from the Profile; the replay must show zero differences before the switch |
| The database's burstable CPU runs out of credits | Low | Alarm on surplus credits; a non-burstable size is a restart away |
| The nightly audit or a script breaks mid-move | Medium | Updated in Phase 3 and Phase 8; the audit prompt says which backend is live |

---

## 12. Monthly cost (server, database, disk and address prices read from the AWS price API on 2026-12-27)

| Item | About |
|---|---|
| EC2 `c7g.xlarge`, 30 GB gp3, Elastic IP | $112 |
| RDS `db.t4g.medium`, 20 GB gp3, backups | $50 |
| S3, ECR, CloudWatch logs and alarms, Parameter Store | $6 to $12 |
| Cognito (3 users), SMS, toll-free number | under $5 |
| **Total** | **about $175 to $185** |

- **The bill is flat.** Nothing scales, so a busy day costs the same as a quiet one.
- **What each size buys:**

| Build | A month | Speed |
|---|---|---|
| Smallest that works: `c7g.large`, `db.t4g.small` | about $100 | The same median. When several jobs qualify in the same seconds, PDFs and prepared forms can wait on the 2 cores for a few seconds |
| **This plan:** `c7g.xlarge`, `db.t4g.medium` | **about $180** | No waiting on the server in any burst seen so far |
| Larger: `c7g.2xlarge`, `db.m7g.large` | about $370 | Nothing measurable. No stage is waiting on hardware at that point |
| This plan + a second instance in another zone and a Multi-AZ database | about $345 | No faster. Minutes of downtime a year become seconds |

- A one-year commitment on the instance (Compute Savings Plan) takes roughly $30 off, once the size has held for
  a month.
- **For comparison:** the Lambda design of 2026-12-12 was estimated at $165 to $220. The same containers on
  Fargate with a load balancer come to about $255.
- AI spend (OpenAI, Anthropic) and Vercel are outside this table and do not change with the move.
- The Firebase bill was not available when this was written, so this is not a comparison with today.

---

## 13. Decisions needed from the owner

1. **One instance, or Fargate.** Settled on 2026-12-27 (the owner left it to the plan): one `c7g.xlarge`. Equal
   speed, and one network hop fewer; about $75 a month less; the price is a server that is patched weekly and a
   few minutes of downtime if its hardware fails.
2. **The size.** Settled on 2026-12-27: no monthly limit, speed first. The plan uses the sizes past which more
   money buys no more speed (about $180 a month, section 12).
3. **Speed work.** Settled on 2026-12-27: after the move (Phase 9).
4. **Phone sign-in by text message.** Recommended: keep it, since it is used today. It needs the sender
   registration. The alternative is passkeys and authenticator codes, with no SMS at all.
5. **Extension sign-in.** Settled on 2026-12-27: it stays as it is, a one-time pairing code from the site.
6. **Website hosting.** Recommended: stay on Vercel, with its region set to Portland. It is not on the apply path.
7. **How to switch.** Recommended: one night with the site frozen for under an hour, after two rehearsals.
8. **The account.** Settled on 2026-12-27: account 413790913288 (the `nimesh` profile). Its root user still needs
   MFA.
9. **Applying from a server, without the browser** (Ashby and Greenhouse only). Not part of this plan. It is the
   one change that could take the "fill" stage from 30 seconds to a few, and it is the one most likely to meet a
   bot check. The 20-job comparison proposed on Dec 13 would settle it.

---

## 14. What this move will not fix

- CAPTCHAs, bot checks and rate limits on company sites. They depend on the site, not on where JobWatch runs.
- Oracle's email PIN step. Reading the PIN on the server is a separate change (it could be done on either
  platform).
- Wrong answers. The answer rules move unchanged; the nightly audit keeps doing that work.
- The hours the browser is closed. Applications are sent by the extension; nothing is sent while it is not running.
