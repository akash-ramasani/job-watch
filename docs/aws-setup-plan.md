# JobWatch on AWS: the setup plan

Written 2026-12-27. Status: **built on 2026-12-27** at the small sizes; section 3 has each check's result and section 4 what is still open.

This is the first piece of work of `docs/aws-migration-plan.md`: everything JobWatch needs in the AWS account,
built and proven before any application code moves. It ends with an empty but complete home: a server that
deploys, a database that restores, files, secrets, alarms, and a web address with a certificate.

**Settled by the owner on 2026-12-27:** the account is 413790913288 (CLI profile `nimesh`); one server, not
Fargate; the extension keeps today's pairing code; speed work comes after the move; no monthly limit, speed
first. **Sign-in:** AWS only, no text messages for now (they can be added later without rebuilding the pool).

**Checked in the account on 2026-12-27:**

| Fact | Value |
|---|---|
| Resources in the account | none; $0 for three months |
| Region and zones | `us-west-2`, zones a to d; every size below is offered in all four |
| PostgreSQL offered | 18 (default 18.3, newest 18.7) |
| On-demand vCPU limit | 5. The 4-core server fits; a second one beside it does not, so a raise to 16 is requested (free) |
| CDK | not bootstrapped; installed by `npx` |
| Web address | `jobwatch.akashramasani.com` points at Vercel; the domain's DNS is at `dns-parking.com` (Hostinger), not in AWS |
| Repo | `akash-ramasani/job-watch` on GitHub |
| List prices | read from the AWS price API (section 5) |

---

## 1. What gets created

Everything is defined in `infra/` (AWS CDK, TypeScript; sizes and names in `infra/lib/config.ts`), named `jobwatch-…` and tagged `project=jobwatch`. Nothing
is made by hand in the console, so the whole setup can be read, reviewed and rebuilt. The account's default VPC is
left alone.

### 1.1 Account safety (before anything else)

- **Root user:** MFA on, no access keys. The owner does this in the console.
- **Budget:** an alarm at $220 a month (a tripwire, not a limit), with a forecast alert.
- **CloudTrail:** one trail of management events to a private bucket, kept 90 days. It records who changed what.
- **Limits:** request 16 on-demand vCPUs.

### 1.2 Network (`network` stack)

| Thing | Value |
|---|---|
| VPC | `10.20.0.0/16`, zones `us-west-2a` and `us-west-2b` |
| Public subnets | `10.20.0.0/24`, `10.20.1.0/24` (the server) |
| Private subnets | `10.20.2.0/24`, `10.20.3.0/24`, no route to the internet (the database) |
| S3 gateway endpoint | file traffic stays inside AWS; free |
| Server's firewall | in: 443, and 80 for the certificate check and the redirect to HTTPS. Nothing else; no SSH |
| Database's firewall | in: 5432 from the server only |

No NAT gateway, no load balancer.

### 1.3 Database (`data` stack)

| Thing | Value |
|---|---|
| Engine | RDS for PostgreSQL 18 |
| Size | `db.t4g.medium` (2 vCPU, 4 GB) at the switch; `db.t4g.micro` while building |
| Storage | 20 GB gp3, encrypted, autoscaling off, alarm at 70% full |
| Placement | single-AZ, `us-west-2a`, the same zone as the server |
| Backups | automatic, 14 days of point-in-time recovery; a weekly `pg_dump` to S3 as a second copy |
| Protection | deletion protection on; TLS required (`rds.force_ssl`) |
| Settings | `pg_stat_statements` on; queries over 500 ms logged; `pg_trgm` created by the first migration |
| Passwords | both made by AWS and kept in Secrets Manager, readable by the server's role only. The admin is used by migrations alone; the app signs in as `jobwatch_app`, which owns the tables and nothing more |
| Updates | minor versions, Sundays 03:00 Pacific |

Database name `jobwatch`. The schema is section 4 of the migration plan and arrives with Phase 2; the setup makes
an empty database with one `setup_check` table.

### 1.4 Files (`data` stack)

- **`jobwatch-files-…`**: private, encrypted, versioned (an overwritten application record can be brought back).
  Rules: `traces/` deleted after 30 days; old versions after 30 days. (Application records are a few kilobytes
  each, below the size where a cheaper storage class pays.) Browser uploads and downloads use short-lived signed links from the site's address only.
- **`jobwatch-backups-…`**: the weekly database dumps (kept 8 weeks) and, at the end, the final Firestore export.
- **Image registry (ECR) `jobwatch`**: scanned on push; the newest 15 images kept.

### 1.5 Secrets (Parameter Store, encrypted, under `/jobwatch/prod/`)

