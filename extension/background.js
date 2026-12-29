/**
 * background.js — Service Worker (Manifest V3): everything the extension does outside a page.
 *
 * 1. Sign-in: the JobWatch account's tokens (from the website, content/jobwatch-bridge.js), kept per account.
 * 2. The auto-apply runner: reads the server's apply signal and queue (getAutoApplyQueue), opens each job's form
 *    in a tab, takes the result from the board's content script (AUTO_RESULT) and retries what stopped.
 * 3. The computed application for a form, from the server: GET_GH_FILL_DATA, GET_ASHBY_FILL_DATA,
 *    GET_LEVER_FILL_DATA, GET_GENERIC_FILL_DATA (prepare*Application), the field rescue and the review before
 *    Submit, and the tailored resume file. GET_FILL_DATA (mapFormFields) is the first version's path, still the
 *    fallback for an Ashby form the engine cannot compute.
 * 4. Typing and clicking in the page's own world for the content scripts (EXEC_MAIN_WORLD, EXEC_ASHBY,
 *    EXEC_LEVER, EXEC_GENERIC, EXEC_RIPPLING, EXEC_RESCUE).
 * 5. The application ledger (APPLICATION_EVENT -> recordApplication) and the record of each attempt.
 * 6. Gmail (security codes, verification links, Oracle's PIN), the Workday account, the Oracle test runner,
 *    web push from the server, and the popup's status.
 *
 * NOTE: No ES module imports — config inlined to avoid "Unexpected token" errors
 * in some Chrome builds when "type":"module" service workers load sub-modules.
 */

// ─── Firebase config ─────────────────────────────────────────────────────────
// Edit these values to match your Firebase project.
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyA-JxL9ApR6q2XMTH_BDHk-liMHC2Zqe6k",
  authDomain: "greenhouse-jobs-scrapper.firebaseapp.com",
  projectId: "greenhouse-jobs-scrapper",
  storageBucket: "greenhouse-jobs-scrapper.firebasestorage.app",
  messagingSenderId: "778274987006",
  appId: "1:778274987006:web:a463f8c51edab30ba43eaf",
};
// Which backend this build of the extension talks to: "firebase" until JobWatch's switch to AWS, then "aws"
// (docs/aws-migration-plan.md). Everything that differs is in this block and in the five helpers that branch on
// ON_AWS: the token refresh, fsGet / fsPatch / fsQuery / fsAdd, and the pairing.
const BACKEND = "aws"; // since the switch on 2026-12-28 ("firebase" is the way back, docs/aws-switch.md)
const ON_AWS = BACKEND === "aws";
const AWS = { api: "https://api.jobwatch.akashramasani.com", region: "us-west-2", clientId: "32rm9t09c5mfjqda0ulccsggan" };
const FUNCTIONS_BASE = ON_AWS ? AWS.api : `https://us-central1-${FIREBASE_CONFIG.projectId}.cloudfunctions.net`;

// ── AWS: documents through the JobWatch API (server/lib/data-api.mjs), under the same access rules ──
/** A stored value as the Firestore REST helpers gave it: a time is its ISO string. */
function awsPlain(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(awsPlain);
  const keys = Object.keys(v);
  if (keys.length === 1 && keys[0] === "$ts") return new Date(Math.floor(Number(v.$ts) / 1000)).toISOString();
  if (keys.length === 1 && keys[0] === "$num") return Number(v.$num);
  return Object.fromEntries(keys.map((k) => [k, awsPlain(v[k])]));
}
function awsWire(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return { $ts: v.getTime() * 1000 };
  if (Array.isArray(v)) return v.map(awsWire);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, awsWire(x)]));
  return v;
}
async function awsDb(verb, body, idToken) {
  const res = await fetch(`${AWS.api}/db/${verb}`, { method: "POST", headers: { "Content-Type": "application/json", ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, ...json };
}
/** A Firestore REST filter ({ fieldFilter: { field, op, value } }) as the API takes it. */
function awsFilter(f) {
  const ff = f.fieldFilter || {};
  const OPS = { EQUAL: "==", NOT_EQUAL: "!=", LESS_THAN: "<", LESS_THAN_OR_EQUAL: "<=", GREATER_THAN: ">", GREATER_THAN_OR_EQUAL: ">=", ARRAY_CONTAINS: "array-contains", IN: "in" };
  const v = ff.value || {};
  const value = "stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue : "booleanValue" in v ? v.booleanValue : "timestampValue" in v ? { $ts: Date.parse(v.timestampValue) * 1000 } : null;
  return { field: ff.field?.fieldPath, op: OPS[ff.op] || "==", value };
}
const AWS_ID = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const awsNewId = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => AWS_ID[b % AWS_ID.length]).join("");
/** Renew the token: the extension's own sign-in (paired by code) at the API, the site's (Cognito) at Cognito. */
async function awsRefresh(refreshToken) {
  if (String(refreshToken).startsWith("jwx_")) {
    const res = await fetch(`${AWS.api}/ext/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error?.message || "Token refresh failed. Please log in again.");
    return { idToken: data.idToken, refreshToken, uid: data.uid, expiresIn: data.expiresIn };
  }
  const res = await fetch(`https://cognito-idp.${AWS.region}.amazonaws.com/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "AWSCognitoIdentityProviderService.InitiateAuth" },
    body: JSON.stringify({ AuthFlow: "REFRESH_TOKEN_AUTH", ClientId: AWS.clientId, AuthParameters: { REFRESH_TOKEN: refreshToken } }),
  });
  const data = await res.json().catch(() => ({}));
  const idToken = data.AuthenticationResult?.IdToken;
  if (!res.ok || !idToken) throw new Error(data.message || "Token refresh failed. Please log in again.");
  const claims = JSON.parse(decodeURIComponent(escape(atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))));
  return { idToken, refreshToken, uid: claims["custom:uid"] || claims["cognito:username"], expiresIn: data.AuthenticationResult.ExpiresIn };
}

const { apiKey, projectId } = FIREBASE_CONFIG;

// ─── Auth helpers ─────────────────────────────────────────────────────────────

async function getStoredAuth() {
  return new Promise((resolve) => {
    chrome.storage.local.get(["jwIdToken", "jwRefreshToken", "jwUid", "jwTokenExpiry"], resolve);
  });
}

// ─── One browser, several JobWatch accounts ──────────────────────────────────
// Everything auto-apply keeps in the browser belongs to the account that made
// it: its runner state and counts, its Gmail and Workday sign-in, its mail
// scan. A second account signing in on the web page (Riti, 2026-11-13) saw
// Akash's counts, Gmail and Workday password, and would have applied with them
// and written his mail into her record. On a change of account, the old
// account's data is put away and the new one's comes back.
const PER_ACCOUNT_KEYS = ["jwOrcTest", "jwOrcCodes", "jwAuto", "jwWorkday", "jwWdAuth", "jwGmail", "jwCachedUserDoc", "jwCachedResumeDoc", "jwGhCodes", "jwWdLinks", "jwRescueMemo", "jwDailyReport", "jwPopupCache", "jwLedgerCounts", "jwQueue"];
let accountLock = Promise.resolve();
function useAccount(uid) {
  const run = accountLock.then(() => useAccountNow(uid));
  accountLock = run.catch(() => {});
  return run;
}
// Bumped at the start and the end of an account switch. autoState() stamps the
// state it reads with it and saveAuto() drops a write from before the switch:
// a runner step for the old account that read jwAuto before the swap and saved
// after it wrote the old account's jobs into the new one's state (review,
// 2026-12-05). A lock is not used here: the switch also runs from token
// refreshes made inside the runner's lock.
let accountEpoch = 0;
async function useAccountNow(uid) {
  if (!uid) return;
  let { jwDataOwner, jwAuto } = await chrome.storage.local.get(["jwDataOwner", "jwAuto"]);
  // Before 1.12.35 the data had no owner: only the admin had used auto-apply.
  if (!jwDataOwner) jwDataOwner = jwAuto ? ADMIN_UID : uid;
  if (jwDataOwner === uid) { await chrome.storage.local.set({ jwDataOwner: uid }); return; }
  accountEpoch++;
  // The old account's open jobs stop here (their tabs would report to the new
  // account); they come back in its queue when it signs in again.
  const old = await chrome.storage.local.get(PER_ACCOUNT_KEYS);
  if (old.jwAuto) {
    for (const j of old.jwAuto.running || []) if (j.tabId) await chrome.tabs.remove(j.tabId).catch(() => {});
    old.jwAuto = { ...old.jwAuto, running: [], nextAt: 0, idle: false };
  }
  const key = (u) => `jwAccount:${u}`;
  const { [key(uid)]: mine = {} } = await chrome.storage.local.get(key(uid));
  await chrome.storage.local.set({ [key(jwDataOwner)]: old });
  await chrome.storage.local.remove([...PER_ACCOUNT_KEYS, key(uid)]);
  await chrome.storage.local.set({ ...mine, jwDataOwner: uid });
  // The new account's own stored queue (PER_ACCOUNT_KEYS) is read on its next tick.
  autoQueue = emptyQueue();
  queueLoaded = false;
  ledgerCounts = { at: 0, v: null };
  accountEpoch++;
  console.log(`[JobWatch] account changed: ${jwDataOwner} -> ${uid}`);
}

async function saveAuth({ idToken, refreshToken, uid, expiresIn }) {
  await useAccount(uid);
  const expiry = Date.now() + (parseInt(expiresIn, 10) - 60) * 1000;
  await chrome.storage.local.set({
    jwIdToken: idToken,
    jwRefreshToken: refreshToken,
    jwUid: uid,
    jwTokenExpiry: expiry,
  });
}

async function clearAuth() {
  await chrome.storage.local.remove(["jwIdToken", "jwRefreshToken", "jwUid", "jwTokenExpiry", "jwPopupCache", "jwLedgerCounts"]);
}

/**
 * Returns a fresh (not-expired) ID token.
 * Pass forceRefresh=true to always hit the token endpoint regardless of expiry.
 */
// One renewal at a time, shared by everyone who asks while it runs (the runner's slots, the signal watch and the
// Workday reader each made their own when the sign-in ran out together). A renewal that failed is not tried
// again at once: after 2 s, then twice as long each time, two minutes at most; the callers get the same answer
// meanwhile. (A sign-in that had ended was sent to the server by every read, once a second, for as long as the
// browser stayed open; 1.12.202.) Signing in again gives another refresh token, which is tried at once.
let tokenRenewal = null;
let tokenRefused = { token: "", n: 0, until: 0, error: "" };
const TOKEN_RETRY_MS = 2000, TOKEN_RETRY_MAX_MS = 2 * 60 * 1000;
async function getFreshToken(forceRefresh = false) {
  const { jwIdToken, jwRefreshToken, jwUid, jwTokenExpiry } = await getStoredAuth();

  if (!jwRefreshToken) throw new Error("Not logged in. Open Job Watch and log in first.");

  if (!forceRefresh && jwIdToken && jwTokenExpiry && Date.now() < jwTokenExpiry) {
    return { idToken: jwIdToken, uid: jwUid };
  }

  if (ON_AWS) {
    if (tokenRefused.token === jwRefreshToken && Date.now() < tokenRefused.until) throw new Error(tokenRefused.error || "Token refresh failed. Please log in again.");
    if (!tokenRenewal) {
      tokenRenewal = (async () => {
        try {
          const fresh = await awsRefresh(jwRefreshToken);
          await saveAuth(fresh);
          tokenRefused = { token: "", n: 0, until: 0, error: "" };
          return fresh;
        } catch (e) {
          const n = tokenRefused.token === jwRefreshToken ? tokenRefused.n + 1 : 1;
          tokenRefused = { token: jwRefreshToken, n, until: Date.now() + Math.min(TOKEN_RETRY_MAX_MS, TOKEN_RETRY_MS * 2 ** (n - 1)), error: e?.message || "" };
          throw e;
        } finally { tokenRenewal = null; }
      })();
    }
    const fresh = await tokenRenewal;
    return { idToken: fresh.idToken, uid: fresh.uid };
  }

  // Refresh the token via Firebase REST API
  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", refresh_token: jwRefreshToken }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "Token refresh failed. Please log in again.");

  const idToken = data.id_token;
  const uid = data.user_id;
  await saveAuth({ idToken, refreshToken: data.refresh_token, uid, expiresIn: data.expires_in });
  return { idToken, uid };
}

// ─── Firestore REST helpers ───────────────────────────────────────────────────

function fsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === "string") return { stringValue: val };
  if (typeof val === "number") return { integerValue: String(val) };
  if (typeof val === "boolean") return { booleanValue: val };
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (val instanceof Array) return { arrayValue: { values: val.map(fsValue) } };
  if (typeof val === "object") {
    return { mapValue: { fields: Object.fromEntries(Object.entries(val).map(([k, v]) => [k, fsValue(v)])) } };
  }
  return { stringValue: String(val) };
}

function parseFs(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if ("stringValue" in v) out[k] = v.stringValue;
    else if ("integerValue" in v) out[k] = Number(v.integerValue);
    else if ("booleanValue" in v) out[k] = v.booleanValue;
    else if ("nullValue" in v) out[k] = null;
    else if ("arrayValue" in v) out[k] = (v.arrayValue.values || []).map((x) => parseFs(x.mapValue?.fields || { _: x })?._ ?? Object.values(x)[0]);
    else if ("mapValue" in v) out[k] = parseFs(v.mapValue.fields || {});
    else if ("timestampValue" in v) out[k] = v.timestampValue;
    else out[k] = null;
  }
  return out;
}

async function fsGet(path, idToken) {
  if (ON_AWS) {
    const r = await awsDb("get", { paths: [path] }, idToken);
    if (!r.ok) throw new Error(`Firestore GET ${path} failed: ${r.status}`);
    const d = r.docs?.[0];
    return d && d.exists ? awsPlain(d.data) : {}; // no document: treated as empty, as below
  }
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
  if (res.status === 404) return {};  // Document doesn't exist yet — treat as empty
  if (!res.ok) throw new Error(`Firestore GET ${path} failed: ${res.status}`);
  const doc = await res.json();
  return parseFs(doc.fields || {});
}

// PATCH a subset of fields on an existing document
async function fsPatch(path, data, idToken) {
  // The named fields are replaced, the rest of the document kept, and the document made if it is not there.
  if (ON_AWS) return (await awsDb("write", { ops: [{ type: "set", path, data: awsWire(data), options: { mergeFields: Object.keys(data) } }] }, idToken)).ok;
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, fsValue(v)]));
  const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join("&");
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}?${mask}`;
  const res = await fetch(url, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  return res.ok;
}

// Run a Firestore structured query under a parent document path
// (empty filters = list the whole collection)
async function fsQuery(parentPath, collectionId, filters, idToken, limit = null) {
  if (ON_AWS) {
    const r = await awsDb("query", { query: { parent: `${parentPath}/${collectionId}`, filters: (filters || []).map(awsFilter), ...(limit ? { limit } : {}) } }, idToken);
    return (r.ok && Array.isArray(r.docs) ? r.docs : []).map((d) => ({ id: d.id, ...awsPlain(d.data || {}) }));
  }
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${parentPath}:runQuery`;
  const structuredQuery = { from: [{ collectionId }] };
  if (filters && filters.length) {
    structuredQuery.where = filters.length === 1 ? filters[0] : {
      compositeFilter: { op: "AND", filters },
    };
  }
  if (limit) structuredQuery.limit = limit;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery }),
  });
  const results = await res.json();
  return (Array.isArray(results) ? results : [])
    .filter(r => r.document)
    .map(r => {
      const id = r.document.name.split("/").pop();
      return { id, ...parseFs(r.document.fields || {}) };
    });
}

// ─── Cloud Function call ──────────────────────────────────────────────────────

// Number the filled answers and the open items (`order`) as their fields sit on
// the page, one sequence for both. Entries found on the page (by name, id or
// label) are sorted by position among themselves; the rest (an earlier Workday
// page, a form-level note) keep the place they were reported in.
async function orderByForm(payload, sender) {
  const log = payload.answersLog && typeof payload.answersLog === "object" && !Array.isArray(payload.answersLog) ? payload.answersLog : {};
  const att = Array.isArray(payload.needsAttention) ? payload.needsAttention : [];
  const items = [...Object.entries(log).map(([key, v]) => ({ key, label: v?.label || "" })), ...att.map((a) => ({ key: a?.path || "", label: a?.label || "" }))];
  if (!items.length) return;
  let pos = items.map(() => -1);
  if (sender?.tab?.id != null) {
    try {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
        args: [items],
        func: (list) => {
          const all = [...document.querySelectorAll("body *")];
          const index = new Map(all.map((el, i) => [el, i]));
          const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
          const labels = all.filter((el) => /^(LABEL|LEGEND|H3|H4|P|SPAN|DIV)$/.test(el.tagName) && el.children.length <= 3);
          const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));
          return list.map(({ key, label }) => {
            const k = String(key || "").replace(/^(rescue|consent):/, "");
            let el = null;
            if (k && !/^(rescue|consent):/.test(key)) {
              try { el = document.getElementsByName(k)[0] || document.getElementById(k) || document.querySelector(`[name="${esc(k)}"],[id="${esc(k)}"],[data-automation-id="${esc(k)}"],[name$="[${esc(k)}]"]`); } catch (_) { el = null; }
            }
            const want = norm(label || k).slice(0, 80);
            if (!el && want.length > 2) el = labels.find((x) => { const t = norm(x.textContent); return t && t.length < 400 && (t === want || t.startsWith(want) || (want.length > 20 && t.includes(want))); }) || null;
            return el && index.has(el) ? index.get(el) : -1;
          });
        },
      });
      if (Array.isArray(res?.result) && res.result.length === items.length) pos = res.result;
    } catch (_) { /* the page is gone or not ours: keep the reported order */ }
  }
  const slots = pos.map((p, i) => (p >= 0 ? i : -1)).filter((i) => i >= 0);
  const found = [...slots].sort((a, b) => pos[a] - pos[b]);
  const order = items.map((_, i) => i);
  slots.forEach((slot, n) => { order[found[n]] = slot; });
  Object.keys(log).forEach((key, i) => { log[key] = { ...log[key], order: order[i] }; });
  const off = Object.keys(log).length;
  if (att.length) payload.needsAttention = att.map((a, i) => ({ ...a, order: order[off + i] }));
}

// Send one ledger event to recordApplication. Fills in job metadata from the
// cached pendingJob when the content script did not have it.
async function recordApplicationEvent(message, sender) {
  const { idToken } = await getFreshToken();
  const { pendingJob } = await new Promise((r) => chrome.storage.session.get("pendingJob", r));
  const job = pendingJob && (!message.postingId || jobMatchesExternalId(pendingJob, message.postingId)) ? pendingJob : null;
  const event = message.event || (message.type === "APPLICATION_DONE" ? "submitted" : "start");
  const payload = {
    event,
    formKey: message.formKey || "",
    source: message.source || "",
    org: message.org || "",
    postingId: message.postingId || "",
    applyUrl: message.applyUrl || sender?.tab?.url || "",
    jobId: message.jobId || job?.id || "",
    jobTitle: message.jobTitle || job?.title || "",
    companyName: message.companyName || job?.companyName || "",
    extensionVersion: chrome.runtime.getManifest().version,
  };
  for (const k of ["answersLog", "needsAttention", "filledCount", "totalFields", "requiredTotal", "flow", "schemaSource", "reasons", "error", "force", "reason"]) {
    if (message[k] !== undefined) payload[k] = message[k];
  }
  // The Applications page lists what was filled and what is left in the form's own order.
  if (payload.answersLog || payload.needsAttention) await orderByForm(payload, sender).catch(() => {});
  const res = await fetch(`${FUNCTIONS_BASE}/recordApplication`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ data: payload }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(json.error?.message || `recordApplication ${res.status}`);
  if (event === "submitted") await chrome.storage.session.remove("pendingJob");
  return json.result || {};
}

async function callMapFormFields(fields, jobTitle, companyName, jobLocationName, jobWorkplaceType, idToken, errorContext) {
  const res = await fetch(`${FUNCTIONS_BASE}/mapFormFields`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ data: { fields, jobTitle, companyName, jobLocationName, jobWorkplaceType, errorContext: errorContext || null } }),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error?.message || "mapFormFields failed");
  return json.result?.mappings || {};
}

// Compute a full Greenhouse application (answers + resume + cover letter).
async function callPrepareGreenhouse(token, id, idToken, auto = false, force = false) {
  const res = await fetch(`${FUNCTIONS_BASE}/prepareGreenhouseApplication`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ data: { token, id, auto, ...(force ? { force: true } : {}) } }),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error?.message || "prepareGreenhouseApplication failed");
  return json.result;
}
// A stored pendingJob belongs to the page being filled only if it references
// that page's Ashby job UUID (externalId, or inside its apply URL). A leftover
// job from a previous application must never leak into this one — its
// companyName/title would poison the AI's "Why <company>?" answers.
function jobMatchesExternalId(job, externalId) {
  if (!job || !externalId) return false;
  const id = externalId.toLowerCase();
  return [job.externalId, job.absolute_url, job.jobUrl, job.url]
    .some((v) => typeof v === "string" && v.toLowerCase().includes(id));
}

// Authoritative job info straight from Ashby's public GraphQL — the fallback
// when the job never entered Firestore (e.g. the apply page was opened from a
// LinkedIn/external link rather than the JobWatch queue).
async function fetchAshbyPostingInfo(org, jobPostingId) {
  const gql = (op, query, variables) =>
    fetch(`https://jobs.ashbyhq.com/api/non-user-graphql?op=${op}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operationName: op, variables, query }),
    }).then((r) => r.json());
  const [posting, orgRes] = await Promise.all([
    gql(
      "ApiJobPosting",
      "query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) { jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) { title locationName workplaceType } }",
      { organizationHostedJobsPageName: org, jobPostingId }
    ),
    gql(
      "ApiOrganizationFromHostedJobsPageName",
      "query ApiOrganizationFromHostedJobsPageName($organizationHostedJobsPageName: String!) { organization: organizationFromHostedJobsPageName(organizationHostedJobsPageName: $organizationHostedJobsPageName) { name } }",
      { organizationHostedJobsPageName: org }
    ),
  ]);
  const p = posting?.data?.jobPosting || {};
  return {
    externalId: jobPostingId,
    title: p.title || "",
    companyName: orgRes?.data?.organization?.name || "",
    locationName: p.locationName || "",
    workplaceType: p.workplaceType || "",
  };
}

// ─── Proactive Ashby job prefetch ────────────────────────────────────────────
// Fires as soon as any Ashby application page finishes loading.
// Looks up the job in Firestore by externalId and caches it as pendingJob so
// the content script always has the full job document (incl. locationName)
// ready the moment it sends GET_FILL_DATA — even if the service worker restarted.

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;
  const url = tab.url || "";
  // Match: https://jobs.ashbyhq.com/{org}/{uuid}/application[?...]
  //        https://jobs.lever.co/{site}/{uuid}/apply  (Lever postings carry the same UUID as externalId)
  const uuidMatch = url.match(
    /jobs\.ashbyhq\.com\/[^/]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i
  ) || url.match(
    /jobs\.(?:eu\.)?lever\.co\/[^/]+\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i
  );
  if (!uuidMatch) return;

  const externalId = uuidMatch[1];
  console.log("[JobWatch] application page detected — prefetching job:", externalId);

  (async () => {
    try {
      const { idToken, uid } = await getFreshToken();
      // The job list is one list, kept under the owner's account and readable by every signed-in account. (It was
      // looked for under the person's own account, where only the owner has it: nobody else's page got its job.)
      const jobs = await fsQuery(
        `users/${ADMIN_UID}`,
        "jobs",
        [{ fieldFilter: { field: { fieldPath: "externalId" }, op: "EQUAL", value: { stringValue: externalId } } }],
        idToken,
        1
      );
      if (jobs.length) {
        const job = jobs[0];
        await chrome.storage.session.set({ pendingJob: job });
        console.log("[JobWatch] pendingJob pre-loaded:", job.title, "| location:", job.locationName);
      } else {
        console.warn("[JobWatch] No Firestore job found for externalId:", externalId);
        // Don't leave a previous application's pendingJob lying around — it
        // would be used to fill THIS page with the wrong company's answers.
        const { pendingJob } = await new Promise((r) => chrome.storage.session.get("pendingJob", r));
        if (pendingJob && !jobMatchesExternalId(pendingJob, externalId)) {
          await chrome.storage.session.remove("pendingJob");
          console.warn("[JobWatch] Cleared stale pendingJob:", pendingJob.companyName, "|", pendingJob.title);
        }
      }
    } catch (err) {
      console.warn("[JobWatch] Prefetch failed:", err.message);
    }
  })();
});

// ─── Add feed (popup → Firestore) ────────────────────────────────────────────
// Feeds live under the admin user, same path the web app's Feeds page uses.

const ADMIN_UID = "7Tojjo8l5PZIYctPmdwncf7PC133";

function companyToSlug(name) {
  return (name || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
}

function buildFeedUrl(source, slug) {
  if (source === "ashby") return `https://api.ashbyhq.com/posting-api/job-board/${slug}`;
  return `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`;
}

// POST to a collection → creates a document with an auto-generated ID
// Traces of a form's steps are for looking into a run afterwards. They were kept for good (some twenty a Workday
// application); now each carries the day the server may remove it.
const TRACE_COLLECTIONS = new Set(["workdayTraces", "oracleTraces"]);
const TRACE_KEEP_MS = 45 * 24 * 3600 * 1000;
async function fsAdd(parentPath, collectionId, data, idToken) {
  if (TRACE_COLLECTIONS.has(collectionId) && data && !data.expireAt) data = { ...data, expireAt: new Date(Date.now() + TRACE_KEEP_MS) };
  if (ON_AWS) {
    const id = awsNewId();
    const r = await awsDb("write", { ops: [{ type: "create", path: `${parentPath}/${collectionId}/${id}`, data: awsWire(data) }] }, idToken);
    if (!r.ok) throw new Error(`Firestore ADD ${parentPath}/${collectionId} failed: ${r.status}`);
    return { name: `${parentPath}/${collectionId}/${id}` };
  }
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, fsValue(v)]));
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${parentPath}/${collectionId}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Firestore ADD ${parentPath}/${collectionId} failed: ${res.status}`);
  return res.json();
}

// ─── Auto-add feeds from the pages you open (admin) ──────────────────────────
// Opening any job page on a supported board adds that company's board as a
// feed, the same document the Feeds page writes, then pulls in its last three
// days of openings. Replaces the popup's manual Company / Job Board / Add Feed.


/** { source, slug, url, check? } for a page on a supported board, else null. */
function feedFromUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const slugOk = (x) => !!x && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(x);
  if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(host)) {
    const token = (u.searchParams.get("for") || (parts[0] !== "embed" ? parts[0] : "") || "").toLowerCase();
    if (!slugOk(token)) return null;
    return { source: "greenhouse", slug: token, url: buildFeedUrl("greenhouse", token), check: `https://boards-api.greenhouse.io/v1/boards/${token}/jobs`, count: (j) => j?.jobs?.length || 0 };
  }
  if (host === "jobs.ashbyhq.com") {
    const org = (parts[0] || "").toLowerCase();
    if (!slugOk(org) || org === "api") return null;
    return { source: "ashby", slug: org, url: buildFeedUrl("ashby", org), check: buildFeedUrl("ashby", org), count: (j) => j?.jobs?.length || 0 };
  }
  let m = host.match(/^jobs\.(eu\.)?lever\.co$/);
  if (m) {
    const slug = parts[0];
    if (!slugOk(slug)) return null;
    return { source: "lever", slug, url: `https://jobs.${m[1] || ""}lever.co/${slug}` };
  }
  m = host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/);
  if (m) {
    if (parts.length && /^[a-z]{2}-[a-z]{2}$/i.test(parts[0])) parts.shift();
    const site = parts[0];
    if (!site || site === "wday") return null;
    return { source: "workday", slug: m[1], url: `https://${host}/${site}` };
  }
  if (/\.oraclecloud\.com$/.test(host)) {
    const o = u.pathname.match(/\/hcmUI\/CandidateExperience\/[a-z]{2}(?:-[A-Z]{2})?\/sites\/([^/?#]+)/i);
    return o ? { source: "oracle", slug: host.split(".")[0], url: `https://${host}/hcmUI/CandidateExperience/en/sites/${o[1]}` } : null;
  }
  if (host === "apply.workable.com") {
    const slug = (parts[0] || "").toLowerCase();
    if (!slugOk(slug) || ["j", "api"].includes(slug)) return null;
    return { source: "workable", slug, url: `https://apply.workable.com/${slug}` };
  }
  if (/^(jobs|careers)\.smartrecruiters\.com$/.test(host)) {
    const slug = parts[0] === "oneclick-ui" ? parts[2] : parts[0];
    if (!slugOk(slug)) return null;
    return { source: "smartrecruiters", slug, url: `https://jobs.smartrecruiters.com/${slug}` };
  }
  m = host.match(/^([a-z0-9-]+)\.bamboohr\.com$/);
  if (m && !["www", "api", "app"].includes(m[1])) return { source: "bamboohr", slug: m[1], url: `https://${m[1]}.bamboohr.com/careers` };
  return null;
}

/** A readable company name: from the tab title when it says, else the slug. */
function companyFromTab(title, slug) {
  const t = String(title || "").trim();
  const pick = t.match(/ at ([^|–—]+?)\s*$/) || t.match(/ @ ([^|–—]+?)\s*$/) || t.match(/^Jobs at ([^|–—]+)/i) || t.match(/^([^|–—-]+?) (?:Careers|Jobs)\b/i);
  const name = pick?.[1]?.trim();
  if (name && name.length <= 60 && !/^(job application|apply|careers?)$/i.test(name)) return name;
  return String(slug || "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

let feedCache = { at: 0, urls: new Set() };
const feedInFlight = new Set();

async function autoAddFeed(tabUrl, tabTitle) {
  const f = feedFromUrl(tabUrl);
  if (!f) return;
  const key = f.url.toLowerCase();
  if (feedInFlight.has(key)) return;
  const { jwUid } = await getStoredAuth();
  if (jwUid !== ADMIN_UID) return; // feeds are the admin's
  const { jwFeedSeen = [] } = await chrome.storage.local.get("jwFeedSeen");
  if (jwFeedSeen.includes(key)) return; // already checked on an earlier visit
  feedInFlight.add(key);
  try {
    const { idToken } = await getFreshToken();
    if (Date.now() - feedCache.at > 10 * 60 * 1000) {
      const existing = await fsQuery(`users/${ADMIN_UID}`, "feeds", [], idToken);
      feedCache = { at: Date.now(), urls: new Set(existing.map((x) => String(x.url || "").toLowerCase())) };
    }
    const remember = async () => chrome.storage.local.set({ jwFeedSeen: [key, ...jwFeedSeen].slice(0, 2000) });
    if (feedCache.urls.has(key)) { await remember(); return; } // present (or archived on purpose)
    // Slug boards: only a board that answers with jobs.
    if (f.check) {
      const r = await fetch(f.check).catch(() => null);
      const json = r?.ok ? await r.json().catch(() => null) : null;
      if (!json || f.count(json) === 0) { console.log("[JobWatch] auto feed: no jobs at", f.check); await remember(); return; }
    }
    const company = companyFromTab(tabTitle, f.slug);
    const added = await fsAdd(`users/${ADMIN_UID}`, "feeds", {
      company, url: f.url, source: f.source, createdAt: new Date(), archivedAt: null, lastCheckedAt: null, lastError: null, addedBy: "extension",
    }, idToken);
    feedCache.urls.add(key);
    await remember();
    const feedId = String(added?.name || "").split("/").pop();
    console.log("[JobWatch] auto feed added:", company, f.source, f.url);
    // Bring in the last three days' openings, as the Feeds page does.
    if (feedId) fetch(`${FUNCTIONS_BASE}/runSyncNow?feedIds=${encodeURIComponent(feedId)}&lookbackHours=72`, { headers: { Authorization: `Bearer ${idToken}` } }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ color: "#1a1919" });
    chrome.action.setBadgeText({ text: "+1" });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 8000);
  } catch (err) {
    console.warn("[JobWatch] auto feed failed:", err.message);
  } finally {
    feedInFlight.delete(key);
  }
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !/^https:/.test(tab.url || "")) return;
  autoAddFeed(tab.url, tab.title);
  autoLeverThanks(tabId, tab.url).catch(() => {});
  autoThanksPage(tabId, tab.url).catch(() => {});
  ghConfirmationPage(tabId, tab.url).catch(() => {});
  workdayCompletedPage(tabId, tab.url).catch(() => {});
});

// One "submitted" per application: the confirmation page is seen by both
// ghConfirmationPage and autoThanksPage, and the page's own script may have
// reported it already (review, 2026-12-05). In memory: the ledger ignores the
// rare repeat that crosses a worker restart.
const submittedSeen = new Map(); // key -> when
function submittedFirst(key, windowMs) {
  const now = Date.now();
  for (const [k, at] of submittedSeen) if (now - at > 30 * 60 * 1000) submittedSeen.delete(k);
  const at = submittedSeen.get(key);
  if (at && now - at < windowMs) return false;
  submittedSeen.set(key, now);
  return true;
}
/** The runner's own "submitted" for a tab, unless this tab reported one in the last few minutes. */
async function ledgerSubmittedOnce(tabId, payload) {
  if (tabId != null && !submittedFirst(`tab:${tabId}`, 5 * 60 * 1000)) return null;
  return callFunction("recordApplication", payload);
}

