// worker: the loops and the task table's consumer (docs/aws-migration-plan.md, 3.2).
//
// Today it is the setup's skeleton: it holds the "one worker" lock, takes tasks the moment they are committed,
// reports a heartbeat and the oldest waiting task every minute, and makes the weekly database dump. The board
// poller, the scorer and the sweeps arrive with Phase 3 as more task kinds and loops in this same process.
import { log, readConfig } from "./lib/config.mjs";
import { listen, makePool } from "./lib/db.mjs";
import { loadFunctions, runTrigger, startSchedules } from "./lib/functions-host.mjs";
import { putMetrics } from "./lib/metrics.mjs";
import { claim, done, failed, oldestWaitingSeconds } from "./lib/tasks.mjs";
import { expireDocuments } from "./lib/ttl.mjs";
import { dumpIsDue, runDump } from "./dump.mjs";

const cfg = readConfig();
const POOL = cfg.workerTasks; // tasks in hand at once (4). More work waits in the table.
// 20 connections (it was 12, one of them the lock's): the board read, the scorer for several accounts and the
// upkeep share them. An open transaction that sits idle for two minutes is ended by the database.
const db = await makePool(cfg, { name: "jobwatch-worker", max: cfg.workerPool, idleInTxMs: 120000 });
let stopping = false;

// ── One worker at a time ─────────────────────────────────────────────────────
// A session lock, held on a connection of its own for as long as this process lives. During a deploy the new
// worker waits here until the old one has let go, so no loop ever runs twice.
const lockClient = await db.connect();
for (;;) {
  const r = await lockClient.query("select pg_try_advisory_lock(hashtext('jobwatch-worker')) as mine");
  if (r.rows[0].mine) break;
  log("worker.waiting-for-lock", {});
  await new Promise((r) => setTimeout(r, 1000));
}

// ── Task kinds ───────────────────────────────────────────────────────────────
const handlers = {
  // The setup's own task: proves the path from an insert in api to work done here (server/check.mjs times it).
  async setup_check(task) {
    return { doneAt: Date.now(), waitedMs: Date.now() - new Date(task.created_at).getTime() };
  },
};

// ── The application's own background work (functions/index.js) ───────────────
// Loaded always, so a deploy that breaks it shows at once; run only when switched on (SCHEDULES, TRIGGERS in the
// settings), which happens at the switch: until then Firebase reads the boards and scores.
const app = await loadFunctions(cfg, db);
if (app) handlers.trigger = runTrigger;
const schedules = app && cfg.schedules ? startSchedules(app.functions) : null;
const kinds = Object.keys(handlers);

let inHand = 0;
async function pump() {
  while (!stopping && inHand < POOL) {
    // The place is taken before the claim is awaited: several pumps start together (one per notice), and each
    // saw room while the others' claims were still on their way, so more than POOL tasks could run at once.
    inHand++;
    // Held for 15 minutes: a trigger (scoring a batch of jobs) may run for 9, and a task must never be taken twice.
    const task = await claim(db, kinds, { lockMs: 15 * 60 * 1000 }).catch((e) => { log("worker.claim-error", { error: e.message }); return null; });
    if (!task) { inHand--; return; }
    (async () => {
      const t0 = performance.now();
      try {
        const result = await handlers[task.kind](task);
        await done(db, task, result);
        log("task.done", { id: Number(task.id), kind: task.kind, key: task.key, ms: Math.round(performance.now() - t0) });
      } catch (e) {
        // A document trigger runs once, as it did on Firebase (no retry): a failed one is logged and dropped.
        if (task.kind === "trigger") await done(db, task, { failed: e.message }).catch(() => {});
        else await failed(db, task, e).catch(() => {});
        log("task.failed", { id: Number(task.id), kind: task.kind, key: task.key, fn: task.payload?.fn, attempts: task.attempts, error: e.message });
      } finally {
        inHand--;
        setImmediate(pump);
      }
    })();
  }
}

// Woken by the insert trigger; a look every 5 s catches a retry that has come due or a notice lost on reconnect.
const listener = await listen(cfg, ["tasks"], () => { pump(); }, { name: "jobwatch-worker-listen", onUp: () => { pump(); } });
const sweep = setInterval(pump, 5000);

// ── Every minute: heartbeat, the oldest waiting task, and the weekly dump when it is due ──
let dumping = false, minutes = 0, expiring = false;
async function minute() {
  if (stopping) return;
  try {
    const waiting = await oldestWaitingSeconds(db);
    // No heartbeat from a worker that could not load the application: it runs no schedule and no trigger, and the
    // alarm on a missing heartbeat is the only thing that would say so.
    await putMetrics(cfg, { WorkerHeartbeat: app ? 1 : 0, OldestTaskSeconds: waiting });
    await db.query(
      `insert into kv (key, value) values ('worker.heartbeat', $1) on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [JSON.stringify({ at: Date.now(), version: cfg.gitSha, inHand })],
    );
    // Expired jobs, scores and sync runs go, as Firestore's TTL removed them. With the schedules, from the switch:
    // before it this database is a copy for checks, and Firebase's own TTL is the one that counts.
    if (cfg.schedules && minutes++ % 5 === 0 && !expiring) {
      // One pass at a time: a pass that outlasted its five minutes used to get a second one beside it.
      expiring = true;
      expireDocuments((sql, params) => db.query(sql, params))
        .then((gone) => { if (Object.values(gone).some((n) => n > 0)) log("ttl.expired", gone); }, (e) => log("ttl.error", { error: e.message }))
        .finally(() => { expiring = false; });
    }
    if (!dumping && await dumpIsDue(db)) {
      dumping = true;
      runDump(cfg, db).then((r) => log("dump.done", r), (e) => log("dump.failed", { error: e.message })).finally(() => { dumping = false; });
    }
  } catch (e) {
    log("worker.minute-error", { error: e.message });
  }
}
const beat = setInterval(minute, 60000);

log("worker.started", { version: cfg.gitSha, kinds, pool: POOL });
minute();
pump();

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log("worker.stopping", { signal, inHand });
  clearInterval(beat);
  clearInterval(sweep);
  schedules?.stop();
  await listener.close();
  // A schedule in mid-run finishes: up to 60 s (a read of the boards lasts about 43). It was given 25 s, so a
  // deploy that came early in a run cut it off with the run's lock still held, and the next worker's first run
  // waited for that lock to run out: about 3.5 minutes with no boards read after every such deploy. The
  // container is given 100 s before Docker ends it (infra/box/compose.yml; it was 30).
  for (let i = 0; i < 600 && schedules?.running(); i++) await new Promise((r) => setTimeout(r, 100));
  for (let i = 0; i < 250 && inHand > 0; i++) await new Promise((r) => setTimeout(r, 100)); // up to 25 s for tasks in hand
  lockClient.release();
  await db.end().catch(() => {});
  log("worker.stopped", {});
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
