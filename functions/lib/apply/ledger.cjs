// ledger.cjs — one record per application form, for every attempt.
//
// users/{uid}/applications/{docId} is the ledger. The extension reports
// events (start, filled, submitted, error); this module turns them into one
// document per form, keyed by `formKey` ("ashby|org|postingId",
// "greenhouse|token|jobId"), so the same form can never be filled twice
// without the record saying so, and whatever still needs the person is kept
// (`needsAttention`) until they resolve it.
//
// Statuses: in_progress -> needs_attention | ready -> submitted
//           error (a fill crashed), dismissed (the person gave up on it)

const SUBMITTED = "submitted";

/** "ashby|org|postingId" (org lower-cased). */
function formKeyOf(source, a, b) {
  return [String(source || "").toLowerCase(), String(a || "").toLowerCase(), String(b || "")].join("|");
}

/** "role|company|title", normalized: the same role at the same company is
 *  the same application even when the board re-posts it under a new id, and
 *  it is the only key the pre-ledger records (no URL saved) can offer.
 *  A parenthetical that names the team or level stays in the key ("Software
 *  Engineer (Backend)" and "(Frontend)" are different roles; dropping all of
 *  them made one submit block the others, 2026-12-05 review). Location,
 *  work-mode and requisition tags still go: "(Remote)", "(New York, NY)",
 *  "(R12345)". */