/** Workday after Submit: Candidate Home at /jobTasks/completed/application
 *  (NVIDIA, HP, 2026-11-10). The content script that pressed Submit is gone by
 *  then, so the runner records it here: the job's own company only; a tab
 *  that reached another company's page is not this job's submission. */
async function workdayCompletedPage(tabId, url) {
  if (!/myworkday(jobs|site)\.com\/.*jobTasks\/completed\/application/i.test(url || "")) return;
  const job = await autoJobForTab(tabId);
  if (!job || job.source !== "workday") return;
  if (workdayTenantOf(url) !== workdayTenantOf(job.applyUrl || "")) {
    await autoFinish({ status: "needs_attention", note: `this tab reached another company's Workday page (${workdayTenantOf(url)}): check your applications there` }, tabId);
    return;
  }
  await ledgerSubmittedOnce(tabId, { event: "submitted", applyUrl: job.applyUrl, jobId: job.jobId, jobTitle: job.title, companyName: job.companyName }).catch((e) => console.warn("[JobWatch] ledger(submitted) failed:", e.message));
  try {
    const { idToken, uid } = await getFreshToken();
    await fsAdd(`users/${uid}`, "workdayTraces", { kind: "result", tenant: workdayTenantOf(url), jobId: job.jobId, companyName: job.companyName || "", title: job.title || "", test: !!job.test, url: String(url).slice(0, 500), at: new Date().toISOString(), version: chrome.runtime.getManifest().version, json: JSON.stringify({ status: "submitted", note: "Workday shows the application as completed", page: url }) }, idToken);
  } catch (_) { /* best effort */ }
  await autoFinish({ status: "submitted", note: "" }, tabId);
}

/** Greenhouse's confirmation page names the form it confirms
 *  (/embed/job_app/confirmation?for=<board>&token=<job>), so reaching it is a
 *  submission no matter who pressed Submit: the runner, or the person
 *  finishing a "needs you" tab by hand. Until 2026-11-02 only the runner's own
 *  submits were recorded; 20 real applications that day were logged as
 *  "the tab was closed" or "needs you", and the duplicate guard did not know
 *  about them. Recorded once per page load; the ledger ignores repeats. */
