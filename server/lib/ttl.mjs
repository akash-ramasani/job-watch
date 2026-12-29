// Firestore deleted documents by itself once their `expireAt` had passed, in the collection groups that had a
// TTL policy (jobs: 3 days, jobScores, syncRuns: 30 days; listed from the project on 2026-12-27). The code
// counts on it: index.js says the policy on "jobs" "must stay enabled". On AWS the worker does it.
// workdayTraces and oracleTraces (2026-12-29): every step of every Workday and Oracle application writes one, and
// nothing ever removed them; the extension now gives each an expiry.
export const TTL_COLLECTIONS = ["jobs", "jobScores", "syncRuns", "workdayTraces", "oracleTraces"];

/**
 * Delete what has expired, at most `limit` documents a collection a round, and round after round (up to
 * `rounds`) while a round came back full: 5,000 a pass was a ceiling of 1.4 million a day, which the scores of
 * a few hundred accounts pass. The rows are found through the index on the expiry time (migration 006), oldest
 * first, so a pass reads what has expired and not the table.
 * @returns { collection: deleted }
 */
export async function expireDocuments(query, { now = Date.now(), limit = 5000, rounds = 20, collections = TTL_COLLECTIONS } = {}) {
  const out = {};
  for (const name of collections) {
    out[name] = 0;
    for (let round = 0; round < rounds; round++) {
      const r = await query(
        `with due as (
           select path from docs
            where meta ? 'expireAt' and fs_num(meta -> 'expireAt') <= $2::numeric
              and (parent = $1 or parent like '%/' || $1)
              and fs_rank(meta -> 'expireAt') = 3
            order by fs_num(meta -> 'expireAt')
            limit $3
         ), gone as (delete from docs using due where docs.path = due.path returning docs.path)
         select count(*)::int as n, count(pg_notify('docs', path)) as told from gone`,
        [name, String(now * 1000), limit],
      );
      out[name] += r.rows[0].n;
      if (r.rows[0].n < limit) break;
    }
  }
  return out;
}