`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, the web-push keys, and a new signing key for the extension's tokens. The
values are copied from Firebase's secrets by a script that pipes them straight across: they are never printed,
pasted into a chat, or written to a file.

### 1.6 Server (`box` stack)

| Thing | Value |
|---|---|
| Size | `c7g.xlarge` (4 vCPU, 8 GB, arm64) at the switch; `t4g.small` while building |
| System | Amazon Linux 2023, 30 GB gp3 encrypted, instance metadata v2 only, termination protection |
| Address | one Elastic IP |
| Software | Docker with Compose, started by systemd; the CloudWatch agent for memory and disk |
| Containers | `caddy` (certificate, HTTPS, switch-over on deploy), `api`, `worker`; all restart by themselves |
| Shell | SSM Session Manager only |
| May do (its role) | pull the `jobwatch` image; read and write the two buckets; read `/jobwatch/prod/*` and the database secret; write logs and metrics. Nothing else |
| Patching | security updates, Sundays 03:00 Pacific, with a reboot when needed |
| If hardware fails | EC2 automatic recovery: same disk, same address |

Until the application moves, `api` and `worker` are the skeleton in `server/` (its own package, so the Cloud
Functions package is untouched while both backends run): health, an echo WebSocket, the task table, the
heartbeat, the weekly dump, and `server/check.mjs`, the deep checks of section 3. It is built by the same
`Dockerfile` the real one will use (Node.js 22, Tectonic with its cache, `pg_dump` 18). The server's own files
(`infra/box/`: `compose.yml`, `Caddyfile`, `deploy.sh`) travel inside the image.

### 1.7 Web address

- `api.jobwatch.akashramasani.com` → the Elastic IP: **one A record, added by the owner at Hostinger.**
- The certificate comes from Let's Encrypt through Caddy and renews by itself.

### 1.8 Sign-in (`auth` stack)

- Cognito user pool `jobwatch-prod`: email and password, authenticator-app codes for two-step sign-in, deletion
  protection, one public client for the website. **No text messages** (the owner, 2026-12-27: sign-in is on AWS
  only, and the phone is left out for now, to be added later).
- What a pool fixes for good is chosen so that nothing has to be rebuilt: the user name is the person's JobWatch
  id (today's Firebase id), so ids never change; a verified email signs in as an alias of it; a phone number is
  allowed as a second alias and stays unused until a text-message sender is registered.
- The extension does not use Cognito: the site asks `api` for a one-time pairing code, as today, and `api` gives
  the extension its own tokens (signed with the key of 1.5, refresh tokens stored hashed in `sessions`).

### 1.9 Watching (`observability` stack)

- **Logs:** `/jobwatch/prod/api`, `/worker`, `/caddy`, kept 14 days.
- **Alarms**, sent by email (the owner confirms one subscription email): health check failing; server CPU over 80%
  for 10 minutes, memory over 85%, disk over 80%; status check failed; database CPU over 80%, storage over 70%,
  surplus CPU credits; the worker's heartbeat missing for 2 minutes.
- **Dashboard:** the same numbers on one page.

### 1.10 Deploys (`ci` stack)

- GitHub is trusted through OIDC: no AWS keys are stored in GitHub.
- Role `jobwatch-deploy`, usable only by `akash-ramasani/job-watch` on `main`: push an image, and run the one
  deploy command on the server. It cannot change infrastructure.
- `.github/workflows/deploy.yml`: tests → build the arm64 image → push → the server starts the new `api` beside the
  old one, checks its health, switches Caddy, stops the old one; then `worker`.
- Infrastructure changes (`cdk deploy`) are run from the laptop with the `nimesh` profile, after reading the diff.
- CDK creates the IAM roles above through CloudFormation. No IAM change is made by hand.

---

## 2. Order of work (about 4 working days)

| Day | Work | Ends with |
|---|---|---|
| 1 | Account safety; `infra/` app; CDK bootstrap; network; database; buckets; registry | An empty database reachable only from inside the VPC |
| 2 | Server; Docker; Caddy; the check image; logs; the DNS record; secrets copied | `https://api.jobwatch.akashramasani.com/health` answers with a valid certificate |
| 3 | Alarms, dashboard, budget; GitHub role and workflow; patching | A push to `main` deploys by itself |
| 4 | The checks of section 3; the three Phase 0 tests that need the server | A written result for every check |

---

## 3. Done when (results of 2026-12-27 in section 3.1)

1. **Outside view:** only ports 80 and 443 answer on the server's address; the database cannot be reached from the
   internet; the certificate is valid.
2. **Health:** `/health` reports the database (a read and a write), both buckets (put, get, delete), the parameters
   (readable, values not shown), and a WebSocket echo.
3. **Tasks:** `api` puts a row in the task table and `worker` picks it up through `NOTIFY` in under 100 ms; the
   worker's heartbeat is on the dashboard.
4. **Deploy:** a push replaces both containers while a loop of requests runs; no request fails.
5. **Recovery:** a killed container comes back; a rebooted server comes back with everything running, untouched.
6. **Restore:** the database is restored to a point in time as a second instance, checked, and deleted. The weekly
   dump restores on the laptop.
7. **Alarms:** stopping `worker` sends the email within 3 minutes; the budget alert is seen in a test.
8. **Rebuild:** `cdk diff` shows no difference between the repo and the account.
9. **Phase 0 tests on this server:** one feed of each board type read from its address; Tectonic's compile time
   (on a `c7g.xlarge` for an hour); the extension's WebSocket held for 24 hours.

### 3.1 Results, 2026-12-27 (server `35.83.17.90`, `i-09d8bd27720a7e4ae`; small sizes)

| # | Check | Result |
|---|---|---|
| 1 | Outside view | Ports 80 and 443 answer; 22, 5432, 8080 and 2375 do not. The database's name resolves to a private address and cannot be reached. Certificate from Let's Encrypt since the DNS record was added (valid to 2027-03-28, renews by itself); `http://` redirects to `https://`; `wss://…/live` answers from the laptop in 80 ms |
| 2 | Health | `server/check.mjs`: PostgreSQL 18.3 over TLS 1.3 as `jobwatch_app`, which owns the tables; both buckets put, get, delete; 5 parameters readable; WebSocket echo in 8 ms. A database round trip from `api` is 1.3 to 2.1 ms |
| 3 | Tasks | Insert in `api` → done by `worker` → heard back: median 7 ms, longest 11 ms, 10 runs. Heartbeat on the dashboard |
| 4 | Deploy | A push built, pushed and swapped the image; 820 requests were sent across the swap and none failed |
| 5 | Recovery | `api` and `worker` killed as a crash would: answering again after 5.1 s. Server rebooted: down about 17 s, everything back by itself |
| 6 | Restore | Point-in-time restore to a second instance: tables and rows present as of the restorable time. The weekly dump (made by the worker by itself) restored into a scratch database in 0.25 s with the same four tables (`server/restore-check.mjs`) |
| 7 | Alarms | Stopping `worker` raised its alarm after 136 s. (The first version raised nothing in 5 minutes: CloudWatch is slow to treat silence as a breach, so a silent minute now counts as 0.) The owner's address was subscribed on 2026-12-27 (it must click the confirmation link). **The budget alert has not been seen firing** |
| 8 | Rebuild | `cdk diff --all`: no differences in any of the six stacks |
| 9 | Phase 0 tests | Tectonic compiles the warm-up document offline in 1.1 s on the small server (2 cores). **Not done yet:** the same on a `c7g.xlarge`, one feed of each board type from this address, the extension's socket for 24 hours (needs the certificate) |

Sign-in pool: settings as designed; a throwaway account was made, found by its email alias, and removed.
**Found:** this pool compares names without regard to case and stores them in lower case, so a token carries the
person's id in lower case. `api` maps it back to the stored id (Phase 4); ids themselves do not change.

---

## 4. What the owner does

1. Turn on MFA for the account's root user.
2. Add one DNS record at Hostinger: type `A`, name `api.jobwatch`, value `35.83.17.90`. The certificate arrives by
   itself within a few minutes (`docker restart jobwatch-caddy` on the server asks again at once).
3. Say which address the alarms go to, and click the confirmation link it receives.

Everything else is built from the repo.

---

## 5. Cost (AWS price API, `us-west-2`, 2026-12-27)

| Item | While building | From the switch |
|---|---|---|
| Server | `t4g.small` $12 | `c7g.xlarge` $106 |
| Server disk (30 GB) and address | $6 | $6 |
| Database | `db.t4g.micro` $12 | `db.t4g.medium` $47 |
| Database storage (20 GB) | $2 | $2 |
| Buckets, registry, logs, alarms, secrets, trail | about $5 | $6 to $12 |
| Cognito, text messages | $0 | under $5 |
| **A month** | **about $37** | **about $175 to $180** |

The application code takes about three weeks to move, so the setup is built at the small sizes and raised before
the shadow run. Each size is one line in `infra/`; the change takes a few minutes. The Tectonic test borrows a
`c7g.xlarge` for an hour (about 15 cents).

---

## 6. What this setup does not include

The schema and the data copy (Phase 2), the application's own `api` and `worker` (Phase 3), sign-in in the site
(Phase 4), live updates (Phase 5), and the speed work (Phase 9). Their order is in `docs/aws-migration-plan.md`.
