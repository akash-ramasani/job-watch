/**
 * functions/lib/userJobScores.cjs
 *
 * Per-user AI relevance scores for the shared job corpus.
 *
 * Architecture: jobs are stored once at /users/{ADMIN_UID}/jobs/*, but each
 * user gets their own personalized score against their resume, stored at
 * /users/{userId}/jobScores/{jobId}. To keep frontend reads cheap, all of
 * a user's scores are rolled up into a single aggregation document.
 *
 * Aggregation doc:
 *   /users/{userId}/aggregations/myJobScores
 *   { scores: { [jobId]: { score, reason, k?, t?, rt?, m?, p?, o? } }, count, updatedAt }
 *   (see rollupFlags)
 *   k = "{fit version}:{profile stamp}" when the score came from jobFit, so the
 *   sync can tell which scores are stale with this one read.
 *
 * Read cost: 1 document per /jobs session per user, regardless of corpus size.
 */

const admin = require("firebase-admin");

const MAX_SCORES_IN_AGG = 2000;

/**
 * Small markers on each rollup entry:
 *   t  = job types a type-filter skip was made for (skipped as another type)
 *   rt = job types a rule score was made for; m = "r" rule score; p = 1 still wants the AI
 *   o  = 1 when the job isn't related to the user (skipped as another type, or
 *        judged a different field by the AI or the rule score) — the Jobs page hides these
 *   s  = 1 when the job is a stretch (asks up to 4 years more than the resume shows)
 */
function rollupFlags(fit) {
  if (!fit) return {};
  const rule = fit.method === "rule";
  return {
    ...(fit.screened ? { t: fit.targetsKey || "" } : {}),
    ...(rule ? { m: "r", rt: fit.targetsKey || "", ...(fit.aiPending ? { p: 1 } : {}) } : {}),
    ...(fit.screened || fit.roleFit === "different" ? { o: 1 } : {}),
    // s = 1: a stretch (asks a few more years than the person has); the Jobs page labels it.
    ...(fit.stretch ? { s: 1 } : {}),
  };
}

/** Which scoring method + which version of the resume produced a score. */
const freshnessKey = (version, profileStamp) => `${version}:${profileStamp ?? ""}`; // keep the aggregation doc well under 1 MiB

// Owner of the shared job corpus and the recentJobs/allJobs aggregations.
// Must match ADMIN_UID in functions/index.js.
const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

// Score docs outlive their job (jobs expire 3 days after posting) only briefly.
const SCORE_TTL_DAYS = 5;

/**
 * Upsert a batch of scores for a user and update their rollup doc in place.
 * @param {string} userId
 * @param {Array<{ jobId: string, score: number, reason: string, fit?: object }>} entries
 * @param {FirebaseFirestore.Firestore} [dbInstance]
 * @param {{ listedIds?: Set<string> }} [opts] ids on the Jobs page, if the caller has them
 */
async function writeUserScores(userId, entries, dbInstance, { listedIds = null } = {}) {
  const db = dbInstance || admin.firestore();
  if (!Array.isArray(entries) || entries.length === 0) return 0;

  const scoredAt = admin.firestore.Timestamp.now();
  const expireAt = admin.firestore.Timestamp.fromMillis(scoredAt.toMillis() + SCORE_TTL_DAYS * 86400000);
  const userRef = db.collection("users").doc(userId);
  const scoresRef = userRef.collection("jobScores");

  // Firestore batches max 500 ops — chunk to be safe.
  const CHUNK = 400;
  for (let i = 0; i < entries.length; i += CHUNK) {
    const batch = db.batch();
    for (const { jobId, score, reason, fit } of entries.slice(i, i + CHUNK)) {
      if (!jobId) continue;
      // mergeFields replaces these fields whole, so a new assessment never
      // inherits leftovers (requirements, a screened flag) from the old one.
      // sig: the assessment's signature again as a top-level field, which has an index (the scorer looks a
      // posting up by it before each AI call); removed when the new result has none.
      const fields = { score: typeof score === "number" ? score : null, reason: reason || "", scoredAt, expireAt, fit: fit || null, sig: fit?.sig || admin.firestore.FieldValue.delete() };
      batch.set(scoresRef.doc(jobId), fields, { mergeFields: Object.keys(fields) });
    }
    await batch.commit();
  }

  await updateUserScoreRollup(userId, entries, db, { listedIds });
  return entries.length;
}

/**
 * Put new scores into /users/{userId}/aggregations/myJobScores without
 * re-reading every score doc: one transaction, one read, one write. Entries
 * for jobs no longer on the Jobs page are dropped.
 */
