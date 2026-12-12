# JobWatch on AWS: architecture and migration plan

Written 2026-12-12. Status: proposed, nothing built yet.

This is the plan for moving JobWatch from Firebase (Firestore, Cloud Functions, Firebase Auth, Firebase Storage) to
AWS. It covers the target design, what changes in this repo, the order of work, the night of the switch, and how to
go back if it goes wrong.

Numbers marked "measured" were read from the code and the live project on 2026-12-12. AWS prices and a few service
limits are from memory and are marked "to verify"; Phase 0 checks them before anything depends on them.

---

## 1. Summary

**Goal:** one region, one SQL database, the same product. Auto-apply behaves exactly as today, pages load faster,
and the code that exists only to work around Firestore goes away.

**Not in scope:** changing the answer rules, the form fillers, the scoring, or the look of the site.

| Area | Today | On AWS | Why |
|---|---|---|---|
| Region | `us-central1` (Iowa) | `us-west-2` (Oregon) for everything | Closest full region to San Francisco |
| Database | Firestore | **RDS for PostgreSQL**, `db.t4g.medium`, single-AZ, gp3 | The workload is filters, sorts, counts and joins |
| Server code | 38 Cloud Functions | **8 Lambda functions** (one API, seven workers) | Same code, fewer deployables |
| API entry | callable and HTTP functions | **Lambda Function URL** (CloudFront in front if the Phase 0 test passes) | Calls run up to 9 minutes; API Gateway stops at 30 seconds |
| Schedules | Cloud Scheduler | **EventBridge Scheduler** | Direct equivalent |
| Database triggers | 4 Firestore triggers | **2 SQS queues**; the other 2 triggers are deleted | Two triggers only maintain summaries that SQL does not need |
| Live updates | 24 Firestore listeners | **AppSync Events** (managed WebSocket) + refetch | "Something changed" messages; data comes from the API |
| Sign-in | Firebase Auth | **Cognito user pool** | Email and password, SMS codes, two-step sign-in |
| Files | Firebase Storage | **S3** (+ CloudFront for avatars) | Direct equivalent |
| Secrets | Firebase secrets | **Secrets Manager** | Direct equivalent |
| Web push | Firebase Cloud Messaging | **Standard Web Push** (VAPID) sent from Lambda | No Firebase project left behind |
| Website | Vercel | **Vercel for now**, region `pdx1` | Not the bottleneck; moving it is an optional last step |
| Infrastructure | `firebase.json`, console clicks | **AWS CDK** (TypeScript) in `infra/` | Everything reviewable and repeatable |
| Deploys | `firebase deploy` from the laptop | **GitHub Actions** with an OIDC role | No long-lived AWS keys anywhere |

**Two changes from the short answer given earlier**, now that the code has been measured:

1. **No API Gateway.** It has a hard 30-second limit, and JobWatch has calls configured for 60 to 540 seconds
   (form preparation, resume PDFs, "Sync now"). A Lambda Function URL allows 15 minutes and can stream.
2. **No RDS Proxy at the start.** At most a few dozen Lambda instances run at once, each holding one or two
   connections. The proxy would add cost and a network hop for no gain. It is one line in CDK to add later.

**Size of the work:** about 3 to 4 focused weeks, or 5 to 7 weeks of evenings. Most of it is not AWS setup; it is
moving about 300 server-side and 80 client-side database calls behind a small data layer.

---

