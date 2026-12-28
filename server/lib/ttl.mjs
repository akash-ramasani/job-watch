// Firestore deleted documents by itself once their `expireAt` had passed, in the collection groups that had a
// TTL policy (jobs: 3 days, jobScores, syncRuns: 30 days; listed from the project on 2026-12-27). The code
// counts on it: index.js says the policy on "jobs" "must stay enabled". On AWS the worker does it.
export const TTL_COLLECTIONS = ["jobs", "jobScores", "syncRuns"];

/** Delete what has expired, at most `limit` documents a collection a pass. @returns { collection: deleted } */
export async function expireDocuments(query, { now = Date.now(), limit = 5000, collections = TTL_COLLECTIONS } = {}) {
  const out = {};
  for (const name of collections) {
    const r = await query(
      `with due as (
         select path from docs
          where (parent = $1 or parent like '%/' || $1)
            and fs_rank(fs_top(meta, data, 'expireAt')) = 3 and fs_num(fs_top(meta, data, 'expireAt')) <= $2::numeric
          limit $3
       ), gone as (delete from docs using due where docs.path = due.path returning docs.path)
       select count(*)::int as n, count(pg_notify('docs', path)) as told from gone`,
      [name, String(now * 1000), limit],
    );
    out[name] = r.rows[0].n;
  }
  return out;
}