async function updateUserScoreRollup(userId, entries, dbInstance, { listedIds = null } = {}) {
  const db = dbInstance || admin.firestore();
  const rollupRef = db.collection("users").doc(userId).collection("aggregations").doc("myJobScores");
  if (!listedIds) {
    const { listedJobIds } = require("./recentJobs.cjs");
    listedIds = await listedJobIds(db, ADMIN_UID);
  }
  const needsRebuild = await db.runTransaction(async (tx) => {
    const snap = await tx.get(rollupRef);
    if (!snap.exists) return true;
    const scores = { ...(snap.data().scores || {}) };
    for (const { jobId, score, reason, fit } of entries) {
      if (!jobId || !listedIds.has(jobId)) continue;
      scores[jobId] = {
        score: typeof score === "number" ? score : null,
        reason: reason || "",
        ...(fit?.version ? { k: freshnessKey(fit.version, fit.profileStamp) } : {}),
        ...rollupFlags(fit),
      };
    }
    for (const id of Object.keys(scores)) if (!listedIds.has(id)) delete scores[id];
    tx.set(rollupRef, { scores, count: Object.keys(scores).length, limit: MAX_SCORES_IN_AGG, updatedAt: admin.firestore.Timestamp.now() });
    return false;
  });
  if (needsRebuild) await rebuildUserJobScores(userId, db);
}

/**
 * Rebuilds /users/{userId}/aggregations/myJobScores from the live jobScores
 * subcollection. Safe to call concurrently; last writer wins.
 */
async function rebuildUserJobScores(userId, dbInstance) {
  const db = dbInstance || admin.firestore();
  const scoresRef = db.collection("users").doc(userId).collection("jobScores");

  // The Jobs page can only display jobs present in the admin-owned
  // recentJobs/allJobs aggregations, so the rollup mirrors exactly those ids.
  // Ranking by scoredAt recency is wrong here: a still-live job scored weeks
  // ago falls out of the window and renders unscored after a repost.
  const adminAggs = db.collection("users").doc(ADMIN_UID).collection("aggregations");
  const [recentSnap, allSnap] = await Promise.all([
    adminAggs.doc("recentJobs").get(),
    adminAggs.doc("allJobs").get(),
  ]);
  const ids = new Set();
  for (const snap of [recentSnap, allSnap]) {
    const jobs = snap.exists ? snap.data()?.jobs : null;
    if (Array.isArray(jobs)) for (const j of jobs) if (j?.id) ids.add(j.id);
  }

  const scores = {};
  let count = 0;

  if (ids.size > 0) {
    const idList = [...ids].slice(0, MAX_SCORES_IN_AGG);
    const CHUNK = 300;
    for (let i = 0; i < idList.length; i += CHUNK) {
      const snaps = await db.getAll(...idList.slice(i, i + CHUNK).map((id) => scoresRef.doc(id)));
      for (const s of snaps) {
        if (!s.exists) continue;
        const x = s.data();
        scores[s.id] = {
          score: typeof x.score === "number" ? x.score : null,
          reason: x.reason || "",
          ...(x.fit?.version ? { k: freshnessKey(x.fit.version, x.fit.profileStamp) } : {}),
          ...rollupFlags(x.fit),
        };
        count++;
      }
    }
  } else {
    // Fallback (aggregations missing/empty): most recently scored entries.
    const snap = await scoresRef.orderBy("scoredAt", "desc").limit(MAX_SCORES_IN_AGG).get();
    snap.forEach((d) => {
      const x = d.data();
      scores[d.id] = {
        score: typeof x.score === "number" ? x.score : null,
        reason: x.reason || "",
      };
    });
    count = snap.size;
  }

  await db
    .collection("users")
    .doc(userId)
    .collection("aggregations")
    .doc("myJobScores")
    .set({
      scores,
      count,
      limit: MAX_SCORES_IN_AGG,
      updatedAt: admin.firestore.Timestamp.now(),
    });

  return count;
}

/**
 * Listed jobs that have a score doc but no rollup entry (scored while they
 * were off the lists, then listed again) are filled in from their score docs:
 * two reads for the lists are already done by the caller, plus one read per
 * missing job. Returns how many were repaired.
 */
async function repairScoreRollup(userId, listedIds, dbInstance) {
  const db = dbInstance || admin.firestore();
  const rollupRef = db.collection("users").doc(userId).collection("aggregations").doc("myJobScores");
  const snap = await rollupRef.get();
  if (!snap.exists || !listedIds?.size) return 0;
  const scores = snap.data().scores || {};
  const missing = [...listedIds].filter((id) => !scores[id]).slice(0, 500);
  if (!missing.length) return 0;
  const docs = await db.getAll(...missing.map((id) => db.collection("users").doc(userId).collection("jobScores").doc(id)));
  const entries = docs.filter((d) => d.exists).map((d) => ({ jobId: d.id, ...d.data() }));
  if (!entries.length) return 0;
  await updateUserScoreRollup(userId, entries, db, { listedIds });
  return entries.length;
}

module.exports = { writeUserScores, updateUserScoreRollup, rebuildUserJobScores, repairScoreRollup, freshnessKey, MAX_SCORES_IN_AGG, SCORE_TTL_DAYS };