## 2. What exists today (measured)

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
    FU[api Lambda<br/>Function URL]
    EV[AppSync Events<br/>WebSocket]
    subgraph VPC["VPC private subnets"]
      DB[(RDS PostgreSQL)]
      SY[sync Lambda]
      HK[housekeeping / sweep / nightly Lambdas]
      SC[scorer Lambda]
      RW[resume-warm Lambda]
      PDF[pdf Lambda<br/>container with Tectonic]
    end
    Q1[[SQS score-jobs]]
    Q2[[SQS resume-warm]]
    SCH[EventBridge Scheduler]
    S3[(S3 files)]
    SM[Secrets Manager]
    CW[CloudWatch logs, metrics, alarms]
    NAT[NAT gateway]
  end

  OUT[Job boards, OpenAI, Anthropic]

  W -- sign in --> CG
  X -- sign in --> CG
  W -- HTTPS + token --> FU
  X -- HTTPS + token --> FU
  M -- HTTPS + token --> FU
  W <-- changed events --> EV
  FU --> DB
  FU --> Q1 & Q2
  FU --> PDF
  FU -- publish --> EV
  SCH --> SY & HK
  SY --> DB
  SY --> Q1
  Q1 --> SC --> DB
  Q2 --> RW --> DB
  SC -- publish --> EV
  FU & PDF & RW --> S3
  SY & SC & FU --> NAT --> OUT
