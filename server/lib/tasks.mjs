// The task table: work for the worker, in place of queues and database triggers. A task is made in the same
// transaction as the change that needs it (the insert trigger wakes the worker), taken with "skip locked" so two
// workers never take one task, and deleted when done. One that fails MAX_ATTEMPTS times stays, with its error.

export const MAX_ATTEMPTS = 5;

/** How long a failed task waits before its next try: 5 s, 20 s, 80 s, 5 min. */
export function backoffMs(attempts) {
  return Math.min(5000 * 4 ** Math.max(0, attempts - 1), 5 * 60 * 1000);
}

/** @returns {Promise<number | null>} the new task's id, or null when the same (kind, key) is already waiting */
export async function enqueue(db, kind, key, payload = {}, { delayMs = 0 } = {}) {
  const r = await db.query(
    `insert into tasks (kind, key, payload, run_at) values ($1, $2, $3, now() + $4 * interval '1 millisecond')
     on conflict (kind, key) do nothing returning id`,
    [kind, String(key), JSON.stringify(payload), delayMs],
  );
  return r.rows[0]?.id ?? null;
}

/** Take the oldest due task of these kinds, or null. It is this caller's for `lockMs`. */
export async function claim(db, kinds, { lockMs = 60000 } = {}) {
  const r = await db.query(
    `update tasks set locked_until = now() + $2 * interval '1 millisecond', attempts = attempts + 1
      where id = (select id from tasks
                   where kind = any($1) and run_at <= now() and attempts < $3 and (locked_until is null or locked_until < now())
                   order by run_at, id for update skip locked limit 1)
      returning id, kind, key, payload, attempts, created_at`,
    [kinds, lockMs, MAX_ATTEMPTS],
  );
  return r.rows[0] || null;
}

/** Finished: the task goes, and whoever waits for it hears on "task_done". */
export async function done(db, task, result = {}) {
  await db.query(
    `with gone as (delete from tasks where id = $1 returning id)
     select pg_notify('task_done', $2) from gone`,
    [task.id, JSON.stringify({ id: Number(task.id), kind: task.kind, key: task.key, result })],
  );
}

/** Failed: free it for another try later, and keep what went wrong. */
export async function failed(db, task, error) {
  await db.query(
    `update tasks set locked_until = null, last_error = $2, run_at = now() + $3 * interval '1 millisecond' where id = $1`,
    [task.id, String(error?.message || error).slice(0, 2000), backoffMs(task.attempts)],
  );
}

/** Seconds the oldest due task has been waiting (0 when none): the number the "task-waiting" alarm watches. */
export async function oldestWaitingSeconds(db) {
  const r = await db.query(
    `select coalesce(extract(epoch from now() - min(run_at)), 0)::float as s from tasks
      where run_at <= now() and attempts < $1 and (locked_until is null or locked_until < now())`,
    [MAX_ATTEMPTS],
  );
  return Math.max(0, r.rows[0].s);
}