const TAG_PAREN = /remote|hybrid|on.?site|in.?office|office|\b(us|usa|u\.s\.a?|united states|north america|americas|canada|uk|united kingdom|emea|apac|latam|europe|eu|global|anywhere|worldwide|nationwide)\b|,|\d{3,}|\b(req|requisition|job|id|ref)\b|\b(san francisco|sf|bay area|new york|nyc|seattle|austin|boston|chicago|los angeles|la|denver|atlanta|dallas|houston|miami|portland|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|washington|dc|philadelphia|pittsburgh|toronto|vancouver|london|dublin|berlin|bangalore|bengaluru|hyderabad|singapore|sydney|tel aviv|remote first)\b|^[a-z]{2}$|\b(contract|temporary|temp|full.?time|part.?time|fte|w2|1099|c2c)\b/;
function roleKeyOf(companyName, jobTitle) {
  const n = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const t = String(jobTitle || "").toLowerCase().replace(/\(([^()]*)\)/g, (m, inner) => (TAG_PAREN.test(inner.trim()) ? " " : ` ${inner} `));
  const c = n(String(companyName || "").replace(/\(.*?\)/g, " ")), tt = n(t);
  return c && tt ? `role|${c}|${tt}` : "";
}
/** The key records stored before 2026-12-05 carry (every parenthetical dropped). */
function legacyRoleKeyOf(companyName, jobTitle) {
  const n = (v) => String(v || "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  const c = n(companyName), t = n(jobTitle);
  return c && t ? `role|${c}|${t}` : "";
}
/** A stored record's role key: recomputed from its company and title when it
 *  has them (so records stored under the legacy key still compare right),
 *  else the stored one. */
function roleKeyFor(rec) {
  return (rec && roleKeyOf(rec.companyName, rec.jobTitle)) || (rec && rec.roleKey) || "";
}

/** Boards whose posting id names the opening (Workday "JR373412", Oracle
 *  "215303"): two ids are two openings whatever their titles, and one id
 *  posted in several places is still one. Salesforce's "Software Engineer"
 *  JR373412 (New York) was skipped as the "Software Engineer" JR371805
 *  (San Francisco) applied to ten days before (owner, 2026-12-27: go by the
 *  id when there is one). A "-1" copy of a requisition is that requisition. */
const REQ_BOARDS = new Set(["workday", "oracle"]);
const reqIdOf = (id) => String(id || "").trim().toLowerCase().replace(/-\d+$/, "");
/** The key one opening goes by: "req|board|company|id" on a requisition
 *  board with an id, else the role key (company + title). */
function openingKeyOf(source, companyName, jobTitle, postingId) {
  const b = String(source || "").toLowerCase();
  const r = reqIdOf(postingId);
  const c = String(companyName || "").replace(/\(.*?\)/g, " ").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (REQ_BOARDS.has(b) && r && c) return `req|${b}|${c}|${r}`;
  return roleKeyOf(companyName, jobTitle);
}
/** A stored record's opening key (its source and posting id from the record, else from its form key). */
function openingKeyFor(rec) {
  if (!rec) return "";
  const parts = String(rec.formKey || "").split("|");
  const source = rec.source || parts[0] || "";
  const pid = rec.postingId || (parts.length >= 3 ? parts.slice(2).join("|") : "");
  const k = openingKeyOf(source, rec.companyName, rec.jobTitle, pid);
  return k.startsWith("req|") ? k : roleKeyFor(rec);
}

/** Firestore document id for a form key (no slashes). */
function docIdOf(formKey) {
  return String(formKey).replace(/[^A-Za-z0-9_|.:-]/g, "_").slice(0, 1400);
}

/** Derive { source, formKey, org, postingId } from an apply URL, or null. */
function formKeyFromUrl(url) {
  const u = String(url || "");
  let m = u.match(/jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  if (m) return { source: "ashby", org: decodeURIComponent(m[1]), postingId: m[2].toLowerCase(), formKey: formKeyOf("ashby", decodeURIComponent(m[1]), m[2].toLowerCase()) };
  m = u.match(/greenhouse\.io\/(?:embed\/job_app\?|[^?#]*\?)[^#]*\bfor=([^&#]+)[^#]*\btoken=(\d+)/i) || u.match(/greenhouse\.io\/[^?#]*\?[^#]*\btoken=(\d+)[^#]*\bfor=([^&#]+)/i);
  if (m) {
    const [token, id] = /\bfor=/.test(m[0]) && m[0].indexOf("for=") < m[0].indexOf("token=") ? [m[1], m[2]] : [m[2], m[1]];
    return { source: "greenhouse", org: token, postingId: id, formKey: formKeyOf("greenhouse", token, id) };
  }
  m = u.match(/greenhouse\.io\/([^/?#]+)\/jobs\/(\d+)/i);
  if (m) return { source: "greenhouse", org: m[1], postingId: m[2], formKey: formKeyOf("greenhouse", m[1], m[2]) };
  m = u.match(/jobs\.(?:eu\.)?lever\.co\/([^/?#]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  if (m) return { source: "lever", org: decodeURIComponent(m[1]), postingId: m[2].toLowerCase(), formKey: formKeyOf("lever", decodeURIComponent(m[1]), m[2].toLowerCase()) };
  // Workday: <tenant>.wdN.myworkdayjobs.com/<locale>/<site>/job/<loc>/<Title>_<ReqId>[/apply/...]
  m = u.match(/\/\/([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?[^/?#]+\/(?:job|details)\/(?:[^?#]*\/)?[^/?#]*_([A-Za-z0-9-]+)(?:[/?#]|$)/i)
    || u.match(/\/\/[^/]*myworkdaysite\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?recruiting\/([^/?#]+)\/[^/?#]+\/(?:job|details)\/(?:[^?#]*\/)?[^/?#]*_([A-Za-z0-9-]+)(?:[/?#]|$)/i);
  if (m) {
    // wdN.myworkdaysite.com/[en-US/]recruiting/<company>/…: after sign-in Workday puts the language first, and the
    // extension then keyed the form by the host ("workday|wd5.myworkdaysite.com|R31754", until 1.12.121). A record
    // under that key is the same form (altKey).
    const host = (u.match(/\/\/([^/]*myworkdaysite\.com)\//i) || [])[1];
    return { source: "workday", org: m[1].toLowerCase(), postingId: m[2], formKey: formKeyOf("workday", m[1], m[2]), ...(host ? { altKey: formKeyOf("workday", host, m[2]) } : {}) };
  }
  // Rippling (2026-12-05): ats.rippling.com/[locale/]<board>/jobs/<uuid>[/apply?step=...].
  // The extension's generic helper keys a form by its host and posting id
  // (extension/content/universal.js postingKey), so that is the form key; a
  // record keyed by the board's name instead (altKey) is the same form.
  m = u.match(/\/\/ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/?#]+)\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  if (m) {
    const board = decodeURIComponent(m[1]), id = m[2].toLowerCase();
    return { source: "rippling", org: board, postingId: id, formKey: formKeyOf("rippling", "ats.rippling.com", id), altKey: formKeyOf("rippling", board, id) };
  }
  // Oracle Recruiting Cloud (2026-12-11): <pod>.fa[.<region>].oraclecloud.com (JPMorgan's has no region)/hcmUI/CandidateExperience/<locale>/sites/
  // <site>/job/<id>[/apply/...]. Keyed by the pod and the requisition id (content/oracle.js sends the same key).
  m = u.match(/\/\/([a-z0-9-]+)\.fa(?:\.[a-z0-9-]+)?\.oraclecloud\.com\/hcmUI\/CandidateExperience\/[^/?#]+\/sites\/[^/?#]+\/job\/([^/?#]+)/i);
  if (m) return { source: "oracle", org: m[1].toLowerCase(), postingId: decodeURIComponent(m[2]), formKey: formKeyOf("oracle", m[1], decodeURIComponent(m[2])) };
  return null;
}

const str = (v, n = 500) => (v == null ? "" : String(v).slice(0, n));
const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);

/** Keep the answers log small and uniform: { path: { label, answer, type, source, order } }. */
function cleanAnswers(log) {
  const out = {};
  if (!log || typeof log !== "object") return out;
  // Every field of the form is kept, the ones the site filled and the blank ones too (2026-12-11): up to 400.
  for (const [k, v] of Object.entries(log).slice(0, 400)) {
    if (!v || typeof v !== "object") continue;
    out[str(k, 200)] = { label: str(v.label, 300), answer: str(v.answer, 4000), type: str(v.type, 30), ...(v.source ? { source: str(v.source, 20) } : {}), ...(Number.isFinite(Number(v.order)) && v.order !== null && v.order !== "" ? { order: int(v.order) } : {}) };
  }
  return out;
}

/** [{ path, label, note }] for what the person still has to do. */
/** A label within `n` characters. A long one keeps its start and its end: the question itself is the last sentence
 *  of a long notice ("…Are you able to abide by these policies?"), and a cut at 300 kept only the notice. */
function labelOf(v, n = 300) {
  const s = str(v, 5000).replace(/\s+/g, " ").trim();
  if (s.length <= n) return s;
  const head = Math.floor(n * 0.3);
  return `${s.slice(0, head).trimEnd()} … ${s.slice(-(n - head - 3)).trimStart()}`;
}

function cleanAttention(list) {
  if (!Array.isArray(list)) return [];
  // `order`: the field's place on the form, one sequence with the answers log's (the extension's orderByForm).
  return list.slice(0, 60).map((x) => ({ path: str(x?.path, 200), label: labelOf(x?.label), note: str(x?.note, 400), ...(Number.isFinite(Number(x?.order)) && x?.order !== null && x?.order !== "" ? { order: int(x.order) } : {}) })).filter((x) => x.label);
}

/**
 * Pure state transition. `existing` is the current document (or null),
 * `ev` the reported event, `nowISO` the time. Returns
 * { duplicate: true, doc } when the form was already submitted and the
 * event is a new start (nothing is written in that case), else
 * { duplicate: false, patch } with the fields to merge.
 */
function applyEvent(existing, ev, nowISO) {
  const cur = existing || {};
  const event = String(ev.event || "");
  const meta = {
    formKey: ev.formKey, source: str(ev.source, 20), org: str(ev.org, 120), postingId: str(ev.postingId, 120),
    jobUrl: str(ev.applyUrl || cur.jobUrl, 1000),
    ...(ev.jobId ? { jobId: str(ev.jobId, 200) } : {}),
    ...(ev.jobTitle ? { jobTitle: str(ev.jobTitle, 300) } : {}),
    ...(ev.companyName ? { companyName: str(ev.companyName, 200) } : {}),
    ...(ev.extensionVersion ? { extensionVersion: str(ev.extensionVersion, 20) } : {}),
    updatedAt: nowISO,
  };
  const rk = roleKeyOf(ev.companyName || cur.companyName, ev.jobTitle || cur.jobTitle);
  if (rk) meta.roleKey = rk;
  // Old records have jobUrl but no formKey; never lose their fields.
  if (!meta.jobTitle && cur.jobTitle) delete meta.jobTitle;

  // ── A second try at a form already submitted (the person's "#jwforce") ──
  // It is kept beside the submission, in `again` = { status, startedAt, filledAt?, answersLog?, needsAttention?… },
  // and the submission stays as it was: its dates, its answers, and status "submitted", which is what stops
  // auto-apply from applying to the job again. (A forced fill used to write its Filled time, answers and open
  // questions over the submission's own: "Filled Dec 11" on an application submitted Dec 7, 2026-12-11.) The
  // Applications page lists the open try under Needs attention or Ready. When the try is submitted it becomes the
  // record: Started, Filled and Submitted are its own, and firstSubmittedAt keeps the first submission's time.
  const again = cur.status === SUBMITTED && cur.again && typeof cur.again === "object" ? cur.again : null;
  if (cur.status === SUBMITTED && event === "start" && ev.force) {
    return { duplicate: false, patch: { ...meta, status: SUBMITTED, attempts: int(cur.attempts) + 1, forcedAt: nowISO, again: { status: "in_progress", startedAt: nowISO } } };
  }
  if (again && event === "filled") {
    const attention = cleanAttention(ev.needsAttention);
    const answers = cleanAnswers(ev.answersLog);
    return { duplicate: false, patch: { ...meta, status: SUBMITTED, again: {
      ...again, status: attention.length ? "needs_attention" : "ready", filledAt: nowISO, answersLog: answers, needsAttention: attention,
      filledCount: int(ev.filledCount ?? Object.keys(answers).length), totalFields: int(ev.totalFields), requiredTotal: int(ev.requiredTotal), flow: str(ev.flow, 20) || "engine",
    } } };
  }
  if (again && event === "submitted") {
    const sent = ev.answersLog && Object.keys(ev.answersLog).length ? cleanAnswers(ev.answersLog) : again.answersLog;
    return { duplicate: false, patch: {
      ...meta, status: SUBMITTED,
      firstSubmittedAt: cur.firstSubmittedAt || cur.submittedAt || cur.appliedAt || nowISO,
      lastStartedAt: again.startedAt || nowISO, filledAt: again.filledAt || nowISO, submittedAt: nowISO,
      ...(sent && Object.keys(sent).length ? { answersLog: sent } : {}),
      needsAttention: [], gateReasons: [], lastError: null,
      ...(again.flow ? { flow: again.flow } : {}), ...(again.filledCount != null ? { filledCount: again.filledCount, totalFields: again.totalFields, requiredTotal: again.requiredTotal } : {}),
      attempts: int(cur.attempts) || 1, again: null,
    } };
  }
  if (again && event === "error") return { duplicate: false, patch: { ...meta, status: SUBMITTED, again: { ...again, status: "error", lastError: str(ev.error, 500), erroredAt: nowISO } } };
  if (again && event === "dismiss") return { duplicate: false, patch: { ...meta, status: SUBMITTED, again: null } };

  if (event === "start") {
    if (cur.status === SUBMITTED && !ev.force) return { duplicate: true, doc: cur, reason: "same form" };
    return {
      duplicate: false,
      patch: {
        ...meta,
        status: cur.status === SUBMITTED ? SUBMITTED : "in_progress",
        attempts: int(cur.attempts) + 1,
        startedAt: cur.startedAt || nowISO,
        lastStartedAt: nowISO,
        lastError: null,
        ...(ev.force ? { forcedAt: nowISO } : {}),
      },
    };
  }
  if (event === "filled") {
    // An "after Submit: …" report for a field keeps the note this same
    // attempt recorded first ("AI could not answer honestly…"): replacing it
    // lost why the answer was blank (271 stuck forms read only "after Submit").
    const earlier = cur.lastStartedAt && cur.filledAt && cur.filledAt >= cur.lastStartedAt && Array.isArray(cur.needsAttention) ? cur.needsAttention : [];
    const attention = cleanAttention(ev.needsAttention).map((a) => {
      const p = earlier.find((x) => x && x.label === a.label);
      return p && p.note && /^after Submit/i.test(a.note) && !a.note.includes(p.note) && !/^after Submit/i.test(p.note) ? { ...a, note: str(`${p.note} | ${a.note}`, 400) } : a;
    });
    const answers = cleanAnswers(ev.answersLog);
    return {
      duplicate: false,
      patch: {
        ...meta,
        status: cur.status === SUBMITTED ? SUBMITTED : (attention.length ? "needs_attention" : "ready"),
        // Every attempt's answers, the newest winning: Workday keeps the pages an earlier attempt filled as a draft,
        // and the next attempt fills only what was left, so its log alone was most of the form missing (Capital
        // One, 2026-12-08: 17 answers, no work history). A new attempt after a submit starts over.
        answersLog: cur.status !== SUBMITTED && cur.answersLog && typeof cur.answersLog === "object" && !Array.isArray(cur.answersLog) ? { ...cur.answersLog, ...answers } : answers,
        needsAttention: attention,
        filledCount: int(ev.filledCount ?? Object.keys(answers).length),
        totalFields: int(ev.totalFields),
        requiredTotal: int(ev.requiredTotal),
        flow: str(ev.flow, 20) || "engine",
        schemaSource: str(ev.schemaSource, 30),
        gateReasons: Array.isArray(ev.reasons) ? ev.reasons.slice(0, 20).map((r) => str(r, 300)) : [],
        filledAt: nowISO,
        attempts: int(cur.attempts) || 1,
      },
    };
  }
  if (event === "submitted") {
    const patch = {
      ...meta,
      status: SUBMITTED,
      submittedAt: cur.submittedAt || nowISO,
      appliedAt: cur.appliedAt || nowISO, // back-compat with the pre-ledger records
      attempts: int(cur.attempts) || 1,
    };
    if (ev.answersLog && Object.keys(ev.answersLog).length) patch.answersLog = cleanAnswers(ev.answersLog);
    if (Array.isArray(cur.needsAttention) && cur.needsAttention.length) patch.attentionResolvedAt = nowISO;
    return { duplicate: false, patch };
  }
  if (event === "error") {
    return { duplicate: false, patch: { ...meta, status: cur.status === SUBMITTED ? SUBMITTED : "error", lastError: str(ev.error, 500), erroredAt: nowISO } };
  }
  if (event === "dismiss") {
    return { duplicate: false, patch: { ...meta, status: cur.status === SUBMITTED ? SUBMITTED : "dismissed", dismissedAt: nowISO, ...(ev.reason ? { dismissReason: str(ev.reason, 200) } : {}) } };
  }
  throw new Error(`unknown application event: ${event}`);
}

/** The ledger record for a form key, or null. */
async function findApplication(db, uid, formKey) {
  const byId = await db.collection("users").doc(uid).collection("applications").doc(docIdOf(formKey)).get();
  if (byId.exists) return { id: byId.id, ...byId.data() };
  const q = await db.collection("users").doc(uid).collection("applications").where("formKey", "==", formKey).limit(1).get();
  return q.empty ? null : { id: q.docs[0].id, ...q.docs[0].data() };
}

/** Already submitted? Returns { alreadyApplied, submittedAt, docId } . */
async function alreadyApplied(db, uid, formKey) {
  const rec = await findApplication(db, uid, formKey);
  return rec && rec.status === SUBMITTED ? { alreadyApplied: true, submittedAt: rec.submittedAt || rec.appliedAt || null, docId: rec.id } : { alreadyApplied: false };
}

/**
 * Record one event in a transaction. Returns
 * { ok: true, duplicate, status, docId, submittedAt?, attempts? }.
 */
async function recordEvent(db, uid, ev, now = new Date()) {
  if (!ev || !ev.formKey) throw new Error("formKey is required");
  const col = db.collection("users").doc(uid).collection("applications");
  const nowISO = now.toISOString();
  return db.runTransaction(async (tx) => {
    // Prefer the deterministic id; fall back to a legacy record for this form.
    let ref = col.doc(docIdOf(ev.formKey));
    let snap = await tx.get(ref);
    if (!snap.exists) {
      const q = await tx.get(col.where("formKey", "==", ev.formKey).limit(1));
      if (!q.empty) { ref = q.docs[0].ref; snap = q.docs[0]; }
    }
    const cur = snap.exists ? snap.data() : null;
    // No record for this form yet: the same role at the same company may have
    // been submitted under another posting id (or before URLs were saved).
    // On a requisition board (Workday, Oracle) the id decides: only the same
    // requisition's other copy ("JR361091-1" for "JR361091") is the same application.
    const fk = String(ev.formKey).split("|");
    const reqBoard = REQ_BOARDS.has(String(fk[0] || "").toLowerCase()) && fk.length >= 3 && reqIdOf(fk.slice(2).join("|"));
    if (!cur && ev.event === "start" && !ev.force && reqBoard) {
      const base = String(fk.slice(2).join("|")).replace(/-\d+$/, "");
      const ids = [...new Set([base, `${base}-1`, `${base}-2`].map((p) => docIdOf(`${fk[0]}|${fk[1]}|${p}`)))].filter((id) => id !== ref.id);
      for (const id of ids) {
        const s = await tx.get(col.doc(id));
        if (s.exists && s.data().status === SUBMITTED) {
          const prior = s.data();
          return { ok: true, duplicate: true, reason: "same requisition", status: SUBMITTED, docId: s.id, submittedAt: prior.submittedAt || prior.appliedAt || null, attempts: int(prior.attempts) };
        }
      }
    }
    if (!cur && ev.event === "start" && !ev.force && !reqBoard) {
      const rk = roleKeyOf(ev.companyName, ev.jobTitle);
      if (rk) {
        // Records stored before 2026-12-05 carry the legacy key: look under it
        // too, and keep those whose own company and title give this key.
        const legacy = legacyRoleKeyOf(ev.companyName, ev.jobTitle);
        const q = await tx.get(col.where("roleKey", "==", rk).limit(5));
        // A legacy "(Backend)" record stored "role|stripe|software engineer",
        // which is plain "Software Engineer"'s key now: each hit must give
        // this key from its own company and title.
        const docs = q.docs.filter((d) => roleKeyFor(d.data()) === rk);
        if (legacy && legacy !== rk) {
          const q2 = await tx.get(col.where("roleKey", "==", legacy).limit(10));
          for (const d of q2.docs) if (roleKeyFor(d.data()) === rk && !docs.some((x) => x.id === d.id)) docs.push(d);
        }
        // Keep the snapshot: data() makes a new object each call, so it can't be matched back by identity.
        const priorDoc = docs.find((d) => d.data().status === SUBMITTED);
        if (priorDoc) {
          const prior = priorDoc.data();
          return { ok: true, duplicate: true, reason: "same role", status: SUBMITTED, docId: priorDoc.id, submittedAt: prior.submittedAt || prior.appliedAt || null, attempts: int(prior.attempts) };
        }
      }
    }
    const r = applyEvent(cur, ev, nowISO);
    if (r.duplicate) return { ok: true, duplicate: true, reason: r.reason, status: SUBMITTED, docId: ref.id, submittedAt: r.doc.submittedAt || r.doc.appliedAt || null, attempts: int(r.doc.attempts) };
    // `again` (a second try at a submitted form) is replaced whole, never merged into an earlier try's.
    const { again: againNow, ...rest } = r.patch;
    tx.set(ref, rest, { merge: true });
    if (againNow !== undefined) tx.update(ref, { again: againNow });
    if (ev.event === "submitted" && ev.jobId) {
      tx.set(db.collection("users").doc(uid).collection("jobs").doc(String(ev.jobId)), { autoApplied: true, appliedAt: nowISO }, { merge: true });
    }
    return { ok: true, duplicate: false, status: r.patch.status, docId: ref.id, attempts: r.patch.attempts };
  });
}

module.exports = { formKeyOf, roleKeyOf, legacyRoleKeyOf, roleKeyFor, openingKeyOf, openingKeyFor, REQ_BOARDS, docIdOf, formKeyFromUrl, applyEvent, findApplication, alreadyApplied, recordEvent, cleanAnswers, cleanAttention };