```

### 3.1 Compute: eight Lambda functions

All Node.js 22 on arm64, bundled with esbuild (except `pdf`).

| Lambda | Replaces | Trigger | Memory / timeout | Notes |
|---|---|---|---|---|
| `api` | 21 callable + 9 HTTP functions | Function URL | 1 GB / 15 min | Router; 2 instances kept warm (provisioned concurrency) in place of today's `HOT` |
| `sync` | `syncRecentJobsHourly` | every 1 minute | 1 GB / 90 s | Reserved concurrency 1 plus a database lock, so runs never overlap |
| `housekeeping` | `syncHousekeeping` | every 2 minutes | 1 GB / 5 min | Rescore backlog, stage clock, expiry |
| `sweep` | `sweepApplications` | every 5 minutes | 512 MB / 9 min | |
| `nightly` | `dailyAggregationReconciliation` | daily 03:00 Pacific | 512 MB / 9 min | Shrinks to expiry and health checks; there are no summaries to repair |
| `scorer` | `scoreQueuedJobs` | SQS `score-jobs` | 1 GB / 9 min | Batch of 10; concurrency capped to the AI rate limit; dead-letter queue |
| `resume-warm` | `warmTailoredResume` | SQS `resume-warm` | 1 GB / 5 min | |
| `pdf` | Tectonic inside `compileResumePdf`, `generateTailoredResume`, `tailoredResumeFile` | invoked by `api` and `resume-warm` | 2 GB / 2 min | Container image with the Tectonic binary and its cache baked in; no download at run time |

`onApplicationWritten` and `onFeedWritten` have no replacement: they only maintain `applicationIndex` and
`feedList`, which SQL queries replace.

**Why one `api` Lambda and not thirty:** one cold start to keep warm, one URL for the extension, one bundle to
deploy, shared database connection. Handlers stay separate files; only the entry point is shared.

**Why a Function URL:** API Gateway HTTP APIs stop every request at 30 seconds. Function URLs run for the Lambda's
full 15 minutes and can stream (the assistant chat benefits). CloudFront goes in front to give a stable address
(`api.jobwatch.akashramasani.com`) and a place for a firewall **if** the Phase 0 test shows a 120-second call
passing through it; CloudFront's origin timeout is configurable but limited (to verify). If it does not pass, the
clients call the Function URL directly, which is stable for the life of the function.

### 3.2 Database: RDS for PostgreSQL

- **Engine:** PostgreSQL, the current default major version at build time (17 or newer).
- **Instance:** `db.t4g.medium` (2 vCPU, 4 GB), single-AZ, 50 GB gp3. Move to `db.m7g.large` if CPU credits ever
  run low; it is a restart, not a migration.
- **Safety:** automated backups with 14 days of point-in-time recovery, deletion protection, encryption at rest,
  TLS required.
- **Extensions:** `pg_stat_statements` (which query costs what: the answer Firestore could not give), `pg_trgm`
  (fuzzy title and company search).
- **Connections:** each Lambda instance opens one small pool (max 2) at start and reuses it. No RDS Proxy until
  concurrent instances times pool size passes about half of `max_connections`.
- **Not Aurora:** no benefit at 2 GB; slower to provision and more expensive. Not DynamoDB: every new filter would
  need a new index or a precomputed copy, which is today's problem again.

### 3.3 Network

- One VPC, two availability zones. The database and all Lambdas that touch it sit in private subnets.
- **One NAT gateway** for outbound calls to job boards and the AI providers. A free S3 gateway endpoint keeps file
  traffic off the NAT.
- The NAT gives every outbound request **one fixed IP address**. Some boards may treat an AWS address differently
  from Google's. Phase 0 tests one feed of each board type (about 30) from that address. Fallback: the fetch half of
  the sync runs in a Lambda outside the VPC (changing public addresses) and hands results to a writer inside it.

### 3.4 Sign-in: Cognito

- One user pool. Sign-in with email and password; phone number with an SMS code; two-step sign-in by SMS or an
  authenticator app. Passkeys can be switched on later.
- **User ids do not change.** The app keeps today's Firebase ids (`7Tojjo8l…`) as its user id everywhere. Cognito
  stores it as a fixed attribute, and a pre-token trigger puts it in every token as the `uid` claim. `ADMIN_UID`
  stays as it is.
- **Moving the 3 accounts:** created in Cognito with verified email and phone. Firebase password hashes cannot be
  imported, so a migration trigger checks the password against Firebase the first time each person signs in and
  then stores it in Cognito. "Forgot password" is the fallback.
- **SMS:** US text messages need a registered sender (toll-free or 10DLC). Approval takes days to weeks (to
  verify), so the request goes in during Phase 0.
- **Sessions:** the one-desktop-one-phone rule moves to a `sessions` table and the API. A new sign-in revokes the
  older device's refresh token and sends a "signed out" event to it, as the listener does today.
- **Extension:** signs in with Cognito's standard browser flow (authorization code with PKCE through
  `chrome.identity`), once, and then refreshes its own token. This removes the pairing-code functions, the
  `extensionAuthCodes` collection and the custom-token step. If the one-time sign-in in the extension is not
  wanted, the alternative is a Cognito custom-auth flow that accepts today's pairing code; it needs three small
  trigger Lambdas.
- Firebase's reCAPTCHA for phone sign-in is no longer needed.

### 3.5 Live updates: AppSync Events

- A managed WebSocket service with channels. Browsers subscribe with their Cognito token.
- Channels: `/user/{uid}/applications`, `/user/{uid}/queue`, `/user/{uid}/session`, `/user/{uid}/profile`,
  `/user/{uid}/scores`, `/shared/jobs`, `/shared/sync`.
- A subscribe handler checks that `{uid}` in the channel is the caller's own.
- **Messages carry no data, only "this changed"** (`{ kind, id, at }`). The page then refetches through the API.
  Authorization stays in one place, and a lost message is healed by the next refetch (on focus, on reconnect, and
  on a slow timer).
- The server publishes after the database commit, from `api`, `sync` and `scorer`.
- The extension keeps polling, as it does today, but one endpoint (`/ext/state`) replaces its separate Firestore
  reads.

### 3.6 Files: S3

- One private bucket: `resumes/{uid}/…`, `avatars/{uid}.svg`, `application-records/{uid}/{date}/…json.gz`,
  `tailored-pdfs/{uid}/…`, `traces/{uid}/…`.
- Downloads use short-lived signed links. Uploads use signed upload links, then a small API call with the file's
  key (resume parsing no longer receives the file through the function).
- Avatars are served by CloudFront from the bucket (they are public today).
- Lifecycle rules: traces deleted after 30 days; old application records moved to a cheaper storage class.
- `tailoredResumePdfs` documents (PDF bytes inside Firestore) become files in S3 with a row pointing to them.

### 3.7 Everything else

- **Secrets Manager:** OpenAI key, Anthropic key, VAPID keys, the database password (managed and rotated by RDS).
- **Web push:** the `web-push` library in `api`, with a `push_subscriptions` table. Replaces
  `admin.messaging().sendEachForMulticast`.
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
| `scoreQueue`, `resumeWarm` | SQS queues | Not tables |
| `extensionAuthCodes` | removed | With the extension's own sign-in |
| `aggregations/*`, `applicationIndex`, feed cache shards, `queueParity` | **removed** | Replaced by queries |
| `aggregations/mapClusters`, `companyStats`, `syncState/stageClock` | `computed (key, user_id, data, updated_at)` | One row each, written by `housekeeping` |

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

Jobs are deleted by `delete from jobs where expire_at < now()` in `housekeeping`. At 10,000 rows a day no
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
| Server-only writes to application records | Only `api` has the S3 permission |

---

## 5. API

- **Same names, same payloads.** Every callable keeps its name and its request and response shape at
  `POST /fn/{name}` with `{ data }` in and `{ result }` out, the same envelope Firebase callables use. The site and
  the extension change the base address and where the token comes from, not the calls. This is the main thing
  that keeps the switch low-risk.
- **New read routes** replace direct database reads: `/me`, `/settings/{name}`, `/jobs`, `/jobs/{id}`,
  `/applications`, `/applications/{id}`, `/applications/counts`, `/queue`, `/feeds`, `/sync/runs`, `/sessions`,
  `/chat`, `/admin/users`, `/public/map`, and `/ext/state` for the extension.
- **Tokens:** Cognito access tokens, verified in the Lambda with the pool's public keys (cached). The handler gets
  `ctx = { uid, isAdmin, store, files, queue, events, log }`.
- **Long work:** `runSyncNow` and `rescoreJobs` enqueue and return at once; progress arrives on `/shared/sync`.
  The `prepare*` calls stay as one request (they usually take 2 to 5 seconds and may take over a minute when the AI
  writes text).
- **Caching:** list routes send an `ETag`; the public map is cached at the edge.
- **Version gate:** every response carries `minExtensionVersion`; an older extension stops and asks to be reloaded.

---

## 6. Changes in this repo

The directory names stay. Renaming `functions/` would touch the tests, the nightly audit and every script for no
gain.

```
job-watch/
  infra/                       NEW  AWS CDK app
    bin/jobwatch.ts
    lib/network-stack.ts            VPC, NAT, S3 endpoint
    lib/data-stack.ts               RDS, S3 bucket, secrets
    lib/auth-stack.ts               Cognito pool, clients, triggers
    lib/api-stack.ts                api Lambda, Function URL, CloudFront
    lib/workers-stack.ts            schedules, queues, worker Lambdas, pdf image
    lib/realtime-stack.ts           AppSync Events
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
    aws/                       NEW  Lambda entry points: api.mjs (router), sync.mjs, scorer.mjs, …
    authz.cjs                  NEW  the access rules of section 4.5
    lib/                            unchanged logic (answer engine, boards, scoring, fit, resume)
    index.js                        becomes thin Firebase wrappers around handlers/ (deleted after the switch)
    Dockerfile.pdf             NEW  Node + Tectonic + warmed cache
    test/                           existing tests, plus store contract tests run against both implementations
  src/
    lib/api.ts                 NEW  typed client: base address, token, errors, retries
    lib/auth/                  NEW  sign-in, sign-up, phone codes, two-step, sessions (Cognito)
    lib/realtime.ts            NEW  AppSync Events client
    data/                      NEW  hooks the pages use: useJobs, useApplications, useQueue, usePreferences, …
    firebase.ts, firestore.ts, firebaseStorage.ts, firebaseMessaging.ts, lib/liveStore.ts,
    contexts/DataCacheContext.tsx      deleted after the switch
  extension/
    lib/backend.js             NEW  token, call(name, data), state(): the only file that knows the backend
    background.js                   its 19 Firestore calls and 17 function calls go through backend.js
  scripts/
    migrate/                   NEW  export, load, verify, delta, and the reverse copy for rollback
    lib/                            scripts use functions/store instead of firebase-admin
    usage-report.mjs                reads CloudWatch and pg_stat_statements instead of Google Cloud Monitoring
    nightly-audit/PROMPT.md         deploy and log commands updated
  mcp-server/                       uses functions/store (no code change beyond the import)
  .github/workflows/deploy.yml NEW  test, cdk diff, migrate, cdk deploy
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

- **Accounts:** one AWS account to start, with two stages in it, `dev` and `prod`, as separate CDK stacks with
  separate databases. `dev` uses the smallest instance and can be stopped when idle.
- **People:** IAM Identity Center for sign-in; no IAM users, no access keys on the laptop (`aws sso login`).
- **Deploys:** GitHub Actions assumes a deploy role through OIDC. On every push to `main`: run the tests (unit
  tests plus the store contract tests against PostgreSQL in a container), `cdk diff`, apply database migrations,
  `cdk deploy`. The nightly audit stops running `firebase deploy`; it pushes, and the pipeline deploys.
- **Migrations:** plain `.sql` files, applied in order by a small runner before new code goes out. Each change is
  made in two steps when needed (add, then remove later), so the old code keeps working during a deploy.
- **Lambda releases:** `api` is published as a version behind an alias; a deploy shifts the alias, and rolling back
  is pointing it at the previous version.

---

## 8. Watching it

- **Logs:** JSON lines to CloudWatch, 30-day retention, one line per request with route, user, duration, database
  time and query count.
- **Metrics:** applications submitted, sync duration, boards read, boards refused (429), AI calls and tokens,
  queue depth, database time per route.
- **Database:** Performance Insights and `pg_stat_statements` show the slowest and most frequent queries.
- **Alarms** (email and push): no successful sync for 10 minutes; any message in a dead-letter queue; API errors
  above 2% for 5 minutes; database CPU above 80% or storage below 20%; Lambda throttles.
- **Money:** an AWS Budget with alerts at 50%, 80% and 100% of the monthly figure, and a cost-anomaly monitor.
- **Nightly audit:** `usage-report.mjs` reports queries and time by route instead of unexplained read counts.

---

## 9. The order of work

Each phase ends with something that runs in production or can be checked.

### Phase 0: accounts, decisions, and five tests (2 to 3 days)

- AWS account, Identity Center, budget alerts, CDK bootstrap in `us-west-2`, certificate, GitHub OIDC role.
- Request the SMS sender registration (long lead time).
- **Five tests, each small and throwaway:**
  1. A Function URL call that runs 120 seconds, direct and through CloudFront.
  2. One feed of each board type (about 30) fetched from the NAT address.
  3. Tectonic compiling the resume template inside a Lambda container, and its cold-start time.
  4. The extension signing in to Cognito with PKCE and refreshing its token from the service worker.
  5. AppSync Events: subscribe with a Cognito token, refuse another person's channel, publish from a Lambda.
- **Done when:** all five pass or have a chosen fallback, and the open decisions in section 13 are made.

### Phase 1: reshape the code, still on Firebase (5 to 8 days)

- Split `index.js` into `handlers/`; add `store/` with the Firestore implementation; add `authz.cjs`.
- Add `src/data/` hooks over Firebase; move pages onto them. Add `extension/lib/backend.js`.
- Deployed to production in small steps, as usual.
- **Done when:** no file outside `functions/store/firestore/`, `src/data/`, `src/lib/auth/` and
  `extension/lib/backend.js` imports or calls Firebase; all tests pass; the nightly replay
  (`scripts/replay-history.mjs`) shows no changed answers; a day of auto-apply runs clean.

### Phase 2: the database (4 to 6 days)

- Schema and migrations. The PostgreSQL store. **Contract tests:** one suite of store tests, run against both
  implementations, so they are held to the same behavior (transactions, counters, upserts, ordering).
- `scripts/migrate/`: export from Firestore, load, verify. First full rehearsal into `dev`.
- **Verification checks,** all automatic:
  - row counts per table equal document counts;
  - a hash of every application, saved answer, profile and setting equals its source;
  - the auto-apply queue built from PostgreSQL equals the one built from Firestore (the same idea as today's
    `queueWithParity`);
  - application counts by status and by day are equal; the stage clock is equal;
  - `replay-history.mjs` against the PostgreSQL store: every audit check 0, no answer different.
- **Done when:** a rehearsal copy passes every check twice in a row.

### Phase 3: the AWS runtime (4 to 6 days)

- CDK stacks. The `api` router and worker entry points. Queues, schedules (created **disabled** in `prod`).
  The `pdf` image. Secrets. Logs, metrics, alarms. The deploy pipeline.
- **Done when:** in `dev`, on copied data, every route answers; a prepare-only call succeeds for Greenhouse, Ashby,
  Workday and Oracle; a resume PDF compiles; a sync run writes jobs.

### Phase 4: sign-in (3 to 4 days)

- Cognito pool, clients, triggers. `src/lib/auth/` on Cognito behind the same functions the pages already call.
  Sessions. Extension sign-in. Import of the 3 accounts into `dev`, then `prod`.
- **Done when:** in `dev`: sign up with an invite, sign in by email and by phone code, two-step sign-in, the
  second-device sign-out, password reset, account deletion, and the extension staying signed in for 24 hours.

### Phase 5: live updates and the site (3 to 5 days)

- Events published from `api`, `sync`, `scorer`. Hooks switched to the API and TanStack Query behind a build flag
  (`NEXT_PUBLIC_BACKEND=firebase|aws`). A Vercel preview deployment points at `dev`.
- **Done when:** every page works on the preview against `dev`; the Applications page updates within 2 seconds of
  an extension event; the Firebase SDK is absent from the `aws` bundle.

### Phase 6: shadow run and second rehearsal (3 to 5 calendar days, little work)

- The AWS sync runs in `prod` against the real boards for a **rotating 15% of feeds** (so boards do not see double
  traffic), writing to the production PostgreSQL. Each night: compare the jobs it found with Firebase's for the same
  feeds, and compare timings.
- A second full rehearsal of the copy, timed, including the delta step.
- **Done when:** three nights in a row the sampled feeds match within the noise of timing, no board refuses the AWS
  address, and the rehearsal's full copy plus checks takes under 30 minutes.

### Phase 7: the switch (one night) and a week of watching

See section 10.

### Phase 8: clean up (2 days)

- Delete `functions/store/firestore/`, `index.js`'s Firebase wrappers, the summary code (`appIndex.cjs`, most of
  `aggregations.cjs`, `feedCache.cjs` shards, `queueWithParity`, the reconciliation job), the Firebase packages,
  `firebase.json` and the rules files.
- Update the README, the nightly audit prompt, `usage-report.mjs`, `worker/`, and the MCP server's setup notes.
- Export a final Firestore backup to S3. After 30 days, delete the Firebase project.
- **Optional:** move the site from Vercel to AWS (section 13, decision 1).

---

## 10. The night of the switch

**Before the night:** Phase 6 is green; the Firebase project is untouched; the previous `api` version is known;
the extension build that can talk to both backends is installed.

| Step | Action | Check |
|---|---|---|
| 1 | Stop auto-apply (extension `stop`); wait for the current application to end | No application `in_progress` |
| 2 | Turn off the 4 Firebase schedules; put the site in read-only mode (banner) | No writes for 2 minutes |
| 3 | Run the delta copy (everything changed since the rehearsal) | Verification checks of Phase 2 all pass |
| 4 | Copy new files to S3 | File counts equal |
| 5 | Set Vercel's backend flag to `aws`; redeploy | Site loads; sign in on desktop and phone |
| 6 | Switch the extension's backend (remote setting) and reload it | Extension shows signed in; `/ext/state` answers |
| 7 | Enable the AWS schedules | A sync run completes; new jobs appear on the Jobs page |
| 8 | One prepare-only call per board; then one real application, watched from open to submit | Recorded as submitted; appears live on the Applications page |
| 9 | Start auto-apply | First three applications go through |

Expected freeze: under one hour. Jobs and scores do not need to be complete at step 3: they refill from the boards
within a day, and the shadow run has already filled most of them.

**Going back** (any time in the first 7 days):

1. Stop auto-apply; disable the AWS schedules.
2. Run `scripts/migrate/reverse-applications.mjs`: copies applications, saved answers, profile and settings changed
   on AWS back into Firestore. These are the only records a person would miss; jobs and scores regenerate.
3. Set the backend flag back to `firebase`, switch the extension back, turn the Firebase schedules on.

Firebase stays intact and paid for until day 30. Password changes made on AWS during those days would not carry
back; with 3 accounts that is handled by a reset.

---

## 11. Risks

| Risk | How likely | What limits it |
|---|---|---|
| A board blocks or throttles the AWS address | Medium | Phase 0 test 2; shadow run; fallback of fetching outside the VPC |
| SMS sender approval is late | Medium | Requested in Phase 0; email-and-password and authenticator codes work without it |
| A Firestore behavior is missed (merge writes, counters, transaction retries, server timestamps, TTL) | Medium | Store contract tests against both implementations; queue and count parity checks |
| The site feels slower on writes without Firestore's instant local echo | Medium | Optimistic updates on all 29 write paths |
| An old extension talks to the wrong backend | Low | One backend file, remote switch, `minExtensionVersion` |
| A long call is cut off | Low | Function URL; Phase 0 test 1; `runSyncNow` and `rescoreJobs` made asynchronous |
| Cold starts slow the extension | Low | Two warm `api` instances; esbuild bundles; arm64 |
| A legal-status answer changes | Low, but the cost is high | Answers still come only from the Profile; the replay must show zero differences before the switch |
| Costs surprise (NAT traffic, logs) | Low | Budget alerts, anomaly monitor, 30-day log retention |
| The nightly audit or a script breaks mid-move | Medium | Updated in Phase 3 and Phase 8; the audit prompt says which backend is live |

---

## 12. Monthly cost (estimate, list prices from memory, to verify in the AWS calculator)

| Item | About |
|---|---|
| RDS `db.t4g.medium`, 50 GB gp3, backups | $55 |
| NAT gateway and traffic | $35 to $45 |
| Lambda (sync every minute, API, workers, 2 warm instances) | $45 to $65 |
| S3, CloudFront, SQS, Scheduler, AppSync Events, Secrets Manager | $10 to $15 |
| CloudWatch logs and metrics | $5 to $15 |
| Cognito (3 users), SMS, toll-free number | under $5 |
| `dev` stage (small database, stopped when idle) | $10 to $20 |
| **Total** | **about $165 to $220** |

The Firebase bill was not available when this was written, so this is not a comparison. The move is for speed and
simpler code; it should not be expected to cost less.

---

## 13. Decisions needed from the owner

1. **Website hosting.** Recommended: stay on Vercel through the switch, with its region set to Portland. Moving the
   site to AWS afterwards (Amplify Hosting, or CloudFront with Lambda) is possible and adds about a week; it does
   not make the pages faster.
2. **Phone sign-in by text message.** Recommended: keep it, since it is used today. It needs the sender
   registration. The alternative is passkeys and authenticator codes, with no SMS at all.
3. **Extension sign-in.** Recommended: the standard browser sign-in inside the extension, once. The alternative
   keeps today's pairing code at the price of three extra trigger functions.
4. **Database size.** Recommended: `db.t4g.medium`, single-AZ. Multi-AZ doubles the database cost and protects
   against an outage of one data center; backups already protect the data.
5. **How to switch.** Recommended: one night with the site frozen for under an hour, after two rehearsals. The
   alternative, writing to both databases for a week, is safer on paper and adds about a week of work and a slower
   write path meanwhile.
6. **An AWS account.** The AWS CLI on this Mac has no account configured. Phase 0 starts with creating or choosing
   the account.

---

## 14. What this move will not fix

- CAPTCHAs, bot checks and rate limits on company sites. They depend on the site, not on where JobWatch runs.
- Oracle's email PIN step. Reading the PIN on the server is a separate change (it could be done on either
  platform).
- Wrong answers. The answer rules move unchanged; the nightly audit keeps doing that work.