async function ghConfirmationPage(tabId, url) {
  // The embedded form's confirmation (…/embed/job_app/confirmation?for=&token=) and the hosted board's own
  // (job-boards.greenhouse.io/<board>/jobs/<id>/confirmation). The hosted one was not watched: a Reddit application
  // filled from the Jobs page was accepted, never recorded, and auto-apply opened it again (2026-12-07).
  let board = null, token = null;
  if (/greenhouse\.io\/embed\/job_app\/confirmation\?/i.test(url || "")) {
    const params = new URL(url).searchParams;
    board = params.get("for"); token = params.get("token");
  } else {
    const m = String(url || "").match(/^https:\/\/(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\/([^/?#]+)\/jobs\/(\d+)\/confirmation\b/i);
    if (m) { board = m[1]; token = m[2]; }
  }
  if (!board || !token) return;
  const applyUrl = `https://job-boards.greenhouse.io/embed/job_app?for=${board}&token=${token}`;
  const job = await autoJobForTab(tabId);
  await ledgerSubmittedOnce(tabId, {
    event: "submitted", applyUrl,
    ...(job ? { jobId: job.jobId, jobTitle: job.title, companyName: job.companyName } : {}),
  }).catch((e) => console.warn("[JobWatch] ledger(submitted) failed:", e.message));
  // The runner's own job: finish it as submitted (autoThanksPage may have already).
  if (job) { await autoFinish({ status: "submitted", note: "" }, tabId); return; }
  // A job the runner left for the person: the popup counts it as submitted
  // now, and its tab closes like the runner's own.
  const sameForm = (u) => { try { const q = new URL(u).searchParams; return q.get("for") === board && q.get("token") === token; } catch (_) { return false; } };
  await finishedByHand(tabId, sameForm);
}

/** After the form pressed Submit (AUTO_SUBMITTING), a new page in the job's
 *  tab that thanks the applicant is the submission. Greenhouse (and some
 *  Ashby boards) leave the form for a confirmation page, which ends the
 *  content script that was waiting for it, so the runner records it here. */
async function autoThanksPage(tabId, url) {
  const auto = await autoJobForTab(tabId);
  // A tab the person filled from the Jobs page (Autofill) pressed Submit too: its thank-you page is its submission.
  const byHand = auto ? null : await handSubmitFor(tabId);
  const job = auto || byHand;
  if (!job?.submittingAt || Date.now() - job.submittingAt > 10 * 60 * 1000) return;
  // Every frame: a Greenhouse form embedded on a careers page confirms inside its iframe.
  const frames = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => {
      const text = (document.body?.innerText || "").slice(0, 6000);
      // Rippling (2026-12-05): its apply link carries "step=confirmation" only
      // on the page that follows an accepted application, and that page says
      // "You have successfully applied to <job>" (the page's own string) with
      // no form. Both are asked for here: the link alone is never a thank-you.
      if (/(^|\.)rippling\.com$/.test(location.hostname)) {
        let said = "You have successfully applied to";
        try {
          const n = JSON.parse(document.getElementById("__NEXT_DATA__")?.textContent || "null")?.props?.pageProps?._nextI18Next;
          const store = n?.initialI18nStore || {};
          const tpl = (store[n?.initialLocale] || store[Object.keys(store)[0]] || {})?.atsFe?.atsFe?.page?.jobApplication?.successfullyApplied;
          if (tpl) said = String(tpl).replace(/\{\{[^}]*\}\}.*$/, "").trim() || said;
        } catch (_) { /* the English sentence */ }
        const norm = (t) => String(t).replace(/\s+/g, " ").toLowerCase();
        return { form: !!document.querySelector("[data-testid=field], button[type=submit]"), thanks: new URLSearchParams(location.search).get("step") === "confirmation" && norm(text).includes(norm(said)) };
      }
      const form = !!document.querySelector("#application_form, form#application-form, input[id^='question_'], #first_name, .ashby-application-form-container");
      return { form, thanks: /confirmation|thank/i.test(location.href) || /thank you for (applying|your (application|interest))|thanks for applying|application (has been |was )?(successfully )?(submitted|received)|we('ve| have) received your application|successfully submitted/i.test(text) };
    },
  }).catch(() => []);
  const seen = frames.map((f) => f?.result).filter(Boolean);
  if (!seen.some((r) => r.thanks) || seen.some((r) => r.form)) return;
  if (byHand) {
    await ledgerSubmittedOnce(tabId, { event: "submitted", applyUrl: byHand.applyUrl }).catch((e) => console.warn("[JobWatch] ledger(submitted) failed:", e.message));
    await chrome.storage.session.remove(`jwHandSubmit:${tabId}`).catch(() => {});
    return;
  }
  await ledgerSubmittedOnce(tabId, { event: "submitted", applyUrl: job.applyUrl, jobId: job.jobId, jobTitle: job.title, companyName: job.companyName }).catch((e) => console.warn("[JobWatch] ledger(submitted) failed:", e.message));
  await autoFinish({ status: "submitted", note: "" }, tabId);
}
/** The form a tab outside auto-apply pressed Submit on, kept for ten minutes: { applyUrl, submittingAt }. */
async function handSubmitFor(tabId) {
  if (tabId == null) return null;
  const key = `jwHandSubmit:${tabId}`;
  const { [key]: v } = await chrome.storage.session.get(key).catch(() => ({}));
  return v && v.applyUrl ? v : null;
}

/** Lever leaves the form for a separate /thanks page after Submit: that is the submission. */
async function autoLeverThanks(tabId, url) {
  if (!/jobs\.(eu\.)?lever\.co\/[^/]+\/[0-9a-f-]{36}\/thanks/i.test(url)) return;
  const job = await autoJobForTab(tabId);
  if (!job) return;
  await ledgerSubmittedOnce(tabId, { event: "submitted", applyUrl: job.applyUrl, jobId: job.jobId, jobTitle: job.title, companyName: job.companyName }).catch((e) => console.warn("[JobWatch] ledger(submitted) failed:", e.message));
  await autoFinish({ status: "submitted", note: "" }, tabId);
}

// ─── Unattended auto-apply (Ashby, Greenhouse, Lever, Workday, Rippling) ───────────
// Works through getAutoApplyQueue one job at a time in a background tab: the
// tailored resume is made first (tailoredResumeFile), the page's content
// script fills the form, submits when nothing is left for the person, enters
// Greenhouse's emailed security code from Gmail, and reports back
// (AUTO_RESULT). Anything it cannot finish stays open in its tab and is
// listed in the popup. State lives in chrome.storage.local so a restarted
// service worker carries on; a one-minute alarm keeps the loop alive.
//
// Always on: when the queue runs dry the runner reads the server's apply signal
// (one document, applySignal below) on every tick, at least once a minute, and
// fetches the queue and starts the new job when it moved; starts again when the browser opens,
// and keeps the computer awake while it is on (chrome.power). Failed jobs are
// retried on their own (30 minutes, then 2 hours; three tries in all; closed
// postings never). A job that needed the person is retried once they add a
// saved answer on the Profile page, if its tab was closed.
//
// Workday (2026-11-10): only with a Workday password saved in the popup. The
// page signs in, or makes the company's account and opens the verification
// link from Gmail, fills every step, presses Save and Continue, and stops on
// the Review page ("review": ready to submit, the tab stays open for the
// person to check and press Submit). At most WORKDAY_MAX_REVIEW wait at once.
//
// Rippling (2026-12-05): queue items carry source "rippling" and the
// application step's link (ats.rippling.com/<board>/jobs/<uuid>/apply
// ?step=application). The tab is filled by content/universal.js over
// lib/rippling-dom.js, which presses Apply through the shared Submit flow
// and reports back like the other boards (AUTO_RESULT). One Rippling tab at a
// time (RIPPLING_MAX_PARALLEL): every board there is one site behind one
// Cloudflare check.

const AUTO_KEY = "jwAuto";
const AUTO_JOB_TIMEOUT_MS = 15 * 60 * 1000;
const AUTO_STALL_MS = 5 * 60 * 1000; // a non-Workday job with no recorded step for this long has stalled
const PERSON_ONLY = /assessment|reference #|references|transcript|refuses the saved workday password|cover letter|portfolio upload|writing sample|\b(cac|badge|security clearance)\b|an id or licence number|social security number|a certification number/i;
const WORKDAY_DOWN = /workday is currently unavailable|workday[-_ ]maintenance|application system maintenance|down for (scheduled )?maintenance/i;
const WORKDAY_JOB_TIMEOUT_MS = 25 * 60 * 1000; // account, verification email and five or six steps
const WORKDAY_MAX_REVIEW = 5; // Workday applications waiting on Review before more start
const AUTO_GAP_MS = [1500, 3000]; // back to back: just long enough for the tab to close
const AUTO_IDLE_MS = 15 * 60 * 1000; // no apply signal on the server: the queue is fetched again at least this often
const AUTO_SIGNAL_IDLE_MS = 15 * 60 * 1000; // with the apply signal: the queue is fetched again this often when the signal did not move (never more often than before the signal)
const AUTO_POLL_MS = 20 * 1000; // nothing to do: check whether the job list changed this often (2026-11-11: 60 s → 20 s, new jobs start sooner)
const AUTO_RETRY_MS = [30 * 60 * 1000, 2 * 60 * 60 * 1000]; // after the 1st and 2nd failure
const AUTO_MAX_TRIES = 3;
// An application that stopped on an ERROR (the page did not load, Submit was not confirmed, a step timed out) is
// tried again 3 minutes later, then after 30 minutes and after 2 hours: four tries. What stops a form that way has
// usually passed in minutes, and the first retry used to wait 30 (the retried ones were submitted 14 to 32 minutes
// after their first start on Ashby and Greenhouse, 38 minutes or more on Workday; 2026-12-29, the owner: "do
// everything"). One that NEEDS THE PERSON keeps 30 minutes and 2 hours, three tries: what blocks it is still
// there 3 minutes later, and the same blocker twice parks it for the person.
const AUTO_ERROR_RETRY_MS = [3 * 60 * 1000, 30 * 60 * 1000, 2 * 60 * 60 * 1000];
const AUTO_TRIES_TOP = Math.max(AUTO_MAX_TRIES, AUTO_ERROR_RETRY_MS.length + 1);
// Not for a job that had already stopped after three tries when this came in: it stays stopped (dozens would
// have started again together the moment the extension updated).
const AUTO_ERROR_LADDER_FROM = Date.parse("2026-12-29T12:00:00Z");
/** How many tries a stopped job gets in all, by how it stopped. */
const maxTriesOf = (r) => (r?.status === "error" && (r.at || 0) >= AUTO_ERROR_LADDER_FROM ? AUTO_ERROR_RETRY_MS.length + 1 : AUTO_MAX_TRIES);
/** The wait before the next try, after `tries` tries that ended in `status`. */
const retryWaitOf = (status, tries) => { const l = status === "error" ? AUTO_ERROR_RETRY_MS : AUTO_RETRY_MS; return l[Math.max(Number(tries) || 1, 1) - 1] || l[l.length - 1]; };
const AUTO_MAX_OPEN = 3; // "needs you" tabs left open at once
const AUTO_PARALLEL = 3; // Greenhouse, Ashby, Lever… jobs applied to at the same time, each in its own tab
// Workday, Oracle and Rippling (several minutes a job, one at a time each) run in lanes of their own beside those
// three, so a quick Greenhouse or Ashby job never waits behind them (the owner, 2026-12-11).
const SLOW_LANES = new Set(["workday", "oracle", "rippling"]);
// Workday: two forms at once, each on a different company's site (autoNextJob keeps one tab per site: two on one
// site share its sign-in and one stalls). A form takes about 5 minutes and there was one at a time, so of the
// Workday applications of Dec 15-28, 46% waited over a minute for their turn, 24% over 5 minutes and 8% over 30.
// Each tab has its own focus emulation and its own verification email by site. It was 1 since 2026-11-11, when
// Workday shared the three slots with the quick boards and one job held a slot for 25 minutes; it has had a
// lane of its own since 2026-12-11.
const WORKDAY_MAX_PARALLEL = 2;
const AUTO_MAX_RUNNING = AUTO_PARALLEL + SLOW_LANES.size + (WORKDAY_MAX_PARALLEL - 1);
const laneOf = (j) => (SLOW_LANES.has(jobBoard(j)) ? jobBoard(j) : "fast");
// Rippling's boards are all ats.rippling.com, behind one Cloudflare Turnstile
// check: one application there at a time (each takes about a minute).
const RIPPLING_MAX_PARALLEL = 1;
// Oracle Recruiting Cloud (2026-12-11): content/oracle.js signs in with the email and the PIN Oracle emails, fills
// every page and presses Submit. One at a time: two runs would wait for PIN emails at once and could take each
// other's code. Not while the ORC test runner (end of this file) is running.
const ORACLE_MAX_PARALLEL = 1;
// One Oracle site at a time, with a gap: JPMorgan's bot check stopped every run after eight applications in an hour
// (2026-12-11). A site whose bot check shows (CAPTCHA, the email step refused) is left alone for hours.
const ORACLE_SITE_GAP_MS = 10 * 60 * 1000;
const ORACLE_BLOCK_PAUSE_MS = 6 * 60 * 60 * 1000;
const ORC_BLOCKED = /CAPTCHA|bot check|rate limit/i;
const ORC_GMAIL = /^Gmail needs reconnecting/;
const orcHostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (_) { return ""; } };
// Gmail's sign-in lapsed (every Oracle PIN read fails): Oracle jobs wait until a silent token works again.
let orcGmailDownAt = 0;
let orcGmailCheckedAt = 0;
async function orcGmailOk() {
  if (!orcGmailDownAt) return true;
  if (Date.now() - orcGmailCheckedAt < 5 * 60 * 1000) return false;
  orcGmailCheckedAt = Date.now();
  try { await gmailToken(false); orcGmailDownAt = 0; return true; } catch (_) { return false; }
}
// Google refusing the saved Gmail sign-in, as its OAuth page and chrome.identity word it. Not the job's doing: a job
// that stopped on it waits (no try used) and starts again by itself once Gmail answers (Washington State University,
// 2026-12-28: its new Workday account's verification email could not be read, twice, and the job was parked for the
// person under "Workday verification email: interaction_required" with nothing said anywhere).
const GMAIL_LAPSED = /interaction[ _]required|login_required|consent_required|account_selection_required|invalid_grant|access_denied|Gmail is not connected/i;
// A result's note that means "Gmail's sign-in lapsed": the page scripts' own wording, and the notes saved before 1.12.193.
const GMAIL_WAIT_NOTE = /^Gmail needs reconnecting|^Workday (verification|reset) email: .*(interaction[ _]required|login_required|consent_required|account_selection_required|invalid_grant|access_denied|Gmail is not connected)/i;
// A job waits on Gmail this many times; after that the same note is an ordinary stop (three tries, then the person).
// Gmail giving a token while its inbox still cannot be read would otherwise start the job again without end.
const GMAIL_WAIT_MAX = 3;
const GMAIL_DOWN_KEY = "jwGmailDown"; // { at, error }: set when Google refuses the silent sign-in, removed when a token comes
let gmailCheckedAt = 0;
let gmailOkLast = false;
/** Whether Gmail answers now (a silent token), asked of Google at most every five minutes. */
async function gmailWorks() {
  if (Date.now() - gmailCheckedAt < 5 * 60 * 1000) return gmailOkLast;
  gmailCheckedAt = Date.now();
  try { await gmailToken(false); gmailOkLast = true; } catch (_) { gmailOkLast = false; }
  return gmailOkLast;
}
/** Gmail was just connected again from the popup: the jobs that waited on it are due now. */
async function gmailReconnected() {
  gmailCheckedAt = Date.now(); gmailOkLast = true;
  orcGmailDownAt = 0;
  await withAutoLock(async () => { const st = await autoState(); if (st.on) { st.nextAt = 0; st.idle = false; await saveAuto(st); } });
  autoTick();
}
/** The board a queued job is on, for the per-board limits: its source, or
 *  its apply link when the source is missing. */
const jobBoard = (j) => (j?.source === "rippling" || /^https:\/\/ats\.rippling\.com\//i.test(j?.applyUrl || "") ? "rippling" : String(j?.source || ""));
const CLOSED_POSTING = /not found|no longer (accepting|available|open)|position (has been )?(filled|closed)|job (is )?closed|posting (was )?(removed|expired|closed)|\b404\b/i;
let autoBusy = false;
// The queue as getAutoApplyQueue last gave it, with what told the runner it was
// current: `signal` (users/{uid}/syncState/applySignal, "at|n") and `stamp`
// (jobsStamp, used only while the server writes no signal). Kept in
// chrome.storage.local ("jwQueue", per account) as well: the service worker
// stops after 30 idle seconds, and with the queue only in memory every restart
// fetched it again (about 4,000 document reads a call).
const QUEUE_KEY = "jwQueue";
const emptyQueue = () => ({ at: 0, list: [], answersUpdatedAt: 0, signal: "", stamp: "" });
let autoQueue = emptyQueue();
let queueLoaded = false;
/** Reads the stored queue once per worker start (and again after an account switch). */
async function loadQueue() {
  if (queueLoaded) return;
  const epoch = accountEpoch;
  const { [QUEUE_KEY]: q } = await chrome.storage.local.get(QUEUE_KEY);
  if (epoch !== accountEpoch || queueLoaded) return; // the account changed during the read, or the queue was dropped
  queueLoaded = true;
  if (q && Array.isArray(q.list) && q.at) autoQueue = { ...emptyQueue(), ...q };
}
/** Forget the queue (a setting that changes it was saved): the next tick fetches it. */
function dropQueue() {
  autoQueue = emptyQueue();
  queueLoaded = true;
  chrome.storage.local.remove(QUEUE_KEY).catch(() => {});
}
loadQueue().catch(() => {});

/** Keep the computer awake while auto-apply is on (the display may still sleep). */
function keepAwake(on) {
  try { if (on) chrome.power.requestKeepAwake("system"); else chrome.power.releaseKeepAwake(); } catch (_) { /* no power API */ }
}

/** Whether a job is due now: never tried, or a failure whose retry time came. */
async function autoDue(j, st) {
  const r = st.results[j.jobId];
  if (!r) return true;
  // A test run (filled to Review, never submitted) does not count for the real
  // job: it runs again, in a fresh tab (Workday, HP were test-filled first).
  if (r.test && !j.test) {
    if (r.tabId) await chrome.tabs.remove(r.tabId).catch(() => {});
    return true;
  }
  // Marked for another try (the sweep, functions/lib/apply/sweep.cjs): a new mark starts it
  // fresh, even after its tries ran out; its old tab closes.
  if (j.retryToken && r.retryToken !== j.retryToken) {
    if (r.tabId) await chrome.tabs.remove(r.tabId).catch(() => {});
    return true;
  }
  // Left on Review before Submit was allowed for it: once more, to submit.
  if (j.submit && r.status === "review" && !r.submit) {
    if (r.tabId) await chrome.tabs.remove(r.tabId).catch(() => {});
    return true;
  }
  // Stopped because Gmail's sign-in had lapsed: again the moment Gmail answers, and not before (each try would ask
  // the company for another email nobody can read).
  if (r.gmailWait) return !!r.dueNow || (Date.now() - (r.at || 0) > 60000 && await gmailWorks());
  if ((r.tries || 1) >= maxTriesOf(r) || r.closed) return false;
  if (r.status === "error") return !!r.dueNow || Date.now() >= (r.retryAt || 0);
  if (r.status === "needs_attention") {
    // Tried again on its own (30 min, then 2 h; three tries in all; an error has its own waits, retryWaitOf), or at
    // once when the person saved a new answer. Its old tab is closed: the job
    // reopens fresh as an auto-apply job.
    const due = !!r.dueNow || autoQueue.answersUpdatedAt > r.at || (!r.personOnly && Date.now() >= r.at + retryWaitOf("needs_attention", r.tries || 1));
    if (!due) return false;
    if (r.tabId) {
      // The person is in that tab right now (finishing it by hand): leave it.
      const tab = await chrome.tabs.get(r.tabId).catch(() => null);
      const win = tab && await chrome.windows.get(tab.windowId).catch(() => null);
      if (tab?.active && win?.focused) return false;
      await chrome.tabs.remove(r.tabId).catch(() => {});
    }
    return true;
  }
  return false;
}

async function autoState() {
  const epoch = accountEpoch; // before the read: a read that straddles a switch is stale too
  const { [AUTO_KEY]: st } = await chrome.storage.local.get(AUTO_KEY);
  // Always on: while the browser is open (and the person signed in), it applies.
  const out = st || { running: [], results: {}, startedAt: Date.now() };
  out.on = true;
  out.results = out.results || {};
  // Up to AUTO_PARALLEL jobs at once, each in its own tab (older state kept one in `current`).
  out.running = Array.isArray(out.running) ? out.running : out.current ? [out.current] : [];
  delete out.current;
  // Keep only what matters: a finished job (submitted, skipped) is forgotten
  // after a day; the server's applications record keeps it from a second
  // application. Jobs still waiting on a retry stay until they are done.
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  // A form left on Review a day ago is the server's record now (the popup's
  // count comes from it); kept here it held 120 "ready" with none on the page.
  // Held on Review by the answer check before 1.12.39 (KLA, Equinix, Booz
  // Allen, 2026-11-19; their tabs stayed open and stopped new Workday jobs):
  // tried once more now, with the fixed answers, in a fresh tab.
  for (const r of Object.values(out.results)) {
    if (r.status !== "review" || !/not submitted(, check|: the answer check failed)/.test(r.note || "")) continue;
    if (r.tabId) chrome.tabs.remove(r.tabId).catch(() => {});
    Object.assign(r, { status: "needs_attention", tabId: null, dueNow: true });
  }
  // Parked for the person by a lapsed Gmail sign-in before 1.12.193 (its tries used up on it): a Gmail wait now, with
  // its tries back, so it starts by itself when Gmail answers. Only those: a result this version saved carries
  // gmailWaits, and one that used up its waits (GMAIL_WAIT_MAX) stays the ordinary stop it became.
  for (const r of Object.values(out.results)) {
    if (r.gmailWait || r.gmailWaits != null || !["needs_attention", "error"].includes(r.status) || !GMAIL_WAIT_NOTE.test(r.note || "")) continue;
    if (r.tabId) chrome.tabs.remove(r.tabId).catch(() => {});
    Object.assign(r, { status: "error", gmailWait: true, gmailWaits: 0, tries: 0, tabId: null, retryAt: 0 });
    delete r.personOnly; delete r.dueNow;
  }
  for (const [id, r] of Object.entries(out.results)) if ((["submitted", "skipped"].includes(r.status) || (r.status === "review" && !r.tabId)) && (r.at || 0) < dayAgo) delete out.results[id];
  // Roles submitted lately (company + title): kept three days, past AUTO_CLEAR.
  for (const [k, v] of Object.entries(out.rolesDone || {})) if ((v?.at || 0) < Date.now() - 3 * 864e5) delete out.rolesDone[k];
  Object.defineProperty(out, "__epoch", { value: epoch, enumerable: false, configurable: true });
  return out;
}
/** "role|company|title" exactly as the server's ledger makes it (functions/lib/
 *  apply/ledger.cjs TAG_PAREN and roleKeyOf, copied: keep the two in step): the
 *  same role posted in several locations is one application. A parenthetical
 *  naming the team stays; one naming a place, work mode or requisition goes. */
const ROLE_TAG_PAREN = /remote|hybrid|on.?site|in.?office|office|\b(us|usa|u\.s\.a?|united states|north america|americas|canada|uk|united kingdom|emea|apac|latam|europe|eu|global|anywhere|worldwide|nationwide)\b|,|\d{3,}|\b(req|requisition|job|id|ref)\b|\b(san francisco|sf|bay area|new york|nyc|seattle|austin|boston|chicago|los angeles|la|denver|atlanta|dallas|houston|miami|portland|san diego|san jose|palo alto|mountain view|menlo park|sunnyvale|washington|dc|philadelphia|pittsburgh|toronto|vancouver|london|dublin|berlin|bangalore|bengaluru|hyderabad|singapore|sydney|tel aviv|remote first)\b|^[a-z]{2}$|\b(contract|temporary|temp|full.?time|part.?time|fte|w2|1099|c2c)\b/;
function roleKeyOf(companyName, jobTitle) {
  const n = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const t = String(jobTitle || "").toLowerCase().replace(/\(([^()]*)\)/g, (m, inner) => (ROLE_TAG_PAREN.test(inner.trim()) ? " " : ` ${inner} `));
  const c = n(String(companyName || "").replace(/\(.*?\)/g, " ")), tt = n(t);
  return c && tt ? `role|${c}|${tt}` : "";
}
const jobRoleKey = (j) => (j ? j.roleKey || roleKeyOf(j.companyName, j.title) : "");
/** Off since 2026-12-27: the owner wants every matched job applied to, the
 *  same title elsewhere included ("its okay even if it applies twice"). Only the
 *  same job is never started twice (busy, results). Kept as the one place to
 *  turn a same-role hold back on. */
function roleTaken() {
  return false;
}
// The old "Feeds" list in the popup is gone: drop what it stored.
chrome.storage.local.remove("jwAutoFeeds").catch(() => {});
// One change to the runner's state at a time: jobs in parallel tabs finish
// whenever they finish, and two read-modify-writes must not cross.
let autoLock = Promise.resolve();
function withAutoLock(fn) {
  const run = autoLock.then(fn, fn);
  autoLock = run.catch(() => {});
  return run;
}
/** Saves the runner's state; a state read before an account switch is dropped
 *  (returns false), so the old account's jobs never land in the new one's. */
async function saveAuto(st) {
  if (st && st.__epoch !== undefined && st.__epoch !== accountEpoch) {
    console.warn("[JobWatch] runner state from before an account switch: not saved");
    return false;
  }
  await chrome.storage.local.set({ [AUTO_KEY]: st });
  return true;
}

async function callFunction(name, data) {
  const { idToken } = await getFreshToken();
  const res = await fetch(`${FUNCTIONS_BASE}/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ data: data || {} }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(json.error?.message || `${name} ${res.status}`);
  return json.result;
}

function notify(title, message) {
  try { chrome.notifications.create({ type: "basic", iconUrl: "icons/icon128.png", title, message: String(message).slice(0, 250) }); } catch (_) { /* notifications are a nicety */ }
}

/** The tailored resume PDF for a job ({ jobId } or { source, externalId }), cached for the session. */
/** What tailoredResumeFile needs for a queued job: its id, and its apply link,
 *  title and company for a job JobWatch no longer holds (read from the board). */
const trRef = (job) => ({ jobId: job.jobId, ...(job.applyUrl ? { applyUrl: job.applyUrl } : {}), ...(job.title ? { title: job.title } : {}), ...(job.companyName ? { companyName: job.companyName } : {}) });
// One request per job at a time: the runner, the next-job warm-up and the form's own ask all want the same
// resume, and each made its own (two finished 6 s apart for one Workday job, 2026-12-07).
const tailoredInFlight = new Map();
function tailoredResumeFor(ref) {
  const key = `tr:${ref.jobId || `${ref.source}|${ref.externalId}`}`;
  const running = tailoredInFlight.get(key);
  if (running) return running;
  const p = tailoredResumeNow(ref, key).finally(() => tailoredInFlight.delete(key));
  tailoredInFlight.set(key, p);
  return p;
}
async function tailoredResumeNow(ref, key) {
  const { [key]: hit } = await chrome.storage.session.get(key);
  if (hit?.pdfBase64) return hit;
  if (hit?.failedAt && Date.now() - hit.failedAt < 10 * 60 * 1000) return { error: hit.error || "failed" };
  try {
    const r = await callFunction("tailoredResumeFile", ref);
    // Session storage holds ~10 MB; each PDF is kept only while its job runs
    // (autoFinishNow removes it). If it is full anyway, drop the other jobs'
    // PDFs: a failed write here ended every later job as "no tailored resume".
    const entry = { [key]: { fileName: r.fileName, pdfBase64: r.pdfBase64, jobId: r.jobId } };
    try { await chrome.storage.session.set(entry); }
    catch (_) {
      const all = await chrome.storage.session.get(null);
      await chrome.storage.session.remove(Object.keys(all).filter((k) => k.startsWith("tr:") && k !== key));
      await chrome.storage.session.set(entry).catch(() => {});
    }
    return r;
  } catch (err) {
    console.warn("[JobWatch] tailored resume unavailable, using the saved resume:", err.message);
    await chrome.storage.session.set({ [key]: { failedAt: Date.now(), error: err.message } });
    return { error: err.message };
  }
}
// The AI account is out of credits: nothing tailored, no AI answers. Auto-apply
// waits instead of sending generic applications (2026-11-03: ran out at 9:30 AM).
// The key itself refused (401 "invalid x-api-key", 2026-12-08 from 10:12 PM PT): the same wait, or every job
// fails at its tailored resume and uses up a try.
const AI_DOWN = /out of credits|credit balance|billing|resource-exhausted|invalid x-api-key|authentication_error|\b401\b/i;
const AI_KEY_BAD = /invalid x-api-key|authentication_error|\b401\b/i;
const AI_DOWN_WAIT_MS = 15 * 60 * 1000;
// ─── Workday in a minimized window: focus emulation ───────────────────────────
// Workday only commits dates (and some other widgets) when the page has focus,
// which a tab in the minimized job window never has: Ohio State, Capital One,
// WellSky and Cadence refused dates they showed (2026-11-10; reproduced in an
// unfocused window, fixed only by focus emulation). For its own Workday
// auto-apply tabs, JobWatch attaches the debugger and turns on
// Emulation.setFocusEmulationEnabled, the switch test browsers use; it detaches
// when the job finishes. The browser shows a "debugging" bar meanwhile.
const focusTabs = new Set();
// Every debugger call is bounded: attaching while a tab navigates (right after a
// sign-in submit) can hang, and a page waiting on it never learned its job (the
// tabs that went silent after signing in, 2026-11-10).
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms))]);
async function focusEmulate(tabId) {
  if (tabId == null || !chrome.debugger) return false;
  try { await within(chrome.debugger.attach({ tabId }, "1.3"), 3000); } catch (e) { if (!/already attached/i.test(e.message || "")) { console.warn("[JobWatch] focus emulation unavailable:", e.message); return false; } }
  focusTabs.add(tabId);
  try { await within(chrome.debugger.sendCommand({ tabId }, "Emulation.setFocusEmulationEnabled", { enabled: true }), 3000); return true; }
  catch (e) { console.warn("[JobWatch] focus emulation failed:", e.message); return false; }
}
function focusRelease(tabId) {
  if (tabId == null || !focusTabs.has(tabId)) return;
  focusTabs.delete(tabId);
  chrome.debugger.detach({ tabId }).catch(() => {});
}
chrome.debugger?.onDetach.addListener((src) => focusTabs.delete(src.tabId));

/** The auto-apply job this tab is working on, or null. */
async function autoJobForTab(tabId) {
  const st = await autoState();
  return (st.on && st.running.find((j) => j.tabId != null && j.tabId === tabId)) || null;
}
/** The person asked to fill a form they already submitted: "#jwforce" on the page (or on the frame the form is in).
 *  Never for an auto-apply tab. The server then computes the whole application, not only "already applied". */
const pageForced = (sender, message) => !message?.auto && /#.*jwforce/.test(`${sender?.url || ""} ${sender?.tab?.url || ""}`);
/** The page's own address without its "#…": for a job JobWatch no longer holds, the tailored resume is made from
 *  the posting read at this address (functions tailoredResumeFile). A form in a frame on a company's own careers page
 *  gives the frame's address, which is the board's: the tab's (orionsleep.com/pages/careers) names no posting, and
 *  Orion Sleep's application went up with the uploaded resume, not a tailored one (nightly audit 2026-12-13). */
const pageUrl = (sender) => String((sender?.frameId ? sender?.url : "") || sender?.tab?.url || sender?.url || "").split("#")[0];
/** Start making the job's tailored resume (runs alongside the answers). */
function startTailored(sender, ref) {
  const jobP = autoJobForTab(sender?.tab?.id).catch(() => null);
  // Opened by hand: the page's address goes with the request, so an expired job still gets its tailored resume (a
  // forced second try at a four-day-old job had none and went up without a resume, Pelico, 2026-12-11).
  const byHand = { ...ref, ...(!ref.applyUrl && /^https?:/.test(pageUrl(sender)) ? { applyUrl: pageUrl(sender) } : {}) };
  const p = jobP.then((job) => tailoredResumeFor(job ? trRef(job) : byHand));
  p.jwAutoP = jobP.then(Boolean);
  return p;
}
/** Swap the saved resume for the job's tailored one in a computed application. */
async function withTailoredResume(data, tailoredP) {
  if (!data || data.alreadyApplied) return data;
  const t = await tailoredP.catch(() => null);
  if (t?.pdfBase64) return { ...data, resumeB64: t.pdfBase64, resumeName: t.fileName, resumeTailored: true };
  // An auto-apply job only goes out with its tailored resume (the tab now opens while the resume is still being
  // made, so this is where a missing one stops the fill; the runner ends the job as an error and tries later).
  if (tailoredP.jwAutoP && (await tailoredP.jwAutoP.catch(() => false))) throw new Error(`no tailored resume: ${String(t?.error || "not made").slice(0, 200)}`);
  return data;
}

/** When the job list or the match scores last changed (two one-field reads):
 *  a new value means new jobs, so the queue is fetched again at once. Used only
 *  while the server writes no apply signal (applySignal below). */
async function jobsStamp() {
  try {
    const { idToken, uid } = await getFreshToken();
    const one = async (path) => {
      if (ON_AWS) { const d = (await awsDb("get", { paths: [path], fields: ["updatedAt"] }, idToken)).docs?.[0]; return d && d.exists ? String(awsPlain(d.data)?.updatedAt ?? "") : ""; }
      const r = await fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${path}?mask.fieldPaths=updatedAt`, { headers: { Authorization: `Bearer ${idToken}` } });
      return r.ok ? (await r.json())?.fields?.updatedAt?.timestampValue || "" : "";
    };
    const [jobs, scores] = await Promise.all([one(`users/${ADMIN_UID}/aggregations/recentJobs`), one(`users/${uid || ADMIN_UID}/aggregations/myJobScores`)]);
    return `${jobs}|${scores}`;
  } catch (_) { return ""; }
}

/** The server's apply signal: users/{uid}/syncState/applySignal = { at, jobId,
 *  score, n }, written each time a job scores at or above the person's
 *  auto-apply minimum. One document read; returns "at|n", or null when there
 *  is no signal to go by (the document is not there yet, the rules refuse it,
 *  or the read failed): the runner then works as it did before the signal.
 *  One read serves a whole tick (three slots ask in a row). */
let signalRead = { at: 0, v: null, epoch: -1, failed: false };
async function applySignal() {
  if (signalRead.epoch === accountEpoch && Date.now() - signalRead.at < 15000) return signalRead.v;
  const epoch = accountEpoch;
  let v = null, failed = false;
  try {
    const { idToken, uid } = await getFreshToken();
    if (ON_AWS) {
      const d = (await awsDb("get", { paths: [`users/${uid}/syncState/applySignal`] }, idToken)).docs?.[0];
      const f = d && d.exists ? awsPlain(d.data) : {};
      const val = (x) => (x === null || x === undefined ? "" : String(x));
      if (val(f.at) || val(f.n)) v = `${val(f.at)}|${val(f.n)}`;
      signalRead = { at: Date.now(), v, epoch, failed: false };
      return v;
    }
    const r = await fetch(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${uid}/syncState/applySignal`, { headers: { Authorization: `Bearer ${idToken}` } });
    if (r.ok) {
      const f = (await r.json())?.fields || {};
      const val = (x) => (x ? String(x.timestampValue ?? x.integerValue ?? x.doubleValue ?? x.stringValue ?? "") : "");
      if (val(f.at) || val(f.n)) v = `${val(f.at)}|${val(f.n)}`;
    }
  } catch (_) {
    // The server could not be asked (it is away, or the sign-in could not be renewed). That is not "there is no
    // signal": the last one read stands, and `failed` says nothing new is known. (Until 1.12.202 it counted as
    // no signal: two more reads, then the whole queue, from every browser the moment the server was back.)
    failed = true;
    if (signalRead.epoch === epoch) v = signalRead.v;
  }
  signalRead = { at: Date.now(), v, epoch, failed };
  return v;
}

/** Fetches the queue (getAutoApplyQueue, about 4,000 document reads) only when
 *  something says it changed:
 *   - there is none (first run, or a setting that changes it was saved);
 *   - the apply signal moved since the queue was fetched (a job just scored at
 *     or above the minimum): fetched at once, so that job starts within a minute;
 *   - the signal did not move for AUTO_SIGNAL_IDLE_MS (a missed signal, a retry
 *     mark from the sweep, a newly saved answer).
 *  No signal on the server: as before it (jobsStamp changed, or AUTO_IDLE_MS). */
async function refreshQueue() {
  await loadQueue();
  const epoch = accountEpoch;
  const age = Date.now() - autoQueue.at;
  const signal = await applySignal();
  // The server could not be asked: nothing is known to have changed, and the queue's own request would fail too.
  // The queue in hand is used until the server answers (or it is over half an hour old, when one try is made).
  if (signalRead.failed && autoQueue.at && age < 2 * AUTO_SIGNAL_IDLE_MS) return;
  // "15 minutes" is 13 to 17, set when the queue was fetched: browsers that fetched together (the server came
  // back, a new version went out) do not all come again in the same second.
  const idle = (ms) => ms * (autoQueue.jit || 1);
  let stamp = "", why = "";
  if (signal !== null) {
    if (!autoQueue.at) why = "no queue yet";
    else if (signal !== autoQueue.signal) why = `apply signal ${signal}`;
    else if (age > idle(AUTO_SIGNAL_IDLE_MS)) why = "apply signal quiet for 15 minutes";
  } else {
    stamp = await jobsStamp();
    if (!autoQueue.at) why = "no queue yet";
    else if (stamp && stamp !== autoQueue.stamp) why = "the job list changed (no apply signal)";
    else if (age > idle(AUTO_IDLE_MS)) why = "15 minutes old (no apply signal)";
  }
  if (!why || epoch !== accountEpoch) return;
  const r = await callFunction("getAutoApplyQueue", {});
  if (epoch !== accountEpoch) return; // another account's queue by now
  // The signal and stamp as read BEFORE the fetch: one that moved meanwhile fetches again.
  autoQueue = { at: Date.now(), list: r.queue || [], answersUpdatedAt: Number(r.answersUpdatedAt) || 0, signal: signal ?? autoQueue.signal, stamp: stamp || autoQueue.stamp, jit: 0.87 + Math.random() * 0.26 };
  queueLoaded = true;
  await chrome.storage.local.set({ [QUEUE_KEY]: autoQueue }).catch(() => {});
  console.log(`[JobWatch] queue fetched (${why}): ${autoQueue.list.length} job(s)`);
}

// A job that just scored starts within seconds, not at the next minute's alarm: while auto-apply is on, the apply
// signal (one small document) is read every few seconds from the live worker, and a move starts a tick at once.
// The Notion job of 2026-12-07 was scored at 16:30:36 and its tab opened at 16:31:35; the queue was only looked
// at once a minute (chrome.alarms cannot fire more often than every 30 seconds). Each round's storage and network
// calls also keep the worker from being put to sleep; the one-minute alarm stays as the fallback.
const SIGNAL_WATCH_MS = 1000; // 2026-12-11: 3 s → 1 s (one small read a second; a scored job starts up to 2 s sooner)
// With pushes arriving (extPush below), the read is only a net for a push that went missing: every 10 seconds
// (the owner, 2026-12-12: a lost push costs at most 10 s; about 8,600 reads a day).
const SIGNAL_WATCH_PUSHED_MS = 10 * 1000;
let signalWatching = false;

// ── Told by the server, not asking it (the owner, 2026-12-12) ───────────────────────────────────────────────────────
// The server sends a silent web push the moment it moves the apply signal (a job scored high enough, a retry marked:
// functions/lib/extPush.cjs). The worker wakes, takes it as the signal moving, and fetches its queue at once. That
// replaces reading the signal every second (about 75,000 reads a day) with a read every 10 seconds as a net.
// Pushes count as working once one has arrived (the server answers a new subscription with "hello"); a signal that
// moved with no push in front of it (the net caught it) puts the one-second read back until the next push.
// Chrome 121+ lets an extension take a push without showing a notification (userVisibleOnly: false).
const EXT_PUSH_PUBLIC_KEY = "BIEVlqt-kaup8gy5RrXHvd5imjO5URCGXnlt585gg0nnxl9XENr6zSznxANVAC1hkmIRIH33cGVqvLSPvRvZJD4";
const EXT_PUSH_KEY = "jwExtPush"; // { endpoint, sentAt, lastPushAt, ok }
let pushOk = false;
chrome.storage.local.get(EXT_PUSH_KEY).then((v) => { pushOk = !!v?.[EXT_PUSH_KEY]?.ok; }).catch(() => {});
function b64urlToBytes(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
/** Subscribes this Chrome profile and hands the subscription to the server (once a day, or when it changed). */
async function extPushRegister(force = false) {
  try {
    if (!self.registration?.pushManager) return;
    const { jwUid } = await chrome.storage.local.get("jwUid");
    if (!jwUid) return;
    // A browser that refused (Microsoft Edge: "Registration failed - permission denied", 2026-12-12) is asked again
    // once a day, not on every tick; meanwhile the signal is read every second as before.
    const before = (await chrome.storage.local.get(EXT_PUSH_KEY))[EXT_PUSH_KEY] || {};
    if (!force && before.failedAt && Date.now() - before.failedAt < 24 * 3600e3) return;
    let sub = await self.registration.pushManager.getSubscription();
    if (!sub) sub = await self.registration.pushManager.subscribe({ userVisibleOnly: false, applicationServerKey: b64urlToBytes(EXT_PUSH_PUBLIC_KEY) });
    const saved = (await chrome.storage.local.get(EXT_PUSH_KEY))[EXT_PUSH_KEY] || {};
    if (!force && saved.endpoint === sub.endpoint && saved.uid === jwUid && Date.now() - (saved.sentAt || 0) < 24 * 3600e3) return;
    await callFunction("registerExtensionPush", { subscription: sub.toJSON() });
    await chrome.storage.local.set({ [EXT_PUSH_KEY]: { ...saved, endpoint: sub.endpoint, uid: jwUid, sentAt: Date.now(), failedAt: 0 } });
    await extPushReport({ ok: true, endpointHost: new URL(sub.endpoint).host });
  } catch (e) {
    console.warn("[JobWatch] push subscription failed (the apply signal is read every second instead):", e?.message);
    const saved = (await chrome.storage.local.get(EXT_PUSH_KEY).catch(() => ({})))[EXT_PUSH_KEY] || {};
    await chrome.storage.local.set({ [EXT_PUSH_KEY]: { ...saved, failedAt: Date.now() } }).catch(() => {});
    await extPushReport({ ok: false, error: `${e?.name || "Error"}: ${e?.message || e}`.slice(0, 300) });
  }
}
/** What happened, where the owner can read it (settings/orcControl.push): the browser, and the subscription's outcome. */
async function extPushReport(info) {
  try {
    const { idToken, uid } = await getFreshToken();
    const ua = navigator.userAgent || "";
    const browser = /Edg\//.test(ua) ? `Edge ${(ua.match(/Edg\/([\d.]+)/) || [])[1] || ""}` : /Chrome\//.test(ua) ? `Chrome ${(ua.match(/Chrome\/([\d.]+)/) || [])[1] || ""}` : ua.slice(0, 60);
    await fsPatch(`users/${uid}/settings/orcControl`, { push: JSON.stringify({ ...info, browser, version: chrome.runtime.getManifest().version, at: new Date().toISOString() }) }, idToken);
  } catch (_) { /* a report only */ }
}
// At the top level, so a push wakes the worker straight into it.
self.addEventListener("push", (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch (_) { /* an empty push still means "look" */ }
  event.waitUntil((async () => {
    pushOk = true;
    const saved = (await chrome.storage.local.get(EXT_PUSH_KEY))[EXT_PUSH_KEY] || {};
    await chrome.storage.local.set({ [EXT_PUSH_KEY]: { ...saved, ok: true, lastPushAt: Date.now() } });
    if (msg.type === "hello") return;
    const st = await autoState();
    if (!st.on) return;
    signalRead.at = 0; // read the signal fresh: the queue is fetched because it moved
    await withAutoLock(async () => { const cur = await autoState(); if (cur.on && cur.nextAt) { cur.nextAt = 0; await saveAuto(cur); } });
    autoTick();
    signalWatch();
  })());
});
self.addEventListener("pushsubscriptionchange", (event) => { event.waitUntil(extPushRegister(true)); });
async function signalWatch() {
  if (signalWatching) return;
  signalWatching = true;
  let fails = 0; // reads in a row the server did not answer: each waits twice as long as the last, a minute at most
  try {
    for (;;) {
      await new Promise((r) => setTimeout(r, (pushOk ? SIGNAL_WATCH_PUSHED_MS : SIGNAL_WATCH_MS) + (fails ? Math.min(60000, 1000 * 2 ** Math.min(fails, 6)) : 0)));
      const st = await autoState();
      if (!st.on) break;
      if ((st.pausedUntil && Date.now() < st.pausedUntil) || st.running.length >= AUTO_MAX_RUNNING || autoBusy) continue;
      await loadQueue();
      if (!autoQueue.at) continue; // no queue yet: the tick fetches it
      signalRead.at = 0; // a fresh read, not the tick's 15-second copy
      const v = await applySignal();
      if (signalRead.failed) { fails++; continue; } // the server did not answer: nothing to act on, and it is asked less often
      fails = 0;
      if (v === null || v === autoQueue.signal) continue;
      // The net caught a move: had a push come, the queue would hold this signal already. Pushes are not to be
      // trusted until the next one arrives, so the read goes back to every second.
      if (pushOk) { pushOk = false; console.log("[JobWatch] the apply signal moved with no push: reading it every second again"); }
      await withAutoLock(async () => { const cur = await autoState(); if (cur.on && cur.nextAt) { cur.nextAt = 0; await saveAuto(cur); } });
      autoTick();
    }
  } catch (e) {
    console.warn("[JobWatch] signal watch stopped:", e?.message);
  } finally {
    signalWatching = false;
  }
}

async function autoNextJob(st, busy = new Set()) {
  await refreshQueue();
  // Workday: only with its password saved, and while few wait on Review.
  const { jwWorkday } = await chrome.storage.local.get("jwWorkday");
  const reviewOpen = Object.values(st.results).filter((r) => r.status === "review" && r.tabId && !r.test).length;
  const workdayOk = !!jwWorkday?.password && reviewOpen < WORKDAY_MAX_REVIEW;
  // One job at a time per Workday site: two tabs on one site share its sign-in
  // and one of them stalls (two Micron jobs 20 s apart, 2026-11-10). A site
  // that showed a maintenance page waits out its pause.
  const wdBusy = new Set(st.running.filter((r) => r.source === "workday").map((r) => workdayTenantOf(r.applyUrl || "")));
  const wdRunning = st.running.filter((r) => r.source === "workday").length;
  const ripRunning = st.running.filter((r) => jobBoard(r) === "rippling").length;
  const orcRunning = st.running.filter((r) => r.source === "oracle").length;
  const orcTesting = autoQueue.list.some((j) => j.source === "oracle") ? !!(await orcState()).on : false;
  const fastRunning = st.running.filter((r) => laneOf(r) === "fast").length;
  for (const j of autoQueue.list) {
    if (laneOf(j) === "fast" && fastRunning >= AUTO_PARALLEL) continue;
    if (jobBoard(j) === "rippling" && ripRunning >= RIPPLING_MAX_PARALLEL) continue;
    if (j.source === "oracle") {
      if (orcTesting || orcRunning >= ORACLE_MAX_PARALLEL) continue;
      const h = orcHostOf(j.applyUrl || "");
      if ((st.orcDown?.[h] || 0) > Date.now() || Date.now() - (st.orcLast?.[h] || 0) < ORACLE_SITE_GAP_MS) continue;
      if (!(await orcGmailOk())) continue;
    }
    if (j.source === "workday" && (!workdayOk || wdRunning >= WORKDAY_MAX_PARALLEL)) continue;
    if (j.source === "workday") {
      const t = workdayTenantOf(j.applyUrl || "");
      if (wdBusy.has(t) || (st.wdDown?.[t] || 0) > Date.now()) continue;
    }
    if (busy.has(j.jobId) || roleTaken(j, st)) continue;
    if (await autoDue(j, st)) return j;
  }
  return null;
}

// A submitted application's tab stays up this long (the confirmation shows), then closes.
const SUBMITTED_CLOSE_MS = 5000;
/** Close a submitted application's tab after SUBMITTED_CLOSE_MS, unless the
 *  person has since taken that tab to another site. */
async function closeSubmittedTab(tabId) {
  if (tabId == null) return;
  const host = (u) => { try { return new URL(u).hostname; } catch (_) { return ""; } };
  const was = host((await chrome.tabs.get(tabId).catch(() => null))?.url);
  setTimeout(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab && host(tab.url) === was) chrome.tabs.remove(tabId).catch(() => {});
  }, SUBMITTED_CLOSE_MS);
}

/** A "needs you" tab the person finished by hand: count it submitted and close
 *  the tab like the runner's own. Returns whether the tab was one of those. */
async function finishedByHand(tabId, isSameForm = null) {
  let hit = false;
  // Under the lock: a job finishing in another tab at the same moment must not
  // be overwritten (review, 2026-11-12).
  await withAutoLock(async () => {
    const st = await autoState();
    for (const r of Object.values(st.results || {})) {
      if (r.status === "submitted" || !(r.tabId === tabId || (isSameForm && isSameForm(r.url)))) continue;
      if (r.tabId === tabId) hit = true;
      r.status = "submitted"; r.note = "finished by hand"; r.at = Date.now(); r.tabId = null;
    }
    if (hit || isSameForm) await saveAuto(st);
  });
  if (hit) await closeSubmittedTab(tabId);
  return hit;
}

async function autoFinish(result, tabId, jobId = null) {
  return withAutoLock(() => autoFinishNow(result, tabId, jobId));
}
async function autoFinishNow(result, tabId, jobId) {
  const st = await autoState();
  const cur = st.running.find((j) => (jobId ? j.jobId === jobId : j.tabId === tabId));
  if (!cur) return;
  // The application record: its job, its outcome and the page as it ends,
  // taken now, while the tab is still open (an error or a skip closes it below).
  if (cur.tabId != null) await recFlush(cur.tabId, "result", { status: result.status, note: String(result.note || "").slice(0, 300) }, cur).catch(() => {});
  if (result.status === "submitted" && !cur.test && jobRoleKey(cur)) st.rolesDone = { ...(st.rolesDone || {}), [jobRoleKey(cur)]: { jobId: cur.jobId, at: Date.now() } };
  if (cur.source === "oracle" && !cur.test) {
    const h = orcHostOf(cur.applyUrl || "");
    const now = Date.now();
    const keep = (m) => Object.fromEntries(Object.entries(m || {}).filter(([, t]) => now - t < 864e5 || t > now));
    st.orcLast = { ...keep(st.orcLast), [h]: now };
    if (ORC_BLOCKED.test(result.note || "")) {
      // The wait the site names ("try again in 30 minutes"), with five minutes to spare; else six hours.
      const said = String(result.note || "").match(/try again in (\d+) (minute|hour)s?/i);
      const pause = said ? Number(said[1]) * (/hour/i.test(said[2]) ? 3600e3 : 60e3) + 5 * 60e3 : ORACLE_BLOCK_PAUSE_MS;
      st.orcDown = { ...keep(st.orcDown), [h]: now + pause };
      result = { ...result, status: "error", keepTries: true, retryInMs: pause };
      const span = pause >= 3600e3 ? `${Math.round(pause / 3600e3)} hour${pause >= 7200e3 ? "s" : ""}` : `${Math.round(pause / 60e3)} minutes`;
      try { chrome.notifications.create(`jwOrcBlocked:${h}`, { type: "basic", iconUrl: "icons/icon128.png", title: `JobWatch: ${cur.companyName || h} paused for ${span}`, message: said ? "Its site asked to wait (too many attempts). Its applications are tried again after that." : "Its site showed a bot check (CAPTCHA). Its applications wait and are tried again later.", priority: 0 }); } catch (_) { /* a nicety */ }
    }
    if (ORC_GMAIL.test(result.note || "")) orcGmailDownAt = orcGmailCheckedAt = Date.now();
  }
  // Gmail's sign-in lapsed (Oracle's PIN, Workday's verification or reset email): not this job's failure. No try is
  // used, and the job starts again when Gmail answers (autoDue, gmailWait).
  const gmailNote = !cur.test && GMAIL_WAIT_NOTE.test(result.note || "");
  const gmailWaits = (st.results[cur.jobId]?.gmailWaits || 0) + (gmailNote ? 1 : 0);
  const gmailWait = gmailNote && gmailWaits <= GMAIL_WAIT_MAX;
  if (gmailWait) {
    result = { ...result, status: "error", keepTries: true };
    gmailCheckedAt = Date.now(); gmailOkLast = false;
    gmailLapsedNotice(String(result.note || "")).catch(() => {});
  }
  const prev = st.results[cur.jobId];
  const tries = (prev?.tries || 0) + (result.keepTries ? 0 : 1);
  const note = String(result.note || "").slice(0, 300);
  focusRelease(cur.tabId);
  // Its tailored PDF is in the form already (or the job ended): free the space.
  chrome.storage.session.remove(`tr:${cur.jobId}`).catch(() => {});
  // The debugger may still be attached after a worker restart (focusTabs is in memory).
  if (/myworkday(jobs|site)\.com/i.test(cur.applyUrl || "") && cur.tabId != null) chrome.debugger.detach({ tabId: cur.tabId }).catch(() => {});
  // A test run (autoApplyTest): traced, tab closed, never retried or submitted.
  if (cur.test) {
    st.results[cur.jobId] = { status: result.status, note, title: cur.title, companyName: cur.companyName, url: cur.applyUrl, at: Date.now(), tries: AUTO_TRIES_TOP, test: true };
    st.running = st.running.filter((j) => j !== cur);
    st.nextAt = Date.now() + AUTO_GAP_MS[0];
    await saveAuto(st);
    if (cur.tabId) chrome.tabs.remove(cur.tabId).catch(() => {});
    console.log(`[JobWatch] Workday test ${result.status}: ${cur.companyName} | ${cur.title} ${note}`);
    setTimeout(autoTick, 1500);
    chrome.alarms.create("jwAutoKick", { when: Date.now() + 30000 });
    return;
  }
  // Only the person can finish these (Centene's assessment ran three times):
  // no automatic retries; a newly saved answer still brings it back.
  // The same blocker twice in a row will be the same a third time: it waits for the person (or a newly saved
  // answer) instead of another try. 173 applications with five or more attempts used 53% of all retries
  // (FleetWorks 16, Seven Research 12 waiting on a transcript; 2026-12-09 audit).
  const sameBlocker = result.status === "needs_attention" && prev?.status === "needs_attention" && !!note && String(prev.note || "") === note;
  const personOnly = result.status === "needs_attention" && (PERSON_ONLY.test(note) || sameBlocker);
  st.results[cur.jobId] = {
    status: result.status, note, title: cur.title, companyName: cur.companyName, url: cur.applyUrl, at: Date.now(), tries: gmailWait ? tries : cur.retryToken && prev?.retryToken !== cur.retryToken ? 1 : tries, submit: !!cur.submit, ...(cur.retryToken ? { retryToken: cur.retryToken } : {}), ...(personOnly ? { personOnly: true } : {}), ...(gmailWait ? { gmailWait: true } : {}), ...(gmailWaits ? { gmailWaits } : {}),
    ...(result.status === "error" ? { retryAt: Date.now() + (result.retryInMs || retryWaitOf("error", tries)), closed: CLOSED_POSTING.test(note) } : {}),
    ...(["needs_attention", "review"].includes(result.status) ? { tabId: cur.tabId || null } : {}),
  };
  st.running = st.running.filter((j) => j !== cur);
  st.nextAt = Date.now() + AUTO_GAP_MS[0] + Math.random() * (AUTO_GAP_MS[1] - AUTO_GAP_MS[0]);
  await saveAuto(st);
  // Submitted: close the tab a few seconds later (the confirmation shows).
  // Skipped or failed: close it now. Needs you: leave it open to finish, but
  // only the newest AUTO_MAX_OPEN; older ones close (the popup lists them with
  // their links, and they retry once a missing answer is saved).
  if (result.status === "submitted") await closeSubmittedTab(cur.tabId);
  else if (!["needs_attention", "review"].includes(result.status) && cur.tabId) chrome.tabs.remove(cur.tabId).catch(() => {});
  if (result.status === "review") {
    // Workday, filled to Review: the tab stays open for the person to check and submit.
    const ready = Object.values(st.results).filter((r) => r.status === "review" && r.tabId).length;
    try {
      chrome.notifications.create("jwReview", { type: "basic", iconUrl: "icons/icon128.png", title: `JobWatch: ${ready} Workday application${ready === 1 ? "" : "s"} ready to submit`, message: `Latest: ${cur.companyName}, ${cur.title}. Check the Review page and press Submit.`.slice(0, 250), priority: 0 });
    } catch (_) { /* a nicety */ }
  }
  if (result.status === "needs_attention") {
    const open = Object.entries(st.results).filter(([, r]) => r.status === "needs_attention" && r.tabId).sort((a, b) => b[1].at - a[1].at);
    for (const [id, r] of open.slice(AUTO_MAX_OPEN)) {
      chrome.tabs.remove(r.tabId).catch(() => {});
      st.results[id].tabId = null;
    }
    await saveAuto(st);
    // One notification that updates, not one per job.
    const waiting = Object.values(st.results).filter((r) => r.status === "needs_attention").length;
    try {
      chrome.notifications.create("jwNeeds", { type: "basic", iconUrl: "icons/icon128.png", title: `JobWatch: ${waiting} application${waiting === 1 ? "" : "s"} need${waiting === 1 ? "s" : ""} you`, message: `Latest: ${cur.companyName}, ${cur.title}. ${result.note || ""}`.slice(0, 250), priority: 0 });
    } catch (_) { /* a nicety */ }
  }
  console.log(`[JobWatch] auto-apply ${result.status}: ${cur.companyName} | ${cur.title} ${result.note || ""}`);
  // Chrome won't fire an alarm sooner than 30 s: start the next job directly,
  // with the alarm as the backstop if the service worker sleeps first.
  setTimeout(autoTick, Math.max(0, st.nextAt - Date.now()) + 50);
  chrome.alarms.create("jwAutoKick", { when: Math.max(st.nextAt, Date.now() + 30000) });
}

/** Auto-apply's own minimized window: the jobs stay out of the person's tab
 *  strip, and a person's browser does not grow three hidden tabs at a time.
 *  Falls back to a background tab where a window cannot be made. */
let jobWindowLock = Promise.resolve();
const JOB_WINDOW_PAGE = chrome.runtime.getURL("jobwindow.html");
/** Windows left by versions before 1.12.23: one pinned about:blank tab and
 *  nothing else (each extension reload made a new one). Closed once. */
async function closeOldBlankJobWindows() {
  try {
    const wins = await chrome.windows.getAll({ populate: true, windowTypes: ["normal"] });
    for (const w of wins) {
      const tabs = w.tabs || [];
      if (tabs.length === 1 && tabs[0].pinned && /^about:blank$/.test(tabs[0].url || tabs[0].pendingUrl || "")) {
        await chrome.windows.remove(w.id).catch(() => {});
        console.log("[JobWatch] closed an empty job window left by an older version");
      }
    }
  } catch (_) { /* tabs permission or no windows */ }
}
/** One at a time: three jobs start together, and each used to find no job
 *  window yet and make its own (three windows of one tab each). */
function openJobTab(url) {
  const run = jobWindowLock.then(() => openJobTabNow(url));
  jobWindowLock = run.catch(() => {});
  return run;
}
/** A job tab in the job window without bringing that window forward. A tab
 *  made with active: true raised the minimized window on macOS and took the
 *  person off what they were working on (2026-11-14). It is made in the
 *  background, then selected inside its own window, which does not raise it;
 *  not while the person is looking at that window. */
async function addJobTab(windowId, url) {
  const tab = await chrome.tabs.create({ windowId, url, active: false });
  const win = await chrome.windows.get(windowId).catch(() => null);
  if (win && !win.focused) await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  return tab;
}
async function openJobTabNow(url) {
  try {
    // Session storage, not local: window ids restart at 1 when the browser
    // restarts, so a remembered id could name the person's own window and jobs
    // would open (and switch tabs) right in front of them.
    chrome.storage.local.remove("jwJobWindow").catch(() => {});
    const { jwJobWindow } = await chrome.storage.session.get("jwJobWindow");
    let win = jwJobWindow ? await chrome.windows.get(jwJobWindow).catch(() => null) : null;
    if (win && win.type !== "normal") win = null;
    // Session storage is emptied when the extension reloads, but the window
    // can still be there (a worker restart): find it by its placeholder page.
    if (!win) {
      const [keeper] = await chrome.tabs.query({ url: JOB_WINDOW_PAGE });
      if (keeper) {
        win = await chrome.windows.get(keeper.windowId).catch(() => null);
        if (win) await chrome.storage.session.set({ jwJobWindow: win.id, jwKeeperTab: keeper.id });
      }
    }
    if (!win) {
      // The window starts with a blank pinned tab that stays: when the last job
      // tab closed, the window closed with it, and making a new one for the
      // next job pulled the person to it on macOS (watching YouTube, 2026-11-11).
      // Made once per browser session; jobs only add tabs to it after that.
      // The placeholder is JobWatch's own page (it was about:blank): it says
      // what the window is, and Chrome closes it when the extension reloads,
      // so a reload no longer leaves an empty window behind (2026-11-12).
      win = await chrome.windows.create({ url: JOB_WINDOW_PAGE, state: "minimized", focused: false });
      await chrome.storage.session.set({ jwJobWindow: win.id, jwKeeperTab: win.tabs?.[0]?.id ?? null });
      if (win.tabs?.[0]?.id != null) chrome.tabs.update(win.tabs[0].id, { pinned: true }).catch(() => {});
      return await addJobTab(win.id, url);
    }
    // The person is looking at the job window (finishing a "needs you"): the
    // new job opens as a background tab there, so their tab does not switch.
    if (win.focused) return await chrome.tabs.create({ windowId: win.id, url, active: false });
    // Restored but in the background: tuck it away again before adding a job.
    // Only a normal window is tucked away: one the person made full screen
    // or maximized is theirs to leave as it is (minimizing a full-screen
    // window flashed Edge's "To exit full screen" banner).
    if (win.state === "normal") await chrome.windows.update(win.id, { state: "minimized" }).catch(() => {});
    return await addJobTab(win.id, url);
  } catch (err) {
    console.warn("[JobWatch] job window unavailable, using a tab:", err.message);
    return chrome.tabs.create({ url, active: false });
  }
}

async function autoTick() {
  if (autoBusy) return;
  autoBusy = true;
  try {
    { const { jwUid } = await getStoredAuth(); if (jwUid) await useAccount(jwUid); }
    // An account switch during this tick ends it (the next tick is the new account's).
    const epoch = accountEpoch;
    // 1. Jobs whose tab is gone or that ran too long end as errors.
    const st0 = await autoState();
    // Stopped for a while from the popup (1, 2, 4 or 8 hours): jobs already
    // running finish; no new one starts until the time is up.
    if (st0.pausedUntil && Date.now() >= st0.pausedUntil) {
      await withAutoLock(async () => { const st = await autoState(); delete st.pausedUntil; st.nextAt = 0; await saveAuto(st); });
      notify("Auto-apply is back on", "The pause is over; applications carry on.");
    }
    const paused = !!(st0.pausedUntil && Date.now() < st0.pausedUntil);
    keepAwake(!paused || st0.running.length > 0);
    if (st0.on) { signalWatch(); extPushRegister(); } // the watch starts once and ends when auto-apply is turned off
    for (const j of st0.running) {
      const alive = j.tabId ? await chrome.tabs.get(j.tabId).then(() => true).catch(() => false) : true;
      // An Oracle tab is kept awake as the test runs' were (a hidden tab froze 4-5 minutes in).
      if (alive && j.source === "oracle" && j.tabId) orcAwake(j.tabId).catch(() => {});
      if (j.tabId && !alive) await autoFinish({ status: "error", note: "the tab was closed" }, j.tabId, j.jobId);
      // Workday down for maintenance ("Workday is currently unavailable", or the
      // company's own page: Target's /careers/workday-maintenance, 2026-11-10):
      // end the job now and pause that company's site for 30 minutes, instead of a
      // 25-minute wait per job with no page script to say why.
      else if (j.source === "workday" && j.tabId && await chrome.tabs.get(j.tabId).then((t) => WORKDAY_DOWN.test(`${t.title || ""} ${t.url || ""}`)).catch(() => false)) {
        const tab = await chrome.tabs.get(j.tabId).catch(() => ({}));
        // Once per job, open the application again first: right after a password
        // reset Workday showed this page while the sign-in had worked (Fox, Target).
        if (!j.downRetried && j.applyUrl) {
          await withAutoLock(async () => { const st = await autoState(); const r = st.running.find((x) => x.jobId === j.jobId); if (r) r.downRetried = true; await saveAuto(st); });
          await chrome.tabs.update(j.tabId, { url: j.applyUrl }).catch(() => {});
          continue;
        }
        const note = `Workday is down for maintenance (${String(tab.title || tab.url || "").slice(0, 80)}): will try again later`;
        try {
          const { idToken, uid } = await getFreshToken();
          await fsAdd(`users/${uid}`, "workdayTraces", { kind: "result", tenant: workdayTenantOf(j.applyUrl), jobId: j.jobId, companyName: j.companyName || "", title: j.title || "", test: !!j.test, url: String(tab.url || "").slice(0, 500), at: new Date().toISOString(), version: chrome.runtime.getManifest().version,
            json: JSON.stringify({ status: "error", note, step: "", tabTitle: tab.title }) }, idToken);
        } catch (_) { /* best effort */ }
        // Workday's "currently unavailable" page (community.workday.com) came
        // 20-40 s after a Sign In, while other companies worked (11 of 223
        // Workday jobs, 2026-11-10..12): Workday turning that sign-in away, not
        // an outage. Only that company waits; it does not use up a try.
        await autoFinish({ status: "error", note, keepTries: true }, j.tabId, j.jobId);
        // Only this company's site waits (U.S. Bank's outage was its own).
        await withAutoLock(async () => { const st = await autoState(); st.wdDown = { ...(st.wdDown || {}), [workdayTenantOf(j.applyUrl || "")]: Date.now() + 30 * 60 * 1000 }; await saveAuto(st); });
      }
      // Off Workday on the company's own site (Labcorp's closed posting went to
      // careers.labcorp.com/.../404 and sat 25 minutes, 2026-11-10): no page
      // script runs there. Give the page a minute (sign-in pages can bounce).
      else if (j.source === "workday" && j.tabId && Date.now() - j.startedAt > 60000 && await chrome.tabs.get(j.tabId).then((t) => /^https?:/.test(t.url || "") && !/myworkday(jobs|site)?\.com|myworkday\.com/i.test(t.url || "") && !/mail\.google\.com/.test(t.url || "")).catch(() => false)) {
        const tab = await chrome.tabs.get(j.tabId).catch(() => ({}));
        const gone = /\b404\b|not found|no longer (available|accepting)|page (you|cannot)|doesn.t exist|expired|closed/i.test(`${tab.title || ""} ${tab.url || ""}`);
        // Sent to the company's careers home after signing in (PayPal went to
        // careers.pypl.com three times, 2026-11-19): back to the application once.
        if (!gone && !j.leftRetried && j.applyUrl) {
          await withAutoLock(async () => { const st = await autoState(); const r = st.running.find((x) => x.jobId === j.jobId); if (r) { r.leftRetried = true; r.startedAt = Date.now(); } await saveAuto(st); });
          await chrome.tabs.update(j.tabId, { url: j.applyUrl }).catch(() => {});
          continue;
        }
        const note = gone ? `job closed: Workday sent the tab to ${String(tab.url || "").slice(0, 100)}` : `the tab left Workday for ${String(tab.url || "").slice(0, 100)} (${String(tab.title || "").slice(0, 60)})`;
        try {
          const { idToken, uid } = await getFreshToken();
          await fsAdd(`users/${uid}`, "workdayTraces", { kind: "result", tenant: workdayTenantOf(j.applyUrl), jobId: j.jobId, companyName: j.companyName || "", title: j.title || "", test: !!j.test, url: String(tab.url || "").slice(0, 500), at: new Date().toISOString(), version: chrome.runtime.getManifest().version, json: JSON.stringify({ status: gone ? "error" : "needs_attention", note }) }, idToken);
        } catch (_) { /* best effort */ }
        await autoFinish({ status: gone ? "error" : "needs_attention", note }, j.tabId, j.jobId);
      }
      // Silent for AUTO_STALL_MS: a step that never came back (a page frozen, a helper waiting on throttled timers).
      // It ends now rather than at the 15-minute mark: eleven such jobs held the queue for 15 minutes each
      // (2026-12-05..08). Workday's own long waits (the verification email) keep the 25-minute limit.
      else if (j.source !== "workday" && j.tabId && Date.now() - j.startedAt > AUTO_STALL_MS && (() => { const r = recs.get(j.tabId); const t = r?.lastAt || r?.entries?.at(-1)?.t; return t && Date.now() - t > AUTO_STALL_MS; })()) {
        await autoFinish({ status: "error", note: `stalled: no step for ${AUTO_STALL_MS / 60000} minutes` }, j.tabId, j.jobId);
      }
      else if (Date.now() - j.startedAt > (j.source === "workday" ? WORKDAY_JOB_TIMEOUT_MS : AUTO_JOB_TIMEOUT_MS)) {
        // Where a Workday job ended up when it timed out (some went silent right
        // after signing in, with no page script left to say where).
        if (j.source === "workday" && j.tabId) {
          try {
            const tab = await chrome.tabs.get(j.tabId);
            const { idToken, uid } = await getFreshToken();
            await fsAdd(`users/${uid}`, "workdayTraces", { kind: "result", tenant: workdayTenantOf(tab.url || j.applyUrl), jobId: j.jobId, companyName: j.companyName || "", title: j.title || "", test: !!j.test, url: String(tab.url || "").slice(0, 500), at: new Date().toISOString(), version: chrome.runtime.getManifest().version,
              json: JSON.stringify({ status: "error", note: `timed out after 25 minutes on ${String(tab.url || "").slice(0, 200)} (${String(tab.title || "").slice(0, 100)})`, step: "", timedOutAt: tab.url, tabTitle: tab.title }) }, idToken);
          } catch (_) { /* best effort */ }
        }
        await autoFinish({ status: "error", note: `timed out after ${j.source === "workday" ? 25 : 15} minutes` }, j.tabId, j.jobId);
      }
    }
    // Workday applications waiting on Review whose tab the person closed
    // without submitting: no longer count toward WORKDAY_MAX_REVIEW.
    await withAutoLock(async () => {
      const st = await autoState();
      let changed = false;
      for (const r of Object.values(st.results)) {
        if (r.status !== "review" || r.tabId == null) continue;
        if (await chrome.tabs.get(r.tabId).then(() => true).catch(() => false)) continue;
        r.tabId = null; r.note = "closed on Review without submitting"; changed = true;
      }
      if (changed) await saveAuto(st);
    });
    // 2. Fill the free slots, one job at a time.
    for (let slot = 0; slot < AUTO_MAX_RUNNING; slot++) {
      if (epoch !== accountEpoch) break;
      const job = await withAutoLock(async () => {
        const st = await autoState();
        if (st.__epoch !== epoch) return null;
        if (st.running.length >= AUTO_MAX_RUNNING) return null;
        if (st.pausedUntil && Date.now() < st.pausedUntil) return null;
        if (st.nextAt && Date.now() < st.nextAt) return null;
        const busy = new Set(st.running.map((r) => r.jobId));
        const next = await autoNextJob(st, busy);
        if (!next) {
          if (st.running.length) return null; // the others are still working
          // Nothing due: wait for new jobs (or a retry's time) instead of stopping.
          const retryAts = Object.values(st.results).filter((r) => ["error", "needs_attention"].includes(r.status) && !r.closed && (r.tries || 1) < maxTriesOf(r))
            .map((r) => (r.status === "error" ? r.retryAt || 0 : r.at + retryWaitOf("needs_attention", r.tries || 1)));
          // Look again in a minute: new jobs start the moment the list changes.
          st.nextAt = Math.min(Date.now() + AUTO_POLL_MS, ...retryAts.map((t) => Math.max(t, Date.now() + 60000)));
          if (!st.idle) {
            // "Sent today" as the popup, the chart and the ticker count it (the server's applications since local
            // midnight). This run's own list said 88 against their 98: it keeps only this browser's auto-apply
            // submissions, for a rolling 24 hours, without the ones sent by hand (2026-12-07).
            const lc = await ledgerCountsNow().catch(() => null);
            const n = lc ? (lc.submittedToday ?? lc.submitted24h) : Object.values(st.results).filter((r) => r.status === "submitted").length;
            notify("Auto-apply is waiting for new jobs", `Every job so far is done (${n} sent today). A new job starts within a minute of appearing on your Jobs page.`);
          }
          st.idle = true;
          await saveAuto(st);
          chrome.alarms.create("jwAutoKick", { when: st.nextAt });
          return null;
        }
        st.idle = false;
        st.running.push({ ...next, tabId: null, startedAt: Date.now() });
        // Not saved (the account changed while the queue loaded): not claimed.
        return (await saveAuto(st)) ? next : null;
      });
      if (!job) break;
      try {
        // The tab opens at once and the resume is made while the page loads and the answers are worked out (it was
        // made first: 15 to 25 seconds with nothing on screen, 2026-12-07). The fill waits for it (withTailoredResume).
        const tailoredP = tailoredResumeFor(trRef(job));
        const tab = await openJobTab(job.source === "workday" ? workdayLoginUrl(job.applyUrl) : job.applyUrl);
        const tracked = await withAutoLock(async () => {
          const st = await autoState();
          const r = st.running.find((x) => x.jobId === job.jobId);
          if (r) { r.tabId = tab.id; return saveAuto(st); }
          return false;
        });
        // No longer the runner's (the account changed meanwhile): an untracked
        // tab would sit there filling for nobody.
        if (!tracked) { chrome.tabs.remove(tab.id).catch(() => {}); break; }
        // The resume's outcome, looked at when it is known; the loop goes on to the next slot meanwhile.
        tailoredP.then(async (tailored) => {
          if (tailored?.error && AI_DOWN.test(tailored.error)) {
            // Put the job back untouched (not a try) and look again in 15 minutes.
            await chrome.storage.session.remove(`tr:${job.jobId}`);
            const first = await withAutoLock(async () => {
              const st = await autoState();
              st.running = st.running.filter((x) => x.jobId !== job.jobId);
              const was = st.aiDownSince;
              st.aiDownSince = was || Date.now();
              st.nextAt = Date.now() + AI_DOWN_WAIT_MS;
              await saveAuto(st);
              chrome.alarms.create("jwAutoKick", { when: st.nextAt });
              return !was;
            });
            focusRelease(tab.id);
            chrome.tabs.remove(tab.id).catch(() => {});
            if (first) notify(AI_KEY_BAD.test(tailored.error) ? "Auto-apply paused: the AI key was refused" : "Auto-apply paused: the AI is out of credits", AI_KEY_BAD.test(tailored.error) ? "The Anthropic API key is no longer valid (console.anthropic.com → API keys). No tailored resumes or AI answers until a new key is set. JobWatch checks again every 15 minutes and carries on by itself." : "No tailored resumes or AI answers until credits are added (console.anthropic.com → Billing). JobWatch checks again every 15 minutes and carries on by itself.");
            return;
          }
          // Only with its tailored resume: no generic applications. The job
          // stops as an error and is tried again later (AUTO_RETRY_MS).
          if (!tailored?.pdfBase64) { await autoFinish({ status: "error", note: `no tailored resume: ${String(tailored?.error || "not made").slice(0, 200)}` }, tab.id, job.jobId); return; }
          await withAutoLock(async () => {
            const st = await autoState();
            if (st.aiDownSince) { delete st.aiDownSince; await saveAuto(st); notify("Auto-apply is back on", "The AI is answering again; applications carry on."); }
          });
        }).catch((e) => console.warn("[JobWatch] tailored resume check failed:", e?.message));
        // Make the next job's tailored resume while these fill, so it starts at once.
        const stNow = await autoState();
        const upcoming = autoQueue.list.find((j) => !stNow.results[j.jobId] && !stNow.running.some((r) => r.jobId === j.jobId) && !roleTaken(j, stNow));
        if (upcoming) tailoredResumeFor(trRef(upcoming)).catch(() => {});
      } catch (err) {
        console.warn("[JobWatch] auto-apply could not open a job:", err.message);
        await withAutoLock(async () => {
          const st = await autoState();
          st.running = st.running.filter((x) => !(x.jobId === job.jobId && !x.tabId));
          st.nextAt = Date.now() + 60000;
          await saveAuto(st);
        });
        break;
      }
    }
  } catch (err) {
    console.warn("[JobWatch] auto-apply tick failed:", err.message);
  } finally {
    autoBusy = false;
    reportStops(); // not waited on: one small write, and only when a stop changed
  }
}

// ── What each stopped job waits on, for the Applications page's Queue tab ────────────────────────────────────────────
// The server builds the queue without knowing what this browser already tried: a job that stopped before its form
// opened (a Workday sign-in, an Oracle PIN) has no application record, so the page went on saying "In about 4 min"
// for a job the runner had parked (Washington State University, 2026-12-28). The runner's own stops go to
// users/{uid}/syncState/autoStops, one document written when they change; the page reads it beside the queue.
// wait: gmail (starts when Gmail is reconnected) | retry (at retryAt) | person | stopped (tries used up) | closed | review.
const STOPS_SENT_KEY = "jwStopsSent";
async function reportStops() {
  try {
    const st = await autoState();
    await loadQueue();
    const queued = new Map(autoQueue.list.map((j) => [j.jobId, j]));
    const items = Object.entries(st.results || {})
      .filter(([jobId, r]) => {
        if (r.test || !["error", "needs_attention", "review"].includes(r.status)) return false;
        const j = queued.get(jobId);
        // Starts again at once (autoDue): a new retry mark, or Submit now allowed for a form left on Review.
        return !(j && ((j.retryToken && r.retryToken !== j.retryToken) || (j.submit && r.status === "review" && !r.submit)));
      })
      .sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 100)
      .map(([jobId, r]) => {
        const tries = r.tries || (r.gmailWait ? 0 : 1);
        const out = tries >= maxTriesOf(r) || r.personOnly;
        const wait = r.gmailWait ? "gmail" : r.status === "review" ? "review" : r.closed ? "closed" : out ? (r.status === "needs_attention" ? "person" : "stopped") : "retry";
        const retryAt = wait !== "retry" ? 0 : r.status === "error" ? r.retryAt || 0 : (r.at || 0) + retryWaitOf("needs_attention", tries);
        return { jobId, status: r.status, wait, note: String(r.note || "").slice(0, 300), at: r.at || 0, tries, retryAt };
      });
    const key = JSON.stringify(items);
    const { [STOPS_SENT_KEY]: sent } = await chrome.storage.session.get(STOPS_SENT_KEY);
    if (sent === key) return;
    const { idToken, uid } = await getFreshToken();
    const ok = await fsPatch(`users/${uid}/syncState/autoStops`, { at: new Date().toISOString(), version: chrome.runtime.getManifest().version, items }, idToken);
    if (ok) await chrome.storage.session.set({ [STOPS_SENT_KEY]: key });
  } catch (e) { console.warn("[JobWatch] the queue's stops were not reported:", e?.message); }
}

// Made only when missing: creating it again on every worker start reset its
// timer, and a worker woken more often than once a minute (tab events while
// browsing) never let it fire, so a hung job never timed out (review, 2026-12-05).
chrome.alarms.get("jwAutoTick", (a) => { if (!a || a.periodInMinutes !== 1) chrome.alarms.create("jwAutoTick", { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "jwAutoTick") selfUpdate().catch(() => {});
  if (a.name === "jwAutoTick" || a.name === "jwAutoKick") autoTick();
});
// The browser opened: carry on where it left off (a job whose tab is gone is retried later).
chrome.runtime.onStartup.addListener(() => { closeOldBlankJobWindows(); requeueRefused({ browserRestarted: true }).then(autoTick); });
// Reloaded with new code (selfUpdate, or the Reload button): carry on too.
chrome.runtime.onInstalled.addListener((d) => { closeOldBlankJobWindows(); if (d.reason === "update") requeueRefused().then(autoTick); });

// ─── The JobWatch site's link to the extension, after a reload ───────────────
// A page already open keeps the content script of the copy of the extension that was running when it loaded, and
// that script goes dead when the extension is updated or reloaded: content/jobwatch-bridge.js then drops every
// message. So a sign-out on the site, in a tab opened before a reload, never reached the extension, and the popup
// went on showing the account (the owner, 2026-12-12, after five reloads in one evening). The bridge is put back
// in every open JobWatch tab when this copy starts; the dead one stays silent beside it.
async function rebridgeOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: ["https://jobwatch.akashramasani.com/*", "https://greenhouse-jobs-scrapper.web.app/*", "http://localhost/*", "http://127.0.0.1/*"] });
    for (const t of tabs) {
      if (t.id == null) continue;
      chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["content/jobwatch-bridge.js"] }).catch(() => {});
      chrome.scripting.executeScript({ target: { tabId: t.id }, world: "MAIN", files: ["content/jobwatch-main.js"] }).catch(() => {});
    }
  } catch (e) { console.warn("[JobWatch] could not relink the open JobWatch tabs:", e?.message || e); }
}
chrome.runtime.onInstalled.addListener(() => { rebridgeOpenTabs(); });
// And once for each time this copy is loaded, however it was (the session's storage is empty after a reload): the
// bridge itself does nothing when it is already in the page.
chrome.storage.session.get("jwRebridged").then(({ jwRebridged }) => {
  if (jwRebridged) return;
  chrome.storage.session.set({ jwRebridged: Date.now() }).catch(() => {});
  rebridgeOpenTabs();
}).catch(() => {});

/** After an update: every job that stopped (needs you, or an error) goes back
 *  in the queue so the new code gets its chance, with its stale tab closed
 *  so it reopens as an auto-apply job. A closed posting stays out. */
async function requeueRefused(opts = {}) {
  return withAutoLock(() => requeueRefusedNow(opts));
}
async function requeueRefusedNow({ browserRestarted = false } = {}) {
  const st = await autoState();
  let n = 0;
  // After a browser restart every saved tab id is stale: Chrome numbers tabs
  // afresh, so closing "r.tabId" could close one of the person's restored tabs.
  // Forget them instead (review, 2026-11-12).
  const closeTab = (id) => { if (id && !browserRestarted) chrome.tabs.remove(id).catch(() => {}); };
  if (browserRestarted) for (const r of Object.values(st.results || {})) if (r.tabId) r.tabId = null;
  // Jobs that were mid-way lost their page script with the old code: restart them.
  for (const j of st.running) { closeTab(j.tabId); n++; }
  st.running = [];
  for (const r of Object.values(st.results || {})) {
    if (!["needs_attention", "error"].includes(r.status) || r.closed) continue;
    // Its tries are kept: a reload used to delete the result, so the 3-try
    // limit never held and person-only jobs (assessments, references) ran
    // again on every version. Now only jobs with tries left go again, now.
    if (r.personOnly || (r.tries || 1) >= maxTriesOf(r)) continue;
    closeTab(r.tabId); r.tabId = null;
    r.dueNow = true; // autoDue: try it now, with the new code
    n++;
  }
  if (browserRestarted) await saveAuto(st);
  if (n) { st.idle = false; st.nextAt = 0; dropQueue(); await saveAuto(st); console.log(`[JobWatch] re-queued ${n} refused job(s) after the update`); }
}

/** The extension is loaded unpacked, and Edge keeps running the old code when
 *  the files on disk change (until Reload on edge://extensions). Once a
 *  minute: a newer version on disk gets one notification per version, which
 *  opens the extensions page. (chrome.runtime.reload() would do it unseen, but
 *  in testing it unloaded a command-line-loaded extension instead; a stopped
 *  runner is worse than a prompt.) */
async function selfUpdate() {
  const disk = (await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json())?.version;
  const running = chrome.runtime.getManifest().version;
  if (!disk || disk === running) return;
  const [d, r] = [disk, running].map((v) => v.split(".").map(Number));
  const i = d.findIndex((n, k) => n !== (r[k] || 0));
  if (i < 0 || d[i] < (r[i] || 0)) return; // same or older on disk
  const { jwUpdateSeen } = await chrome.storage.local.get("jwUpdateSeen");
  if (jwUpdateSeen === disk) return;
  await chrome.storage.local.set({ jwUpdateSeen: disk, jwUpdateReady: { disk, running } });
  try {
    chrome.notifications.create("jwUpdate", { type: "basic", iconUrl: "icons/icon128.png", requireInteraction: true, title: `JobWatch ${disk} is ready (running ${running})`, message: "Click here, then press Reload on JobWatch. Auto-apply keeps its place." });
  } catch (_) { /* a nicety */ }
}
chrome.notifications?.onClicked.addListener((id) => {
  if (id !== "jwUpdate") return;
  const url = /Edg\//.test(navigator.userAgent) ? `edge://extensions/?id=${chrome.runtime.id}` : `chrome://extensions/?id=${chrome.runtime.id}`;
  chrome.tabs.create({ url }).catch(() => {});
  chrome.notifications.clear(id);
});

// The Applications page's counts (functions applicationCounts), so the popup
// and the page always agree; refreshed at most once a minute.
let ledgerCounts = { at: 0, v: null };
// The counts the popup shows, never waited on: the last ones come back at
// once (kept in storage across worker restarts) and a fresh copy is fetched
// behind them (the popup waited on this call every time it opened, 2026-12-04).
let ledgerCountsLoading = null;
async function ledgerCountsNow() {
  const { jwUid } = await getStoredAuth();
  // Another account's counts (kept from before a switch) are never shown.
  if (ledgerCounts.v && ledgerCounts.uid && ledgerCounts.uid !== jwUid) ledgerCounts = { at: 0, v: null };
  if (!ledgerCounts.v) {
    const { jwLedgerCounts } = await chrome.storage.local.get("jwLedgerCounts");
    if (jwLedgerCounts?.v && jwLedgerCounts.uid && jwLedgerCounts.uid === jwUid) ledgerCounts = jwLedgerCounts;
  }
  if (Date.now() - ledgerCounts.at >= 60000 && !ledgerCountsLoading) {
    // Started for this account: an answer that lands after a switch is dropped.
    const epoch = accountEpoch;
    // Local midnight: the popup's "sent today" counts from the same moment as the site's chart and ticker.
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    ledgerCountsLoading = callFunction("applicationCounts", { dayStart: midnight.toISOString() })
      .then((v) => {
        if (epoch !== accountEpoch) return null;
        ledgerCounts = { at: Date.now(), v, uid: jwUid };
        return chrome.storage.local.set({ jwLedgerCounts: ledgerCounts });
      })
      .catch((e) => { if (epoch === accountEpoch) ledgerCounts.at = Date.now(); console.warn("[JobWatch] applicationCounts:", e.message); })
      .finally(() => { ledgerCountsLoading = null; });
    // The very first time there is nothing to show yet: wait for it, briefly.
    if (!ledgerCounts.v) await Promise.race([ledgerCountsLoading, new Promise((r) => setTimeout(r, 1500))]);
  }
  return ledgerCounts.v;
}
async function autoStatus() {
  const st = await autoState();
  const lc = await ledgerCountsNow();
  const results = Object.entries(st.results || {}).map(([jobId, r]) => ({ jobId, ...r })).sort((a, b) => b.at - a.at);
  const count = (s) => results.filter((r) => r.status === s).length;
  const left = autoQueue.list.filter((j) => !st.results[j.jobId]).length;
  const retrying = results.filter((r) => ["error", "needs_attention"].includes(r.status) && !r.closed && (r.tries || 1) < maxTriesOf(r)).length;
  const stopped = results.filter((r) => ["needs_attention", "error"].includes(r.status) && r.at >= Date.now() - 864e5);
  return { on: !!st.on, pausedUntil: st.pausedUntil > Date.now() ? st.pausedUntil : 0, idle: !!st.idle, aiDownSince: st.aiDownSince || 0, nextAt: st.nextAt || 0, current: st.running[0] || null, running: st.running, reasons: stopReasons(stopped), submitted: lc ? (lc.submittedToday ?? lc.submitted24h) : count("submitted"), review: lc ? lc.ready : count("review"), needs: lc ? lc.needsYou : count("needs_attention"), errors: lc ? lc.errors : count("error"), ledgerRetrying: lc ? lc.retrying : 0, skipped: count("skipped"), retrying, left: autoQueue.at ? left : null, recent: results.slice(0, 8) };
}

// ─── Gmail: Greenhouse's emailed security code ───────────────────────────────
// Read-only Gmail access through Google's OAuth (chrome.identity), used for one
// thing: the 8-character code Greenhouse emails after Submit. The OAuth client
// ID is the person's own (Google Cloud Console, Web application client whose
// redirect URI is chrome.identity.getRedirectURL("gmail")), saved from the popup.

const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
async function gmailState() { const { jwGmail } = await chrome.storage.local.get("jwGmail"); return jwGmail || {}; }
async function gmailToken(interactive = false) {
  const g = await gmailState();
  if (g.token && g.exp > Date.now() + 60000) return g.token;
  if (!g.clientId) throw new Error("Gmail is not connected (no OAuth client ID).");
  const params = new URLSearchParams({ client_id: g.clientId, response_type: "token", redirect_uri: chrome.identity.getRedirectURL("gmail"), scope: GMAIL_SCOPE, include_granted_scopes: "true", prompt: interactive ? "select_account consent" : "none" });
  if (g.email) params.set("login_hint", g.email);
  let token = "";
  let expiresIn = 3600;
  try {
    const back = await chrome.identity.launchWebAuthFlow({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, interactive });
    const frag = new URLSearchParams(String(back || "").split("#")[1] || "");
    token = frag.get("access_token") || "";
    expiresIn = Number(frag.get("expires_in") || 3600);
    if (!token) throw new Error(frag.get("error") || "Google did not return a Gmail token.");
  } catch (err) {
    // The silent sign-in was refused: the person is told once, and the popup says so (GMAIL_STATUS) until a token
    // comes again.
    if (!interactive && GMAIL_LAPSED.test(err?.message || "")) await gmailLapsedNotice(String(err?.message || "")).catch(() => {});
    throw err;
  }
  const next = { ...g, token, exp: Date.now() + expiresIn * 1000 };
  if (!next.email) {
    const prof = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).catch(() => ({}));
    next.email = prof.emailAddress || "";
  }
  await chrome.storage.local.set({ jwGmail: next });
  chrome.storage.local.remove(GMAIL_DOWN_KEY).catch(() => {});
  chrome.notifications.clear("jwGmailLapsed", () => { void chrome.runtime.lastError; });
  return token;
}
/** Remembers that Google refused the sign-in (for the popup), and says so: one notice in six hours, not one per job. */
async function gmailLapsedNotice(note) {
  const { [GMAIL_DOWN_KEY]: was } = await chrome.storage.local.get(GMAIL_DOWN_KEY);
  if (was?.noticedAt && Date.now() - was.noticedAt < 6 * 3600e3) return;
  await chrome.storage.local.set({ [GMAIL_DOWN_KEY]: { at: was?.at || Date.now(), error: was?.error || note.slice(0, 200), noticedAt: Date.now() } });
  try {
    chrome.notifications.create("jwGmailLapsed", { type: "basic", iconUrl: "icons/icon128.png", title: "JobWatch: reconnect Gmail", message: "Gmail's sign-in has lapsed, so the emails Workday, Oracle and Greenhouse send (verification links, PINs, security codes) cannot be read. Open the JobWatch popup and press Reconnect under Gmail. The applications that wait on it start again by themselves.", priority: 2, requireInteraction: true });
  } catch (_) { /* a nicety */ }
}
function b64urlText(data) {
  try { return decodeURIComponent(escape(atob(String(data || "").replace(/-/g, "+").replace(/_/g, "/")))); } catch { return ""; }
}
function mailText(payload) {
  let out = "";
  const walk = (p) => { if (!p) return; if (p.body?.data && /text\/(plain|html)/.test(p.mimeType || "")) out += " " + b64urlText(p.body.data); (p.parts || []).forEach(walk); };
  walk(payload);
  return out.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
}
/** The code from the newest Greenhouse security-code email received after
 *  `sinceMs` that no tab was given before, or "". Two applications to the same
 *  company minutes apart (three run at once) each get their own email's code:
 *  a code is handed out once (a second ask from the same tab means the first
 *  was wrong), and an email naming the tab's company comes first (Smartsheet,
 *  2026-11-09: one form took the other's code twice). */
// Tabs waiting for a code right now (tabId -> { co, at }): an email that names
// none of them may go to a tab only when no other company is waiting, so three
// Greenhouse tabs in parallel no longer take each other's codes.
const ghCodeWaiters = new Map();
let ghCodeLock = Promise.resolve();
async function greenhouseCode(sinceMs, retried = false, opts = {}) {
  // Waiting from the moment it asks, so a lookup running for another tab sees it.
  if (opts.tabId != null) ghCodeWaiters.set(opts.tabId, { co: String(opts.company || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), at: Date.now() });
  // One lookup at a time: jwGhCodes is read, then written (review, 2026-11-12).
  const run = ghCodeLock.then(() => greenhouseCodeNow(sinceMs, retried, opts), () => greenhouseCodeNow(sinceMs, retried, opts));
  ghCodeLock = run.catch(() => {});
  return run;
}
async function greenhouseCodeNow(sinceMs, retried = false, { tabId = null, company = "" } = {}) {
  for (const [t, w] of ghCodeWaiters) if (Date.now() - w.at > 15 * 60 * 1000) ghCodeWaiters.delete(t);
  const token = await gmailToken(false);
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const q = encodeURIComponent('from:greenhouse newer_than:1d (security code OR verification code)');
  const list = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=5`, auth).then((r) => r.json());
  // An expired or revoked sign-in is an answer, not "no email yet" for three minutes.
  if (list.error) {
    // A stale sign-in: drop it and get a fresh one without asking, once.
    if (list.error.code === 401 && !retried) { await chrome.storage.local.set({ jwGmail: { ...(await gmailState()), token: "", exp: 0 } }); return greenhouseCodeNow(sinceMs, true, { tabId, company }); }
    throw new Error(`Gmail: ${list.error.message || list.error.code} (reconnect Gmail in the JobWatch popup)`);
  }
  const { jwGhCodes = {} } = await chrome.storage.local.get("jwGhCodes");
  const day = Date.now() - 864e5;
  for (const k of Object.keys(jwGhCodes)) if (jwGhCodes[k].at < day) delete jwGhCodes[k];
  const co = String(company || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const found = [];
  for (const m of list.messages || []) {
    const msg = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`, auth).then((r) => r.json());
    if (Number(msg.internalDate) < sinceMs - 120000) continue;
    const text = `${msg.snippet || ""} ${mailText(msg.payload)}`;
    // "…into the security code field on your application: 92997866" (Stitch Fix:
    // digits only), "Your security code is: aB3dE9fG", "…code below: …".
    const hit = text.match(/(?:security|verification) code\b[^:.\n]{0,60}:\s*([A-Za-z0-9]{6,10})\b/i)
      || text.match(/(?:security|verification) code(?: field)?[^A-Za-z0-9]{0,80}?(?:application|below|is)?[:\s]+([A-Za-z0-9]{6,10})\b/i)
      || text.match(/\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])([A-Za-z0-9]{8})\b/);
    if (!hit || jwGhCodes[hit[1]]) continue; // handed out before: another form's, or this one's wrong one
    const subject = (msg.payload?.headers || []).find((h) => /^subject$/i.test(h.name))?.value || "";
    const flat = ` ${`${subject} ${text}`.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
    const names = co && flat.includes(` ${co} `);
    found.push({ code: hit[1], at: Number(msg.internalDate), names, flat });
  }
  // Newest first, the company's own email before any other. An email that does
  // not name this company goes to it only if it names no other waiting
  // company, and only when this is the one Greenhouse tab waiting.
  const others = [...ghCodeWaiters].filter(([t, w]) => t !== tabId && w.co && w.co !== co).map(([, w]) => w.co);
  const pick = found.find((f) => f.names)
    || (others.length ? null : found.find((f) => !others.some((o) => f.flat.includes(` ${o} `))));
  if (!pick) return "";
  if (tabId != null) ghCodeWaiters.delete(tabId);
  jwGhCodes[pick.code] = { tabId, at: Date.now() };
  await chrome.storage.local.set({ jwGhCodes });
  return pick.code;
}

// ─── Workday accounts ────────────────────────────────────────────────────────
// One email and one password for every company's Workday account
// (chrome.storage.local jwWorkday, this computer only, set in the popup; the
// email falls back to the Profile's). An account that refuses the password is
// reset to it through "Forgot your password?" and the email's link.
// jwWorkday.tenants remembers the companies that already have an account, so
// those sign in instead of trying to make one.
async function workdayState() { const { jwWorkday } = await chrome.storage.local.get("jwWorkday"); return jwWorkday || {}; }
const workdayTenantOf = (url) => {
  try {
    const u = new URL(url);
    const m = u.hostname.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i);
    if (m) return m[1].toLowerCase();
    // "/en-US/recruiting/paypal/..." after Workday's sign-in (PayPal, 2026-11-19).
    const p = u.pathname.split("/").filter(Boolean).filter((x, i) => !(i === 0 && /^[a-z]{2}-[A-Z]{2}$/.test(x)));
    return /myworkdaysite\.com$/i.test(u.hostname) && p[0] === "recruiting" ? String(p[1] || "").toLowerCase() : "";
  } catch { return ""; }
};
/** Workday's own Sign In page that returns to the application once signed in
 *  (2026-11-10): <origin>/[locale/]<site>/login?redirect=<apply path>. It opens
 *  on Sign In (not Create Account), and lands on the saved application where
 *  the Apply Manually link says "Something went wrong". */
function workdayLoginUrl(applyUrl) {
  try {
    const u = new URL(applyUrl);
    const parts = u.pathname.split("/").filter(Boolean);
    const at = parts.findIndex((x) => x === "job" || x === "details");
    if (at < 1) return applyUrl;
    return `${u.origin}/${parts.slice(0, at).join("/")}/login?redirect=${encodeURIComponent(u.pathname)}`;
  } catch { return applyUrl; }
}
/** The newest Workday "verify your account" (kind "verify") or "reset your
 *  password" (kind "reset") link for this tenant received after `sinceMs`, or
 *  "". Each link is handed out once. */
async function workdayVerifyLink(sinceMs, tenant, kind = "verify", retried = false, days = 1) {
  const token = await gmailToken(false);
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const q = encodeURIComponent(kind === "reset"
    ? `newer_than:${days}d (password OR reset) (workday OR myworkday OR myworkdayjobs)`
    : `newer_than:${days}d (verify OR verification OR activate OR confirm) (workday OR myworkday OR myworkdayjobs)`);
  const list = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=${days > 1 ? 40 : 8}`, auth).then((r) => r.json());
  if (list.error) {
    if (list.error.code === 401 && !retried) { await chrome.storage.local.set({ jwGmail: { ...(await gmailState()), token: "", exp: 0 } }); return workdayVerifyLink(sinceMs, tenant, kind, true, days); }
    throw new Error(`Gmail: ${list.error.message || list.error.code} (reconnect Gmail in the JobWatch popup)`);
  }
  const { jwWdLinks = {} } = await chrome.storage.local.get("jwWdLinks");
  const day = Date.now() - 864e5;
  for (const k of Object.keys(jwWdLinks)) if (jwWdLinks[k] < day) delete jwWdLinks[k];
  for (const m of list.messages || []) {
    const msg = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`, auth).then((r) => r.json());
    if (Number(msg.internalDate) < sinceMs - 120000) continue;
    let raw = "";
    const walk = (p) => { if (!p) return; if (p.body?.data && /text\/(plain|html)/.test(p.mimeType || "")) raw += " " + b64urlText(p.body.data); (p.parts || []).forEach(walk); };
    walk(msg.payload);
    const subject = (msg.payload?.headers || []).find((h) => /^subject$/i.test(h.name))?.value || "";
    const aboutReset = /password|reset/i.test(subject);
    if ((kind === "reset") !== aboutReset) continue; // a verify email is not a reset email
    const links = [...raw.matchAll(/https:\/\/[^\s"'<>]+/g)].map((x) => x[0].replace(/&amp;/g, "&").replace(/[).,]+$/, ""))
      .filter((u) => /myworkdayjobs\.com|myworkdaysite\.com|myworkday\.com/i.test(u) && /activat|verif|confirm|token|reset|password/i.test(u));
    // This company's link only, by its exact Workday name: "workday" is in every
    // Workday link, and the Workday job's reset opened NVIDIA's (2026-11-10).
    const link = tenant ? links.find((u) => workdayTenantOf(u) === tenant) || "" : "";
    if (!link || jwWdLinks[link]) continue;
    jwWdLinks[link] = Date.now();
    await chrome.storage.local.set({ jwWdLinks });
    return link;
  }
  return "";
}

// ─── Daily summary (8 PM) ─────────────────────────────────────────────────────
/** Stop notes grouped into a few plain reasons, most common first. */
function stopReasons(rows) {
  const KINDS = [
    [/captcha/i, "CAPTCHA"], [/no tailored resume/i, "tailored resume not made"], [/spam check|flagged as spam/i, "spam check"], [/resume would not attach|no resume/i, "resume upload"],
    [/security code/i, "security code"], [/salary|compensation|pay expectation/i, "salary number"], [/closed|no longer|not found|404/i, "posting closed"],
    [/timed out|the tab was closed/i, "timed out"],
    [/ flagged: /i, "fields the form marked after Submit"], [/no message shown|no confirmation/i, "no answer after Submit"],
    [/video assessment/i, "a video interview to record"], [/switched off/i, "Apply switched off by the form"],
    [/did not accept/i, "refused at Submit"], [/Submit button/i, "no Submit button"], [/needs you:|still empty|could not/i, "a question only you can answer"],
  ];
  const count = new Map();
  for (const r of rows) {
    const kind = (KINDS.find(([re]) => re.test(r.note || "")) || [null, "other"])[1];
    count.set(kind, (count.get(kind) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => `${n} × ${k}`).join(", ");
}
function next8pm() {
  const d = new Date();
  d.setHours(20, 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}
async function dailySummary() {
  const st = await autoState();
  const day = Date.now() - 864e5;
  const recent = Object.values(st.results || {}).filter((r) => r.at >= day);
  const n = (s) => recent.filter((r) => r.status === s).length;
  const parts = [
    `${n("submitted")} submitted`, n("needs_attention") && `${n("needs_attention")} need you`, n("error") && `${n("error")} failed`,
  ].filter(Boolean);
  if (!recent.length) return;
  // Why the rest stopped, most common first ("3 × salary number, 2 × CAPTCHA").
  const reasons = stopReasons(recent.filter((r) => ["needs_attention", "error"].includes(r.status)));
  notify("JobWatch today", `${parts.join(", ")}.${reasons ? ` Stopped by: ${reasons}.` : ""}`);
  await chrome.storage.local.set({ jwDailyReport: { at: Date.now(), parts, reasons } });
}

// ─── Workday reader ───────────────────────────────────────────────────────────
// Workday refuses JobWatch's server (429 on nearly every call from 2026-11-15)
// but serves Chrome, the way its own careers pages load their lists. Every
// minute (every 5 before 1.12.192, at the same request rate: 16 companies a
// minute instead of 80 every 5, so a busy company is read within a minute or
// two) this reads the first list page of the Workday companies the server's
// plan names (admin only; not the ones the server reads itself), two at a time with a pause between, and
// hands each to the server, which keeps only new US postings, asks for their
// details, and leaves them for the sync (scored and queued like any board).
// A 429 here stops the reader for 15 minutes.
const WD_PAUSE_KEY = "jwWdPauseUntil";
const WD_ROUND_MIN = 1;
const WD_REFUSED_STOP = 2; // companies answering 429 in one round before the reader stops
let wdReading = false;
const wdSleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function wdFetch(url, body) {
  const res = await fetch(url, {
    method: body ? "POST" : "GET",
    credentials: "omit",
    headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), "accept-language": "en-US" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}
// A tenant that posted more than one page (20) since its last read: the server
// answers needPage (every posting sent was new) and gets the next page too, up
// to WD_MAX_PAGES (only page 1 went before 2026-12-05, so the rest were missed).
const WD_MAX_PAGES = 5;
const wdPage = (p) => ({ total: p?.total || 0, jobPostings: Array.isArray(p?.jobPostings) ? p.jobPostings : [] });
async function wdReadTenant(t) {
  const pages = [wdPage(await wdFetch(`${t.apiBase}/jobs`, { appliedFacets: {}, limit: 20, offset: 0, searchText: "" }))];
  let send = { action: "ingest", feedId: t.feedId, page: pages[0], pages };
  let r = await callFunction("workdayReader", send);
  while (r?.needPage != null && pages.length < WD_MAX_PAGES && Number(r.needPage) === pages.length * 20) {
    await wdSleep(600);
    pages.push(wdPage(await wdFetch(`${t.apiBase}/jobs`, { appliedFacets: {}, limit: 20, offset: Number(r.needPage), searchText: "" })));
    send = { action: "ingest", feedId: t.feedId, page: pages[0], pages: [...pages] };
    r = await callFunction("workdayReader", send);
  }
  if (!r?.need?.length) return 0;
  const details = {};
  for (const p of r.need.slice(0, 15)) {
    try { details[p] = (await wdFetch(`${t.apiBase}${p}`))?.jobPostingInfo || null; } catch (e) { if (e.status === 429) throw e; details[p] = null; }
    await wdSleep(400);
  }
  return (await callFunction("workdayReader", { ...send, details }))?.found || 0;
}
async function readWorkday() {
  if (wdReading) return;
  wdReading = true;
  try {
    const { [WD_PAUSE_KEY]: pauseUntil = 0 } = await chrome.storage.local.get(WD_PAUSE_KEY);
    if (Date.now() < pauseUntil) return;
    // The server gives the plan to the owner's browser only; every other account's browser asked each minute and
    // was told "nothing".
    const { jwUid } = await getStoredAuth();
    if (jwUid && jwUid !== ADMIN_UID) return;
    const plan = await callFunction("workdayReader", { action: "plan", roundMs: WD_ROUND_MIN * 60000 });
    const list = Array.isArray(plan?.tenants) ? plan.tenants : [];
    let i = 0, stop = false, read = 0, found = 0, failed = 0;
    // A 429 from one company's site is that site's own check: the server is told which company and rests it,
    // and the round goes on. A second company refusing in the same round is about this browser: stop, and no
    // Workday reads for 15 minutes. (Until 1.12.199 the first 429 stopped everything and the company was not
    // named, so it was asked first again after the wait: one site's check stopped the reader every 15 minutes.)
    const refused = [];
    const worker = async () => {
      while (!stop && i < list.length) {
        const t = list[i++];
        try { found += await wdReadTenant(t); read++; } catch (e) {
          if (e.status === 429) {
            refused.push(t.feedId);
            if (refused.length >= WD_REFUSED_STOP && !stop) { stop = true; await chrome.storage.local.set({ [WD_PAUSE_KEY]: Date.now() + 15 * 60e3 }); }
          } else failed++;
        }
        await wdSleep(1000);
      }
    };
    await Promise.all([worker(), worker()]);
    if (list.length) console.log(`[JobWatch] Workday: ${read}/${list.length} companies read, ${found} new, ${failed} failed${refused.length ? `, ${refused.length} refused (429)` : ""}${stop ? ", paused 15 min" : ""}`);
    // What the round did, for the server's record (a pause after a 429 shows there).
    if (list.length) callFunction("workdayReader", { action: "report", planned: list.length, read, found, failed, paused: stop, refused }).catch(() => {});
  } finally { wdReading = false; }
}
chrome.alarms.get("jwWorkday", (a) => { if (!a || a.periodInMinutes !== WD_ROUND_MIN) chrome.alarms.create("jwWorkday", { delayInMinutes: 1, periodInMinutes: WD_ROUND_MIN }); });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "jwWorkday") readWorkday().catch((e) => console.warn("[JobWatch] Workday reader:", e.message));
});

// Reply tracking was removed (2026-12-04): its alarm and stored mail go too.
chrome.alarms.clear("jwMailScan").catch(() => {});
chrome.storage.local.remove(["jwMailSeen", "jwMailEvents", "jwMailBackfilled2"]).catch(() => {});
chrome.alarms.get("jwDaily", (a) => { if (!a) chrome.alarms.create("jwDaily", { when: next8pm(), periodInMinutes: 24 * 60 }); });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "jwDaily") dailySummary().catch(() => {});
});

// ─── Message handler ──────────────────────────────────────────────────────────

// ─── Application records (every part of every attempt) ───────────────────────
// Each application tab keeps a journal of what it asked the background and got
// back: the computed answers, every field fill and its result, the check before
// Submit, the security code steps, Workday's sign-in and steps, the result. At
// the end (AUTO_RESULT, a final ledger event, or the tab closing) the journal
// and a snapshot of the page (its text, its form, every field's value) go to
// saveApplicationRecord, which keeps them in the person's own Storage folder
// (applicationRecords/{uid}/...), linked from the application. Passwords,
// tokens, files and the emailed code never go in.
const REC_TYPES = new Set(["GET_FILL_DATA", "GET_GH_FILL_DATA", "GET_ASHBY_FILL_DATA", "GET_ASHBY_SCHEMA", "GET_LEVER_FILL_DATA", "GET_GENERIC_FILL_DATA", "GET_TAILORED_RESUME",
  "EXEC_MAIN_WORLD", "EXEC_ASHBY", "EXEC_LEVER", "EXEC_GENERIC", "EXEC_RIPPLING", "EXEC_RESCUE", "APPLICATION_EVENT", "APPLICATION_DONE",
  "AUTO_JOB", "AUTO_RESULT", "AUTO_SUBMITTING", "REVIEW_FORM", "RESCUE_FIELD", "GET_GH_CODE",
  "WORKDAY_TRACE", "WORKDAY_ACCOUNT", "WORKDAY_VERIFY_LINK", "WORKDAY_STATUS", "WORKDAY_FOCUS",
  "ORC_TEST_JOB", "ORC_EMAIL", "ORC_PIN", "ORC_TRACE", "ORC_RESULT"]);
// Only these start a record in a tab auto-apply does not run: the person asked
// JobWatch to fill (every page sends AUTO_JOB, and Workday WORKDAY_STATUS, on
// load, so a posting merely looked at became a saved record, 2026-12-05). The
// other messages wait in a small in-memory buffer and join the record if one starts.
const REC_NOT_START = new Set(["ORC_TEST_JOB", "AUTO_JOB", "AUTO_RESULT", "APPLICATION_EVENT", "APPLICATION_DONE", "GET_ASHBY_SCHEMA", "WORKDAY_STATUS", "WORKDAY_FOCUS"]);
const REC_MAX_ENTRIES = 3000;
// Chrome's session storage holds 10 MB for everything, the tailored-resume
// PDFs (tr:*) included: the journals together stay under REC_TOTAL_CHARS.
const REC_MAX_BYTES = 1.5 * 1024 * 1024; // one tab (JSON characters)
const REC_TOTAL_CHARS = 3.5 * 1024 * 1024; // every tab together
const recs = new Map(); // tabId -> { startedAt, meta, entries, bytes, secrets:Set }
const recPending = new Map(); // tabId -> [entry] seen before a record started
const recChain = new Map(); // tabId -> the last recAdd (entries go in in order; a flush waits for them)
let recSecrets = { at: 0, list: [] };
async function knownSecrets() {
  if (Date.now() - recSecrets.at < 60000) return recSecrets.list;
  const { jwWorkday } = await chrome.storage.local.get("jwWorkday");
  recSecrets = { at: Date.now(), list: [jwWorkday?.password].filter((x) => x && String(x).length >= 4).map(String) };
  return recSecrets.list;
}
// File contents never go in: a run of 200+ base64 characters (a PDF, an
// image, a data: URL) anywhere in a string, and a file-like key holding any.
const REC_B64_RUN = /(?:data:[\w.+-]+\/[\w.+-]+;base64,)?[A-Za-z0-9+/]{200,}={0,2}/g;
const REC_FILE_KEY = /b64|base64|^(data|file|files|content|contents|bytes|blob|buffer|pdf|attachment)$/i;
/** A copy safe to keep: no passwords, tokens or files; long text cut. */
function recClean(v, secrets, depth = 0) {
  if (v == null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") {
    let t = v;
    for (const s of secrets) if (s && t.includes(s)) t = t.split(s).join("[hidden]");
    t = t.replace(REC_B64_RUN, (m) => `[file, ${m.length} base64 chars]`);
    return t.length > 20000 ? `${t.slice(0, 20000)}…[${t.length - 20000} more chars]` : t;
  }
  if (depth > 12) return "[deep]";
  if (Array.isArray(v)) return v.slice(0, 400).map((x) => recClean(x, secrets, depth + 1));
  if (typeof v === "object") {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (/password|passwd|secret|token|authorization|cookie/i.test(k)) { out[k] = x ? "[hidden]" : x; continue; }
      if (REC_FILE_KEY.test(k) && typeof x === "string" && x.length > 100 && /^(data:[^,]{0,100},)?[A-Za-z0-9+/=_\r\n-]+$/.test(x)) { out[k] = `[file, ${x.length} base64 chars]`; continue; }
      out[k] = recClean(x, secrets, depth + 1);
    }
    return out;
  }
  return String(v);
}
/** The page an entry came from, for telling one application from the next in
 *  a tab the person uses (Workday moves between paths within one application). */
function recPageKey(url) {
  try { const u = new URL(url); return /myworkday(jobs|site)?\.com$/i.test(u.hostname) ? u.hostname : `${u.hostname}${u.pathname.replace(/\/(apply|application|thanks|confirmation)\/?$/i, "")}`; } catch (_) { return ""; }
}
/** The job's fields for a record's meta (saveApplicationRecord links the record by them). */
function recJobMeta(job) {
  if (!job) return {};
  return { jobId: job.jobId, jobTitle: job.title || "", companyName: job.companyName || "", applyUrl: job.applyUrl || "", source: job.source || "", auto: true, ...(job.test ? { test: true } : {}) };
}
function recAdd(tabId, dir, type, data, url) {
  const run = (recChain.get(tabId) || Promise.resolve()).then(() => recAddNow(tabId, dir, type, data, url)).catch(() => {});
  recChain.set(tabId, run);
  run.then(() => { if (recChain.get(tabId) === run) recChain.delete(tabId); });
  return run;
}
async function recAddNow(tabId, dir, type, data, url) {
  await recsReady;
  let r = recs.get(tabId);
  // A tab the person uses moved on to another application: the last one is saved first.
  if (r && !r.meta.auto && dir === "in" && url && !REC_NOT_START.has(type) && r.meta.pageKey && recPageKey(url) && recPageKey(url) !== r.meta.pageKey) {
    await recFlushNow(tabId, "next application", { status: "left" }, null, false);
    r = null;
  }
  const secrets = [...(await knownSecrets()), ...((r?.secrets) || [])];
  // The emailed code: masked everywhere it appears from here on.
  const codes = [];
  if (type === "GET_GH_CODE" && dir === "out" && data?.code) codes.push(String(data.code));
  if (type === "ORC_PIN" && dir === "out" && data?.code) codes.push(String(data.code));
  if (type === "EXEC_MAIN_WORLD" && dir === "in" && data?.action === "ghCode") { const c = typeof data.value === "string" ? data.value : data.value?.code; if (c) codes.push(String(c)); }
  secrets.push(...codes);
  const allCodes = [...((r?.secrets) || []), ...codes];
  const clean = recClean(data, secrets);
  const masked = allCodes.length ? JSON.parse(JSON.stringify(clean, (k, v) => (typeof v === "string" ? allCodes.reduce((t, c) => t.split(c).join("[code]"), v) : v))) : clean;
  const entry = { t: Date.now(), dir, type, data: masked };
  const size = JSON.stringify(entry).length;
  if (!r) {
    // Auto-apply's own tab, or the first step of a fill the person asked for.
    const job = await autoJobForTab(tabId).catch(() => null);
    if (!job && REC_NOT_START.has(type)) {
      const buf = recPending.get(tabId) || [];
      buf.push({ entry, size, url });
      while (buf.length > 30 || buf.reduce((n, x) => n + x.size, 0) > 200000) buf.shift();
      recPending.set(tabId, buf);
      return;
    }
    const firstUrl = url || recPending.get(tabId)?.find((x) => x.url)?.url || "";
    r = { startedAt: Date.now(), meta: { url: firstUrl, pageKey: recPageKey(firstUrl), ...recJobMeta(job) }, entries: [], bytes: 0, secrets: new Set() };
    for (const p of recPending.get(tabId) || []) { r.entries.push(p.entry); r.bytes += p.size; r.startedAt = Math.min(r.startedAt, p.entry.t); }
    recPending.delete(tabId);
    recs.set(tabId, r);
  }
  for (const c of codes) r.secrets.add(c);
  const total = [...recs.values()].reduce((n, x) => n + x.bytes, 0);
  r.lastAt = entry.t; // the stall check reads this (kept even when the entry itself is over the size cap)
  if (r.entries.length >= REC_MAX_ENTRIES || r.bytes + size > REC_MAX_BYTES || total + size > REC_TOTAL_CHARS) { r.dropped = (r.dropped || 0) + 1; recPersist(tabId); return; }
  r.entries.push(entry);
  r.bytes += size;
  if (url) r.meta.url = url;
  if (type === "APPLICATION_EVENT" || type === "APPLICATION_DONE") {
    for (const k of ["formKey", "source", "org", "postingId", "jobId", "jobTitle", "companyName", "applyUrl"]) if (data?.[k] && !(r.meta.auto && ["jobId", "jobTitle", "companyName", "applyUrl"].includes(k))) r.meta[k] = data[k];
  }
  recPersist(tabId);
}
// Chrome stops an idle service worker after about 30 s (a slow Workday step):
// the journals are kept in session storage too, one key per tab (jwRec:<tabId>,
// listed in jwRecTabs), and picked up on wake. Only the tabs that changed are written.
const recDirty = new Set();
let recPersistTimer = null;
const recKey = (tabId) => `jwRec:${tabId}`;
function recPersist(tabId) {
  if (tabId != null) recDirty.add(tabId);
  clearTimeout(recPersistTimer);
  recPersistTimer = setTimeout(recPersistNow, 1000);
}
async function recPersistNow() {
  const dirty = [...recDirty];
  recDirty.clear();
  const set = { jwRecTabs: [...recs.keys()] };
  const gone = [];
  for (const t of dirty) {
    const r = recs.get(t);
    if (r) set[recKey(t)] = { ...r, secrets: [...r.secrets] }; else gone.push(recKey(t));
  }
  try {
    if (gone.length) await chrome.storage.session.remove(gone);
    await chrome.storage.session.set(set);
  } catch (err) { console.warn("[JobWatch] application records not kept in session storage:", err.message); }
}
const recsReady = (async () => {
  try {
    const { jwRecTabs = [], jwRecs } = await chrome.storage.session.get(["jwRecTabs", "jwRecs"]);
    const stored = jwRecTabs.length ? await chrome.storage.session.get(jwRecTabs.map(recKey)) : {};
    const all = { ...(jwRecs || {}) }; // earlier builds: every tab in one key (jwRecs)
    for (const t of jwRecTabs) if (stored[recKey(t)]) all[t] = stored[recKey(t)];
    if (jwRecs) chrome.storage.session.remove("jwRecs").catch(() => {});
    for (const [t, r] of Object.entries(all)) {
      const tabId = Number(t);
      if (!recs.has(tabId)) recs.set(tabId, { ...r, secrets: new Set(r.secrets || []) });
      recDirty.add(tabId);
    }
    if (Object.keys(all).length) recPersist();
  } catch (_) { /* nothing kept */ }
})();
// Its tab closed while the worker slept: saved now, without a page snapshot.
recsReady.then(async () => {
  for (const tabId of [...recs.keys()]) {
    if (!(await chrome.tabs.get(tabId).then(() => true).catch(() => false))) recFlush(tabId, "tab closed").catch(() => {});
  }
});
/** The page as it stands: text, the form's HTML, every field and its value. */
async function recSnapshot(tabId) {
  try {
    // Bounded: a hung page must not hold up the runner (autoFinishNow waits on this).
    const [res] = await within(chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const vis = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
        const labelOf = (el) => (el.getAttribute("aria-label") || el.labels?.[0]?.innerText || el.closest("label")?.innerText
          || el.closest("[data-automation-id^=formField-], .field, .form-group, fieldset")?.querySelector("label, legend")?.innerText || el.name || el.id || "").replace(/\s+/g, " ").trim().slice(0, 300);
        const fields = [...document.querySelectorAll("input, select, textarea, [role=combobox], button[aria-haspopup=listbox]")].filter(vis).slice(0, 800).map((el) => ({
          tag: el.tagName.toLowerCase(), type: el.type || el.getAttribute("role") || "", id: el.id || "", name: el.name || "", label: labelOf(el), required: !!el.required || el.getAttribute("aria-required") === "true",
          value: el.type === "password" ? "[hidden]" : el.type === "file" ? [...(el.files || [])].map((f) => f.name).join(", ") : el.type === "checkbox" || el.type === "radio" ? (el.checked ? "checked" : "") : el.tagName === "SELECT" ? (el.selectedOptions?.[0]?.textContent || "").trim() : el.tagName === "BUTTON" || el.getAttribute("role") === "combobox" ? (el.innerText || el.value || "").trim().slice(0, 300) : String(el.value || "").slice(0, 5000),
          invalid: el.getAttribute("aria-invalid") === "true",
        }));
        const form = document.querySelector("form, #application, #application_form, [data-automation-id=applyFlowPage], main") || document.body;
        const html = (form?.outerHTML || "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<svg[\s\S]*?<\/svg>/gi, "<svg/>").slice(0, 1500000);
        return { url: location.href, title: document.title, at: new Date().toISOString(), text: (document.body?.innerText || "").slice(0, 300000), html, fields };
      },
    }), 5000);
    return res?.result || null;
  } catch (err) { return { error: String(err?.message || err).slice(0, 200) }; }
}
const recFlushing = new Set();
/** Saves a tab's record: waits for its pending entries, takes the page
 *  snapshot (unless the tab closed), drops it from memory and session storage
 *  at once (a worker stopped mid-upload must not send it twice), then uploads
 *  in the background. `job` is the auto-apply job when the caller has it
 *  (autoFinishNow, before the job leaves `running`). */
async function recFlush(tabId, reason, outcome = {}, job = null) {
  await (recChain.get(tabId) || Promise.resolve());
  return recFlushNow(tabId, reason, outcome, job, reason !== "tab closed");
}
async function recFlushNow(tabId, reason, outcome, job, withSnapshot) {
  await recsReady;
  const r = recs.get(tabId);
  if (!r || !r.entries.length || recFlushing.has(tabId)) return;
  recFlushing.add(tabId);
  recs.delete(tabId);
  recPending.delete(tabId);
  recDirty.delete(tabId);
  await chrome.storage.session.remove(recKey(tabId)).catch(() => {});
  await chrome.storage.session.set({ jwRecTabs: [...recs.keys()] }).catch(() => {});
  let record = null;
  try {
    const snapshot = withSnapshot ? await recSnapshot(tabId) : null;
    const secrets = [...(await knownSecrets()), ...r.secrets];
    const j = job || (r.meta.auto ? null : await autoJobForTab(tabId).catch(() => null));
    const { pageKey, ...meta } = r.meta;
    record = {
      version: 1, reason, outcome, startedAt: new Date(r.startedAt).toISOString(), endedAt: new Date().toISOString(),
      extensionVersion: chrome.runtime.getManifest().version, userAgent: navigator.userAgent,
      // The runner's job wins over what the page reported: a page can name a stale job.
      meta: { ...meta, ...recJobMeta(j) },
      entries: r.entries, dropped: r.dropped || 0,
      snapshot: snapshot ? JSON.parse(JSON.stringify(recClean(snapshot, secrets), (k, v) => (typeof v === "string" ? [...r.secrets].reduce((t, c) => t.split(c).join("[code]"), v) : v))) : null,
    };
  } catch (err) {
    console.warn("[JobWatch] application record not saved:", err.message);
  } finally { recFlushing.delete(tabId); }
  // Not waited on: the runner goes on while it uploads.
  if (record) callFunction("saveApplicationRecord", { record }).catch((err) => console.warn("[JobWatch] application record not saved:", err.message));
}
chrome.tabs.onRemoved.addListener((tabId) => {
  // A tab that closed while waiting for its security code no longer holds other tabs' emails back.
  ghCodeWaiters.delete(tabId);
  recFlush(tabId, "tab closed", { status: "tab closed" }).catch(() => {}).finally(() => recPending.delete(tabId));
});

// ─── The card of a form in a frame ───────────────────────────────────────────
// A form embedded on a company's own careers page (Ashby's embed on orionsleep.com, 2026-12-12; Greenhouse's too)
// sits in a frame as tall as the form: a card pinned to that frame's corner is at the foot of the form, out of
// sight. So the frame's content/notify.js sends each card call here (JW_CARD), and it is drawn by the tab's top
// page: content/notify.js and content/notify-host.js are put there the first time. Not when the top page runs a
// JobWatch script of its own (a board that frames part of itself: iCIMS, Workday): its card is its own, and the
// frame draws one for itself as before. ok: false tells the frame to do that.
const OWN_CARD_PAGES = (chrome.runtime.getManifest().content_scripts || []).flatMap((c) => c.matches || []).map((pattern) => {
  const m = /^(\*|https?):\/\/([^/]+)(\/.*)$/.exec(pattern);
  if (!m) return null;
  const esc = (x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  const host = m[2] === "*" ? "[^/]+" : m[2].startsWith("*.") ? `(?:[^/]+\\.)?${esc(m[2].slice(2))}` : esc(m[2]);
  return new RegExp(`^${m[1] === "*" ? "https?" : m[1]}://${host}${esc(m[3])}$`);
}).filter(Boolean);
const cardQueues = new Map(); // tabId -> the calls of that tab, drawn in the order they were made
function cardToTop(sender, message) {
  const tabId = sender?.tab?.id, frameId = sender?.frameId;
  if (tabId == null || !frameId) return Promise.resolve({ ok: false });
  const run = (cardQueues.get(tabId) || Promise.resolve()).then(async () => {
    try {
      const top = String((await chrome.tabs.get(tabId)).url || "").split("#")[0];
      if (!/^https?:/.test(top) || OWN_CARD_PAGES.some((re) => re.test(top))) return { ok: false };
      const draw = () => chrome.tabs.sendMessage(tabId, { type: "JW_CARD_DRAW", method: message.method, args: message.args, frameId }, { frameId: 0 }).catch(() => null);
      let res = await draw();
      if (!res?.ok) {
        await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content/notify.js", "content/notify-host.js"] });
        res = await draw();
      }
      return { ok: !!res?.ok };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });
  cardQueues.set(tabId, run.catch(() => {}));
  return run;
}
chrome.tabs.onRemoved.addListener((tabId) => cardQueues.delete(tabId));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Every application step goes in the tab's record (see "Application records").
  const recTab = sender?.tab?.id;
  if (recTab != null && REC_TYPES.has(message?.type)) {
    recAdd(recTab, "in", message.type, message, sender.tab.url || "");
    const reply = sendResponse;
    sendResponse = (res) => {
      recAdd(recTab, "out", message.type, res, "").then(() => {
        // The end of an attempt in a tab auto-apply does not run (the runner
        // saves its own from autoFinishNow): a final ledger event, or an
        // AUTO_RESULT from a tab whose job already ended.
        if (message.type === "AUTO_RESULT") return recFlush(recTab, "result", { status: message.status, note: message.note });
        const ev = message.event || (message.type === "APPLICATION_DONE" ? "submitted" : "");
        if ((message.type === "APPLICATION_EVENT" || message.type === "APPLICATION_DONE") && ["submitted", "error", "dismiss"].includes(ev)) {
          // Only a record the person's own fill started: an auto-apply job's
          // error event arrives after its result was saved and starts none.
          if (recs.get(recTab)?.meta?.auto) return null;
          return autoJobForTab(recTab).then((job) => (job ? null : recFlush(recTab, `ledger ${ev}`, { status: ev, note: message.error || message.reason || "" })));
        }
        return null;
      }).catch(() => {});
      return reply(res);
    };
  }
  (async () => {
    try {
      // ── Oracle Recruiting Cloud test runs (the "ORC test runner" at the end of this file) ──
      if (typeof message?.type === "string" && message.type.startsWith("ORC_")) { await orcMessage(message, sender, sendResponse); return; }
      // ── Unattended auto-apply ───────────────────────────────────────────
      if (message.type === "AUTO_JOB") {
        const job = await autoJobForTab(sender?.tab?.id);
        // Not awaited: the page learns its job at once; emulation follows.
        if (job?.source === "oracle" && sender?.frameId === 0) orcAwake(sender.tab.id, true).catch(() => {});
        if (job?.source === "workday" && sender?.frameId === 0) {
          focusEmulate(sender.tab.id).catch(() => {});
          // Each page of a Workday job that started and asked (USC went silent
          // after signing in on "Password has been reset": did a page start?).
          getFreshToken().then(({ idToken, uid }) => fsAdd(`users/${uid}`, "workdayTraces", { kind: "init", tenant: workdayTenantOf(sender.tab.url || ""), jobId: job.jobId, companyName: job.companyName || "", title: job.title || "", test: !!job.test,
            url: String(sender.tab.url || "").slice(0, 500), at: new Date().toISOString(), version: chrome.runtime.getManifest().version, json: JSON.stringify({ url: sender.tab.url, title: sender.tab.title }) }, idToken)).catch(() => {});
        }
        sendResponse({ ok: true, job });
        return;
      }
      // ── Workday account: the password only goes to an auto-apply tab on Workday.
      // The Workday sign-in email is the connected Gmail's: Workday's verification and reset emails are read from
      // that inbox, so any other address could not be verified. Without Gmail, the Profile's email.
      if (message.type === "WORKDAY_STATUS") {
        const w = await workdayState();
        const gmail = (await gmailState()).email || "";
        const { jwCachedUserDoc } = await chrome.storage.local.get("jwCachedUserDoc");
        // The popup is the person's own: it shows the saved password so they can read and change it.
        sendResponse({ ok: true, set: !!w.password, password: w.password || "", email: gmail || jwCachedUserDoc?.email || w.email || "", gmailEmail: gmail, accounts: Object.keys(w.tenants || {}).length });
        return;
      }
      if (message.type === "WORKDAY_SET") {
        const password = String(message.password || "");
        // 16 at least: Comcast asks for 16, Citi for 12 (2026-11-10); one password serves every company.
        if (!password || password.length < 16 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
          sendResponse({ ok: false, error: "Use at least 16 characters (Comcast asks for 16) with an upper-case letter, a lower-case letter, a number and a symbol." });
          return;
        }
        const w = await workdayState();
        await chrome.storage.local.set({ jwWorkday: { ...w, password } });
        dropQueue(); autoTick();
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "WORKDAY_CREDS") {
        const job = await autoJobForTab(sender?.tab?.id);
        const tenant = workdayTenantOf(sender?.tab?.url || "");
        if (!job || job.source !== "workday" || !tenant) { sendResponse({ ok: false, error: "not an auto-apply Workday tab" }); return; }
        const w = await workdayState();
        const { jwCachedUserDoc } = await chrome.storage.local.get("jwCachedUserDoc");
        let email = String((await gmailState()).email || jwCachedUserDoc?.email || w.email || "").trim();
        if (!email) {
          // The cached profile can lack the email (2026-11-10): read it from the account, and keep it.
          try {
            const { idToken, uid } = await getFreshToken();
            email = String((await fsGet(`users/${uid}`, idToken))?.email || "").trim();
            if (email) await chrome.storage.local.set({ jwWorkday: { ...w, email } });
          } catch (_) { /* reported below */ }
        }
        if (!w.password || !email) { sendResponse({ ok: false, error: !w.password ? "no Workday password saved in the JobWatch popup" : "no email: connect Gmail in the JobWatch popup" }); return; }
        sendResponse({ ok: true, email, password: w.password, hasAccount: !!w.tenants?.[tenant] });
        return;
      }
      if (message.type === "WORKDAY_ACCOUNT") {
        const tenant = workdayTenantOf(sender?.tab?.url || "");
        if (tenant) {
          const w = await workdayState();
          await chrome.storage.local.set({ jwWorkday: { ...w, tenants: { ...(w.tenants || {}), [tenant]: Date.now() } } });
        }
        sendResponse({ ok: true });
        return;
      }
      // A Workday trace (account step, form step, result) into users/{uid}/workdayTraces.
      if (message.type === "WORKDAY_TRACE") {
        try {
          const { idToken, uid } = await getFreshToken();
          const job = await autoJobForTab(sender?.tab?.id);
          const tenant = workdayTenantOf(sender?.tab?.url || "") || workdayTenantOf(job?.applyUrl || "");
          await fsAdd(`users/${uid}`, "workdayTraces", {
            kind: String(message.kind || ""), tenant, jobId: job?.jobId || "", companyName: job?.companyName || "", title: job?.title || "",
            test: !!job?.test, url: String(sender?.tab?.url || "").slice(0, 500), at: new Date().toISOString(), version: chrome.runtime.getManifest().version,
            json: JSON.stringify(message.data || {}).slice(0, 900000),
          }, idToken);
          sendResponse({ ok: true });
        } catch (err) { sendResponse({ ok: false, error: err.message }); }
        return;
      }
      if (message.type === "WORKDAY_VERIFY_LINK") {
        try {
          // anyAge: the newest link this company ever sent (last 30 days), whatever its time: a company that emails
          // once per account sent it on the first try only (Sony, Dec 4; five later tries waited for a new one).
          const link = message.anyAge
            ? await workdayVerifyLink(0, workdayTenantOf(sender?.tab?.url || ""), "verify", false, 30)
            : await workdayVerifyLink(Number(message.since) || Date.now() - 600000, workdayTenantOf(sender?.tab?.url || ""), message.kind === "reset" ? "reset" : "verify");
          if (link && message.open) {
            // Open it beside the application (the link may live on another Workday
            // host), give it time to verify, then close it; the application tab signs in.
            const t = await chrome.tabs.create({ url: link, active: false, ...(sender?.tab?.windowId != null ? { windowId: sender.tab.windowId } : {}) }).catch(() => null);
            await new Promise((r) => setTimeout(r, 12000));
            if (t?.id != null) chrome.tabs.remove(t.id).catch(() => {});
          }
          sendResponse({ ok: true, link });
        } catch (err) { sendResponse({ ok: false, error: err.message }); }
        return;
      }
      // Focus emulation again before a step is filled or saved (it is lost when
      // the "debugging" bar is cancelled or closed; CoStar's Self Identify date).
      if (message.type === "WORKDAY_FOCUS") {
        const job = await autoJobForTab(sender?.tab?.id);
        sendResponse({ ok: job?.source === "workday" ? await focusEmulate(sender.tab.id) : false });
        return;
      }
      if (message.type === "AUTO_SUBMITTING") {
        const st = await autoState();
        await withAutoLock(async () => {
          const st = await autoState();
          const job = st.running.find((j) => j.tabId === sender?.tab?.id);
          if (job) { job.submittingAt = Date.now(); await saveAuto(st); }
          // Not the runner's tab (Autofill pressed by the person): remember the form, so its thank-you page counts.
          else if (sender?.tab?.id != null && /^https:/.test(sender.tab.url || "")) await chrome.storage.session.set({ [`jwHandSubmit:${sender.tab.id}`]: { applyUrl: sender.tab.url, submittingAt: Date.now() } }).catch(() => {});
        });
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "AUTO_RESULT") {
        const job = await autoJobForTab(sender?.tab?.id);
        // "Already applied" is the ledger saying this form WAS submitted
        // (often a retry of a job whose submit went unrecorded): count it so.
        const already = message.status === "skipped" && /already applied/i.test(message.note || "");
        if (job) await autoFinish({ status: already ? "submitted" : message.status, note: already ? "already applied" : message.note }, sender?.tab?.id);
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "AUTO_START") {
        await withAutoLock(async () => {
          const st = await autoState();
          st.on = true; st.idle = false; st.nextAt = 0; st.startedAt = st.startedAt || Date.now();
          await saveAuto(st);
        });
        keepAwake(true);
        dropQueue();
        autoTick();
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "AUTO_PAUSE") {
        // hours > 0: no new job starts for that long; 0: carry on now.
        const hours = Math.min(Math.max(Number(message.hours) || 0, 0), 24);
        await withAutoLock(async () => {
          const st = await autoState();
          if (hours) st.pausedUntil = Date.now() + hours * 3600e3; else delete st.pausedUntil;
          st.nextAt = 0;
          await saveAuto(st);
        });
        if (hours) chrome.alarms.create("jwAutoKick", { when: Date.now() + hours * 3600e3 + 1000 });
        autoTick();
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "AUTO_RETRY") {
        // Jobs that needed the person or failed go back in the queue (after a fix).
        let n = 0, st;
        await withAutoLock(async () => {
          st = await autoState();
          for (const [id, r] of Object.entries(st.results || {})) if (r.status === "needs_attention" || r.status === "error") {
            // Its old tab would sit in manual mode; the job reopens fresh instead.
            if (r.tabId) chrome.tabs.remove(r.tabId).catch(() => {});
            delete st.results[id]; n++;
          }
          st.idle = false; st.nextAt = 0;
          await saveAuto(st);
        });
        dropQueue();
        if (st.on) autoTick();
        sendResponse({ ok: true, retried: n });
        return;
      }
      if (message.type === "AUTO_CLEAR") {
        // Wipe the popup's counts and recent list; auto-apply carries on.
        // Submitted jobs stay skipped (the server keeps them in applications).
        const st = await autoState();
        await withAutoLock(async () => { const cur = await autoState(); await saveAuto({ on: true, running: cur.running, results: {}, startedAt: Date.now(), ...(cur.rolesDone ? { rolesDone: cur.rolesDone } : {}) }); });
        dropQueue();
        try { chrome.notifications.clear("jwNeeds"); } catch (_) { /* none */ }
        autoTick();
        sendResponse({ ok: true, cleared: Object.keys(st.results || {}).length });
        return;
      }
      if (message.type === "JW_CARD") {
        // The JobWatch card of a form in a frame, drawn by the tab's top page (cardToTop below).
        sendResponse(await cardToTop(sender, message));
        return;
      }
      if (message.type === "JW_CARD_CLICK") {
        // A button on that card was pressed: its handler lives in the frame that asked for the card.
        const frameId = Number(message.frameId);
        if (sender?.tab?.id != null && frameId > 0) chrome.tabs.sendMessage(sender.tab.id, { type: "JW_CARD_CLICK", id: message.id }, { frameId }).catch(() => {});
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "JW_WAIT") {
        // A pause for a hidden tab (content/wake.js): the worker's timers are not throttled.
        await new Promise((r) => setTimeout(r, Math.min(Math.max(Number(message.ms) || 0, 0), 60000)));
        sendResponse({ ok: true });
        return;
      }
      if (message.type === "AUTO_STATUS") {
        sendResponse({ ok: true, status: await autoStatus() });
        return;
      }
      if (message.type === "GMAIL_STATUS") {
        const g = await gmailState();
        // The address Greenhouse emails the code to is the one on the form: the profile's.
        const { jwCachedUserDoc } = await chrome.storage.local.get("jwCachedUserDoc");
        // Lapsed: Google refused the saved sign-in (a job found out, or the check below). Asked of Google here at most
        // every five minutes, so the popup stops saying "Connected" within minutes of a lapse, not at the next job.
        if (g.clientId && g.email && !(g.token && g.exp > Date.now() + 60000)) await gmailWorks();
        const { [GMAIL_DOWN_KEY]: down } = await chrome.storage.local.get(GMAIL_DOWN_KEY);
        const waiting = Object.values((await autoState()).results || {}).filter((r) => r.gmailWait).length;
        sendResponse({ ok: true, clientId: g.clientId || "", email: g.email || "", profileEmail: jwCachedUserDoc?.email || "", connected: !!(g.clientId && g.email), lapsed: !!(g.clientId && g.email && down), lapsedAt: down?.at || 0, waiting, redirectUrl: chrome.identity.getRedirectURL("gmail") });
        return;
      }
      if (message.type === "GMAIL_CONNECT") {
        try {
          const g = await gmailState();
          const clientId = String(message.clientId || g.clientId || "").trim();
          if (!/\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error("Paste the OAuth client ID (it ends in .apps.googleusercontent.com).");
          await chrome.storage.local.set({ jwGmail: { clientId } });
          await gmailToken(true);
          sendResponse({ ok: true, email: (await gmailState()).email });
          gmailReconnected().catch(() => {});
        } catch (err) { sendResponse({ ok: false, error: err.message }); }
        return;
      }
      if (message.type === "GET_GH_CODE") {
        // Poll Gmail for up to three minutes for the code Greenhouse just sent:
        // every 3 seconds for the first minute (the email usually lands within
        // 20), then every 6 (it was every 10, so a code waited up to 10 s).
        const tabId = sender?.tab?.id ?? null;
        try {
          const t0 = Date.now();
          // Asked again by a tab that was already given a code: that code was
          // refused, and Greenhouse does not send another by itself. A minute
          // for a resent one, not three (review, 2026-12-05).
          const { jwGhCodes = {} } = await chrome.storage.local.get("jwGhCodes");
          const again = tabId != null && Object.values(jwGhCodes).some((c) => c?.tabId === tabId && Date.now() - (c.at || 0) < 30 * 60 * 1000);
          const limit = again ? 60 * 1000 : 3 * 60 * 1000;
          const company = (await autoJobForTab(tabId))?.companyName || message.company || "";
          let code = "", gone = false;
          while (!code && Date.now() - t0 < limit) {
            // A closed tab stops waiting: it would keep other tabs from their codes.
            if (tabId != null && !(await chrome.tabs.get(tabId).then(() => true).catch(() => false))) { gone = true; break; }
            code = await greenhouseCode(Number(message.since) || t0, false, { tabId, company });
            if (!code) await new Promise((r) => setTimeout(r, Date.now() - t0 < 60000 ? 3000 : 6000));
          }
          sendResponse(code ? { ok: true, code } : { ok: false, error: gone ? "the tab was closed" : again ? "the security code was refused and no new code email arrived in a minute" : "no security code email arrived in 3 minutes" });
        } catch (err) { sendResponse({ ok: false, error: err.message }); }
        // Done waiting, with a code or without: no longer holds other tabs' emails back.
        finally { if (tabId != null) ghCodeWaiters.delete(tabId); }
        return;
      }

      // ── 1. JobWatch bridge triggers auto apply ──────────────────────────
      if (message.type === "AUTO_APPLY") {
        const job = message.job;
        await chrome.storage.session.set({ pendingJob: job });
        let applyUrl = (job.absolute_url || "").replace(/\/$/, "");
        if (/jobs\.(eu\.)?lever\.co\//i.test(applyUrl)) { if (!/\/apply$/.test(applyUrl)) applyUrl += "/apply"; }
        else if (/greenhouse\.io\//i.test(applyUrl)) { /* the posting page carries the form */ }
        else if (/myworkdayjobs\.com\/|myworkdaysite\.com\//i.test(applyUrl)) { if (!/\/apply(\/|$)/.test(applyUrl)) applyUrl += "/apply"; }
        else if (/jobs\.ashbyhq\.com\//i.test(applyUrl) && !applyUrl.includes("/application")) applyUrl += "/application";
        // Rippling's posting page only has an "Apply now" button: open the application step.
        else if (/^https:\/\/ats\.rippling\.com\/[^/?#]+\/jobs\/[0-9a-f-]{36}$/i.test(applyUrl)) applyUrl += "/apply?step=application";
        // Every other board: the posting page itself; content/universal.js fills the form when it appears.
        console.log("[JobWatch] AUTO_APPLY → opening:", applyUrl, "| absolute_url was:", job.absolute_url);
        await chrome.tabs.create({ url: applyUrl });
        sendResponse({ ok: true });
        return;
      }

      // ── 2. Ashby content script asks for fill data ──────────────────────
      if (message.type === "GET_FILL_DATA") {
        let { pendingJob } = await new Promise((r) =>
          chrome.storage.session.get("pendingJob", r)
        );

        // The job actually being filled is defined by the TAB URL, never by
        // whatever happens to sit in session storage.
        // Ashby URL pattern: /jobs.ashbyhq.com/{org}/{uuid}/application
        const tabUrl = sender?.tab?.url || "";
        const tabMatch = tabUrl.match(
          /jobs\.ashbyhq\.com\/([^/]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i
        );
        const tabOrg = tabMatch ? tabMatch[1] : null;
        const tabExternalId = tabMatch ? tabMatch[2] : null;

        // Discard a pendingJob left over from a PREVIOUS application.
        if (tabExternalId && pendingJob && !jobMatchesExternalId(pendingJob, tabExternalId)) {
          console.warn("[JobWatch] pendingJob is for a different job — discarding:",
            pendingJob.companyName, "|", pendingJob.title);
          pendingJob = null;
          chrome.storage.session.remove("pendingJob");
        }

        // ── Fallback: service worker may have restarted, clearing session ──
        // Query Firestore by the tab's job UUID.
        if (tabExternalId && !pendingJob?.locationName) {
          try {
            const { idToken: tok, uid: u } = await getFreshToken();
            const jobs = await fsQuery(
              `users/${u}`,
              "jobs",
              [{ fieldFilter: { field: { fieldPath: "externalId" }, op: "EQUAL", value: { stringValue: tabExternalId } } }],
              tok,
              1
            );
            if (jobs.length) {
              // Firestore is authoritative — it must win over session leftovers.
              pendingJob = { ...(pendingJob || {}), ...jobs[0] };
              console.log("[JobWatch] Recovered pendingJob from Firestore:", pendingJob.locationName);
            }
          } catch (lookupErr) {
            console.warn("[JobWatch] Job lookup from URL failed:", lookupErr.message);
          }
        }

        // ── Last resort: job never entered Firestore (opened from an external
        // link). Pull title/company/location straight from Ashby so the AI
        // never writes about the wrong company — or no company at all.
        if (tabOrg && tabExternalId && !pendingJob?.companyName) {
          try {
            const info = await fetchAshbyPostingInfo(tabOrg, tabExternalId);
            if (info.companyName || info.title) {
              pendingJob = { ...(pendingJob || {}), ...info };
              console.log("[JobWatch] pendingJob from Ashby API:", info.companyName, "|", info.title);
            }
          } catch (e) {
            console.warn("[JobWatch] Ashby posting lookup failed:", e.message);
          }
        }

        let { idToken, uid } = await getFreshToken();

        // Fetch user profile and resume profile.
        // On 401: force-refresh token and retry.
        // On continued failure: fall back to locally cached profile so AI
        // can still fill the form even if Firestore is temporarily unavailable.
        let userDoc, resumeDoc;
        try {
          [userDoc, resumeDoc] = await Promise.all([
            fsGet(`users/${uid}`, idToken),
            fsGet(`users/${uid}/resume/profile`, idToken),
          ]);
          // Cache the profile locally after every successful fetch
          await chrome.storage.local.set({
            jwCachedUserDoc: userDoc,
            jwCachedResumeDoc: resumeDoc,
          });
        } catch (err) {
          if (err.message.includes("401")) {
            console.warn("[JobWatch] 401 on Firestore fetch — force-refreshing token and retrying…");
            try {
              ({ idToken, uid } = await getFreshToken(true));
              [userDoc, resumeDoc] = await Promise.all([
                fsGet(`users/${uid}`, idToken),
                fsGet(`users/${uid}/resume/profile`, idToken),
              ]);
              await chrome.storage.local.set({
                jwCachedUserDoc: userDoc,
                jwCachedResumeDoc: resumeDoc,
              });
            } catch (retryErr) {
              // Auth still broken — fall back to cached profile so AI can still run
              console.warn("[JobWatch] Token refresh failed — using cached profile:", retryErr.message);
              const cached = await new Promise(r =>
                chrome.storage.local.get(["jwCachedUserDoc", "jwCachedResumeDoc"], r)
              );
              if (!cached.jwCachedUserDoc) throw retryErr; // no cache at all, give up
              userDoc = cached.jwCachedUserDoc;
              resumeDoc = cached.jwCachedResumeDoc || {};
            }
          } else {
            throw err;
          }
        }

        // Fetch resume PDF in background (no CORS restrictions here)
        let resumeBase64 = null;
        const resumeUrl = userDoc?.resumeUrl;
        if (resumeUrl) {
          try {
            const r = await fetch(resumeUrl);
            const buf = await r.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let bin = "";
            for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            resumeBase64 = btoa(bin);
          } catch (e) {
            console.warn("[JobWatch] Could not fetch resume PDF:", e.message);
          }
        }

        const formFields = message.fields || [];
        const jobTitle = pendingJob?.title || "";
        const companyName = pendingJob?.companyName || "";
        const jobLocationName = pendingJob?.locationName || "";
        const jobWorkplaceType = pendingJob?.workplaceType || "";
        const errorContext = message.errorContext || null; // validation errors from previous submit attempt

        // If auth is broken, AI may also fail — return empty mappings so at
        // least the profile fields (name, email) can still be filled from cache.
        let mappings = {};
        try {
          mappings = await callMapFormFields(formFields, jobTitle, companyName, jobLocationName, jobWorkplaceType, idToken, errorContext);
        } catch (aiErr) {
          console.warn("[JobWatch] mapFormFields failed (will fill from profile only):", aiErr.message);
        }

        sendResponse({
          ok: true,
          userDoc,
          resumeDoc,
          mappings,
          pendingJob,
          resumeBase64,
        });
        return;
      }

      // ── Ashby: the computed application (answer engine + AI + cover PDF) ──
      // Replaces GET_FILL_DATA for Ashby; that path stays as the fallback.
      if (message.type === "GET_ASHBY_FILL_DATA") {
        try {
          // Follow-up questions that appeared after an answer (message.revealed, their ids): only they are answered, no resume.
          const revealed = Array.isArray(message.revealed) ? message.revealed : [];
          const tailoredP = revealed.length ? null : startTailored(sender, { source: "ashby", externalId: message.id });
          const { idToken } = await getFreshToken();
          const { pendingJob } = await new Promise((r) => chrome.storage.session.get("pendingJob", r));
          const job = pendingJob && jobMatchesExternalId(pendingJob, message.id) ? pendingJob : null;
          const res = await fetch(`${FUNCTIONS_BASE}/prepareAshbyApplication`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ data: {
              org: message.org, id: message.id, domFields: message.domFields || [], auto: !!message.auto, ...(pageForced(sender, message) ? { force: true } : {}),
              ...(revealed.length ? { revealed } : {}),
              jobTitle: job?.title || "", companyName: job?.companyName || "", jobLocationName: job?.locationName || "",
            } }),
          });
          const json = await res.json();
          if (!res.ok || json.error) throw new Error(json.error?.message || `prepareAshbyApplication ${res.status}`);
          // Auto-apply on a job the person is not eligible for: nothing to fill.
          // deferResume (extension 1.12.201): the answers go back now and the page fills them while the resume is
          // made; it asks for the resume when it gets to the upload (GET_TAILORED_RESUME below).
          const defer = !!message.deferResume && !revealed.length && !json.result?.alreadyApplied && !(json.result?.notEligible && message.auto);
          if (defer) tailoredP?.catch(() => {});
          sendResponse({ ok: true, data: (json.result?.notEligible && message.auto) || revealed.length ? json.result : defer ? { ...json.result, resumePending: true } : await withTailoredResume(json.result, tailoredP), pendingJob: job });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      // ── Lever: the computed application from the scraped form ────────────
      if (message.type === "GET_LEVER_FILL_DATA") {
        try {
          const { idToken } = await getFreshToken();
          const { pendingJob } = await new Promise((r) => chrome.storage.session.get("pendingJob", r));
          const job = pendingJob && jobMatchesExternalId(pendingJob, message.id) ? pendingJob : null;
          const tailoredP = startTailored(sender, { source: "lever", externalId: message.id });
          const res = await fetch(`${FUNCTIONS_BASE}/prepareLeverApplication`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ data: {
              site: message.site, id: message.id, eu: !!message.eu, domFields: message.domFields || [], ...(pageForced(sender, message) ? { force: true } : {}),
              jobTitle: message.jobTitle || job?.title || "", companyName: message.companyName || job?.companyName || "", jobLocationName: message.locationName || job?.locationName || "",
            } }),
          });
          const json = await res.json();
          if (!res.ok || json.error) throw new Error(json.error?.message || `prepareLeverApplication ${res.status}`);
          sendResponse({ ok: true, data: await withTailoredResume(json.result, tailoredP), pendingJob: job });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      // ── Lever: run a lib/lever-dom.js helper in the page's MAIN world ─────
      if (message.type === "EXEC_LEVER") {
        const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
        chrome.scripting.executeScript({ target, world: "MAIN", files: ["lib/wait-main.js", "lib/lever-dom.js"] })
          .then(() => chrome.scripting.executeScript({
            target, world: "MAIN",
            func: (action, args) => window.__jwLever[action](...(args || [])),
            args: [message.action, message.args || []],
          }))
          .then((results) => sendResponse({ ok: true, result: results?.[0]?.result }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      // ── Any other board: the computed application from the scanned form ──
      if (message.type === "GET_GENERIC_FILL_DATA") {
        try {
          const { idToken } = await getFreshToken();
          const { pendingJob } = await new Promise((r) => chrome.storage.session.get("pendingJob", r));
          const job = pendingJob && message.externalId && jobMatchesExternalId(pendingJob, message.externalId) ? pendingJob : null;
          // An auto-apply tab (Workday, Rippling) sends the job's tailored resume, like the other boards.
          const autoJob = await autoJobForTab(sender?.tab?.id);
          const tailoredP = autoJob ? tailoredResumeFor(trRef(autoJob)) : null;
          if (tailoredP) tailoredP.jwAutoP = Promise.resolve(true);
          const res = await fetch(`${FUNCTIONS_BASE}/prepareGenericApplication`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({ data: {
              source: message.source || "web", applyUrl: message.applyUrl || sender?.tab?.url || "", formKey: message.formKey || "",
              externalId: message.externalId || "", domFields: message.domFields || [], ...(!autoJob && pageForced(sender, message) ? { force: true } : {}),
              jobTitle: job?.title || autoJob?.title || message.jobTitle || "", companyName: job?.companyName || autoJob?.companyName || message.companyName || "",
              jobLocationName: job?.locationName || autoJob?.locationName || message.locationName || "", descriptionText: message.descriptionText || "",
            } }),
          });
          const json = await res.json();
          if (!res.ok || json.error) throw new Error(json.error?.message || `prepareGenericApplication ${res.status}`);
          sendResponse({ ok: true, data: tailoredP ? await withTailoredResume(json.result, tailoredP) : json.result, pendingJob: job });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      // ── AI rescue of a stuck field: the page side, then Claude's plan ─────
      if (message.type === "EXEC_RESCUE") {
        const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
        chrome.scripting.executeScript({ target, world: "MAIN", files: ["lib/wait-main.js", "lib/rescue-dom.js"] })
          .then(() => chrome.scripting.executeScript({
            target, world: "MAIN",
            func: (action, args) => window.__jwRescueDom[action](...(args || [])),
            args: [message.action, message.args || []],
          }))
          .then((results) => sendResponse({ ok: true, result: results?.[0]?.result }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }
      if (message.type === "RESCUE_FIELD") {
        try {
          const job = await autoJobForTab(sender?.tab?.id);
          const plan = await callFunction("rescueField", {
            question: message.question, html: message.html, required: !!message.required, round: message.round || 1, history: message.history || [],
            jobTitle: message.jobTitle || job?.title || "", companyName: message.companyName || job?.companyName || "",
          });
          sendResponse({ ok: true, plan });
        } catch (err) { sendResponse({ ok: false, error: err.message }); }
        return;
      }

      // ── The whole filled form, checked before Submit (content/rescue.js) ──
      if (message.type === "REVIEW_FORM") {
        try {
          const job = await autoJobForTab(sender?.tab?.id);
          const r = await callFunction("reviewApplication", {
            items: message.items || [], jobTitle: message.jobTitle || job?.title || "", companyName: message.companyName || job?.companyName || "",
          });
          sendResponse({ ok: true, issues: r?.issues || [] });
        } catch (err) { sendResponse({ ok: false, error: err.message }); }
        return;
      }

      // ── Any other board: run a lib/generic-dom.js helper in the MAIN world ─
      if (message.type === "EXEC_GENERIC") {
        const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
        // Bounded (see universal.js gen): a call into a page that is switching views may never return.
        within(chrome.scripting.executeScript({ target, world: "MAIN", files: ["lib/wait-main.js", "lib/generic-dom.js"] }), 15000)
          .then(() => chrome.scripting.executeScript({
            target, world: "MAIN",
            func: (action, args) => window.__jwGeneric[action](...(args || [])),
            args: [message.action, message.args || []],
          }))
          .then((results) => sendResponse({ ok: true, result: results?.[0]?.result }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      // ── Rippling ATS: lib/rippling-dom.js over the generic helper (2026-12-05).
      // Same actions as EXEC_GENERIC; what the Rippling helper does not have,
      // and any Rippling page without an application form, is the generic one's.
      if (message.type === "EXEC_RIPPLING") {
        const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
        within(chrome.scripting.executeScript({ target, world: "MAIN", files: ["lib/wait-main.js", "lib/generic-dom.js", "lib/rippling-dom.js"] }), 15000)
          .then(() => chrome.scripting.executeScript({
            target, world: "MAIN",
            func: (action, args) => window.__jwRippling[action](...(args || [])),
            args: [message.action, message.args || []],
          }))
          .then((results) => sendResponse({ ok: true, result: results?.[0]?.result }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      // ── Ashby: run a lib/ashby-dom.js helper in the page's MAIN world ─────
      if (message.type === "EXEC_ASHBY") {
        const target = { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] };
        chrome.scripting.executeScript({ target, world: "MAIN", files: ["lib/wait-main.js", "lib/ashby-dom.js"] })
          .then(() => chrome.scripting.executeScript({
            target, world: "MAIN",
            func: (action, args) => window.__jwAshby[action](...(args || [])),
            args: [message.action, message.args || []],
          }))
          .then((results) => sendResponse({ ok: true, result: results?.[0]?.result }))
          .catch((err) => sendResponse({ ok: false, error: err.message }));
        return true;
      }

      // ── Ashby: fetch the authoritative form schema via public GraphQL ────
      // The application page's __appData no longer embeds fieldEntries (form
      // audit 2026-08-26), so the schema must come from this endpoint.
      if (message.type === "GET_ASHBY_SCHEMA") {
        const { org, id } = message;
        const QUERY = "query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) { jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) { applicationForm { sections { fieldEntries { field isRequired } } } } }";
        const res = await fetch("https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            operationName: "ApiJobPosting",
            variables: { organizationHostedJobsPageName: org, jobPostingId: id },
            query: QUERY,
          }),
        });
        const json = await res.json();
        const sections = json.data?.jobPosting?.applicationForm?.sections || [];
        const entries = [];
        for (const s of sections) {
          for (const e of s.fieldEntries || []) {
            const f = e.field || {};
            entries.push({
              path: f.path || "",
              type: f.type || "String",
              title: f.title || "",
              required: !!e.isRequired,
              options: (f.selectableValues || []).map(o => ({ label: o.label || o.value || "", id: o.value ?? o.label ?? "" })),
            });
          }
        }
        sendResponse({ ok: true, entries });
        return;
      }

      // ── Greenhouse: compute the full application for the content script ──
      if (message.type === "GET_GH_FILL_DATA") {
        try {
          const tailoredP = startTailored(sender, { source: "greenhouse", externalId: message.id });
          const { idToken } = await getFreshToken();
          const data = await callPrepareGreenhouse(message.token, message.id, idToken, !!message.auto, pageForced(sender, message));
          // Auto-apply on a job the person is not eligible for: nothing to fill.
          const defer = !!message.deferResume && data && !data.alreadyApplied && !(data.notEligible && message.auto);
          if (defer) tailoredP.catch(() => {});
          sendResponse({ ok: true, data: data?.notEligible && message.auto ? data : defer ? { ...data, resumePending: true } : await withTailoredResume(data, tailoredP) });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      // ── The tailored resume of the form in this tab, when the fill gets to the upload ──
      // The answers used to wait for it (withTailoredResume): 11 to 15 s with the form open and nothing typed
      // (Ashby and Greenhouse, 2026-12-29). The page now fills everything else first and asks here. The resume is
      // the one already being made for this job (tailoredResumeFor keeps one request per job).
      //   -> { ok, resumeB64, resumeName } | { ok: true, keep: true } (by hand, none made: the saved resume)
      //      | { ok: false, error } (auto-apply never sends the saved resume in its place)
      if (message.type === "GET_TAILORED_RESUME") {
        try {
          const ref = message.ref && typeof message.ref === "object" ? { source: String(message.ref.source || ""), externalId: String(message.ref.externalId || "") } : {};
          const tailoredP = startTailored(sender, ref);
          const t = await tailoredP.catch(() => null);
          if (t?.pdfBase64) sendResponse({ ok: true, resumeB64: t.pdfBase64, resumeName: t.fileName });
          else if (await tailoredP.jwAutoP.catch(() => false)) sendResponse({ ok: false, error: `no tailored resume: ${String(t?.error || "not made").slice(0, 200)}` });
          else sendResponse({ ok: true, keep: true });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      // ── 3. Execute script in MAIN world (bypasses CSP) ─────────────────
      if (message.type === "EXEC_MAIN_WORLD") {
        const { action, id, value, b64Data, fileName, match, which } = message;

        const setReactValue = async (fieldId, val) => {
          const entry = document.querySelector(`[data-field-path="${CSS.escape(fieldId)}"]`);
          let node = entry?.querySelector("input:not([type=file]):not([type=radio]):not([type=checkbox]), textarea");

          // Greenhouse: fieldId is the control's own DOM id (no data-field-path wrappers).
          if (!node) {
            const byId = document.getElementById(fieldId);
            if (byId && (byId.tagName === "INPUT" || byId.tagName === "TEXTAREA")) node = byId;
          }

          if (!node) return { ok: false, actual: "", error: "input not found" };

          const sleep = (ms) => window.__jwMainWait(ms);

          for (let attempt = 1; attempt <= 3; attempt++) {
            node.focus();
            if (node.select) node.select();

            // Method 1: closest to real user typing
            const worked = document.execCommand("insertText", false, val);

            // Fallback: React tracker hack
            if (!worked || node.value !== val) {
              const proto = node.tagName === "TEXTAREA"
                ? window.HTMLTextAreaElement.prototype
                : window.HTMLInputElement.prototype;

              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
              const oldValue = node.value;

              if (setter) setter.call(node, val);
              if (node._valueTracker) node._valueTracker.setValue(oldValue);

              node.dispatchEvent(new Event("input", { bubbles: true }));
              node.dispatchEvent(new Event("change", { bubbles: true }));
            }

            node.dispatchEvent(new Event("blur", { bubbles: true }));

            await sleep(300);

            // Masked inputs reformat what was typed ("5109356846" -> "(510) 935-6846").
            const alnum = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
            if (node.value === val || (alnum(val) && alnum(node.value) === alnum(val))) {
              return { ok: true, actual: node.value, attempt };
            }
          }

          return { ok: false, actual: node.value, error: "React reset value" };
        };

        // Type a whole value like a person: one character at a time through
        // React's value tracker, faster for long text so an answer lands in
        // about a second and a half. Works for inputs and textareas found by
        // data-field-path (Ashby) or by DOM id (Greenhouse).
        const typeHuman = async (fieldId, val) => {
          const entry = document.querySelector(`[data-field-path="${CSS.escape(fieldId)}"]`);
          let node = entry?.querySelector("input:not([type=file]):not([type=radio]):not([type=checkbox]), textarea");
          if (!node) {
            const byId = document.getElementById(fieldId);
            if (byId && (byId.tagName === "INPUT" || byId.tagName === "TEXTAREA")) node = byId;
          }
          if (!node) return { ok: false, error: "input not found" };
          const sleep = (ms) => window.__jwMainWait(ms);
          const text = String(val ?? "");
          const proto = node.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          const set = (v) => {
            const old = node.value;
            if (setter) setter.call(node, v); else node.value = v;
            if (node._valueTracker) node._valueTracker.setValue(old);
            node.dispatchEvent(new Event("input", { bubbles: true }));
          };
          node.focus();
          node.click();
          await sleep(120);
          set("");
          // In a few steps, whatever the length. A pause in a hidden tab is a round trip to the extension (about
          // 0.1 s, content/wake.js), so one pause per character made a 27-character email take 3 s (2026-12-10);
          // the page still sees the text arrive in pieces, each an input event.
          // On screen: character by character (lib/wait-main.js __jwTypePlan, the agent-cursor look, 2026-12-27).
          const plan = window.__jwTypePlan ? window.__jwTypePlan(text.length) : { size: Math.max(1, Math.ceil(text.length / 6)), pause: 20 };
          for (let i = plan.size; i < text.length + plan.size; i += plan.size) { set(text.slice(0, i)); await sleep(plan.pause); }
          node.dispatchEvent(new Event("change", { bubbles: true }));
          await sleep(120);
          node.dispatchEvent(new Event("blur", { bubbles: true }));
          await sleep(120);
          const alnum = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
          return { ok: node.value === text || (!!alnum(text) && alnum(node.value) === alnum(text)), actual: node.value };
        };

        const typeCharByChar = async (fieldId, val) => {
          const entry = document.querySelector(`[data-field-path="${CSS.escape(fieldId)}"]`);
          const node = entry?.querySelector("input[role='combobox']") || entry?.querySelector("input");
          if (!node) return { ok: false, error: "input not found" };

          node.focus();
          node.click();
          await window.__jwMainWait(200);

          // Select-all + delete
          node.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true }));
          node.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
          await window.__jwMainWait(100);

          const typeStr = val.slice(0, 10);
          for (const ch of typeStr) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
            if (setter) {
              const current = node.value || "";
              setter.call(node, current + ch);
            } else {
              node.value += ch;
            }
            node.dispatchEvent(new Event("input", { bubbles: true }));
            node.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));
            await window.__jwMainWait(60);
          }
          return { ok: true, typed: typeStr };
        };

        // `which` is "resume" or "cover": the upload a file input must belong to.
        // Greenhouse removes a file input once a file is attached, so a lookup
        // that falls back to "whatever file input is left" would put the resume
        // into the cover letter slot on a retry. Every input is classified by
        // its own section (nearest ancestor that names Resume/CV or Cover
        // Letter) and only a matching one is used.
        const setReactFile = async (fieldId, b64, name, which) => {
          const want = which === "cover" ? "cover" : "resume";
          const isCover = (s) => /cover/i.test(s);
          const isResume = (s) => /resume|\bcv\b|curriculum/i.test(s);
          const sectionOf = (input) => {
            let p = input.parentElement;
            for (let k = 0; k < 6 && p && p.tagName !== "FORM" && p !== document.body; k++, p = p.parentElement) {
              const t = (p.textContent || "").replace(/\s+/g, " ");
              if (isResume(t) || isCover(t)) return t;
            }
            return "";
          };
          const kindOf = (input) => {
            const attrs = `${input.id} ${input.name} ${input.getAttribute("aria-label") || ""} ${input.getAttribute("data-qa") || ""}`;
            if (isCover(attrs)) return "cover";
            if (isResume(attrs)) return "resume";
            const sec = sectionOf(input);
            const cov = isCover(sec), res = isResume(sec);
            if (cov && !res) return "cover";
            if (res && !cov) return "resume";
            return "";
          };

          const entry = document.querySelector(`[data-field-path="${CSS.escape(fieldId)}"]`);
          let node = entry ? entry.querySelector("input[type=file]") : null;

          // Greenhouse: fieldId is a DOM id — either the file input itself or a wrapper.
          if (!node && fieldId) {
            const byId = document.getElementById(fieldId);
            if (byId) node = byId.matches("input[type=file]") ? byId : byId.querySelector("input[type=file]");
          }
          // The resume widget has no <label>: find the file input that belongs
          // to the wanted section. Never settle for an input of the other kind.
          if (!node) {
            const inputs = [...document.querySelectorAll("input[type=file]")];
            node = inputs.find((i) => kindOf(i) === want) || null;
            if (!node) {
              // Already attached? The section then shows the file name instead of an input.
              const group = [...document.querySelectorAll(".file-upload, [class*='file-upload'], [class*='attach']")]
                .find((g) => (want === "cover" ? isCover(g.textContent || "") : isResume(g.textContent || "")) && !g.querySelector("input[type=file]"));
              const shown = group?.querySelector("[class*='filename'], [class*='file-name'], [class*='fileName']")?.textContent?.trim()
                || ((group?.textContent || "").match(/\S+\.(pdf|docx?|txt|rtf)\b/i) || [])[0];
              if (shown && (!name || shown === name)) return { ok: true, already: true, actual: shown };
              if (shown) {
                // Another file is attached (Greenhouse's own autofill puts the saved
                // resume there): remove it so the tailored one goes in instead.
                const x = group.querySelector("button[aria-label*='remove' i], button[aria-label*='delete' i], button[class*='remove' i], [class*='remove' i] button, button[class*='close' i]")
                  || [...group.querySelectorAll("button")].find((bt) => !/attach|dropbox|google drive|enter manually/i.test(bt.textContent || ""));
                if (x) {
                  x.click();
                  for (let k = 0; k < 30 && !node; k++) {
                    await window.__jwMainWait(100);
                    node = [...document.querySelectorAll("input[type=file]")].find((i) => kindOf(i) === want) || null;
                  }
                }
                if (!node) return { ok: true, already: true, actual: shown, note: "could not replace the attached file" };
              } else return { ok: false, error: `${want} file input not found` };
            }
          } else if (!entry && kindOf(node) && kindOf(node) !== want) {
            return { ok: false, error: `file input #${node.id || "?"} belongs to the ${kindOf(node)} section, not ${want}` };
          }

          // A PDF saved under its LaTeX source's name ("Akash_Ramasani.tex") is
          // refused by the form's file types (Ashby, Nash, HappyRobot, 2026-11-10).
          if (b64 && atob(String(b64).slice(0, 8)).startsWith("%PDF") && !/\.pdf$/i.test(name || "")) name = String(name || "resume").replace(/\.[a-z0-9]+$/i, "") + ".pdf";
          const ext = (name || "resume.pdf").split(".").pop().toLowerCase();
          const mime = ext === "pdf" ? "application/pdf"
            : ext === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : "application/octet-stream";
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const dt = new DataTransfer();
          dt.items.add(new File([bytes], name || "resume.pdf", { type: mime }));
          node.files = dt.files;
          node.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
          node.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
          return { ok: true, actual: node.files[0]?.name };
        };

        // Set a React-controlled Yes/No button
        const setReactYesNo = async (fieldId, answer) => {
          const entry = document.querySelector(`[data-field-path="${CSS.escape(fieldId)}"]`);
          if (!entry) return { ok: false, error: "yes/no entry not found" };

          const target = String(answer || "").toLowerCase().trim();
          const container = entry.querySelector("[class*='_yesno_']") || entry;
          const buttons = [...container.querySelectorAll("button")];

          const btn = buttons.find(b => b.textContent.trim().toLowerCase() === target);

          if (!btn) {
            return {
              ok: false,
              error: `yes/no button "${target}" not found`,
              buttons: buttons.map(b => b.textContent.trim())
            };
          }

          btn.click();
          await window.__jwMainWait(250);

          const input = entry.querySelector("input[type='checkbox']");
          return {
            ok: true,
            clicked: btn.textContent.trim(),
            checkboxChecked: input?.checked ?? null
          };
        };

        const setReactRadio = async (fieldId, index) => {
          const entry = document.querySelector(
            `[data-field-path="${CSS.escape(fieldId)}"]`
          );

          if (!entry) {
            return { ok: false, error: "radio entry not found" };
          }

          const radios = [...entry.querySelectorAll("input[type='radio']")];

          if (!radios[index]) {
            return {
              ok: false,
              error: "radio at index not found",
              radioCount: radios.length,
              requestedIndex: index
            };
          }

          const target = radios[index];

          // Ashby radio buttons are wired through the visible <label for="...">
          const label = target.id
            ? entry.querySelector(`label[for="${CSS.escape(target.id)}"]`)
            : null;

          if (label) {
            label.click();
          } else {
            target.click();
          }

          await window.__jwMainWait(250);

          // Fallback: if React did not accept the label click, try native input click
          if (!target.checked) {
            target.click();
            target.dispatchEvent(new Event("input", { bubbles: true }));
            target.dispatchEvent(new Event("change", { bubbles: true }));
            await window.__jwMainWait(200);
          }

          return {
            ok: target.checked,
            checked: target.checked,
            selectedLabel: label?.textContent?.trim() || ""
          };
        };

        const extractSchema = () => {
          const results = [];
          try {
            // Try __appData first (most Ashby pages)
            const appData = window.__appData;
            const formDef = appData?.applicationForm?.fieldEntries
              || appData?.jobPosting?.applicationForm?.fieldEntries
              || appData?.posting?.applicationForm?.fieldEntries
              || [];

            for (const entry of formDef) {
              const field = entry.field || entry;
              results.push({
                path: field.path || entry.path || entry.fieldPath || "",
                type: field.type || entry.type || "String",
                title: field.title || entry.title || "",
                required: field.isRequired ?? entry.isRequired ?? false,
                options: (field.selectableValues || entry.selectableValues || field.options || entry.options || [])
                  .map(o => typeof o === "string" ? { label: o, id: o } : { label: o.label || o.value || "", id: o.id || o.value || o.label || "" }),
              });
            }

            // Also try __NEXT_DATA__ as fallback
            if (!results.length) {
              const nextData = JSON.parse(document.getElementById("__NEXT_DATA__")?.textContent || "{}");
              const formFields = nextData?.props?.pageProps?.posting?.applicationForm?.fieldEntries
                || nextData?.props?.pageProps?.posting?.formDefinition?.fields
                || nextData?.props?.pageProps?.applicationForm?.fieldEntries
                || [];
              for (const entry of formFields) {
                const field = entry.field || entry;
                results.push({
                  path: field.path || entry.path || "",
                  type: field.type || entry.type || "String",
                  title: field.title || entry.title || "",
                  required: field.isRequired ?? entry.isRequired ?? false,
                  options: (field.selectableValues || entry.selectableValues || field.options || [])
                    .map(o => typeof o === "string" ? { label: o, id: o } : { label: o.label || o.value || "", id: o.id || o.value || o.label || "" }),
                });
              }
            }
          } catch (e) {
            console.warn("[JobWatch] Schema extraction error:", e.message);
          }
          return results;
        };

        // Greenhouse custom combobox: open it, then pick the option by text.
        // New job-boards forms use a react-select style widget: the menu opens
        // on mousedown on the styled CONTROL wrapper (or ArrowDown), not on a
        // plain click of the inner input.
        const ghSelectCombobox = async (fieldId, value) => {
          const wait = (ms) => window.__jwMainWait(ms);
          const nrm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
          let el = document.getElementById(fieldId);
          if (!el) return { ok: false, error: "combobox not found: " + fieldId };
          // If the label pointed at a wrapper, use the interactive control inside.
          if (!el.matches("input, button, select, [role=combobox]")) {
            el = el.querySelector("select, [role=combobox], input, button") || el;
          }
          const want = nrm(value);

          // Older Greenhouse boards render a real <select> (select2 UI on top):
          // set its value directly and fire change so the UI layer follows.
          if (el.tagName === "SELECT") {
            const options = [...el.options];
            const opt = options.find(o => nrm(o.textContent) === want)
              || options.find(o => nrm(o.textContent).startsWith(want))
              || options.find(o => nrm(o.textContent).includes(want));
            if (!opt) return { ok: false, error: "option not found (native select)", want, seen: options.slice(0, 12).map(o => o.textContent.trim()) };
            el.value = opt.value;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return { ok: true, picked: opt.textContent.trim() };
          }
          const control = el.closest("[class*='select__control'], [class*='control']") || el.parentElement || el;
          const collect = () => [...document.querySelectorAll('[role=option], ul[role=listbox] li, [id$="-listbox"] li, [class*="option"]')].filter(o => o.offsetParent !== null);

          // Auto-apply runs in a background tab, which never sends focus events
          // on its own; react-select only opens its menu once it hears them.
          el.focus();
          el.dispatchEvent(new FocusEvent("focus"));
          el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          for (const target of [el, control]) {
            target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
            target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
            target.click();
            await wait(200);
            if (collect().length) break;
          }
          if (!collect().length) {
            el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
            await wait(300);
          }

          // Spelling-proof compare: "California State University, East Bay"
          // is "California State University - East Bay" on the board, and
          // "Master's" may carry a curly apostrophe (2026-12-05).
          const key = (t) => String(t || "").toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/'s\b/g, "s").replace(/[^a-z0-9]+/g, " ").trim();
          const wantK = key(value);
          const wantT = wantK.split(" ").filter((w) => w.length > 1 && !/^(of|the|and|at|in|for)$/.test(w));
          const score = (o) => {
            const k = key(o.textContent);
            if (!k || /^(no options|no results|loading|searching)/.test(k)) return 0;
            if (k === wantK) return 100;
            const ot = k.split(" ");
            const hit = wantT.filter((w) => ot.includes(w)).length;
            if (wantT.length && hit === wantT.length) return 90 - Math.max(0, ot.length - wantT.length); // every word, fewest extras
            if (k.startsWith(wantK) || wantK.startsWith(k) && k.length >= 4) return 70;
            return wantT.length ? Math.round(60 * hit / Math.max(wantT.length, ot.length)) : 0;
          };
          const best = () => {
            opts = collect();
            let top = null, sc = 0;
            for (const o of opts) { const v = score(o); if (v > sc) { sc = v; top = o; } }
            return sc >= 45 ? top : null;
          };
          let opts = collect();
          let match = opts.find((o) => score(o) === 100) || null;
          if (!match) {
            // Type a short query the board's search is sure to find (the first
            // words, no punctuation: "California State University", "Masters"
            // needs "Master"), wait only until the results arrive, and pick the
            // best match from them by every word. A list that does not hold it
            // gets the next, shorter query.
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
            const typeQ = (q) => { try { setter.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); setter.call(el, q); el.dispatchEvent(new Event("input", { bubbles: true })); } catch (e) { /* not a text combobox */ } };
            const menuText = () => [...document.querySelectorAll('[class*="menu"], [role=listbox]')].filter((m) => m.offsetParent !== null).map((m) => m.textContent || "").join(" ");
            const plain = String(value).replace(/[\u2018\u2019']s\b/gi, "").replace(/[^A-Za-z0-9& ]+/g, " ").replace(/\s+/g, " ").trim();
            const words = plain.replace(/^the\s+/i, "").split(" ");
            // The leading words up to the first punctuation: "California State
            // University, East Bay" -> "California State University",
            // "Master's Degree" -> "Master" (the board may spell it "Master’s").
            const lead = [];
            for (const w of String(value).replace(/^the\s+/i, "").split(/\s+/)) { const m = /^[A-Za-z0-9&]+/.exec(w); if (m) lead.push(m[0]); if (!m || m[0] !== w || lead.length >= 3) break; }
            const queries = [...new Set([lead.join(" "), words.slice(0, 3).join(" "), words.slice(0, 2).join(" "), words[0], String(value)].filter((q) => q && q.length >= 2))];
            for (const q of queries) {
              typeQ(q);
              let settled = 0;
              for (let i = 0; i < 24; i++) { // at most ~6 s per query, usually well under 1 s
                await wait(250);
                if (/loading|searching/i.test(menuText())) { settled = 0; continue; }
                match = best();
                if (match) break;
                if (/no (options|results)/i.test(menuText()) || opts.length) { if (++settled >= 2) break; } // results are in, and it is not there
              }
              if (match) break;
            }
          }
          if (!match) return { ok: false, error: "option not found", want, seen: opts.slice(0, 12).map(o => o.textContent.trim()) };
          match.scrollIntoView({ block: "nearest" });
          match.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
          match.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          match.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          match.click();
          await wait(200);
          return { ok: true, picked: match.textContent.trim() };
        };

        // Greenhouse location typeahead: type the city, wait for the geocoder's
        // suggestions, pick the one matching "City, FullStateName". Clicking the
        // suggestion also fills the hidden latitude/longitude fields.
        const ghLocationPick = async (fieldId, city, matchPrefix) => {
          const wait = (ms) => window.__jwMainWait(ms);
          const nrm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
          const el = document.getElementById(fieldId);
          if (!el) return { ok: false, error: "location input not found: " + fieldId };
          // The person typing in the box takes it over: JobWatch stops typing there at once.
          let userTyped = false;
          const onKey = (e) => { if (e.isTrusted) userTyped = true; };
          el.addEventListener("keydown", onKey, true);
          const stop = () => { el.removeEventListener("keydown", onKey, true); return { ok: false, error: "you typed in the box", userTyped: true, kept: true }; };
          // "Cambridge, Massachusetts": the state is what tells Cambridge MA from
          // Cambridge, England. Picking the first "Cambridge" sent Lila Sciences
          // an English city (2026-11-02).
          const want = nrm(matchPrefix || city);
          const cityN = nrm(city);
          const state = want.includes(",") ? want.split(",").slice(1).join(",").trim().replace(/,?\s*(usa|us|united states)$/, "").trim() : "";
          // "NY" and "New York" are the same state: the list spells it out
          // ("New York, New York, United States"), the job may not (MongoDB).
          const US = { al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california", co: "colorado", ct: "connecticut", de: "delaware", fl: "florida", ga: "georgia", hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa", ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland", ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri", mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey", nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio", ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina", sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont", va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming", dc: "district of columbia" };
          const abbr = Object.fromEntries(Object.entries(US).map(([k, v]) => [v, k]));
          const states = state ? [...new Set([state, US[state], abbr[state]].filter(Boolean))] : [];
          const inState = (text) => states.some((st) => new RegExp(`(^|,\\s*)${st.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s*,|$)`).test(text));
          const type = (text) => {
            el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            el.focus();
            el.dispatchEvent(new FocusEvent("focus"));
            el.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
            el.click();
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
            if (setter) setter.call(el, ""); else el.value = "";
            el.dispatchEvent(new Event("input", { bubbles: true }));
            if (setter) setter.call(el, text); else el.value = text;
            el.dispatchEvent(new Event("input", { bubbles: true }));
          };
          // Only this picker's own list (the phone's country menu can be open too).
          const collect = () => {
            const lb = document.getElementById(el.getAttribute("aria-controls") || "") || document.getElementById(`react-select-${fieldId}-listbox`);
            return [...(lb || document).querySelectorAll("[role=option], ul[role=listbox] li, [class*='option']")]
              .filter((o) => o.offsetParent !== null && !/^(no (results|options)|loading)/i.test(o.textContent.trim()));
          };
          const choose = (opts) => {
            const t = (o) => nrm(o.textContent);
            if (state) {
              // The right city in the right state, nothing else: the city
              // first ("New York, ..." not "West New York, ..."), then the state.
              return opts.find((o) => t(o).startsWith(want))
                || opts.find((o) => t(o).startsWith(cityN + ",") && inState(t(o).slice(cityN.length + 1)))
                || opts.find((o) => t(o).startsWith(cityN) && inState(t(o)))
                || null;
            }
            // No state to go by: the place's whole name, in the United States first. Never a longer name that only begins
            // with it: "NY" picked "Nyala, Janub Darfor, Sudan" and "Utah" picked "Utaha, Uttar Pradesh, India"
            // (nightly audit 2026-12-19). None: the box is left for the person.
            const whole = opts.filter((o) => t(o) === want || t(o).startsWith(want + ","));
            return whole.find((o) => /(united states|\busa?)$/.test(t(o))) || whole[0] || null;
          };
          // Search the specific "City, State" first, then the bare city. A
          // background tab runs the board's search on throttled timers, so the
          // list can take many seconds: keep asking (ArrowDown opens the menu,
          // retyping restarts a search that was dropped) for up to ~15 s each.
          // The list spells places "New York, New York, United States": typing
          // that whole line narrows the search to the one right place at once
          // (only "New York, New York" went before, 2026-12-05). A US state in
          // the place gets ", United States"; the shorter forms follow if the
          // board's search does not know it.
          const spelled = (() => {
            const parts = String(matchPrefix || city || "").split(",").map((x) => x.trim()).filter(Boolean);
            if (parts.length < 2 || /united states|usa?$/i.test(parts[parts.length - 1])) return parts.length >= 3 ? parts.join(", ") : "";
            const st = nrm(parts[1]);
            const full = US[st] || (abbr[st] ? st : "");
            if (!full) return "";
            const title = full.replace(/\b\w/g, (c) => c.toUpperCase());
            return `${parts[0]}, ${title}, United States`;
          })();
          const queries = [...new Set([spelled, matchPrefix, city].filter(Boolean))];
          let pick = null, opts = [];
          for (const q of queries) {
            if (userTyped) return stop();
            type(q);
            for (let i = 0; i < 50 && !pick; i++) {
              await wait(300);
              if (userTyped) return stop();
              if (el.getAttribute("aria-expanded") !== "true" && i % 3 === 2) {
                for (const t of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(t, { key: "ArrowDown", code: "ArrowDown", keyCode: 40, which: 40, bubbles: true, cancelable: true }));
              }
              opts = collect();
              pick = choose(opts);
              if (!pick && opts.length && i >= 6) break; // results came back, none of them is this place
              if (!opts.length && i > 0 && i % 12 === 0) type(q);
            }
            if (pick) break;
          }
          el.removeEventListener("keydown", onKey, true);
          if (userTyped) return stop();
          if (!pick) return { ok: false, error: "no matching location option", want, seen: opts.slice(0, 8).map((o) => o.textContent.trim()) };
          pick.scrollIntoView({ block: "nearest" });
          pick.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
          pick.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          pick.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          pick.click();
          await wait(300);
          return { ok: true, picked: pick.textContent.trim() };
        };


        // Paste the generated cover letter: Greenhouse's cover-letter widget
        // offers Attach / Dropbox / ... / "enter manually" — click the manual
        // toggle, then fill the revealed textarea.
        const ghCoverText = async (_id, text) => {
          const wait = (ms) => window.__jwMainWait(ms);
          // The field's own box first: the 2026 Greenhouse form labels it with a
          // <div id="upload-label-cover_letter"> inside role=group, which the
          // heading search below never saw (PsiQuantum, 2026-11-12: required
          // cover letter left empty as "no cover letter box on this form").
          const own = document.getElementById("cover_letter_text")?.closest("[role=group], .file-upload, fieldset")
            || document.getElementById("cover_letter")?.closest("[role=group], .file-upload, fieldset")
            || document.querySelector("[aria-labelledby='upload-label-cover_letter']")
            || document.getElementById("upload-label-cover_letter");
          const heads = own ? [own] : [...document.querySelectorAll("label, legend, h1, h2, h3, h4, strong, span, div")]
            .filter(n => [...n.childNodes].some(c => c.nodeType === 3 && /cover letter/i.test(c.textContent || "")) && (n.textContent || "").trim().length < 40);
          if (!heads.length) return { ok: false, error: "cover letter section not found" };
          // Walk up until the container holds the textarea or the manual toggle.
          let root = heads[0];
          for (let k = 0; k < 6 && root.parentElement; k++) {
            if (root.querySelector("textarea") ||
              [...root.querySelectorAll("button, a")].some(b => /enter manually|paste|write/i.test(b.textContent || ""))) break;
            root = root.parentElement;
            if (root.querySelector("textarea") ||
              [...root.querySelectorAll("button, a")].some(b => /enter manually|paste|write/i.test(b.textContent || ""))) break;
          }
          let ta = root.querySelector("textarea");
          if (!ta) {
            const toggle = [...root.querySelectorAll("button, a")].find(b => /enter manually|paste|write/i.test(b.textContent || ""));
            if (toggle) { toggle.click(); await wait(400); ta = root.querySelector("textarea") || document.getElementById("cover_letter_text"); }
          }
          if (!ta) return { ok: false, error: "cover letter textarea not found" };
          ta.focus();
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
          if (setter) setter.call(ta, text); else ta.value = text;
          ta.dispatchEvent(new Event("input", { bubbles: true }));
          ta.dispatchEvent(new Event("change", { bubbles: true }));
          return { ok: true };
        };

        // Check a consent/agreement checkbox.
        const ghCheck = async (fieldId) => {
          const el = document.getElementById(fieldId);
          if (!el) return { ok: false, error: "checkbox not found: " + fieldId };
          if (!el.checked) { el.click(); await window.__jwMainWait(150); }
          return { ok: el.checked === true };
        };

        // Greenhouse's emailed security code: one box per character, or one box.
        const ghCode = async (arg) => {
          // { code, stepMs } (1.12.46: typed one character at a time, in step
          // with the card's animation); a bare string from older callers.
          const code = typeof arg === "string" ? arg : String(arg?.code || "");
          const stepMs = Math.min(Math.max(Number(arg?.stepMs) || 0, 0), 300);
          const vis = (el) => el && el.offsetParent !== null;
          const isCodeBox = (i) => {
            // The emailed code's own box ("security-input-0", autocomplete one-time-code,
            // "Security code"), never a question: a long agreement that mentions
            // "verifications" once took the code (CannonDesign, 2026-11-09).
            if (/^question_|^job_application_/.test(i.id || "") || /^question_|^job_application\[/.test(i.name || "")) return false;
            const aria = i.getAttribute("aria-label") || "";
            if (aria.length > 60) return false;
            const h = `${i.id} ${i.name} ${aria} ${i.getAttribute("autocomplete") || ""} ${i.getAttribute("placeholder") || ""}`;
            return /security[-_ ]?(code|input)|verification[-_ ]?code|one-time-code|\bcode\b/i.test(h) && !/zip|postal|phone|country|promo|referral|discount/i.test(h);
          };
          const boxes = [...document.querySelectorAll("input")].filter((i) => vis(i) && !["hidden", "checkbox", "radio", "file"].includes(i.type)
            && isCodeBox(i));
          if (!boxes.length) return { ok: false, error: "no security code input found" };
          const set = (node, v) => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
            const old = node.value;
            node.focus();
            if (setter) setter.call(node, v); else node.value = v;
            if (node._valueTracker) node._valueTracker.setValue(old);
            node.dispatchEvent(new Event("input", { bubbles: true }));
            node.dispatchEvent(new Event("change", { bubbles: true }));
          };
          // Each box lights up as its character goes in, then settles.
          const glow = (node) => {
            const prev = node.style.boxShadow, prevT = node.style.transition;
            node.style.transition = "box-shadow 120ms cubic-bezier(.33,1,.68,1)";
            node.style.boxShadow = "0 0 0 3px rgba(26,25,25,.45)";
            setTimeout(() => { node.style.boxShadow = prev; setTimeout(() => { node.style.transition = prevT; }, 220); }, Math.max(stepMs * 2, 220));
          };
          const pause = () => (stepMs ? window.__jwMainWait(stepMs) : null);
          if (boxes.length > 1 && boxes.length >= code.length) {
            for (let i = 0; i < code.length; i++) { set(boxes[i], code[i]); if (stepMs) glow(boxes[i]); await pause(); }
          } else if (stepMs) {
            glow(boxes[0]);
            for (let i = 1; i <= code.length; i++) { set(boxes[0], code.slice(0, i)); await pause(); }
          } else set(boxes[0], code);
          await window.__jwMainWait(300);
          // Read back: what the page holds must be the code.
          const now = boxes.length > 1 && boxes.length >= code.length ? boxes.slice(0, code.length).map((b) => b.value).join("") : boxes[0].value;
          const same = String(now).replace(/[^a-z0-9]/gi, "").toLowerCase() === code.replace(/[^a-z0-9]/gi, "").toLowerCase();
          return { ok: same, boxes: boxes.length, ...(same ? {} : { error: "the page did not keep the code" }) };
        };

        // Diagnosis: log every write to the phone box with the code that made it
        // (stack), so a "+1" written by the page, an autofill or JobWatch shows its source.
        const ghPhoneTrap = () => {
          const el = document.getElementById("phone") || document.querySelector("input[type=tel]");
          if (!el || el.__jwTrap) return { ok: !!el };
          const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
          Object.defineProperty(el, "value", {
            configurable: true,
            get() { return d.get.call(this); },
            set(v) {
              const before = d.get.call(this);
              d.set.call(this, v);
              if (/\+\d\s*$/.test(String(v)) || (/\d/.test(String(v)) && String(v).replace(/\D/g, "").length > 10)) {
                console.warn(`[JobWatch/GH] phone written: "${before}" -> "${v}"`, new Error("who wrote the phone").stack);
              }
            },
          });
          el.__jwTrap = true;
          el.addEventListener("input", (e) => { if (/\+\d\s*$/.test(el.value)) console.warn(`[JobWatch/GH] phone input event (${e.isTrusted ? "real" : "script"}, ${e.inputType || "-"}): "${el.value}"`); }, true);
          return { ok: true };
        };

        let funcToRun = setReactFile;
        let argsToRun = [id, b64Data, fileName, which];
        if (action === "setInput") { funcToRun = setReactValue; argsToRun = [id, value]; }
        if (action === "typeCharByChar") { funcToRun = typeCharByChar; argsToRun = [id, value]; }
        if (action === "typeHuman") { funcToRun = typeHuman; argsToRun = [id, value]; }
        if (action === "clickYesNo") { funcToRun = setReactYesNo; argsToRun = [id, value]; }
        if (action === "clickRadio") { funcToRun = setReactRadio; argsToRun = [id, value]; }
        if (action === "ghSelectCombobox") { funcToRun = ghSelectCombobox; argsToRun = [id, value]; }
        if (action === "ghLocation") { funcToRun = ghLocationPick; argsToRun = [id, value, match]; }
        if (action === "ghCoverText") { funcToRun = ghCoverText; argsToRun = [id, value]; }
        if (action === "ghCheck") { funcToRun = ghCheck; argsToRun = [id]; }
        if (action === "ghCode") { funcToRun = ghCode; argsToRun = [value]; }
        if (action === "ghPhoneTrap") { funcToRun = ghPhoneTrap; argsToRun = []; }
        if (action === "extractSchema") { funcToRun = extractSchema; argsToRun = []; }

        chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] }, world: "MAIN", files: ["lib/wait-main.js"] }).then(() => chrome.scripting.executeScript({
          // Target the frame the request came from — Greenhouse forms are often
          // embedded in an iframe on the company's own careers page.
          target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
          world: "MAIN",
          func: funcToRun,
          args: argsToRun
        }))
          .then((results) => sendResponse({ ok: true, result: results?.[0]?.result }))
          .catch(err => sendResponse({ ok: false, error: err.message }));

        return true;
      }

      // ── 4. Application ledger: every form, every attempt ─────────────────
      // Content scripts report start / filled / submitted / error / dismiss.
      // recordApplication keeps one document per form; a "start" on a form
      // already submitted answers duplicate=true so the page is left alone.
      if (message.type === "APPLICATION_EVENT" || message.type === "APPLICATION_DONE") {
        try {
          const isSubmitted = (message.event || (message.type === "APPLICATION_DONE" ? "submitted" : "")) === "submitted";
          const tabKey = sender?.tab?.id;
          // The same form reported submitted again from the same tab (an older
          // watcher of the page, or a second Submit pass): sent once.
          const formSeenKey = `form:${tabKey}|${message.formKey || message.applyUrl || sender?.tab?.url || ""}`;
          if (isSubmitted && tabKey != null && !submittedFirst(formSeenKey, 30 * 60 * 1000)) {
            sendResponse({ ok: true, repeat: true });
            return;
          }
          if (isSubmitted && tabKey != null) submittedFirst(`tab:${tabKey}`, 0);
          const r = await recordApplicationEvent(message, sender).catch((e) => { if (isSubmitted) submittedSeen.delete(formSeenKey); throw e; });
          sendResponse({ ok: true, ...r });
          // A "needs you" tab (Ashby, Lever, Greenhouse) the person just submitted: close it too.
          const submitted = (message.event || (message.type === "APPLICATION_DONE" ? "submitted" : "")) === "submitted";
          if (submitted && sender?.tab?.id != null && !(await autoJobForTab(sender.tab.id))) await finishedByHand(sender.tab.id);
        } catch (err) {
          console.warn("[JobWatch] recordApplication failed:", err.message);
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      // ── 4. Popup: add a job board feed ──────────────────────────────────
      if (message.type === "ADD_FEED") {
        const company = (message.company || "").trim();
        const source = ["ashby", "workday", "oracle"].includes(message.source) ? message.source : "greenhouse";
        const isUrlSource = source === "workday" || source === "oracle";
        const slug = companyToSlug(company);
        if (!company || (!isUrlSource && !slug)) {
          sendResponse({ ok: false, error: "Please enter a valid company name." });
          return;
        }

        // Workday / Oracle feeds carry the career-site URL from the popup, already
        // reduced to its canonical form by the popup's parser.
        let url;
        if (isUrlSource) {
          url = String(message.url || "").trim();
          const ok = source === "workday"
            ? /^https:\/\/[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/[^/?#]+$/i.test(url)
            : /^https:\/\/[a-z0-9.-]+\.oraclecloud\.com\/hcmUI\/CandidateExperience\/en\/sites\/[^/?#]+$/i.test(url);
          if (!ok) {
            sendResponse({ ok: false, error: `Please paste a valid ${source === "workday" ? "Workday" : "Oracle Cloud"} career site URL.` });
            return;
          }
        }

        const { jwUid } = await getStoredAuth();
        if (jwUid !== ADMIN_UID) {
          sendResponse({ ok: false, error: "Only the admin can add feeds." });
          return;
        }
        const { idToken } = await getFreshToken();
        if (!url) url = buildFeedUrl(source, slug);

        const existing = await fsQuery(`users/${ADMIN_UID}`, "feeds", [], idToken);
        if (existing.some((f) => (f.url || "").toLowerCase() === url.toLowerCase())) {
          sendResponse({ ok: false, error: "This feed has already been added." });
          return;
        }

        await fsAdd(`users/${ADMIN_UID}`, "feeds", {
          company,
          url,
          source,
          createdAt: new Date(),
          archivedAt: null,
          lastCheckedAt: null,
          lastError: null,
        }, idToken);

        sendResponse({ ok: true, url, source });
        return;
      }

      // ── 10. Popup: enterprise sign in via web app ─────────────────────────
      if (message.type === "SIGN_IN_WITH_WEB") {
        // Build the extension-auth URL with our chromiumapp.org redirect
        const extId = chrome.runtime.id;
        const redirectUri = `https://${extId}.chromiumapp.org/callback`;
        const authUrl =
          `https://jobwatch.akashramasani.com/extension-auth` +
          `?redirect_uri=${encodeURIComponent(redirectUri)}`;

        let callbackUrl;
        try {
          callbackUrl = await new Promise((resolve, reject) => {
            chrome.identity.launchWebAuthFlow(
              { url: authUrl, interactive: true },
              (redirectUrl) => {
                if (chrome.runtime.lastError) {
                  return reject(new Error(chrome.runtime.lastError.message));
                }
                resolve(redirectUrl);
              }
            );
          });
        } catch (err) {
          // User closed the window
          sendResponse({ ok: false, error: err.message });
          return;
        }

        // Extract one-time code from redirect URL
        const url = new URL(callbackUrl);
        const code = url.searchParams.get("code");
        if (!code) {
          sendResponse({ ok: false, error: "No code returned from auth flow." });
          return;
        }

        // Exchange code for Firebase Custom Token
        const exchangeRes = await fetch(
          `${FUNCTIONS_BASE}/exchangeExtensionCode`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code }),
          }
        );
        const exchangeData = await exchangeRes.json();
        if (!exchangeData.ok) {
          throw new Error(exchangeData.error || "Code exchange failed.");
        }

        if (ON_AWS) {
          // The API turns the one-hour pairing token into the extension's own lasting sign-in.
          const sessionRes = await fetch(`${AWS.api}/ext/session`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customToken: exchangeData.customToken }) });
          const session = await sessionRes.json().catch(() => ({}));
          if (!sessionRes.ok) throw new Error(session.error?.message || "Pairing failed.");
          await saveAuth(session);
          sendResponse({ ok: true, uid: session.uid });
          return;
        }

        // Sign in with Custom Token → Firebase REST API
        const signInRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              token: exchangeData.customToken,
              returnSecureToken: true,
            }),
          }
        );
        const signInData = await signInRes.json();
        if (!signInRes.ok) {
          throw new Error(signInData.error?.message || "Custom token sign-in failed.");
        }

        await saveAuth({
          idToken: signInData.idToken,
          refreshToken: signInData.refreshToken,
          uid: signInData.localId,
          expiresIn: signInData.expiresIn,
        });

        sendResponse({ ok: true, uid: signInData.localId });
        return;
      }


      // ── 11. Popup: get current user ───────────────────────────────────────
      if (message.type === "GET_USER") {
        const { jwUid } = await getStoredAuth();
        if (!jwUid) { sendResponse({ ok: false }); return; }
        try {
          const { idToken } = await getFreshToken();
          const userDoc = await fsGet(`users/${jwUid}`, idToken);
          sendResponse({ ok: true, uid: jwUid, userDoc });
        } catch {
          sendResponse({ ok: false });
        }
        return;
      }

      // ── 12. Popup: sign out ───────────────────────────────────────────────
      if (message.type === "SIGN_OUT") {
        await clearAuth();
        await chrome.storage.session.clear();
        sendResponse({ ok: true });
        return;
      }

      // ── 13. Web app → extension: sync auth on web app login ──────────────
      if (message.type === "JW_AUTH") {
        await saveAuth({
          idToken: message.idToken,
          refreshToken: message.refreshToken,
          uid: message.uid,
          expiresIn: message.expiresIn || 3600,
        });
        sendResponse({ ok: true });
        return;
      }

      // ── 14. Web app → extension: clear auth on web app logout ────────────
      if (message.type === "JW_LOGOUT") {
        await clearAuth();
        await chrome.storage.session.clear();
        sendResponse({ ok: true });
        return;
      }

      // ── 15. Web app pings extension to check login status ─────────────────
      if (message.type === "JW_PING") {
        const { jwUid, jwRefreshToken } = await getStoredAuth();
        sendResponse({ ok: true, loggedIn: !!(jwUid && jwRefreshToken) });
        return;
      }

      // Unknown message type (e.g. a newer popup talking to a stale service
      // worker) — always respond so the caller's UI never hangs.
      sendResponse({ ok: false, error: `Unknown message type: ${message.type}. Reload the extension.` });

    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();

  return true; // keep message channel open for async response
});

// ─── ORC test runner (Oracle Recruiting Cloud), 2026-12-09 ───────────────────
// Test runs on Oracle Recruiting Cloud postings, NEVER submitted: each run opens one posting's apply page
// (<career site>/job/<id>/apply/email) in the job window, and content/oracle.js signs in with the email (PIN from
// Gmail when Oracle asks), fills every page, and stops on the last one, before Submit (which it cannot press: see
// the guard in oracle.js). Every step goes to users/{uid}/oracleTraces; the tab's journal goes to the application
// records (applicationRecords/{uid}/...). Kept apart from the auto-apply runner: its own state (jwOrcTest), its own
// alarm, its own tabs.
//
// Pacing: one run at a time; the postings are taken round-robin across the career sites, and a site is not run again
// within ORC_GAP_TENANT_MS of its last run. A site that shows a CAPTCHA twice, or refuses the email step twice, is
// skipped from then on (never worked around).
//
// Start from the service worker console (chrome://extensions > JobWatch > "service worker"):
//   jwOrcTest.start(650)   build the list (if none yet) and start
//   jwOrcTest.status()     progress
//   jwOrcTest.stop()       stop after nothing (the open run is closed)
//   jwOrcTest.rebuild(650) a new list of postings (results kept)
const ORC_KEY = "jwOrcTest";
const ORC_GAP_TENANT_MS = 60 * 1000;
const ORC_RUN_TIMEOUT_MS = 16 * 60 * 1000;
const ORC_PER_SITE = 40;
let orcLock = Promise.resolve();
const orcLocked = (fn) => { const run = orcLock.then(fn, fn); orcLock = run.catch(() => {}); return run; };
async function orcState() {
  const { jwOrcTest } = await chrome.storage.local.get(ORC_KEY);
  return { on: false, queue: [], results: {}, tenantAt: {}, tenantSeen: {}, tenantStrikes: {}, badTenants: {}, current: null, target: 0, ...(jwOrcTest || {}) };
}
const orcSave = (st) => chrome.storage.local.set({ [ORC_KEY]: st });
function orcSiteOf(url) {
  try {
    const u = new URL(String(url || "").trim());
    if (!/\.oraclecloud\.com$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/\/hcmUI\/CandidateExperience\/([a-z]{2}(?:-[A-Z]{2})?)\/sites\/([^/?#]+)/i);
    if (!m) return null;
    return { host: u.hostname, site: m[2], careerUrl: `https://${u.hostname}/hcmUI/CandidateExperience/en/sites/${m[2]}` };
  } catch { return null; }
}
/** The postings to test: US postings of every Oracle feed, newest first, round-robin across sites. */
async function orcBuild(target, exclude = null) {
  const { idToken, uid } = await getFreshToken();
  const filt = [{ fieldFilter: { field: { fieldPath: "source" }, op: "EQUAL", value: { stringValue: "oracle" } } }];
  let feeds = await fsQuery(`users/${uid}`, "feeds", filt, idToken).catch(() => []);
  if (!feeds.length && uid !== ADMIN_UID) feeds = await fsQuery(`users/${ADMIN_UID}`, "feeds", filt, idToken).catch(() => []);
  const sites = new Map();
  for (const f of feeds) {
    if (f.archivedAt) continue;
    const s = orcSiteOf(f.url);
    if (s && !sites.has(`${s.host}/${s.site}`)) sites.set(`${s.host}/${s.site}`, { ...s, companyName: f.company || f.companyName || s.host.split(".")[0] });
  }
  const perSite = [];
  for (const s of sites.values()) {
    try {
      const url = `https://${s.host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=findReqs;siteNumber=${encodeURIComponent(s.site)},sortBy=POSTING_DATES_DESC,limit=${ORC_PER_SITE},offset=0`;
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (!res.ok) { console.warn(`[JobWatch/ORC] ${s.host}/${s.site}: HTTP ${res.status}`); continue; }
      const json = await res.json();
      const rows = (json?.items?.[0]?.requisitionList || []).filter((r) => r.Id != null && (!r.PrimaryLocationCountry || r.PrimaryLocationCountry === "US") && !(exclude && exclude.has(`oracle|${s.host}|${r.Id}`)));
      perSite.push(rows.map((r) => ({
        jobId: `oracle|${s.host}|${r.Id}`, id: String(r.Id), host: s.host, site: s.site, tenant: `${s.host}/${s.site}`,
        careerUrl: s.careerUrl, url: `${s.careerUrl}/job/${encodeURIComponent(r.Id)}/apply/email`,
        companyName: s.companyName, title: String(r.Title || ""), locationName: String(r.PrimaryLocation || ""),
      })));
    } catch (e) { console.warn(`[JobWatch/ORC] ${s.host}/${s.site}:`, e.message); }
    await new Promise((r) => setTimeout(r, 800)); // one list request at a time, gently
  }
  const queue = [];
  for (let i = 0; queue.length < target && perSite.some((l) => l[i]); i++) for (const l of perSite) if (l[i] && queue.length < target) queue.push(l[i]);
  console.log(`[JobWatch/ORC] ${queue.length} postings from ${perSite.filter((l) => l.length).length} of ${sites.size} career sites`);
  return queue;
}
function orcCounts(st) {
  const c = { total: st.queue.length, done: 0 };
  for (const r of Object.values(st.results)) { c.done++; c[r.status] = (c[r.status] || 0) + 1; }
  return c;
}
async function orcTrace(job, kind, data) {
  try {
    const { idToken, uid } = await getFreshToken();
    let json = JSON.stringify(data ?? {});
    if (json.length > 400000) json = JSON.stringify({ truncated: true, head: json.slice(0, 390000) });
    await fsAdd(`users/${uid}`, "oracleTraces", { kind, run: job?.runId || "", jobId: job?.jobId || "", tenant: job?.tenant || "", companyName: job?.companyName || "", title: job?.title || "", test: !job?.auto, at: new Date().toISOString(), version: chrome.runtime.getManifest().version, json }, idToken);
  } catch (e) { console.warn("[JobWatch/ORC] trace not saved:", e.message); }
}
async function orcEnd(st, status, note, extra = {}) {
  const cur = st.current;
  if (!cur) return st;
  st.results[cur.jobId] = { status, note: String(note || "").slice(0, 300), at: Date.now(), ms: Date.now() - cur.startedAt, tenant: cur.tenant };
  st.tenantAt[cur.tenant] = Date.now();
  // A site that shows a CAPTCHA, or will not take the email, twice is left alone from then on.
  if (/captcha|email step refused|too many requests|\b429\b|rate limit/i.test(note || "")) {
    st.tenantStrikes[cur.tenant] = (st.tenantStrikes[cur.tenant] || 0) + 1;
    if (st.tenantStrikes[cur.tenant] >= 2) st.badTenants[cur.tenant] = note;
  }
  st.current = null;
  await orcSave(st);
  if (cur.tabId != null) focusRelease(cur.tabId);
  orcTrace(cur, "result", { status, note, ...extra, counts: orcCounts(st) });
  if (cur.tabId != null) {
    await recFlush(cur.tabId, "result", { status, note: String(note || "").slice(0, 300) }, { jobId: cur.jobId, title: cur.title, companyName: cur.companyName, applyUrl: cur.url, source: "oracle", test: true }).catch(() => {});
    setTimeout(() => chrome.tabs.remove(cur.tabId).catch(() => {}), 1500);
  }
  return st;
}
/**
 * Keep a test tab awake: the browser puts a long-hidden tab to sleep (Edge's sleeping tabs), and Trinity's and Rice's
 * runs froze 4-5 minutes in. Never discarded, focus emulated (as Workday auto-apply does) and its page lifecycle set
 * to active again on every tick.
 */
async function orcAwake(tabId, first = false) {
  if (tabId == null) return;
  try {
    if (first) { await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {}); await focusEmulate(tabId).catch(() => false); }
    if (focusTabs.has(tabId)) await chrome.debugger.sendCommand({ tabId }, "Page.setWebLifecycleState", { state: "active" }).catch(() => {});
  } catch (_) { /* best effort */ }
}
function orcTick() {
  return orcLocked(async () => {
    let st = await orcState();
    if (!st.on) return;
    if (st.current) {
      const alive = st.current.tabId != null && await chrome.tabs.get(st.current.tabId).then(() => true).catch(() => false);
      if (alive) await orcAwake(st.current.tabId);
      // A run whose page has sent nothing for 4 minutes (a frozen tab: Trinity, Rice) ends then, not at 16 minutes.
      const silent = Date.now() - (st.current.lastTraceAt || st.current.startedAt) > 4 * 60 * 1000;
      if (alive && !silent && Date.now() - st.current.startedAt < ORC_RUN_TIMEOUT_MS) return;
      st = await orcEnd(st, "error", !alive ? "the tab closed or the browser restarted" : silent ? `the page stopped responding (no sign of life for 4 minutes)` : "timed out (16 minutes)");
    }
    // A reload asked for during a run: now, between runs; the runs carry on after it.
    const { jwOrcReloadWanted } = await chrome.storage.local.get("jwOrcReloadWanted");
    if (jwOrcReloadWanted) { await chrome.storage.local.remove("jwOrcReloadWanted"); setTimeout(() => chrome.runtime.reload(), 300); return; }
    const now = Date.now();
    const pending = st.queue.filter((j) => !st.results[j.jobId] && !st.badTenants[j.tenant]);
    if (!pending.length) {
      st.on = false;
      await orcSave(st);
      chrome.alarms.clear("jwOrcTick").catch(() => {});
      const c = orcCounts(st);
      console.log("[JobWatch/ORC] finished:", c);
      chrome.notifications.create("jwOrcDone", { type: "basic", iconUrl: "icons/icon128.png", title: "JobWatch: Oracle test runs finished", message: `${c.done} runs: ${Object.entries(c).filter(([k]) => !["total", "done"].includes(k)).map(([k, v]) => `${v} ${k}`).join(", ")}`.slice(0, 250), priority: 0 });
      return;
    }
    const job = pending.find((j) => now - (st.tenantAt[j.tenant] || 0) >= ORC_GAP_TENANT_MS);
    if (!job) return; // every waiting site ran less than a minute ago: the alarm comes back
    const run = { ...job, runId: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, firstOfTenant: !st.tenantSeen[job.tenant], startedAt: Date.now() };
    st.tenantSeen[job.tenant] = true;
    st.tenantAt[job.tenant] = Date.now();
    st.current = { ...run, tabId: null };
    await orcSave(st);
    const tab = await openJobTab(job.url).catch(() => null);
    st = await orcState();
    if (!st.current || st.current.runId !== run.runId) return;
    st.current.tabId = tab?.id ?? null;
    await orcSave(st);
    if (!tab) { await orcEnd(st, "error", "could not open a tab"); setTimeout(orcTick, 3000); return; }
    orcAwake(tab.id, true);
    orcTrace(run, "start", { url: job.url, firstOfTenant: run.firstOfTenant, counts: orcCounts(st) });
  });
}
async function orcStart(target = 650) {
  const st = await orcState();
  if (!st.queue.length) { st.queue = await orcBuild(target); st.builtFor = target; }
  st.on = true;
  st.target = target;
  await orcSave(st);
  chrome.alarms.create("jwOrcTick", { periodInMinutes: 1 });
  orcTick();
  return orcStatus();
}
async function orcStatus() {
  const st = await orcState();
  const c = orcCounts(st);
  return { on: st.on, ...c, current: st.current ? { company: st.current.companyName, title: st.current.title, since: new Date(st.current.startedAt).toLocaleTimeString() } : null, skippedSites: Object.keys(st.badTenants) };
}
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "jwOrcTick") orcTick(); });
chrome.runtime.onStartup.addListener(() => { orcState().then((st) => { if (st.on) { chrome.alarms.create("jwOrcTick", { periodInMinutes: 1 }); orcTick(); } }); });
self.jwOrcTest = {
  start: (n = 650) => orcStart(n).then((s) => (console.log("[JobWatch/ORC]", s), s)),
  status: () => orcStatus().then((s) => (console.log("[JobWatch/ORC]", s), s)),
  stop: () => orcLocked(async () => { let st = await orcState(); st.on = false; if (st.current) st = await orcEnd(st, "error", "stopped"); await orcSave(st); chrome.alarms.clear("jwOrcTick"); return orcStatus(); }),
  rebuild: (n = 650) => orcLocked(async () => { const st = await orcState(); st.queue = await orcBuild(n); st.builtFor = n; await orcSave(st); return orcStatus(); }),
};
/** The PIN Oracle emails a returning candidate: the newest one received after `since`, not handed out before. */
async function orcPin(since, host, company) {
  const end = Date.now() + 5 * 60 * 1000; // Oracle's PIN mail can take over 3 minutes (Baylor, 2026-12-10)
  const examined = new Set();
  const co = String(company || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const pod = String(host || "").split(".")[0].toLowerCase();
  while (Date.now() < end) {
    const token = await gmailToken(false);
    const auth = { headers: { Authorization: `Bearer ${token}` } };
    const q = encodeURIComponent("newer_than:1d (verification OR verify OR PIN OR passcode OR code OR identity OR confirm)");
    // Each Gmail call is given 15 s (a hung fetch kept a Rice run waiting until its 16-minute timeout).
    const timed = (url) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), 15000); return fetch(url, { ...auth, signal: c.signal }).then((r) => r.json()).finally(() => clearTimeout(t)); };
    // The newest inbox messages, listed without a search: Gmail's search index can lag minutes behind new mail (GM
    // Financial's PIN arrived before it was asked for and was never found by the search). The search as well.
    const recent = await timed(`https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=25`).catch(() => ({ messages: [] }));
    const searched = await timed(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=20`).catch((e) => ({ messages: [], hung: e.message }));
    const seenIds = new Set();
    const list = { ...searched, messages: [...(recent.messages || []), ...(searched.messages || [])].filter((m) => !seenIds.has(m.id) && seenIds.add(m.id)) };
    if (list.error) throw new Error(`Gmail: ${list.error.message || list.error.code} (reconnect Gmail in the JobWatch popup)`);
    const { jwOrcCodes = {} } = await chrome.storage.local.get("jwOrcCodes");
    const found = [];
    for (const m of list.messages || []) {
      if (examined.has(m.id)) continue; // read on an earlier pass
      examined.add(m.id);
      const msg = await timed(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=full`).catch(() => null);
      // A read that failed (timed out, or Gmail's rate limit answering with an error) is tried again on the next pass
      // (Verisk: the PIN mail arrived before it was asked for and was never read, the run waited 5 minutes for nothing).
      if (!msg || !msg.payload || msg.error) { examined.delete(m.id); continue; }
      if (Number(msg.internalDate) < since) continue;
      const subject = (msg.payload?.headers || []).find((h) => /^subject$/i.test(h.name))?.value || "";
      const from = (msg.payload?.headers || []).find((h) => /^from$/i.test(h.name))?.value || "";
      const text = `${subject} ${msg.snippet || ""} ${mailText(msg.payload)}`;
      const hit = text.match(/(?:pin|code|passcode)\b[^0-9]{0,80}\b(\d{4,8})\b/i) || text.match(/\b(\d{6})\b/);
      if (!hit || jwOrcCodes[hit[1]]) continue;
      const flat = ` ${`${subject} ${from} ${text}`.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
      found.push({ code: hit[1], at: Number(msg.internalDate), names: (co && flat.includes(` ${co} `)) || flat.includes(` ${pod} `) || /oracle/.test(flat) });
    }
    const pick = found.sort((a, b) => b.at - a.at).find((f) => f.names) || found.sort((a, b) => b.at - a.at)[0];
    if (pick) {
      jwOrcCodes[pick.code] = Date.now();
      for (const k of Object.keys(jwOrcCodes)) if (Date.now() - jwOrcCodes[k] > 864e5) delete jwOrcCodes[k];
      await chrome.storage.local.set({ jwOrcCodes });
      return pick.code;
    }
    await new Promise((r) => setTimeout(r, 10000));
  }
  return "";
}
// ── Remote control (2026-12-09, the owner: "I don't want to paste something in service worker") ──────────────────
// Once a minute the extension reads users/{uid}/settings/orcControl, written by the owner's own tools:
//   { cmd: "batch", n: 50, token }  a new batch of n postings not tested before (earlier results stay in oracleTraces)
//   { cmd: "stop", token }          stop the runs
//   { cmd: "reload", token }        reload the extension from its folder (new code), the runs carry on after it
// Each token is acted on once. The extension writes its progress back: status (JSON), version, statusAt.
// Test runs only: none of these can submit an application (content/oracle.js blocks Submit in code).
async function orcBatch(n) {
  return orcLocked(async () => {
    let st = await orcState();
    if (st.current) st = await orcEnd(st, "error", "replaced by a new batch");
    const tested = new Set([...(st.tested || []), ...Object.keys(st.results || {})]);
    st.tested = [...tested].slice(-5000);
    st.queue = await orcBuild(n, tested);
    st.builtFor = n;
    st.results = {};
    st.batchAt = Date.now();
    st.on = true;
    st.target = n;
    await orcSave(st);
    chrome.alarms.create("jwOrcTick", { periodInMinutes: 1 });
  }).then(() => orcTick());
}
const ORC_CTL_OTHERS_MS = 30 * 60 * 1000;
async function orcControl() {
  try {
    const { idToken, uid } = await getFreshToken();
    // The owner's tools write here, to the owner's account. Another account's browser has nothing to read each
    // minute: it looks, and says which version it runs, every half hour (it was a read and a write a minute from
    // every browser). A test batch in hand keeps the minute.
    if (uid !== ADMIN_UID && !(await orcState()).on) {
      const { jwOrcCtlAt = 0 } = await chrome.storage.local.get("jwOrcCtlAt");
      if (Date.now() - jwOrcCtlAt < ORC_CTL_OTHERS_MS) return;
      await chrome.storage.local.set({ jwOrcCtlAt: Date.now() });
    }
    const path = `users/${uid}/settings/orcControl`;
    const ctl = await fsGet(path, idToken);
    const { jwOrcCtlDone } = await chrome.storage.local.get("jwOrcCtlDone");
    let acted = "";
    if (ctl.token && ctl.token !== jwOrcCtlDone) {
      await chrome.storage.local.set({ jwOrcCtlDone: ctl.token });
      acted = String(ctl.cmd || "");
      if (ctl.cmd === "reload") {
        // Not in the middle of a run (a reload then left Moravian's page without its script, ended as "stopped
        // responding", 2026-12-10): after the current run, before the next one starts (orcTick).
        const busy = (await orcState()).current;
        await fsPatch(path, { ackToken: ctl.token, ackAt: new Date().toISOString(), version: chrome.runtime.getManifest().version, reloadAfterRun: !!busy }, idToken).catch(() => {});
        if (busy) await chrome.storage.local.set({ jwOrcReloadWanted: Date.now() });
        else setTimeout(() => chrome.runtime.reload(), 500);
        return;
      }
      if (ctl.cmd === "stop") await self.jwOrcTest.stop();
      if (ctl.cmd === "batch") await orcBatch(Math.max(1, Math.min(200, Number(ctl.n) || 50)));
    }
    // After a reload the runs carry on.
    const st = await orcState();
    if (st.on) chrome.alarms.get("jwOrcTick").then((a) => { if (!a) { chrome.alarms.create("jwOrcTick", { periodInMinutes: 1 }); orcTick(); } }).catch(() => {});
    const status = await orcStatus();
    const results = Object.entries(st.results || {}).map(([jobId, r]) => ({ jobId, status: r.status, note: String(r.note || "").slice(0, 200), tenant: r.tenant }));
    await fsPatch(path, { status: JSON.stringify({ ...status, batchAt: st.batchAt || null, results }).slice(0, 200000), version: chrome.runtime.getManifest().version, statusAt: new Date().toISOString(), ...(acted ? { ackToken: ctl.token, ackAt: new Date().toISOString() } : {}) }, idToken);
  } catch (e) { console.warn("[JobWatch/ORC] control:", e.message); }
}
chrome.alarms.create("jwOrcCtl", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "jwOrcCtl") orcControl(); });
setTimeout(orcControl, 5000);

/** The ORC_* messages (content/oracle.js; the popup and console use jwOrcTest). */
async function orcMessage(message, sender, sendResponse) {
  // A wait for a test tab (content/oracle.js): timed here, where timers are not throttled as in a minimized window.
  if (message.type === "ORC_SLEEP") { await new Promise((r) => setTimeout(r, Math.max(0, Math.min(Number(message.ms) || 0, 120000)))); return sendResponse({ ok: true }); }
  const tabId = sender?.tab?.id;
  const st = await orcState();
  let mine = st.on && st.current && st.current.tabId != null && st.current.tabId === tabId ? st.current : null;
  // An auto-apply tab on Oracle (2026-12-11): the same steps as a test run, then Submit; its result goes to the runner.
  if (!mine && tabId != null) {
    const a = await autoJobForTab(tabId);
    if (a && a.source === "oracle") mine = { auto: true, jobId: a.jobId, id: String(a.externalId || ""), companyName: a.companyName || "", title: a.title || "", locationName: a.locationName || "", url: a.applyUrl || "", runId: `auto-${a.jobId}`, tenant: String(a.applyUrl || "").split("/")[2] || "" };
  }
  if (message.type === "ORC_TEST_START") return sendResponse({ ok: true, status: await orcStart(Number(message.target) || 650) });
  if (message.type === "ORC_TEST_STOP") return sendResponse({ ok: true, status: await self.jwOrcTest.stop() });
  if (message.type === "ORC_TEST_STATUS") return sendResponse({ ok: true, status: await orcStatus() });
  if (message.type === "ORC_TEST_JOB") return sendResponse({ ok: true, job: mine ? { jobId: mine.jobId, id: mine.id, companyName: mine.companyName, title: mine.title, locationName: mine.locationName, url: mine.url, firstOfTenant: !!mine.firstOfTenant, auto: !!mine.auto } : null });
  if (!mine) return sendResponse({ ok: false, error: "not an ORC test tab" });
  if (message.type === "ORC_EMAIL") {
    // The connected Gmail's address first: the PIN Oracle sends a returning candidate is read from that inbox.
    const { jwCachedUserDoc } = await chrome.storage.local.get("jwCachedUserDoc");
    const email = String((await gmailState()).email || jwCachedUserDoc?.email || "").trim();
    // The last name too: a returning candidate may be asked to confirm it ("Confirm Your Identity", Verisk).
    const u = jwCachedUserDoc || {};
    const home = { city: String(u.city || "").trim(), zip: String(u.postalCode || u.zip || "").replace(/\D/g, "").slice(0, 5), street: String(u.addressLine1 || "").trim(), state: String(u.state || u.region || "").trim(), heard: "Google search, which led me to the job board." }; // the same for everyone (functions/lib/apply/derivedStatus.cjs FIXED_ANSWERS)
    return sendResponse(email ? { ok: true, email, lastName: String(u.lastName || "").trim(), home } : { ok: false, error: "no email: connect Gmail in the popup or sign in to JobWatch" });
  }
  if (message.type === "ORC_PIN") {
    try { const code = await orcPin(Number(message.since) || Date.now() - 180000, message.host, message.companyName || mine.companyName); return sendResponse(code ? { ok: true, code } : { ok: false, error: "no PIN email in 5 minutes" }); }
    catch (e) { return sendResponse({ ok: false, error: e.message }); }
  }
  if (message.type === "ORC_TRACE") {
    orcTrace(mine, message.kind || "step", { seq: message.seq, ms: message.ms, ...(message.data || {}) });
    if (mine?.auto) return sendResponse({ ok: true });
    if (mine) orcLocked(async () => { const s2 = await orcState(); if (s2.current && s2.current.runId === mine.runId) { s2.current.lastTraceAt = Date.now(); await orcSave(s2); } }).catch(() => {});
    return sendResponse({ ok: true });
  }
  if (message.type === "ORC_RESULT" && mine.auto) {
    // "Already applied" on Oracle's own page counts as submitted (as AUTO_RESULT does for the other boards).
    const already = message.status === "skipped" && /already applied/i.test(message.note || "");
    orcTrace(mine, "result", { status: message.status, note: message.note, ms: message.ms, pages: message.pages, emptyRequired: message.emptyRequired, errorCount: message.errorCount, parked: message.parked });
    await autoFinish({ status: already ? "submitted" : message.status || "error", note: already ? "already applied" : message.note || "" }, tabId);
    return sendResponse({ ok: true });
  }
  if (message.type === "ORC_RESULT") {
    await orcLocked(async () => { const s = await orcState(); if (s.current && s.current.runId === mine.runId) await orcEnd(s, message.status || "error", message.note || "", { ms: message.ms, blocked: message.blocked, pages: message.pages, emptyRequired: message.emptyRequired, errorCount: message.errorCount, parked: message.parked, emptyEarlier: message.emptyEarlier, emptyEarlierLabels: message.emptyEarlierLabels, wrongPlace: message.wrongPlace }); });
    setTimeout(orcTick, 5000);
    return sendResponse({ ok: true });
  }
  return sendResponse({ ok: false, error: `unknown ${message.type}` });
}
