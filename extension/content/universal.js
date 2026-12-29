// universal.js — auto-fill an application on any board without a dedicated
// script: Workday, iCIMS, SmartRecruiters, Workable, BambooHR, Taleo,
// SuccessFactors, Oracle Recruiting Cloud, Jobvite, and the popup's "Fill this
// page" on a company's own careers site.
//
// Flow, per page or wizard step: scan the form (lib/generic-dom.js, MAIN world)
// -> ask the background for the computed application (prepareGenericApplication,
// same engine as Ashby/Greenhouse/Lever) -> fill empty fields top to bottom,
// typing like a person -> one check top to bottom before the step's button
// (content/highlight.js __jwVerify), reading the page's own errors ->
// record the attempt in the ledger -> STOP. With Autofill (a page the person
// opened) you press Next / Save and Continue and Submit yourself; when the next
// step appears, JobWatch fills it too. In a tab the auto-apply runner opened,
// Workday and Rippling go further: see the two notes below.
//
// Workday with Autofill: sign-in and account creation stay with the person
// (only the email is filled); My Experience gets the resume upload plus work
// history, education and links from the resume when Workday did not already
// add them.
//
// Rippling ATS (2026-12-05): the same flow over lib/rippling-dom.js
// (EXEC_RIPPLING). The field list comes from the form definition the page
// embeds, so no dropdown is opened before the fill; the résumé goes in first
// and the rest waits for Rippling's résumé parse, which writes over the name,
// email, company, phone and location boxes on every upload.
// Rippling auto-apply (a tab the runner opened, 2026-12-05): after the fill
// and the check, Apply is pressed through the shared Submit flow
// (content/submit-flow.js, ripplingSubmit below) and the result goes to the
// runner. A form the person filled with Autofill is theirs to send: on every
// board this script serves, Submit stays with the person outside auto-apply.
//
// Workday auto-apply (a tab the runner opened, 2026-11-10): signs in with the
// password saved in the popup, or makes the company's account (verification
// link from Gmail), fills each step, presses Save and Continue, fixes what
// Workday flags (three presses per step at most), and stops on the Review page
// for the person to check and press Submit. Submit is pressed there only for
// the jobs the person's settings name (settings/preferences.autoApplySubmit,
// or autoApplySubmitJobs: workdaySubmitFlow below).

(function () {
  "use strict";
  if (window.__jwUniversal) return;
  window.__jwUniversal = true;

  const host = location.hostname.toLowerCase();
  // Boards with their own scripts.
  if (/(^|\.)ashbyhq\.com$|(^|\.)greenhouse\.io$|(^|\.)lever\.co$/.test(host)) return;

  const TAG = "[JobWatch/Universal]";
  const log = (...a) => console.log(TAG, ...a);
  const warn = (...a) => console.warn(TAG, ...a);
  const sleep = (ms) => (window.__jwWait ? window.__jwWait(ms) : new Promise((r) => setTimeout(r, ms)));
  const sendMsg = (msg) => new Promise((res) => { try { chrome.runtime.sendMessage(msg, res); } catch (e) { res({ ok: false, error: e.message }); } });
  // Every call into the page is bounded: right after a sign-in, Workday switches
  // to the application without a reload and a call could hang for good (RTX and
  // Micron froze silently, 2026-11-10). Three in a row: the page is reloaded.
  let hung = 0;
  async function gen(action, ...args) {
    // Long work has room (a scan opening every list, ten skills, an upload, the account forms).
    const ms = /^(scan|apply|workdayAdd)$/.test(action) ? 120000 : /^workday(Auth|Forgot|SetPassword|EmailForm)$/.test(action) ? 60000 : 20000;
    const r = await Promise.race([
      sendMsg({ type: EXEC, action, args }),
      new Promise((res) => setTimeout(() => res({ ok: false, error: `no answer from the page in ${ms / 1000} s (${action})`, hung: ms === 20000 }), ms)),
    ]);
    if (r?.hung) {
      hung++;
      if (hung >= 3 && typeof AUTO !== "undefined" && AUTO) { hung = 0; location.reload(); }
    } else hung = 0;
    if (!r?.ok) throw new Error(r?.error || `EXEC_GENERIC ${action} failed`);
    return r.result;
  }
  const nrm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();

  // ── Board identity ────────────────────────────────────────────────────────
  const SOURCES = [
    [/myworkdayjobs\.com$|myworkdaysite\.com$|\.workday\.com$/, "workday"],
    [/icims\.com$/, "icims"], [/taleo\.net$/, "taleo"], [/successfactors\.(com|eu)$|sapsf\.(com|eu)$/, "successfactors"],
    [/smartrecruiters\.com$/, "smartrecruiters"], [/workable\.com$/, "workable"], [/bamboohr\.com$/, "bamboohr"],
    [/jobvite\.com$/, "jobvite"], [/oraclecloud\.com$/, "oracle"], [/eightfold\.ai$/, "eightfold"], [/applytojob\.com$/, "jazzhr"],
    [/breezy\.hr$/, "breezy"], [/paylocity\.com$/, "paylocity"], [/ultipro\.com$|ukg\.net$/, "ukg"], [/adp\.com$/, "adp"],
    [/paycomonline\.net$/, "paycom"], [/pageuppeople\.com$/, "pageup"], [/csod\.com$/, "cornerstone"], [/avature\.net$/, "avature"],
    [/brassring\.com$/, "brassring"], [/silkroad\.com$/, "silkroad"], [/applicantpro\.com$/, "applicantpro"], [/interfolio\.com$/, "interfolio"],
    [/peopleadmin\.com$/, "peopleadmin"], [/governmentjobs\.com$|schooljobs\.com$/, "neogov"], [/rippling\.com$/, "rippling"],
    [/recruitee\.com$/, "recruitee"], [/teamtailor\.com$/, "teamtailor"], [/personio\.(com|de)$/, "personio"], [/dover\.com$/, "dover"],
    [/pinpointhq\.com$/, "pinpoint"], [/freshteam\.com$/, "freshteam"], [/zohorecruit\.com$/, "zoho"],
  ];
  const source = (SOURCES.find(([re]) => re.test(host)) || [null, "web"])[1];
  const isWorkday = source === "workday";
  // Rippling ATS (2026-12-05): the same flow over lib/rippling-dom.js, which
  // builds the field list from the page's own data (no dropdown is opened to
  // read it) and waits for Rippling's résumé parse before the other fields.
  const isRippling = source === "rippling";
  const EXEC = isRippling ? "EXEC_RIPPLING" : "EXEC_GENERIC";
  // The popup's "Fill this page": counts as pressing Autofill on this page.
  const manual = () => !!window.__jwManualStart;
  let forced = false; // the popup was used here: skip the "is this an application?" checks

  /** A stable key for this posting: Workday's req id, else an id in the URL. */
  function postingKey() {
    const u = new URL(location.href);
    if (isWorkday) {
      // "/en-US/recruiting/chewy/…" after sign-in is the same form as "/recruiting/chewy/…": the language is not
      // part of the key (one Chewy application was kept under two keys, the second by the host, 2026-12-11).
      const parts = u.pathname.split("/").filter(Boolean).filter((x, i) => !(i === 0 && /^[a-z]{2}-[A-Z]{2}$/.test(x)));
      const end = parts.indexOf("apply");
      const slugPart = (end > 0 ? parts[end - 1] : parts[parts.length - 1]) || "";
      const req = (slugPart.match(/_([A-Za-z0-9-]+)$/) || [])[1];
      const tenant = (host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/) || [])[1] || (parts[0] === "recruiting" ? parts[1] : host);
      return req ? { org: tenant, id: req } : null;
    }
    for (const k of ["jobId", "jobid", "job_id", "reqId", "requisitionId", "jobReqId", "jid", "id", "job", "posting", "pid"]) {
      const v = u.searchParams.get(k);
      if (v && /\w{3,}/.test(v)) return { org: host, id: v };
    }
    const seg = u.pathname.split("/").filter(Boolean).reverse().find((p) => /\d{3,}|[0-9a-f]{8}-[0-9a-f]{4}/i.test(p));
    if (seg) return { org: host, id: seg.slice(0, 80) };
    return { org: host, id: u.pathname.replace(/\/(apply|application|login|register)(\/.*)?$/i, "").slice(0, 120) || "/" };
  }
  function formKeyNow() {
    const k = postingKey();
    if (!k) return null;
    return { formKey: [source, k.org.toLowerCase(), k.id].join("|"), source, org: k.org, postingId: k.id, applyUrl: location.href.split("#")[0] };
  }
  let header = { jobTitle: "", companyName: "", locationName: "" };
  async function ledger(event, extra = {}) {
    const k = formKeyNow();
    if (!k) return { ok: false, error: "no form key" };
    const force = /jwforce/.test(location.hash);
    const meta = event === "start" ? { ...header, force } : {};
    try { return (await sendMsg({ type: "APPLICATION_EVENT", event, ...k, ...meta, ...extra })) || { ok: false }; } catch (e) { return { ok: false, error: e.message }; }
  }
  const fmtDay = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "an earlier date"; };

  // ── Banner and outline ────────────────────────────────────────────────────
  // The JobWatch card, bottom right (content/notify.js).
  function banner(text, { action = null, items = null } = {}) {
    if (window.top !== window && !document.querySelector("[data-jw-id]")) return; // quiet in frames without a form
    window.__jwNotify.show(text, undefined, { action, items });
  }
  const hl = window.__jwHL || { focus() {}, mark() {}, hide() {} };
  const elOf = (id) => {
    const el = document.querySelector(`[data-jw-id="${CSS.escape(id)}"]`);
    // data-jw-block: the whole question as lib/rippling-dom.js marks it (no other helper sets it).
    return el ? (el.closest("[data-jw-block], [data-automation-id^=formField-], fieldset, .form-group, .field") || el.parentElement || el) : null;
  };

  // ── Fill one batch of fields ──────────────────────────────────────────────
  let pkgCache = null; // the last computed package (resume bytes, history)
  const answersLog = {};
  // Every other field the steps showed (the owner, 2026-12-11: "save all fields"): what the site filled itself (its
  // résumé parse, the person's earlier application on that site) as "prefilled", a field left blank as "empty".
  // Kept apart from answersLog, which also says what this run filled (a resume is never uploaded twice).
  const pageLog = {};
  const fullLog = () => ({ ...pageLog, ...answersLog });
  const attention = new Map(); // label -> { path, note }
  const ripFills = new Map();  // Rippling: path -> every fill computed for this form (put back when the form drops one)
  let started = false;

  const answerOf = (f, r, pkg) => f.kind === "file" ? (f.file === "cover" ? pkg.coverName : pkg.resumeName) : (f.values ? f.values.join("; ") : (r?.picked || f.value));

  async function applyWithRetry(f, pkg) {
    // A cover-letter upload gets the letter written for this job, not the resume.
    const file = f.kind === "file" && f.file === "cover" ? { resumeB64: pkg.coverB64, resumeName: pkg.coverName } : { resumeB64: pkg.resumeB64, resumeName: pkg.resumeName };
    let r = await gen("apply", f.path, f, file).catch((e) => ({ ok: false, error: e.message }));
    if (!r?.ok && r?.error === "field not on page") {
      await gen("scan", { readOptions: false }).catch(() => []);
      r = await gen("apply", f.path, f, file).catch((e) => ({ ok: false, error: e.message }));
    }
    // A prompt list still loading: try again here, before the next field, so
    // the form is filled in order (2026-12-05), not in a later pass.
    // Not after an answer the list itself gave ("no fitting board in the category": every name was searched and the
    // category opened): the same search again finds the same (Wolters Kluwer, twelve times a page, 2026-12-28).
    for (let t = 1; t <= 2 && !r?.ok && !/no (resume|cover letter) bytes|not on page|no fitting board in the category/.test(r?.error || ""); t++) {
      await sleep(700 * t);
      r = await gen("apply", f.path, f, file).catch((e) => ({ ok: false, error: e.message }));
    }
    return r || { ok: false, error: "no result" };
  }

  // ── Workday traces (users/{uid}/workdayTraces): every account step and form
  //    step of an auto-apply run, field by field, for measuring and fixing.
  const fillResults = {}; // path -> { ok, error, picked, value, kind, source, label }
  const stepFills = [];   // the computed fills of this step
  const stepReview = [];  // what the server left for the person on this step
  let stalledReported = false;
  let lastProgress = Date.now(); // the last trace: the watchdog acts on a tab that went quiet
  let currentWork = "";          // what the fill is doing now (for a fill that runs too long)
  let busySince = 0;
  let busyReported = false;
  function trace(kind, data) {
    if (!AUTO || !isWorkday) return;
    lastProgress = Date.now();
    sendMsg({ type: "WORKDAY_TRACE", kind, data: { ...data, page: location.href.slice(0, 300) } }).catch?.(() => {});
  }

  // Rippling: the card's count of required fields that are in (content/notify.js), as on Ashby.
  let meter = null; // { req: Set, done: Set }
  const meterNow = () => { if (!meter) return; try { window.__jwNotify?.progress?.({ total: meter.req.size, filled: meter.done.size, checked: 0, checkTotal: 0 }); } catch (_) { /* no card */ } };
  async function fillFields(fills, pkg, order) {
    let pending = fills.filter((f) => order.has(f.path)).sort((a, b) => order.get(a.path) - order.get(b.path));
    const failures = [];
    for (let pass = 1; pass <= 3 && pending.length; pass++) {
      if (pass > 1) await sleep(900);
      const still = [];
      for (const f of pending) {
        currentWork = `filling ${f.label || f.path} (${f.kind}, pass ${pass})`;
        hl.focus(elOf(f.path), `Filling: ${f.label || f.path}`);
        const r = await applyWithRetry(f, pkg);
        fillResults[f.path] = { label: f.label, kind: f.kind, source: f.source || "", value: f.values || f.value, ok: !!r.ok, error: r.error || "", picked: r.picked || r.actual || "", seen: r.ok ? undefined : r.seen, pass };
        // The two pauses of a field show its mark to someone watching. In the runner's own tab they are kept
        // short: 60 fields of a Workday form spent 18 s in them (2026-12-29).
        await sleep(AUTO ? 60 : 220);
        hl.mark(!!r.ok);
        if (r.ok) {
          answersLog[f.path] = { label: f.label, answer: String(answerOf(f, r, pkg) ?? ""), type: f.kind, source: f.source || "", step: lastStep };
          attention.delete(f.label);
          if (meter?.req.has(f.path)) { meter.done.add(f.path); meterNow(); }
        } else {
          still.push(f);
          if (pass === 3) failures.push({ ...f, error: r.error, seen: r.seen });
          warn(`fill failed (pass ${pass}): ${f.label} — ${r.error || "unknown"}`, r.seen || "");
        }
        await sleep(AUTO ? 30 : 80);
      }
      pending = still;
    }
    hl.hide();
    return failures;
  }

  /** Compute and fill what is empty on the page now. Returns the scanned fields. */
  // Workday keeps the country an earlier application in the same account chose: Equinix's My Information opened on
  // "India" for a Redwood City job and went out that way (2026-12-21; found 2026-12-28). The Country box is asked
  // again on every application and changed only when it shows another country than the answer.
  const savedCountry = (f) => !!AUTO && isWorkday && !!f.filled && f.type === "select" && /^country$/i.test(String(f.label || "").trim()) && !/phone/i.test(`${f.domId || ""} ${f.fkit || ""}`);
  /** Whether a fill is still wanted: a saved Country that already shows the answer (or shows nothing readable) is left as it is. */
  const fillWanted = (d, f) => {
    if (!d || !savedCountry(d)) return true;
    const k = (x) => nrm(Array.isArray(x) ? x[0] : x).replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
    const cur = k(d.current), want = k(f.value);
    return !!cur && !!want && !(cur === want || cur.startsWith(want) || want.startsWith(cur));
  };
  async function fillPage(domFields, { onlyIds = null } = {}) {
    // Workday question steps: required questions only; optional ones stay blank
    // (the person's call, 2026-11-10). A box Workday flags on Save and Continue
    // (refill) is answered even when it did not read as required.
    const questionStep = isWorkday && /^(application questions|voluntary disclosures|self identify)/i.test(await gen("stepName").catch(() => ""));
    // A field the tick chose (onlyIds) goes even when filled: Workday's answer
    // from an earlier attempt is replaced with today's (State Street's notice
    // period stayed "1 Week" because filled fields were never sent, 2026-11-13).
    // parsed (Rippling only): written by the board's résumé parser, replaced by the profile's answer.
    const sendable = domFields.filter((d) => (!d.filled || d.parsed || refill.has(d.id) || (AUTO && isWorkday && onlyIds && onlyIds.has(d.id))) && (!onlyIds || onlyIds.has(d.id)) && !(isWorkday && EXPERIENCE_SECTION.test(d.section || ""))
      && (!questionStep || d.required || refill.has(d.id)));
    if (!sendable.length && pkgCache) return [];
    // Choices already made on this page go along, in page order, for context
    // only ({ given: "Yes" }): Workday shows "If yes, please explain" after Yes
    // is picked, and without the Yes the server wrote "N/A" (Humana, 2026-12-03).
    // The server never fills them again.
    const sendIds = new Set(sendable.map((d) => d.id));
    const payload = domFields.filter((d) => sendIds.has(d.id) || (d.filled && d.current && ["select", "radio"].includes(d.type) && !(isWorkday && EXPERIENCE_SECTION.test(d.section || ""))))
      .map(({ section: _s, parts: _p, filled: _f, wd: _w, domId: _d, fkit: _k, parsed: _r, current, ...d }) => (sendIds.has(d.id) ? d : { ...d, options: [], given: current }));
    banner("JobWatch is working out your answers.");
    const res = await sendMsg({
      type: "GET_GENERIC_FILL_DATA", source, applyUrl: location.href, formKey: formKeyNow()?.formKey || "",
      externalId: postingKey()?.id || "", domFields: payload,
      ...header, descriptionText: await gen("descriptionText").catch(() => ""),
    });
    if (!res?.ok || !res.data) { banner(`JobWatch could not compute this application: ${res?.error || "unknown error"}`); ledger("error", { error: String(res?.error || "compute failed") }); autoReport("error", `could not compute the application: ${res?.error || "unknown error"}`); return null; }
    const pkg = res.data;
    if (pkg.alreadyApplied) { banner(`JobWatch: you already applied to this job on ${fmtDay(pkg.submittedAt)}. Not filling it again.`); stopped = true; autoReport("skipped", "already applied"); return null; }
    pkgCache = { ...(pkgCache || {}), ...pkg, resumeB64: pkg.resumeB64 || pkgCache?.resumeB64, coverB64: pkg.coverB64 || pkgCache?.coverB64, coverName: pkg.coverName || pkgCache?.coverName };
    // The posting's own title and company (Workday's API, or the job JobWatch holds) beat the page header.
    if (pkg.jobTitle) header.jobTitle = pkg.jobTitle;
    if (pkg.companyName) header.companyName = pkg.companyName;
    for (const r of pkg.review || []) attention.set(r.label, { path: r.path || "", note: r.note || "needs you" });
    pkg.fills = pkg.fills.filter((f) => fillWanted(domFields.find((d) => d.id === f.path), f));
    stepFills.push(...pkg.fills.map((f) => ({ path: f.path, label: f.label, kind: f.kind, source: f.source || "", value: f.values || f.value, match: f.match, note: f.note })));
    stepReview.push(...(pkg.review || []));
    log(`computed: ${pkg.answered} fills for ${pkg.total} fields, review=${pkg.review?.length || 0}`, pkg.review);

    const order = new Map(domFields.map((d, i) => [d.id, i]));
    if (pkg.fills.length) banner(`JobWatch is filling ${pkg.fills.length} field${pkg.fills.length === 1 ? "" : "s"}, top to bottom.`);
    if (isRippling) {
      for (const f of pkg.fills) ripFills.set(f.path, f);
      const req = new Set(domFields.filter((d) => d.required).map((d) => d.id));
      meter = { req, done: new Set(domFields.filter((d) => req.has(d.id) && d.filled && !sendIds.has(d.id)).map((d) => d.id)) };
      meterNow();
    }
    const failures = await fillFields(pkg.fills, pkgCache, order);
    for (const f of failures) attention.set(f.label, { path: f.path, note: f.error || "could not fill" });
    return pkg.fills;
  }

  // ── Workday My Experience: history from the resume ────────────────────────
  const EXPERIENCE_SECTION = /^(work experience|education|websites?|languages?|certifications?)\b/i;
  const MONTH = (m) => String(m).padStart(2, "0");
  function roleFill(field, role) {
    const l = nrm(field.label);
    const mk = (kind, value, more = {}) => ({ path: field.id, label: field.label, kind, value, source: "resume", ...more });
    if (/job title|^title$|position/.test(l)) return role.title ? mk("text", role.title) : null;
    if (/company|employer|organization/.test(l)) return role.company ? mk("text", role.company) : null;
    if (/^location$/.test(l)) return role.location ? mk("text", role.location) : null;
    if (/currently work here|current(ly)? (employed|position|job)/.test(l)) return mk("boolean", role.current ? "Yes" : "No");
    if (/^from$|start date/.test(l)) return role.from ? mk("date", role.from.month ? `${MONTH(role.from.month)}/${role.from.year}` : `01/${role.from.year}`) : null;
    if (/^to$|end date/.test(l)) return !role.current && role.to ? mk("date", role.to.month ? `${MONTH(role.to.month)}/${role.to.year}` : `12/${role.to.year}`) : null;
    if (/description|responsibilit|summary/.test(l)) return role.description ? mk("text", role.description) : null;
    return null;
  }
  function eduFill(field, ed) {
    const l = nrm(field.label);
    const mk = (kind, value, more = {}) => ({ path: field.id, label: field.label, kind, value, source: "resume", ...more });
    if (/school|university|institution|college/.test(l)) {
      if (!ed.school) return null;
      // A search list (Citi, Cadence): the school's other official names
      // ("KL University" is "Koneru Lakshmaiah…"), then "Other" where offered.
      const STOPW = /^(university|college|institute|school|of|the|and|at|for|in|de|education|foundation|deemed|to|be)$/i;
      const short = (n) => String(n).replace(/\(.*?\)/g, " ").split(/[\s,.-]+/).filter((w) => w.length >= 3 && !STOPW.test(w)).slice(0, 2).join(" ");
      // Two other names at most, then "Other" (the school's name then goes in
      // the box Workday opens for it): trying every spelling, pass after pass,
      // kept Cisco on KL University for minutes (2026-11-11).
      // Workday's "Other" is one per country ("Other - Afghanistan" came first
      // for KL University, Trimble, 2026-11-19): the school's own country first.
      const country = ed.country || (/b\.?\s?tech|bachelor of technology|\bb\.?e\.?\b|bachelor of engineering|m\.?\s?tech|\b(iit|nit|iiit|bits)\b|kl university|koneru|jntu|anna university|vit\b|osmania|andhra|telangana/i.test(`${ed.school} ${ed.degree}`) ? "India" : "");
      const alts = [...[...(ed.aliases || []), ed.school.replace(/[,.]/g, " ").replace(/\s+/g, " ").trim()].filter((x, i, a) => x && a.indexOf(x) === i && nrm(x) !== nrm(ed.school)).slice(0, 2), ...(country ? [`Other - ${country}`] : []), "Other", "Other School", "Not Listed", "School Not Listed"];
      // (Lists without a plain "Other" name it "Not Listed" or "Other School": Chewy's second school, "no matching
      // suggestion" on 3 forms, 2026-12-09 Workday audit.)
      return mk(field.type === "typeahead" || field.widget === "typeahead" ? "typeahead" : "text", ed.school, { match: ed.school, alternates: alts });
    }
    if (/^degree$|degree type|degree/.test(l)) {
      if (!ed.degree) return null;
      const exact = pickDegree(ed.degree, field.options);
      if (exact) return mk("select", exact);
      const d = nrm(ed.degree);
      const want = /ph\.?d|doctor/.test(d) ? "Doctor" : /master|m\.?s\b|mba|m\.?eng/.test(d) ? "Master" : /bachelor|b\.?s\b|b\.?a\b|b\.?tech|b\.?e\b/.test(d) ? "Bachelor" : /associate/.test(d) ? "Associate" : ed.degree;
      // The list was not read (Workday opens it only on click): the closest
      // names in order, never another field's degree. "Master" alone took
      // "Master of Medical Science" (J&J) and "Bachelor" took "Bachelor of
      // Music" (Vanguard), 2026-12.
      const RANKED = {
        Master: /business|mba/.test(d) ? ["MBA", "Master of Business Administration", "Master's Degree", "Masters"] : ["Master of Science", "Masters of Science", "Master's Degree", "Masters Degree", "Masters", "MS", "M.S.", "Graduate Degree", "Master"],
        Bachelor: /tech/.test(d) ? ["Bachelor of Technology", "BTECH", "B.Tech", "Bachelor of Engineering", "Bachelor of Science", "Bachelor's Degree", "Bachelors Degree", "Bachelors", "BS", "B.S.", "Undergraduate Degree", "Bachelor"]
          : ["Bachelor of Science", "Bachelor's Degree", "Bachelors Degree", "Bachelors", "BS", "B.S.", "Undergraduate Degree", "Bachelor"],
      }[want] || [];
      // Never another level: "Graduate Degree" is inside "Bachelor’s / Undergraduate Degree", which Amgen's list
      // showed first and a Master's got it (nightly audit 2026-12-22).
      const otherLevel = { Master: "|\\b(undergraduate|bachelor\\w*|associate\\w*|doctor\\w*|ph\\.?d|high school)\\b", Bachelor: "|\\b(master\\w*|graduate|doctor\\w*|ph\\.?d|associate\\w*|high school)\\b" }[want] || "";
      const avoid = "\\b(laws?|llm|jd|juris|medic\\w*|md|music|fine arts|divinity|nursing|education|social work|public (health|administration)|taxation|commerce|accountancy|leadership|management|theology|pharmacy|dental|veterinary|in progress|attendance)\\b" + otherLevel + (/business|mba/.test(d) ? "" : "|\\bbusiness\\b|\\bmba\\b|m\\.?b\\.?a\\b");
      // Nor a degree that names a field which is not the person's: the list of words above cannot name them all
      // ("Master of Medical Science" at J&J, then "Master of Health Science (MHS)" at Washington State University,
      // 2026-12-28, each the first "Master of…" left when "Master of Science" was not among the options read). A
      // "Master of X" / "Bachelor of X" fits only when X is the person's own subject or science, engineering,
      // technology or computing; any other leaves the field for the person.
      const ownSubject = (d.match(/\b(?:of|in) ([a-z]+)/) || [])[1] || "";
      const subjects = [...new Set(["science", "engineering", "technology", "computer", "computing", "applied science", "information", ...(ownSubject ? [ownSubject] : [])])].join("|");
      // "Bachelors of Arts or Science" (KLA) still names science: a list of fields joined by "or", "and" or "/" counts.
      const fits = `(?!([a-z]+ ?(or|and|/) ?)*(${subjects})s?\\b)`;
      const namedField = { Master: `|\\bmasters? (of|in) ${fits}`, Bachelor: `|\\bbachelors? (of|in) ${fits}` }[want] || "";
      return mk("select", RANKED[0] || want, { alternates: RANKED.slice(1), avoid: avoid + namedField });
    }
    if (/field of study|major|discipline/.test(l)) {
      if (!ed.field) return null;
      // Workday's list has "Computer Science", not "Computer Science and
      // Artificial Intelligence": the first part is searched first, then the
      // whole name. A field the person did not study is never taken ("Artificial
      // Intelligence and Robotics" went to 7 companies for that B.Tech, 2026-12).
      const shorter = [ed.field.split(/\s+(and|&|with)\s+|,\s*/i)[0], ed.field.replace(/\s*\([^)]*\)/g, ""), ed.field.split(/\s+/).slice(0, 2).join(" ")]
        .map((x) => x.trim()).filter((x) => x && nrm(x) !== nrm(ed.field));
      const mine = new Set(nrm(ed.field).split(/[^a-z]+/).filter((w) => w.length >= 4));
      const foreign = ["robotics", "mechanical", "electrical", "electronics", "civil", "chemical", "biology", "business", "economics", "finance", "accounting", "physics", "mathematics", "statistics", "communication", "design"].filter((w) => !mine.has(w));
      const kind = field.type === "typeahead" || field.type === "select" ? "typeahead" : "text";
      const first = shorter[0] || ed.field;
      // "Other" last, only for a required list (an optional one stays empty rather than say "Other").
      return mk(kind, first, { match: first, alternates: [...new Set([ed.field, ...shorter.slice(1)])].filter((x) => nrm(x) !== nrm(first)).concat(field.required ? ["Other"] : []), avoid: foreign.length ? `\\b(${foreign.join("|")})\\b` : undefined });
    }
    // GPA only where Workday requires it.
    if (/gpa|overall result|grade/.test(l)) return ed.gpa && field.required ? mk("text", String(ed.gpa)) : null;
    // The real start month when the resume gives one (Oklahoma: 01/2024 against
    // the resume's Aug 2024, caught before Submit, 2026-11-10).
    if (/^from$|start/.test(l)) return ed.from ? mk("date", `${ed.from.month ? MONTH(ed.from.month) : "01"}/${ed.from.year}`) : null;
    if (/^to\b|end|graduat|expected/.test(l)) return ed.to ? mk("date", `${ed.to.month ? MONTH(ed.to.month) : "05"}/${ed.to.year}`) : null;
    return null;
  }

  function langFill(field, lang) {
    const l = nrm(field.label);
    const mk = (kind, value) => ({ path: field.id, label: field.label, kind, value, source: "profile" });
    if (/^language$/.test(l)) return mk(field.type === "typeahead" || field.widget === "typeahead" ? "typeahead" : "select", lang);
    if (/fluent|native/.test(l) && (field.type === "checkbox" || field.type === "yesno")) return mk("boolean", "Yes");
    if (/overall|reading|speaking|writing|comprehension|proficien|level/.test(l)) {
      const opts = (field.options || []).map((o) => (typeof o === "string" ? o : o?.label)).filter(Boolean);
      const top = [/native|mother tongue/i, /fluent|full professional|bilingual/i, /expert|advanced/i].map((re) => opts.find((o) => re.test(o))).find(Boolean) || opts[opts.length - 1];
      return top ? mk("select", top) : null;
    }
    return null;
  }

  /** The option that names the resume's degree, from lists as different as
   *  "Master's Degree" (State Street), "MS" (Aerospace) and "Masters of Science"
   *  next to "Master of Strategic Leadership" (Wolters Kluwer), 2026-11-10:
   *  the same degree by name or letters, else the same subject at that level
   *  (B.Tech: technology, then engineering, then science), else the plain
   *  level ("Bachelor's Degree"), never a law, medicine or business degree
   *  the person does not have. */
  function pickDegree(degree, options) {
    const opts = (options || []).map((o) => (typeof o === "string" ? o : o?.label)).filter(Boolean);
    if (!opts.length) return null;
    const k = (x) => nrm(x).replace(/[.']/g, "").replace(/\bmasters\b/g, "master").replace(/\bbachelors\b/g, "bachelor").replace(/\s+degree$/, "").trim();
    const d = k(String(degree).split(/,| in /i)[0]);
    const level = /phd|doctor|dsc/.test(d) ? "doctor" : /master|^m(s|sc|tech|eng|e|a|ba)$/.test(d) ? "master"
      : /bachelor|^b(s|sc|tech|e|eng|a|ba|as)$/.test(d) ? "bachelor" : /associate|^a(s|a)$/.test(d) ? "associate" : "";
    if (!level) return null;
    const subj = /technolog|tech$/.test(d) ? "tech" : /engineer|eng$|^[mb]e$/.test(d) ? "eng" : /science|^[mb]sc?$/.test(d) ? "sci" : /arts|^[mb]a$/.test(d) ? "arts" : /business|^mba$|^bba$/.test(d) ? "bus" : "";
    const short = { master: "m", bachelor: "b", doctor: "d", associate: "a" }[level];
    const SUBJ = { tech: new RegExp(`^${short}tech$|technolog`), eng: new RegExp(`^${short}(e|eng)$|engineering`), sci: new RegExp(`^${short}sc?$|science`), arts: new RegExp(`^${short}a$|\\barts\\b`), bus: /business|mba|bba/ };
    const ofLevel = (o) => { const x = k(o); return x.startsWith(level) || (level === "doctor" && /^(phd|doctorate|dsc)/.test(x)) || new RegExp(`^${short}(s|sc|tech|e|eng|a|as|ba)$`).test(x) || (level === "master" && x === "mba"); };
    const others = /laws?\b|medicine|\bmd\b|\bjd\b|commerce|leadership|management|accountancy|divinity|nursing|education|fine arts|social work|public health/;
    const own = (o) => !others.test(k(o)) && (subj === "bus" || !/business|mba|bba/.test(k(o)));
    const same = opts.find((o) => k(o) === d);
    if (same) return same;
    const order = { tech: ["tech", "eng", "sci"], eng: ["eng", "tech", "sci"], sci: ["sci", "eng", "tech"], arts: ["arts"], bus: ["bus"] }[subj] || [];
    // The same subject first, then the plain level ("Master's Degree"), and
    // only then a neighbouring subject (NVIDIA: MTECH for a Master of Science).
    // An option naming its own field ("Master of Science in Administration")
    // fits only when that field is the person's ("…in Computer Science"); a
    // plain "Master of Science (M.S)" beats it (Workiva, 2026-11-11).
    const field = k(String(degree).split(/,| in /i).slice(1).join(" "));
    const optField = (o) => (k(o).match(/\bin ([a-z ]+)/) || [])[1]?.replace(/\s*\(.*$/, "").trim() || "";
    const fieldOk = (o) => { const f = optField(o); return !f || (!!field && (field.includes(f) || f.split(" ").every((w) => field.includes(w)))); };
    const bySubj = (sj) => opts.find((o) => ofLevel(o) && own(o) && fieldOk(o) && SUBJ[sj].test(k(o)));
    if (order[0] && bySubj(order[0])) return bySubj(order[0]);
    const plain = opts.find((o) => new RegExp(`^${level}( degree)?$`).test(k(o)));
    if (plain) return plain;
    for (const sj of order.slice(1)) { const hit = bySubj(sj); if (hit) return hit; }
    return opts.find((o) => ofLevel(o) && own(o) && fieldOk(o) && !/ of /.test(k(o))) || opts.find((o) => ofLevel(o) && own(o) && fieldOk(o)) || opts.find((o) => ofLevel(o) && own(o)) || null;
  }

  /** After My Experience: a Work Experience entry whose "To" shows empty
   *  (Travelers refused "The field To is required", 2026-11-10). The current
   *  job ticks "I currently work here" again, else gets this month; a past job
   *  gets its end date again. */
  async function fixWorkTo(roles) {
    const fields = await gen("scan", { readOptions: false }).catch(() => []);
    const blocks = [...new Set(fields.filter((f) => /^work experience \d+/i.test(f.section || "")).map((f) => f.section))];
    for (let i = 0; i < blocks.length; i++) {
      const role = roles[i];
      const mine = fields.filter((f) => f.section === blocks[i]);
      const to = mine.find((f) => f.type === "date" && /^to\b|end date/i.test(f.label) && !f.filled);
      if (!role || !to) continue;
      if (role.current) {
        const cur = mine.find((f) => f.type === "yesno" && /currently work here|current(ly)? (employed|position|job)/i.test(f.label));
        if (cur) { await gen("apply", cur.id, { kind: "boolean", value: "Yes", path: cur.id, label: cur.label }).catch(() => {}); await sleep(700); }
        const again = (await gen("scan", { readOptions: false }).catch(() => [])).find((f) => f.id === to.id);
        if (!again || again.filled) continue;
        const now = new Date();
        await gen("apply", to.id, { kind: "date", value: `${MONTH(now.getMonth() + 1)}/${now.getFullYear()}`, path: to.id, label: to.label }).catch(() => {});
      } else if (role.to) {
        await gen("apply", to.id, { kind: "date", value: role.to.month ? `${MONTH(role.to.month)}/${role.to.year}` : `12/${role.to.year}`, path: to.id, label: to.label }).catch(() => {});
      }
      log(`workday: fixed an empty To in ${blocks[i]}`);
    }
  }

  /** Saved work-history dates that are not the resume's: Workday once kept
   *  Oracle's start as 05/1900 though 05/2022 was typed and shown (State
   *  Street, submitted that way, 2026-11-13). Every My Experience step reads
   *  each entry's From / To as Workday holds it and types again any that differ. */
  async function fixWorkDates(roles) {
    const fields = await gen("scan", { readOptions: false }).catch(() => []);
    const blocks = [...new Set(fields.filter((f) => /^work experience \d+/i.test(f.section || "")).map((f) => f.section))];
    const ids = fields.filter((f) => blocks.includes(f.section) && (f.type === "date" || /company|employer/i.test(f.label))).map((f) => f.id);
    const vals = ids.length ? await gen("fieldValues", ids).catch(() => ({})) : {};
    const norm = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const mmYY = (d) => (d?.year ? `${Number(d.month || 1)}/${d.year}` : "");
    const asNum = (t) => { const m = String(t || "").match(/(\d{1,2})\/(\d{4})/); return m ? `${Number(m[1])}/${m[2]}` : ""; };
    let fixed = 0;
    for (const b of blocks) {
      const mine = fields.filter((f) => f.section === b);
      const co = mine.find((f) => /company|employer/i.test(f.label));
      const role = roles.find((r) => co && norm(r.company) && norm(vals[co.id]) === norm(r.company));
      if (!role) continue;
      for (const f of mine.filter((x) => x.type === "date")) {
        const isTo = /^to\b|end date/i.test(f.label);
        const want = isTo ? (role.current ? "" : mmYY(role.to)) : mmYY(role.from);
        const have = asNum(vals[f.id]);
        if (!want || !have || have === want) continue;
        const [m, y] = want.split("/");
        await gen("apply", f.id, { kind: "date", value: `${MONTH(Number(m))}/${y}`, path: f.id, label: f.label }).catch(() => {});
        fixed++;
        log(`workday: ${b} ${f.label} was ${vals[f.id]}, typed ${want}`);
      }
    }
    return fixed;
  }

  async function workdayExperience(pkg) {
    const hist = pkg.history || {};
    const plan = [
      { name: "Work Experience", items: (hist.roles || []).slice(0, 5), fillFor: roleFill },
      { name: "Education", items: (hist.education || []).slice(0, 3), fillFor: eduFill },
      // Only an entry the company put there already (HP: "Overall*" proficiency
      // required and left empty, 2026-11-10): English, at the top level.
      { name: "Languages?", items: ["English"], fillFor: langFill, onlyExisting: true },
      { name: "Websites", items: (hist.links || []).slice(0, 3), fillFor: (field, url) => (/url|website|link/i.test(field.label) ? { path: field.id, label: field.label, kind: "text", value: url, source: "profile" } : null) },
    ];
    for (const sec of plan) {
      if (!sec.items.length) continue;
      let fields = await gen("scan", { readOptions: false });
      const blocks = () => [...new Set(fields.filter((f) => new RegExp(`^${sec.name}\\b`, "i").test(f.section)).map((f) => f.section))];
      // Workday parsed the resume already: leave its entries to the person.
      if (!sec.onlyExisting && blocks().length && fields.some((f) => new RegExp(`^${sec.name}\\b`, "i").test(f.section) && f.filled && f.type !== "yesno")) { log(`${sec.name}: already has entries, leaving them`); continue; }
      for (let i = 0; i < sec.items.length; i++) {
        if (blocks().length <= i) {
          if (sec.onlyExisting) break;
          const added = await gen("workdayAdd", sec.name).catch((e) => ({ ok: false, error: e.message }));
          if (!added?.ok) { warn(`${sec.name}: could not add entry ${i + 1}`, added?.error); break; }
          // Workday redraws the section after Add: type once the new entry is there and has settled. It waited a
          // flat 1.5 s (11 s of a form with seven or eight entries); now until the entry shows, then a moment
          // more, and 1.5 s at most as before.
          const wantBlocks = blocks().length + 1;
          for (const t0 = Date.now(); Date.now() - t0 < 1500;) {
            await sleep(150);
            fields = await gen("scan", { readOptions: false }).catch(() => fields);
            if (blocks().length >= wantBlocks) { await sleep(300); break; }
          }
        }
        fields = await gen("scan", { readOptions: true });
        const name = blocks()[i];
        if (!name) break;
        // An unchecked optional box reads as answered; "I currently work here" still needs its answer.
        const mine = fields.filter((f) => f.section === name && (!f.filled || f.type === "yesno"));
        const order = new Map(fields.map((d, k) => [d.id, k]));
        const fills = mine.map((f) => sec.fillFor(f, sec.items[i])).filter(Boolean);
        banner(`JobWatch is adding ${name} from your resume.`);
        currentWork = `adding ${name}`;
        const failures = await fillFields(fills, pkg, order);
        for (const f of failures) attention.set(`${name}: ${f.label}`, { path: f.path, note: f.error || "could not fill" });
        // School picked as "Other": the name goes in the box that opens for it
        // ("School Name", "Other School", "Please specify").
        if (sec.name === "Education" && sec.items[i]?.school) {
          await sleep(800);
          const now = (await gen("scan", { readOptions: false }).catch(() => [])).filter((f) => f.section === name);
          const box = now.find((f) => !f.filled && ["text", "textarea"].includes(f.type) && /(other|name of|specify).{0,30}(school|university|institution|college)|(school|university|institution|college).{0,20}(name|other|specify)|please specify/i.test(f.label));
          if (box) {
            await fillFields([{ path: box.id, label: box.label, kind: "text", value: sec.items[i].school, source: "resume" }], pkg, new Map([[box.id, 0]]));
          }
        }
      }
    }
    await fixWorkTo((hist.roles || []).slice(0, 5));
    await fixWorkDates((hist.roles || []).slice(0, 8));
  }

  // ── The check before Next / Save and Continue / Submit ─────────────────────
  // One pass down this page or step in page order (content/highlight.js
  // __jwVerify, 2026-12-05), ending on the step's own button. It replaces four
  // "verify" passes that each rescanned and jumped to every problem field, and
  // an AI rescue that then jumped to each stuck one. Every field is read back
  // without focus (lib/generic-dom.js fieldState); required and empty, flagged
  // by the page, or not what this step's fill put in: filled again in place
  // (applyWithRetry); a required one still empty or flagged, or a question
  // parked for the person: the AI right there (8 at most, as before). Workday
  // is one page per step: this runs on each step before its button is pressed.
  const STEP_BUTTON = "[data-automation-id=bottom-navigation-next-button], [data-automation-id=pageFooterNextButton], [data-automation-id=wd-CommandButton_next]";
  function stepButton() {
    const shown = (el) => !!el && el.getClientRects().length > 0;
    const wd = [...document.querySelectorAll(STEP_BUTTON)].find(shown);
    if (wd) return wd;
    const all = [...document.querySelectorAll("button, input[type=submit], [role=button]")].filter(shown);
    const text = (el) => String(el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    return all.find((el) => /^(save and continue|next|continue|submit|submit application|apply|send application)$/i.test(text(el)))
      || all.find((el) => (el.getAttribute("type") || "").toLowerCase() === "submit" && !!el.closest("form")) || null;
  }
  const rescueName = (label) => String(label).replace(/^(work experience|education|websites?|languages?|certifications?)\s*\d*:\s*/i, "");
  const INTERNAL_ID = /^[a-z0-9-]+:[a-z]+#\d+$/i;
  /** One question to the AI rescue, with the bookkeeping both callers share.
   *  Not asked twice: the rescue finds a field by its question text, and a
   *  field it could not finish keeps its "AI: ..." note. */
  async function rescueOne(label, { error = "", asked = null, path = "" } = {}) {
    if (!window.__jwRescue) return { ok: false, skipped: true };
    const question = rescueName(label);
    const v = attention.get(label);
    if (INTERNAL_ID.test(question)) { attention.delete(label); return { ok: false, skipped: true }; } // an id: the same field is listed by its label too
    if (asked?.has(question) || /\bAI: /.test(v?.note || "")) return { ok: false, skipped: true };
    // References, an ID number, a transcript, a status the Profile lacks: the server said only the person can answer.
    if (/^only you can answer/i.test(v?.note || "")) return { ok: false, skipped: true };
    asked?.add(question);
    const r = await window.__jwRescue(question, { jobTitle: header.jobTitle || "", companyName: header.companyName || "", ...(error ? { error, force: true } : {}) });
    log("rescue:", question, r);
    if (r?.ok) { attention.delete(label); answersLog[`rescue:${question}`] = { label: question, answer: r.answer || "(AI rescue)", type: "ai-rescue", source: "ai", step: lastStep }; }
    else if (r?.why === "optional (no *)") attention.delete(label);
    else if (r?.why) { const cur = v || { path, note: error ? `The form says: ${error}` : "needs you" }; attention.set(label, { ...cur, note: `${cur.note}. AI: ${r.why}` }); }
    return r || { ok: false };
  }

  let walkedKey = ""; // the page/step last walked (tick)
  /** Returns how many questions went to the AI (rescueStuck gets what is left of the eight).
   *  walk: false on a later look at a step the person is working on (nothing
   *  filled since the last walk): the page is not moved and nothing they
   *  typed is touched; only the list of what still needs them is kept current. */
  async function verify(allFills, { walk = true } = {}) {
    const byPath = new Map(allFills.map((f) => [f.path, f]));
    const scanNow = () => gen("scan", { readOptions: false }).catch(() => []);
    const errorsNow = () => gen("errors").catch(() => []);
    await sleep(500);
    let after = await scanNow();
    let errs = await errorsNow();
    const V = window.__jwVerify;
    const asked = new Set();
    let aiCalls = 0;
    const parkedLabel = (d) => (attention.has(d.label) ? d.label : ([...attention.entries()].find(([, v]) => v.path && v.path === d.id) || [])[0] || "");
    const items = V && walk ? after.map((d) => {
      if (d.type === "password") return null; // the account forms are not this check's
      const block = elOf(d.id);
      if (!block) return null;
      const f = byPath.get(d.id);
      const label = d.label || d.id;
      const done1 = fillResults[d.id];
      // The answer this step's fill put in, in the page's own words (the option
      // it picked, a masked number as the box shows it). Compared only where a
      // second fill is harmless: plain boxes and pick lists. Uploads, dates,
      // search pickers, lone checkboxes and Workday's My Experience rows (their
      // own fixes: fixWorkTo, fixWorkDates) are checked for a value and for the
      // page's errors, as before.
      const comparable = f && done1?.ok && answersLog[d.id]?.step === lastStep
        && !["file", "date", "multi", "location"].includes(f.kind) && ["text", "textarea", "email", "tel", "url", "number", "select", "radio", "checkbox"].includes(d.type)
        && d.widget !== "typeahead" && !EXPERIENCE_SECTION.test(d.section || "");
      const want = comparable ? (done1.picked || (f.values?.length ? f.values : f.value)) : null;
      return {
        f, label, block, want,
        kind: d.type === "tel" ? "tel" : ["select", "radio", "checkbox"].includes(d.type) ? "choice" : "text",
        required: !!d.required,
        person: !f && !d.filled && !!parkedLabel(d),
        read: async () => {
          currentWork = `checking ${label}`;
          let st = await gen("fieldState", d.id).catch(() => null);
          // Redrawn since the scan: the page is read again and the field found by its id.
          if (!st) { const now = (await scanNow()).find((x) => x.id === d.id); st = { filled: !!now?.filled, text: now?.current || "" }; }
          // A lone optional checkbox left unticked is an answer.
          if (d.type === "yesno") return { filled: !!st.filled || !d.required, text: st.text || "no" };
          return { filled: !!st.filled, text: String(st.text || "") };
        },
        error: async () => { errs = await errorsNow(); return errs.find((e) => e.path === d.id)?.text || ""; },
        // A resume once uploaded is never sent again (copies piled up on Workday).
        fill: f && !(d.type === "file" && answersLog[d.id]) ? async () => {
          // What the list itself refused is not asked again by the check: it goes to the rescue step.
          const was = fillResults[f.path];
          if (was && !was.ok && /no fitting board in the category/.test(was.error || "")) return { ok: false, error: was.error, picked: was.picked, seen: was.seen };
          currentWork = `fixing ${label} (${f.kind}, check)`;
          const r = await applyWithRetry(f, pkgCache);
          fillResults[f.path] = { label: f.label, kind: f.kind, source: f.source || "", value: f.values || f.value, ok: !!r.ok, error: r.error || "", picked: r.picked || r.actual || "", seen: r.ok ? undefined : r.seen, pass: "check" };
          if (r.ok) { answersLog[f.path] = { label: f.label, answer: String(answerOf(f, r, pkgCache) ?? ""), type: f.kind, source: f.source || "", step: lastStep }; attention.delete(f.label); }
          return r;
        } : null,
        rescue: async (error) => {
          const r = await rescueOne(parkedLabel(d) || label, { error, asked, path: d.id });
          if (!r.skipped) aiCalls++;
          return r;
        },
      };
    }).filter(Boolean) : [];
    const btnText = String(stepButton()?.innerText || stepButton()?.value || "").replace(/\s+/g, " ").trim();
    // In the runner's own tab nobody watches the check: without its animation (content/highlight.js runCheck).
    const checked = V && walk ? await V.run({ items, say: (t) => banner(`JobWatch: ${t}`), submit: stepButton, submitLabel: /submit|apply|send/i.test(btnText) ? "Ready to submit" : "Ready to continue", maxRescues: 8, quiet: !!AUTO }) : [];
    if (walk) log("check before the step's button:", checked.map((c) => `${c.state}: ${c.item.label}${c.note ? ` (${c.note})` : ""}`));
    currentWork = "";
    after = await scanNow().then((x) => (x.length ? x : after));
    errs = await errorsNow();
    for (const d of after) {
      if (d.type === "password" || answersLog[d.id]) continue;
      const st = await gen("fieldState", d.id).catch(() => null);
      const text = String(st?.text ?? d.current ?? "").replace(/\s+/g, " ").trim();
      const has = (st ? !!st.filled : !!d.filled) && !!text && !(d.type === "yesno" && text === "no");
      pageLog[d.id] = { label: d.label || d.id, answer: has ? text.slice(0, 2000) : "", type: d.type, source: has ? "prefilled" : "empty", step: lastStep };
    }
    for (const d of after.filter((x) => x.required && !x.filled)) {
      if (!attention.has(d.label)) attention.set(d.label, { path: d.id, note: "still empty after the check" });
    }
    for (const e of errs) {
      if (!e.path) continue;
      const d = after.find((x) => x.id === e.path);
      const label = d?.label || e.label || e.path;
      const prev = attention.get(label);
      if (prev && String(prev.note || "").includes(`The form says: ${e.text}`)) continue; // said already
      attention.set(label, { path: e.path, note: prev ? `${prev.note}. The form says: ${e.text}` : `The form says: ${e.text}` });
    }
    // Answered since: no longer needs the person.
    for (const d of after) if (d.filled && attention.has(d.label) && !errs.some((e) => e.path === d.id)) attention.delete(d.label);
    return aiCalls;
  }

  /** AI rescue for what still needs the person and was not asked during the
   *  check (a question with no field on this page, or past the check's limit):
   *  Claude reads each field's HTML and says what to click, type or pick
   *  (optional fields, no "*", are skipped). */
  async function rescueStuck(max = 8) {
    if (!window.__jwRescue) return;
    const asked = new Set();
    let n = 0;
    for (const [label] of [...attention.entries()].slice(0, 8)) {
      if (n >= max) break;
      const question = rescueName(label);
      if (!INTERNAL_ID.test(question) && !asked.has(question) && !/\bAI: /.test(attention.get(label)?.note || "")) banner(`JobWatch is asking AI how to finish: ${question}`);
      const r = await rescueOne(label, { asked });
      if (!r.skipped) n++;
    }
  }

  function report(stepLabel) {
    const filled = Object.keys(answersLog).length;
    const next = isWorkday ? "click Save and Continue" : "go on to the next step or submit";
    if (attention.size) {
      banner(`JobWatch filled ${filled}${stepLabel ? ` (${stepLabel})` : ""}. These still need you, then ${next} yourself:`, { items: [...attention.keys()] });
      warn("Needs you:", [...attention.entries()]);
    } else {
      banner(`JobWatch filled ${filled} field${filled === 1 ? "" : "s"}${stepLabel ? ` (${stepLabel})` : ""}. Review, then ${next} yourself.`);
    }
    ledger("filled", {
      jobTitle: header.jobTitle, companyName: header.companyName, answersLog: fullLog(),
      needsAttention: [...attention.entries()].map(([label, v]) => ({ label, path: v.path, note: v.note })),
      filledCount: filled, flow: "engine", schemaSource: `${source}-dom`, reasons: pkgCache?.reasons || [],
    }).then((r) => { if (!r?.ok) warn("ledger(filled) failed:", r?.error); });
  }

  // ── Workday auto-apply: account and steps ─────────────────────────────────
  let AUTO = null; // the runner's job when this tab is one of its own
  function autoReport(status, note) {
    if (!AUTO) return;
    trace("result", { status, note: String(note || "").slice(0, 500), step: lastStep });
    AUTO = null; // the tab is the person's from here on
    sendMsg({ type: "AUTO_RESULT", status, note: String(note || "").slice(0, 300) });
  }
  // Google refusing the saved Gmail sign-in (background.js GMAIL_LAPSED, kept in step): said as what the person
  // must do. The runner makes the job wait for Gmail instead of using up a try (background.js GMAIL_WAIT_NOTE).
  const GMAIL_LAPSED = /interaction[ _]required|login_required|consent_required|account_selection_required|invalid_grant|access_denied|Gmail is not connected/i;
  const gmailStop = (what, note, err) => (GMAIL_LAPSED.test(String(err || ""))
    ? ["error", `Gmail needs reconnecting in the JobWatch popup: ${what} could not be read (${String(err).slice(0, 80)})`]
    : ["needs_attention", note]);
  // What the account steps did so far, kept across page loads in this tab.
  const AUTH_KEY = "jwWdAuth";
  const authMem = () => { try { return JSON.parse(sessionStorage.getItem(AUTH_KEY) || "{}"); } catch { return {}; } };
  const authSave = (o) => { try { sessionStorage.setItem(AUTH_KEY, JSON.stringify(o)); } catch { /* private mode */ } };
  const EXISTS = /already (exists|in use|registered|associated)|account (with|for) this email|email address is already/i;
  const WRONG = /(wrong|incorrect|invalid|not valid).{0,40}(password|email|sign in|credentials)|password.{0,20}(incorrect|wrong|invalid)|could not sign you in/i;
  const LOCKED = /lock(ed)?\b|too many (attempts|tries)/i;
  const VERIFY = /verif|activat|confirm your (email|account)/i;

  /** Sign in, or make the account, with the popup's Workday password. */
  async function autoAuth() {
    const creds = await sendMsg({ type: "WORKDAY_CREDS" });
    if (!creds?.ok) return autoReport("needs_attention", `Workday sign-in: ${creds?.error || "no password"}`);
    const mem = authMem();
    mem.tries = (mem.tries || 0) + 1;
    if (mem.tries > 8) { authSave(mem); return autoReport("needs_attention", "Workday sign-in did not go through after eight tries"); }
    if (mem.mode === "reset") return setNewPassword(mem, creds); // the page from the reset email
    const st = await gen("workdayAuthState").catch(() => ({ mode: null, errors: [], message: "" }));
    const said = `${st.errors.join(" ")} ${st.message}`.trim();
    // No account form after a reset, a verification or a new account: Workday
    // often signs in by itself and lands on the posting or the account home
    // (Allstate, Salesforce, 2026-11-10), where looking for the Sign In form
    // gave up. Open the application instead (twice at most).
    if (!st.mode && (mem.resetAt || mem.verified || mem.triedCreate)) {
      if (await gen("workdayInApp").catch(() => false)) {
        sendMsg({ type: "WORKDAY_ACCOUNT" });
        trace("auth", { phase: "signed in", did: "landed", tries: mem.tries, viaReset: !!mem.resetAt, viaCreate: !!mem.triedCreate, verified: !!mem.verified });
        authSave({ done: true });
        return;
      }
      mem.landings = (mem.landings || 0) + 1;
      authSave(mem);
      const target = AUTO?.applyUrl || "";
      if (mem.landings <= 2 && target && location.href.split("?")[0] !== target.split("?")[0]) {
        trace("auth", { phase: "no account form; opening the application", landings: mem.landings, from: location.href.slice(0, 200) });
        banner("Auto-apply: opening the application…");
        location.href = target;
        return;
      }
    }
    // The flow (2026-11-10): Sign In first with the saved email and password.
    // Refused ("You may have entered the wrong email address or password or
    // your account might be locked"): a company with no account yet gets one
    // (Create Account); an account that exists is reset to the saved password
    // (Forgot your password? -> the email's link -> Reset Password), then Sign In.
    // A company with no account saved yet starts at Create Account (2026-11-12:
    // Sign In first was refused 87 of 90 times there, and those failed sign-ins,
    // often then a reset, came just before Workday's "currently unavailable"
    // page, its answer to what looks like password guessing). "Already exists"
    // still leads to the reset.
    let mode = mem.mode || (creds.hasAccount ? "signin" : "create");
    // The company's own password rules ("Password must include: A minimum of 12
    // characters", Citi): only a new saved password helps.
    // Only the refusal ("Error: Password must include: A minimum of 12 characters"),
    // never the requirements list every Create Account page shows (Cadence).
    const rule = said.match(/password must (include|contain|be|have)\b[^.]*/i);
    if (rule) {
      authSave(mem);
      return autoReport("needs_attention", `${header.companyName || "This company"} refuses the saved Workday password: ${said.replace(/\s+/g, " ").slice(0, 160)}. Save a longer one in the JobWatch popup.`);
    }
    if (mem.mode === "signin" && (WRONG.test(said) || LOCKED.test(said))) {
      if (mem.resetAt) { authSave(mem); return autoReport("needs_attention", `Workday at ${header.companyName || "this company"} still refuses the saved password after a reset: ${said.slice(0, 140)}`); }
      if (creds.hasAccount || mem.triedCreate) return resetPassword(mem, creds);
      mode = "create";
    }
    else if (mem.mode === "create" && EXISTS.test(said)) { sendMsg({ type: "WORKDAY_ACCOUNT" }); return resetPassword(mem, creds); }
    // After a reset (the email link proved the address), page text that mentions
    // verification is not a request: sign in first, and wait for a verification
    // email only when Workday refuses with one (Zebra, Labcorp waited three
    // minutes for an email never sent, 2026-11-10).
    else if (mem.mode && VERIFY.test(mem.resetAt && st.mode ? st.errors.join(" ") : said)) return verifyEmail(mem);
    // Made the account; Workday moved on to Sign In, or to its "Sign in with email" chooser (Workday, Jabil).
    else if (mem.mode === "create" && (st.mode === "signin" || st.mode === "chooser") && !st.errors.length) mode = "signin";
    if (mode === "create") mem.triedCreate = true;
    trace("auth", { phase: "decide", screen: st.mode, errors: st.errors, message: st.message, decided: mode, tries: mem.tries, hasAccount: !!creds.hasAccount, resetAt: mem.resetAt || 0 });
    mem.mode = mode; mem.at = mem.at || Date.now();
    authSave(mem);
    banner(mode === "create" ? "Auto-apply: creating your Workday account for this company." : "Auto-apply: signing in to Workday.");
    const r = await gen("workdayAuth", { email: creds.email, password: creds.password, mode }).catch((e) => ({ ok: false, error: e.message }));
    // No Create Account form on this site: Sign In next time, as before.
    if (!r?.ok && mode === "create" && !mem.resetAt) authSave({ ...mem, mode: "signin" });
    if (!r?.ok) { trace("auth", { phase: "action failed", did: mode, error: r?.error }); warn("workday auth:", r?.error); if (mem.tries >= 3) autoReport("needs_attention", `Workday sign-in: ${r?.error}`); return; }
    for (let i = 0; i < 15; i++) {
      await sleep(1000);
      // In: the application's own steps are on screen (Morgan Stanley read as
      // signed in between two forms, then refused the password, 2026-11-10).
      if (await gen("workdayInApp").catch(() => false)) {
        sendMsg({ type: "WORKDAY_ACCOUNT" });
        trace("auth", { phase: "signed in", did: mode, tries: mem.tries, viaReset: !!mem.resetAt, viaCreate: !!mem.triedCreate, verified: !!mem.verified });
        authSave({ done: true });
        log("workday: signed in");
        return;
      }
    }
    const after = await gen("workdayAuthState").catch(() => ({ errors: [], message: "" }));
    trace("auth", { phase: "after action", did: mode, screen: after.mode, errors: after.errors, message: after.message });
    if (mode === "create" && VERIFY.test(`${after.errors.join(" ")} ${after.message}`)) return verifyEmail(mem);
    // Anything else the page said is read on the next tick.
  }

  /** "Forgot your password?", then the reset email's link opens in this tab. */
  async function resetPassword(mem, creds) {
    mem.resetAt = Date.now();
    authSave(mem);
    banner("Auto-apply: this Workday account has another password. Resetting it to your saved one…");
    const r = await gen("workdayForgot", creds.email).catch((e) => ({ ok: false, error: e.message }));
    trace("auth", { phase: "reset requested", ok: !!r?.ok, error: r?.error || "" });
    if (!r?.ok) return autoReport("needs_attention", `Workday password reset: ${r?.error || "could not start"}`);
    for (let i = 0; i < 18; i++) { // three minutes
      await sleep(10000);
      const m = await sendMsg({ type: "WORKDAY_VERIFY_LINK", kind: "reset", since: mem.resetAt });
      if (!m?.ok) return autoReport(...gmailStop("Workday's password reset email", `Workday reset email: ${m?.error || "Gmail unavailable"}`, m?.error));
      if (m.link) {
        trace("auth", { phase: "reset email found", afterSeconds: Math.round((Date.now() - mem.resetAt) / 1000) });
        authSave({ ...mem, mode: "reset" });
        location.href = m.link;
        return;
      }
    }
    autoReport("needs_attention", "Workday's password reset email did not arrive within three minutes");
  }
  /** On the reset email's page: the saved password, then back to the application. */
  async function setNewPassword(mem, creds) {
    banner("Auto-apply: setting your Workday password…");
    const r = await gen("workdaySetPassword", { email: creds.email, password: creds.password }).catch((e) => ({ ok: false, error: e.message }));
    trace("auth", { phase: "new password set", ok: !!r?.ok, error: r?.error || "" });
    if (!r?.ok) return autoReport("needs_attention", `Workday password reset: ${r?.error}`);
    await sleep(5000);
    const after = await gen("workdayAuthState").catch(() => ({ errors: [] }));
    if (after.errors.length && await gen("hasPassword").catch(() => false) && after.mode !== "signin") {
      return autoReport("needs_attention", `Workday did not take the new password: ${after.errors.join(" ").slice(0, 160)}`);
    }
    sendMsg({ type: "WORKDAY_ACCOUNT" });
    authSave({ ...mem, mode: "signin", tries: 0 });
    banner("Auto-apply: password set. Signing in…");
    // Workday redirects by itself after a reset (signed in, to the posting or
    // the account home). Jumping to Sign In during that redirect showed
    // "Workday is currently unavailable" (HPE, Johnson Controls, Fox, Target,
    // 2026-11-10). Let it land; the next page signs in or opens the application.
    const from = location.href;
    for (let i = 0; i < 12 && location.href === from; i++) await sleep(1000);
    if (location.href !== from) return;
    location.href = AUTO?.applyUrl || loginUrl();
  }

  /** Workday emailed a verification link: open it from Gmail, then sign in. */
  async function verifyEmail(mem) {
    sendMsg({ type: "WORKDAY_ACCOUNT" });
    // An account made earlier and never verified: ask for a new email, so the
    // link looked for is one sent from now on.
    if (await gen("workdayResendVerify").catch(() => false)) { mem.at = Date.now(); authSave(mem); await sleep(2000); }
    banner("Auto-apply: Workday sent a verification email. Opening its link from Gmail…");
    for (let i = 0; i < 18; i++) { // three minutes
      const r = await sendMsg({ type: "WORKDAY_VERIFY_LINK", since: mem.at || Date.now() - 600000, open: true });
      if (!r?.ok) return autoReport(...gmailStop("Workday's verification email", `Workday verification email: ${r?.error || "Gmail unavailable"}`, r?.error));
      if (r.link) {
        trace("auth", { phase: "verification email found", afterSeconds: Math.round((Date.now() - (mem.at || Date.now())) / 1000) });
        authSave({ ...mem, mode: "signin", verified: true });
        banner("Auto-apply: account verified. Signing in…");
        await sleep(1500);
        location.href = loginUrl();
        return;
      }
      await sleep(10000);
    }
    // No new email: some companies send it once per account, on the first try. Their earlier link, once.
    const old = await sendMsg({ type: "WORKDAY_VERIFY_LINK", anyAge: true, open: true }).catch(() => null);
    if (old?.link) {
      trace("auth", { phase: "earlier verification email used" });
      authSave({ ...mem, mode: "signin", verified: true });
      banner("Auto-apply: opened Workday's earlier verification email. Signing in…");
      await sleep(1500);
      location.href = loginUrl();
      return;
    }
    autoReport("needs_attention", "Workday's verification email did not arrive within three minutes");
  }

  /** Workday's Sign In page that returns to this application (background.js workdayLoginUrl). */
  function loginUrl() {
    const apply = AUTO?.applyUrl || location.href;
    try {
      const u = new URL(apply);
      const parts = u.pathname.split("/").filter(Boolean);
      const at = parts.findIndex((x) => x === "job" || x === "details");
      return at < 1 ? apply : `${u.origin}/${parts.slice(0, at).join("/")}/login?redirect=${encodeURIComponent(u.pathname)}`;
    } catch { return apply; }
  }

  // Fields Workday refused although they had a value (a phone saved earlier as
  // "+1 (510) 935-6846", Analog Devices 2026-11-10): computed and filled again.
  const refill = new Set();

  /** The step is filled: Save and Continue, or stop on Review. */
  const stepPresses = new Map();
  /** The questions and answers on Workday's Review page, as text pairs: each
   *  label line, then its answer (the page lists them that way). Only the
   *  question steps; My Information and My Experience come from the Profile and
   *  resume and were checked as they were filled. */
  function reviewItems(text) {
    const lines = String(text).split("\n").map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
    const HEAD = /^(application questions( \d+ of \d+)?|voluntary disclosures|self identify|disability|review|my information|my experience|terms and conditions|personal information|e\.?e\.?o\.?.{0,30})$/i;
    // The voluntary sections (gender, race, disability, veteran) are never
    // judged, and their sub-headings ("Personal Information") shifted every
    // question/answer pair after them (Target, 2026-11-13): stop there.
    const END = /^(voluntary disclosures|self identify|self-identification|disability|veteran status|terms and conditions|back|submit)$/i;
    const start = lines.findIndex((l, i) => i > 0 && /^application questions/i.test(l) && !/^(completed|current) step/i.test(lines[i - 1] || ""));
    if (start < 0) return [];
    let end = lines.findIndex((l, i) => i > start && END.test(l));
    if (end < 0) end = lines.length;
    const body = lines.slice(start, end).filter((l) => !HEAD.test(l) && !/^(completed|current) step/i.test(l));
    // A required question ends with "*"; its answer is the line(s) after it.
    // A question may run over several lines before its "*" (Nike's "close
    // personal relationship" question lists i., ii., iii.; read one line at a
    // time, "i. Immediate family…" was judged with "ii. Person in a romantic
    // relationship" as its answer and Submit was held, 2026-11-19).
    const asks = (t) => /[?:]\s*$/.test(t);
    const listItem = (t) => /^\(?([0-9]{1,2}|[ivx]{1,4}|[a-h])[.)]\s/i.test(t);
    const qWord = /^(if|please|do|did|are|have|has|will|would|what|which|how|when|why|where|under|in the past)\b/i;
    const items = [];
    let pending = [];
    // Lines before a "*" that hold an optional question and its answer ("Please
    // explain …?" then "No Response"): their own item, not part of the next question.
    const flushOptional = () => {
      const keep = [];
      for (let k = 0; k < pending.length; k++) {
        const q = pending[k], a = pending[k + 1];
        if (a != null && /^no response$/i.test(a) && !/^no response$/i.test(q)) { items.push({ question: q, answer: "", required: false }); k++; keep.length = 0; continue; }
        if (a != null && asks(q) && !asks(a) && a.length <= 40 && !listItem(a) && !qWord.test(a)) { items.push({ question: q, answer: a, required: false }); k++; keep.length = 0; continue; }
        keep.push(q);
      }
      pending = keep;
    };
    for (let i = 0; i < body.length; i++) {
      const line = body[i];
      if (!/\*$/.test(line)) { pending.push(line); continue; }
      flushOptional();
      const question = [...pending, line.replace(/\*$/, "")].join(" ").replace(/\s+/g, " ").trim();
      pending = [];
      // The answer: the next line, plus short lines after it that are choices
      // of a select-all ("Evenings", "Weekends", Target).
      const parts = [];
      while (i + 1 < body.length) {
        const t = body[i + 1];
        if (/\*$/.test(t)) break;
        if (parts.length && (asks(t) || t.length > 40 || qWord.test(t) || listItem(t))) break;
        parts.push(t); i++;
        if (asks(t)) break;
      }
      items.push({ question, answer: parts.join(", "), required: true });
    }
    flushOptional();
    return items.slice(0, 120);
  }


  /** Review with Submit allowed for this job: one AI look at every answer,
   *  then Submit, then Workday's confirmation. Anything off stops at Review
   *  for the person, with the reason. */
  /** The Workday company of a URL: acme.wd5.myworkdayjobs.com, or wdN.myworkdaysite.com/recruiting/acme. */
  function wdSite(url) {
    try {
      const u = new URL(url);
      const m = u.hostname.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/i);
      if (m) return m[1].toLowerCase();
      const p = u.pathname.split("/").filter(Boolean).filter((x, i) => !(i === 0 && /^[a-z]{2}-[A-Z]{2}$/.test(x)));
      return /myworkdaysite\.com$/i.test(u.hostname) && p[0] === "recruiting" ? String(p[1] || "").toLowerCase() : "";
    } catch { return ""; }
  }
  /** This page is the job JobWatch was given: the same Workday company and
   *  the same requisition (the "_JR-0107838" end of the posting). */
  function onOwnJob() {
    try {
      const want = new URL(AUTO?.applyUrl || ""), here = new URL(location.href);
      if (want.hostname !== here.hostname) return false;
      const req = (want.pathname.match(/_([A-Za-z0-9-]+)(?:\/apply|\/?$)/) || [])[1];
      return !!req && here.pathname.includes(`_${req}`);
    } catch { return false; }
  }

  async function workdaySubmitFlow(reviewText) {
    // Never Submit a page that is not this job (the Workday job's tab once
    // landed on NVIDIA's application and submitted it, 2026-11-10).
    if (!onOwnJob()) {
      trace("submit", { refused: "not this job", page: location.href, want: AUTO?.applyUrl || "" });
      return autoReport("needs_attention", `not submitted: this tab is on another posting (${location.href.slice(0, 120)}), not the job it was given`);
    }
    // A date Workday saved wrong (Oracle's start as 05/1900 though 05/2022 was
    // typed, State Street, submitted that way, 2026-11-13): never Submit it.
    // The retry's My Experience step types it again (fixWorkDates).
    const badDate = String(reviewText).match(/\b(0?[1-9]|1[0-2])\/(1[0-8]\d\d|19[0-4]\d)\b/);
    if (badDate) {
      trace("submit", { refused: "bad date", date: badDate[0] });
      banner(`Auto-apply did not submit: Workday saved a date as ${badDate[0]}. It will fix the date and try again.`);
      return autoReport("needs_attention", `not submitted: Workday saved a date as ${badDate[0]}; the next try types it again`);
    }
    // What JobWatch filled on every step of this application (exact labels and
    // answers); the Review page's text only when that record is gone (a reload).
    const filled = Object.values(answersLog).filter((x) => x && x.label && x.type !== "file").map((x) => ({ question: String(x.label), answer: String(x.answer ?? ""), required: false }));
    const items = filled.length >= 3 ? filled.slice(0, 120) : reviewItems(reviewText);
    // Each step's answers were checked (and fixed) on their own page (stepCheck); Review judges only what no step
    // check covered (a step whose check failed, or a reload that lost the record). Nothing left: straight to Submit.
    const normL = (t) => String(t || "").replace(/\s+/g, " ").trim();
    const unchecked = new Set(items.map((x) => normL(x.question)).filter((q) => !checkedLabels.has(q)));
    let chk = { ok: true, issues: [] };
    if (unchecked.size) {
      banner("Auto-apply: checking the answers no page check covered before Submit…");
      chk = await sendMsg({ type: "REVIEW_FORM", items, jobTitle: header.jobTitle || "", companyName: header.companyName || "" });
      if (chk?.ok) chk = { ...chk, issues: (chk.issues || []).filter((i) => unchecked.has(normL(i.question))) };
    }
    trace("precheck", { items: items.length, unchecked: unchecked.size, ok: !!chk?.ok, error: chk?.error || "", issues: chk?.issues || [] });
    // Not submitted: tried again later (30 min, then 2 h) in a fresh tab, so
    // the tab does not stay open and Workday keeps going (15 tabs were left
    // open on Review, 2026-11-19).
    if (!chk?.ok) return autoReport("needs_attention", `filled to Review; not submitted: the answer check failed (${String(chk?.error || "no reply").slice(0, 120)})`);
    // Only a clearly wrong answer holds Submit; a "check" (a start date of
    // "1 Week", a past job's "Remote") is noted, not a reason to stop.
    const wrong = (chk.issues || []).filter((i) => i.severity !== "check");
    if (wrong.length) {
      const say = wrong.slice(0, 3).map((i) => `${String(i.question).slice(0, 80)}: ${String(i.problem).slice(0, 120)}`).join("; ");
      banner(`Auto-apply did not submit: ${say}. It will try again later.`);
      return autoReport("needs_attention", `filled to Review; not submitted, wrong answer: ${say}`);
    }
    if (await gen("submitted").catch(() => false)) return autoReport("review", "filled to Review; not submitted: the page already reads as submitted, check it");
    await sendMsg({ type: "WORKDAY_FOCUS" });
    banner("Auto-apply: every answer checks out. Pressing Submit.");
    const r = await gen("workdaySubmit").catch((e) => ({ ok: false, error: e.message }));
    trace("submit", { pressed: !!r?.ok, error: r?.error || "" });
    if (!r?.ok) return autoReport("review", `filled to Review; not submitted: ${r?.error || "Submit could not be pressed"}`);
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      if (await gen("submitted").catch(() => false)) {
        const text = (document.body?.innerText || "").slice(0, 3000);
        trace("result", { status: "submitted", note: "", confirmation: text.slice(0, 1500) });
        await ledger("submitted", { jobTitle: header.jobTitle, companyName: header.companyName, answersLog: fullLog() });
        submittedSeen = true;
        banner("JobWatch: submitted. Workday confirmed the application.");
        return autoReport("submitted", "");
      }
      // Still on Review with an error (a required answer Workday checks only now).
      if (i > 5 && await gen("onReviewStep").catch(() => false)) {
        const errs = await gen("errors").catch(() => []);
        const said = (await gen("workdayAuthState").catch(() => ({ errors: [] }))).errors;
        // Workday's "Errors Found … Answer all required questions" banner on
        // Review (Equinix waited out the 40 seconds, 2026-11-19).
        const page = (document.querySelector("[data-automation-id=applyFlowPage]") || document.body).innerText || "";
        const banner2 = page.match(/errors? found[\s\S]{0,40}?(answer all required questions[^\n]*|[^\n]*required[^\n]*)/i);
        if (banner2) said.push(banner2[1].trim());
        if (errs.length || said.length) {
          trace("submit", { refused: true, errors: errs, banner: said });
          return autoReport("needs_attention", `pressed Submit; Workday refused: ${[...said, ...errs.map((e) => e.text)].join(" ").slice(0, 200)}`);
        }
      }
    }
    trace("submit", { confirmed: false, url: location.href, text: (document.body?.innerText || "").slice(0, 2000) });
    return autoReport("needs_attention", "pressed Submit, but no confirmation showed within 40 seconds: check the application in Workday");
  }

  /** Workday: one AI look at this step's answers (with the steps before it
   *  for context) before Save and Continue, while they can still be changed.
   *  Each answer it calls wrong goes to the AI rescue with the problem as the
   *  field's error. Workday's Review page cannot be edited, so a wrong answer
   *  found only there stopped the application: 21 of 53 unsubmitted Workday
   *  applications, 2026-11-10 to 11-13 (HPE three times on the same answer). */
  const checkedSteps = new Set();
  /** Labels whose answers passed the check on their own step (normalised). */
  const checkedLabels = new Set();
  async function stepCheck(step) {
    if (!step || checkedSteps.has(step) || !window.__jwRescue) return;
    checkedSteps.add(step);
    if (/voluntary|self.?identif|disclosure|disabilit|veteran|review/i.test(step)) return;
    const norm = (t) => String(t || "").replace(/\s+/g, " ").trim();
    const all = Object.values(answersLog).filter((x) => x && x.label && x.type !== "file");
    const mine = all.filter((x) => x.step === step);
    if (!mine.length) return;
    const count = new Map();
    for (const x of mine) count.set(norm(x.label), (count.get(norm(x.label)) || 0) + 1);
    const items = all.slice(-120).map((x) => ({ question: norm(x.label), answer: String(x.answer ?? ""), required: false }));
    banner(`Auto-apply: checking the answers on ${step} before Save and Continue…`);
    const chk = await sendMsg({ type: "REVIEW_FORM", items, jobTitle: header.jobTitle || "", companyName: header.companyName || "" });
    // Only this step's questions can still be changed; a label the step holds
    // twice ("School or University" for each school) cannot be told apart by
    // the rescue, so it is left for the check at Review.
    const issues = (chk?.ok ? chk.issues || [] : []).filter((i) => count.get(norm(i.question)) === 1);
    const out = [];
    for (const i of issues.slice(0, 5)) {
      banner(`Auto-apply: fixing before Save and Continue: ${String(i.question).slice(0, 90)}`);
      const r = await window.__jwRescue(i.question, { jobTitle: header.jobTitle || "", companyName: header.companyName || "", force: true, error: `${i.problem}${i.fix ? ` The right answer: ${i.fix}` : ""}` });
      const entry = mine.find((x) => norm(x.label) === norm(i.question));
      if (r?.ok && entry) { entry.answer = String(r.answer || i.fix || entry.answer); entry.source = "ai-review"; }
      out.push({ question: i.question, problem: i.problem, fix: i.fix, fixed: !!r?.ok, answer: r?.answer || "", why: r?.why || "" });
    }
    trace("stepcheck", { step, items: items.length, ok: !!chk?.ok, error: chk?.error || "", issues: chk?.issues || [], fixes: out });
    // 2026-12-09 (the owner): each page is checked and fixed where it is filled; Review does not judge these answers
    // again. Checked: every answer of this step when the check ran. A clearly wrong answer it could not fix stops
    // here, on the page where it can still be changed, not at Review.
    if (chk?.ok) for (const x of mine) checkedLabels.add(norm(x.label));
    const stuck = out.filter((o) => !o.fixed && issues.find((i) => i.question === o.question)?.severity !== "check");
    if (stuck.length) {
      const say = stuck.slice(0, 3).map((o) => `${String(o.question).slice(0, 80)}: ${String(o.problem).slice(0, 120)}`).join("; ");
      banner(`Auto-apply stopped on ${step}: ${say}. It will try again later.`);
      return { stop: `${step}: wrong answer it could not fix: ${say}` };
    }
  }

  async function autoAdvance(step) {
    // Rippling is one page: filled and checked, it is sent (ripplingSubmit).
    if (isRippling) return await ripplingSubmit();
    // A page still loading has no step name: wait for it, never press Save and
    // Continue there (Micron used up its three presses on a blank page).
    if (!step && !(await gen("onReviewStep").catch(() => false))) return;
    if (await gen("onReviewStep").catch(() => false)) {
      // The whole Review page, to check every answer as Workday will send it.
      const reviewText = (document.querySelector("[data-automation-id=applyFlowPage]") || document.body).innerText.slice(0, 60000);
      trace("review", { text: reviewText });
      if (AUTO?.submit && !AUTO?.test) return await workdaySubmitFlow(reviewText);
      banner("Auto-apply filled every step. This is the Review page: check each answer, then press Submit yourself.");
      return autoReport("review", "filled to Review: check it and press Submit");
    }
    const checked = await stepCheck(step);
    if (!AUTO) return; // the person took over while it ran
    if (checked?.stop) return autoReport("needs_attention", checked.stop);
    const n = (stepPresses.get(step) || 0) + 1;
    stepPresses.set(step, n);
    if (n > 3) {
      const left = [...attention.keys()].slice(0, 5).join("; ");
      return autoReport("needs_attention", `stuck on ${step || "a step"}${left ? `: ${left}` : ": Save and Continue did not move on"}`);
    }
    banner(`Auto-apply: ${step || "this step"} is filled. Pressing Save and Continue.`);
    await sendMsg({ type: "WORKDAY_FOCUS" });
    // Workday greys Save and Continue out while it works (an upload, a check):
    // wait for it, up to half a minute (Autodesk, 2026-11-10).
    let r = await gen("workdayNext").catch((e) => ({ ok: false, error: e.message }));
    for (let i = 0; i < 15 && !r?.ok && /disabled/i.test(r?.error || ""); i++) {
      await sleep(2000);
      r = await gen("workdayNext").catch((e) => ({ ok: false, error: e.message }));
    }
    if (!r?.ok) {
      // Stuck with no message: what the page shows, for the fix.
      trace("stuck", {
        step, error: r?.error || "",
        buttons: [...document.querySelectorAll("button, [role=button]")].filter((x) => x.offsetParent).map((x) => `${x.getAttribute("data-automation-id") || ""}|${(x.innerText || x.getAttribute("aria-label") || "").trim().slice(0, 60)}|${x.disabled || x.getAttribute("aria-disabled") === "true" ? "disabled" : ""}`).slice(0, 80),
        problems: await gen("fieldHtml", []).catch(() => []),
        html: (document.querySelector("[data-automation-id=applyFlowPage]") || document.body).outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, "<svg/>").replace(/ (style|class)="[^"]*"/g, "").replace(/\s+/g, " ").slice(0, 300000),
      });
      return autoReport("needs_attention", `${step || "step"}: ${r?.error || "could not press Save and Continue"}`);
    }
    for (let i = 0; i < 20; i++) {
      await sleep(1000);
      const now = await gen("stepName").catch(() => step);
      if (now !== step) { trace("advance", { step, press: n, moved: true, next: now }); return; } // the next tick fills the new step
    }
    // Same step: what Workday flags is filled again on the next tick, and the
    // AI reads what it still refuses.
    const errs = await gen("errors").catch(() => []);
    const pageSays = await gen("workdayAuthState").catch(() => ({ errors: [] }));
    trace("advance", { step, press: n, moved: false, errors: errs, banner: pageSays.errors, problems: await gen("fieldHtml", errs.map((e) => e.path).filter(Boolean)).catch(() => []) });
    log(`workday: ${step} refused`, errs);
    // The question right before a refused one may be what opened it (a saved
    // "Yes" to "Do you have a license or certification?" behind "Please provide
    // the Type, Number…", University of Miami): computed again with it.
    const order = await gen("scan", { readOptions: false }).catch(() => []);
    for (const e of errs) {
      const at = e.path ? order.findIndex((f) => f.id === e.path) : -1;
      if (at > 0 && order[at - 1].section === order[at].section) { done.delete(order[at - 1].id); refill.add(order[at - 1].id); }
    }
    for (const e of errs) {
      if (e.path) { done.delete(e.path); refill.add(e.path); }
      attention.set(e.label || e.path || e.text, { path: e.path || "", note: `The form says: ${e.text}` });
    }
    await rescueStuck();
  }


  // ── Rippling auto-apply: Apply through the shared Submit flow ─────────────
  // Only in a tab the runner opened (AUTO). What Rippling shows after Apply
  // was read from its own page code and strings (2026-12-05; no application
  // was sent to see it): the form posts to …/jobs/<id>/apply, a 2xx shows
  // "You have successfully applied to <job>" and moves to ?step=confirmation
  // (no form there); a refusal shows "Unable to apply for <job>…" and stays.
  // Apply is switched off (aria-disabled) while a required field is empty or
  // a field is refused; a Cloudflare Turnstile check runs unseen and draws a
  // widget only when it wants a person.
  /** This page is the posting the runner gave this tab (the id in its apply link). */
  function ripOwnJob(job) {
    const id = (String(job?.applyUrl || "").match(/\/jobs\/([0-9a-f]{8}-[0-9a-f-]{27})/i) || [])[1] || "";
    return !!id && /(^|\.)rippling\.com$/.test(host) && location.pathname.toLowerCase().includes(`/jobs/${id.toLowerCase()}`);
  }
  /** Rippling's own Apply button: a submit button whose words are the page's
   *  word for Apply, the lowest (then rightmost) when there are two. Never
   *  another submit-typed button ("Continue" before a video interview). */
  let ripWord = "";
  function ripApplyButton() {
    if (!ripWord) {
      try {
        const n = JSON.parse(document.getElementById("__NEXT_DATA__")?.textContent || "null")?.props?.pageProps?._nextI18Next;
        const store = n?.initialI18nStore || {};
        ripWord = nrm((store[n?.initialLocale] || store[Object.keys(store)[0]] || {})?.atsFe?.atsFe?.common?.apply);
      } catch (_) { ripWord = ""; }
      ripWord = ripWord || "apply";
    }
    const all = [...document.querySelectorAll("button[type=submit]")].filter((b) => b.getClientRects().length > 0 && nrm(b.innerText || b.textContent) === ripWord);
    const at = (b) => b.getBoundingClientRect();
    return all.sort((a, b) => at(b).bottom - at(a).bottom || at(b).right - at(a).right)[0] || null;
  }
  /** A minute in an auto-apply tab and no application started: say why
   *  instead of waiting out the runner's 15 minutes. */
  async function ripplingNoForm() {
    if (!AUTO || started || busy || stopped) return;
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 3000);
    stopped = true;
    if (/just a moment|verify(ing)? you are (a )?human|attention required|checking your browser/i.test(`${document.title} ${text}`)) return autoReport("needs_attention", "CAPTCHA challenge: Cloudflare is checking the browser before Rippling's page; open the job and finish it yourself");
    if (/page you('re| are) looking for doesn.t exist|page not found/i.test(`${document.title} ${text}`)) return autoReport("error", "job closed: page not found (404)");
    return autoReport("error", `no application form on Rippling's page (${location.pathname.slice(0, 100)}); the posting may be closed`);
  }
  let ripSent = false; // one Apply flow per page
  async function ripplingSubmit() {
    if (!AUTO || ripSent) return;
    ripSent = true;
    const say = (t) => banner(`Auto-apply: ${t}`);
    const scanNow = () => gen("scan", { readOptions: false }).then((x) => (Array.isArray(x) ? x : [])).catch(() => []);
    const stateNow = () => gen("applyState").catch(() => null);
    const meta = { jobTitle: header.jobTitle || "", companyName: header.companyName || "" };
    // Never Apply on a page that is not this job.
    if (!ripOwnJob(AUTO)) return autoReport("needs_attention", `not submitted: this tab is on another posting (${location.href.slice(0, 120)}), not the job it was given`);
    // A test run fills and stops.
    if (AUTO.test) return autoReport("review", "test run: filled, not submitted");
    if (!window.__jwSubmit) return autoReport("needs_attention", "filled; not submitted: the Submit flow did not load on this page");
    let st = await stateNow();
    if (!st) return autoReport("needs_attention", "filled; not submitted: could not read Rippling's page");
    // Rippling's confirmation is already up (sent by hand while this ran): recorded, nothing pressed.
    if (st.submitted) {
      if (!submittedSeen) { submittedSeen = true; await ledger("submitted", { ...meta, answersLog: fullLog() }); }
      stopped = true;
      return autoReport("submitted", "submitted by hand");
    }
    // A one-way video interview follows the form ("Continue", not "Apply"): the person records it.
    if (st.video) return autoReport("needs_attention", "this job asks for a recorded video assessment after the form: record it yourself, then finish");
    // A human check on the page before any press: never solved, handed over.
    if (st.captcha) { say("Rippling is showing a CAPTCHA. Solve it and press Apply."); return autoReport("needs_attention", `CAPTCHA challenge before Apply: ${st.captcha}`); }

    let fileLabels = new Set();
    const stale = new Map(); // label -> path: a box Rippling's résumé parser wrote over and that would not take the answer back
    /** Put back what the form dropped: a field this fill answered that reads
     *  empty now. A résumé uploaded again is parsed again; the answers its
     *  parser writes over go back in (lib/rippling-dom.js fillFile; any it
     *  could not restore, once more here). */
    async function refill() {
      let n = 0;
      for (const d of await scanNow()) {
        const f = ripFills.get(d.id);
        if (!f || d.filled) continue;
        const r = await applyWithRetry(f, pkgCache);
        log("put back:", d.label, r?.ok ? "ok" : r?.error);
        if (!r?.ok) continue;
        n++;
        for (const id of r.unrestored || []) {
          const g = ripFills.get(id);
          if (!g) continue;
          const again = await applyWithRetry(g, pkgCache);
          if (again?.ok) stale.delete(g.label); else stale.set(g.label, id);
        }
      }
      return n;
    }
    // Apply switched off with nothing empty and nothing refused: one refill, then the person's.
    if (st.button === "disabled") {
      await refill();
      st = (await stateNow()) || st;
      const open = (await scanNow()).filter((d) => d.required && !d.filled);
      const errs = await gen("errors").catch(() => []);
      if (st.button === "disabled" && !open.length && !errs.length) {
        say("Rippling's Apply button is switched off. Check the form and press Apply.");
        return autoReport("needs_attention", "filled; not submitted: Rippling's Apply button is switched off and the form names no field");
      }
    }

    // One AI look at every answer that went in (the shared flow's own check
    // reads <label>s, which Rippling's form does not use): an answer it calls
    // wrong goes to the AI rescue with the problem as the field's error; a
    // required one still wrong stops here for the person.
    const required = new Map((await scanNow()).map((d) => [nrm(d.label), !!d.required]));
    const items = Object.values(answersLog).filter((x) => x && x.label && x.type !== "file").slice(0, 120).map((x) => ({ question: String(x.label), answer: String(x.answer ?? ""), required: !!required.get(nrm(x.label)) }));
    if (items.length) {
      say("checking every answer before Submit…");
      const chk = await sendMsg({ type: "REVIEW_FORM", items, ...meta });
      log("review before Apply:", chk?.ok ? chk.issues : chk?.error);
      const left = [];
      for (const i of (chk?.ok ? chk.issues || [] : []).slice(0, 8)) {
        if (!AUTO) return;
        say(`fixing before Submit: ${String(i.question).slice(0, 90)}`);
        const r = window.__jwRescue ? await window.__jwRescue(i.question, { ...meta, force: true, error: `${i.problem}${i.fix ? ` The right answer: ${i.fix}` : ""}` }).catch(() => null) : null;
        if (r?.ok) answersLog[`review:${i.question}`] = { label: i.question, answer: r.answer || i.fix || "(fixed by review)", type: "ai-review", source: "ai", step: lastStep };
        else left.push(i);
      }
      const wrong = left.filter((i) => i.severity === "wrong" && required.get(nrm(i.question)));
      if (wrong.length) {
        const needsAttention = wrong.map((i) => ({ label: String(i.question).slice(0, 200), path: "", note: `review before Submit: ${i.problem}${i.fix ? ` (should be: ${i.fix})` : ""}` }));
        ledger("filled", { ...meta, answersLog: fullLog(), needsAttention, flow: "engine", schemaSource: `${source}-dom`, reasons: pkgCache?.reasons || [] });
        say("these answers look wrong and could not be fixed. Check them, then press Apply.");
        return autoReport("needs_attention", `review: ${wrong.map((i) => `${String(i.question).slice(0, 50)}: ${i.problem}`).slice(0, 3).join("; ")}`.slice(0, 300));
      }
    }
    if (!AUTO) return; // the person took over meanwhile

    let readyAtPress = false, pressedAt = 0;
    const sfLog = fullLog(); // the submit flow adds its fixes to it; they come back to answersLog below
    const r = await window.__jwSubmit({
      name: "Rippling",
      prefix: "Auto-apply",
      noReview: true, // done above, from the answers that went in
      say: (t, list) => banner(t, list ? { items: list } : {}),
      button: ripApplyButton,
      // Rippling's own confirmation, nothing less (lib/rippling-dom.js submitted); a failed read is not a submission.
      submitted: async () => (await gen("submitted").catch(() => false)) === true,
      errors: async () => {
        const [fields, form, state] = await Promise.all([gen("errors").catch(() => []), gen("formErrors").catch(() => []), stateNow()]);
        const out = (Array.isArray(fields) ? fields : []).map((e) => ({ label: e.label || e.path || "", text: e.text || "", path: e.path || "" })).filter((e) => e.label);
        for (const e of Array.isArray(form) ? form : []) if (e?.text) out.push({ label: "", text: String(e.text).slice(0, 300), path: "", form: true });
        // Switched off and no field named: say so, so the result is not "no message shown".
        if (state?.button === "disabled" && !state.sending && !out.length) out.push({ label: "", text: "Rippling's Apply button is switched off", path: "", form: true });
        return out;
      },
      empty: async () => {
        const now = await scanNow();
        fileLabels = new Set(now.filter((d) => d.type === "file").map((d) => d.label));
        return [...new Set([...now.filter((d) => d.required && !d.filled && d.type !== "file").map((d) => d.label), ...stale.keys()])];
      },
      resumeMissing: async () => { const d = (await scanNow()).find((x) => x.id === "rip:resume"); return d && !d.filled ? d.label || "Résumé" : null; },
      isFile: (label) => fileLabels.has(label) || /^r[eé]sum[eé]\b/i.test(String(label || "")),
      refill,
      // Still on its way: the apply request is out, or Apply went grey right
      // after a press on a complete form (Rippling waits up to 30 s for the
      // unseen Turnstile check before it posts).
      sending: async () => { const s = await stateNow(); return !!s && (s.sending || (readyAtPress && s.button === "disabled" && Date.now() - pressedAt < 45000)); },
      captcha: async () => !!(await stateNow())?.captcha,
      beforeClick: async () => { readyAtPress = (await stateNow())?.button === "ready"; pressedAt = Date.now(); },
      afterWatch: async (round) => log(`after Apply ${round + 1}:`, await stateNow()),
      ledger: (event, extra) => ledger(event, { ...meta, flow: "engine", schemaSource: `${source}-dom`, ...extra }),
      answersLog: sfLog,
      meta,
      needs: [...attention.keys()],
      quietMs: 35000,
    }).catch((e) => ({ status: "needs_attention", note: `the Submit flow failed: ${String(e?.message || e).slice(0, 160)}` }));
    for (const [k, v] of Object.entries(sfLog)) if (!(k in pageLog) && !answersLog[k]) answersLog[k] = v;
    log("apply result:", r);
    if (r?.status === "submitted") { submittedSeen = true; stopped = true; return autoReport("submitted", ""); }
    // Rippling says an application from this person is already there.
    if (/already (applied|submitted)|duplicate application/i.test(r?.note || "")) return autoReport("skipped", "already applied");
    return autoReport(r?.status || "needs_attention", r?.note || "not submitted");
  }

  // ── The step loop ─────────────────────────────────────────────────────────
  let stopped = false;
  let busy = false;
  let armedFor = ""; // the page/step the person pressed Autofill on
  let armNext = false;
  const done = new Set(); // field ids already computed (filled or parked)
  let lastStep = "";
  let submittedSeen = false;

  function looksLikeApplication(fields) {
    const has = (re) => fields.some((f) => re.test(f.label));
    const files = fields.some((f) => f.type === "file");
    const email = fields.some((f) => f.type === "email" || /e-?mail/i.test(f.label));
    const name = has(/\b(first|last|full|legal|given|family) ?name\b|^name$/i);
    return fields.length >= 3 && (files || (email && name) || (isWorkday && fields.length >= 2));
  }
  function onApplyFlow() {
    if (!isWorkday) return true;
    return /\/apply(\/|$)|\/login|\/createAccount|userHome|\/myApplication/i.test(location.pathname) || !!document.querySelector("[data-automation-id=applyFlowPage]");
  }

  // Cheap checks in this world before any MAIN-world scan: a page with no form
  // (job search, posting text) costs nothing per tick.
  let notAFormSig = "";
  const pageSig = () => `${location.href}|${document.querySelectorAll("input:not([type=hidden]), textarea, select, button[aria-haspopup]").length}`;
  const formish = () => !!document.querySelector("[data-automation-id=applyFlowPage], input[type=file], input[type=email]")
    || document.querySelectorAll("input:not([type=hidden]):not([type=search]), textarea, select").length >= 3;

  async function tick() {
    if (stopped || busy) return;
    if (AUTO && await gen("workdayClosed").catch(() => false)) { stopped = true; return autoReport("error", "job closed: no longer available"); }
    const resetting = !!AUTO && authMem().mode === "reset";
    if (AUTO && isWorkday && !busy) {
      // Coming back to an application already started: "Something went wrong.
      // Please refresh the page" on Apply Manually; a refresh opens the saved one.
      if (/something went wrong[\s\S]{0,80}refresh the page/i.test((document.body?.innerText || "").slice(0, 4000))) {
        const mem = authMem();
        mem.refreshes = (mem.refreshes || 0) + 1;
        authSave(mem);
        if (mem.refreshes <= 2) { location.reload(); return; }
        stopped = true;
        return autoReport("error", "Workday kept saying \"Something went wrong\" (try again later)");
      }
      // The posting page: "Continue Application" (started before) or the Apply button.
      if (!onApplyFlow() && !resetting && await gen("workdayPress", "continueButton", "^continue application$").catch(() => false)) { banner("Auto-apply: continuing the application started before."); return; }
    }
    // Submitted by hand after auto-apply stopped on Review: Workday then shows
    // Candidate Home ("Thank you for applying to State Street!"), off the
    // application, and the submit was never recorded (State Street, 2026-11-13).
    if (isWorkday && started && !submittedSeen && !onApplyFlow() && await gen("submitted").catch(() => false)) {
      submittedSeen = true;
      trace("result", { status: "submitted", note: "submitted by hand", page: location.href });
      await ledger("submitted", { jobTitle: header.jobTitle, companyName: header.companyName, answersLog: fullLog() });
      banner("JobWatch: application recorded as submitted.");
      if (AUTO) autoReport("submitted", "submitted by hand");
      return;
    }
    if (!onApplyFlow() && !resetting) return;
    if (manual()) { window.__jwManualStart = false; forced = true; armNext = true; }
    if (!started && !forced && (!formish() || pageSig() === notAFormSig)) return;
    busy = true;
    busySince = Date.now();
    busyReported = false;
    try {
      if (started && await gen("submitted").catch(() => false)) {
        if (started && !submittedSeen) {
          submittedSeen = true;
          ledger("submitted", { jobTitle: header.jobTitle, companyName: header.companyName, answersLog: fullLog() }).then(() => banner("JobWatch: application recorded as submitted."));
        }
        // A Rippling auto-apply tab the person sent by hand before auto-apply did.
        if (AUTO && isRippling) autoReport("submitted", "submitted by hand");
        return;
      }
      if (isWorkday && await gen("workdayStartModal").catch(() => false)) {
        if (AUTO && await gen("workdayPress", "applyManually", "^apply manually$").catch(() => false)) { banner("Auto-apply: choosing Apply Manually."); return; }
        banner("JobWatch: choose Autofill with Resume or Apply Manually. JobWatch fills each step after you sign in.");
        return;
      }
      // Auto-apply on another company's Workday site (a wrong email link): stop, fill nothing.
      if (AUTO && isWorkday && wdSite(location.href) && wdSite(AUTO.applyUrl || "") && wdSite(location.href) !== wdSite(AUTO.applyUrl || "")) {
        trace("stray", { page: location.href, want: AUTO.applyUrl || "" });
        return autoReport("needs_attention", `this tab reached another company's Workday site (${location.hostname}); nothing was filled there`);
      }
      // "You've already applied for this job" on this job's own page (HPE, submitted
      // by hand from its Review tab, 2026-11-10): record it and finish.
      if (AUTO && isWorkday && onOwnJob() && /you('ve| have) already applied for this job/i.test((document.body?.innerText || "").slice(0, 4000))) {
        trace("result", { status: "submitted", note: "already applied", page: location.href });
        await ledger("submitted", { jobTitle: header.jobTitle, companyName: header.companyName });
        submittedSeen = true;
        banner("JobWatch: you have already applied for this job. Recorded.");
        return autoReport("submitted", "already applied");
      }
      // Auto-apply: Workday's cookie banner, then the account form (whatever the scan makes of it).
      if (AUTO) await gen("workdayPress", "legalNoticeAcceptButton", "^accept cookies$").catch(() => false);
      if (AUTO && (await gen("hasPassword").catch(() => false) || (await gen("workdayAuthState").catch(() => ({})))?.mode === "chooser")) return await autoAuth();
      if (resetting) {
        // The reset page has not shown its password boxes: give it a minute.
        const mem = authMem();
        mem.resetWaits = (mem.resetWaits || 0) + 1;
        authSave(mem);
        if (mem.resetWaits > 40) autoReport("needs_attention", "Workday's password reset page did not open (the link may have expired)");
        return;
      }
      const step = await gen("stepName").catch(() => "");
      // Auto-apply on Review (a page with no questions): stop for the person.
      if (AUTO && started && await gen("onReviewStep").catch(() => false)) return await autoAdvance(step);
      let fields = await gen("scan", { readOptions: false }).catch(() => []);
      if (isWorkday && !fields.length && /sign in|create account/i.test(step)) {
        if (AUTO) return await autoAuth();
        banner("JobWatch: sign in or create your Workday account. JobWatch fills the application once you are in.");
        return;
      }
      if (!fields.length) { if (!started) notAFormSig = pageSig(); return; }
      if (!started && !forced && !looksLikeApplication(fields)) { notAFormSig = pageSig(); return; }

      // Sign-in and account pages: only the email; the password is the person's
      // (auto-apply on Workday: the popup's password, autoAuth).
      if (await gen("hasPassword").catch(() => false)) {
        if (AUTO) return await autoAuth();
        const email = fields.find((f) => (f.type === "email" || /e-?mail/i.test(f.label)) && !f.filled);
        if (email && !done.has(email.id)) {
          done.add(email.id);
          const res = await sendMsg({ type: "GET_GENERIC_FILL_DATA", source, applyUrl: location.href, formKey: "", domFields: [{ id: email.id, label: "Email", type: "email", required: true, options: [] }] });
          const f = res?.data?.fills?.[0];
          if (f) await gen("apply", f.path, f, {}).catch(() => {});
        }
        banner(isWorkday ? "JobWatch: sign in or create your Workday account. JobWatch fills the application once you are in." : "JobWatch: sign in to continue. JobWatch fills the application once you are in.");
        return;
      }

      const newStep = step !== lastStep;
      // Ids come from labels, so a new wizard step can reuse one ("Resume/CV"
      // on My Information and on My Experience): forget the last step's.
      if (newStep && started) done.clear();
      // Workday keeps the answers of an earlier attempt at the same job: on its
      // question steps those are filled again from today's answers (NCR's
      // salary still read "75", the hourly rate, from a Nov 11 run, and the
      // check held it, 2026-11-13). Each field once per step (done).
      // Rippling: a box its résumé parser wrote (scan marks it parsed) takes the profile's answer.
      const stale = (f) => (AUTO && isWorkday && f.filled && /questionnaire/i.test(`${f.domId || ""} ${f.fkit || ""}`) && f.type !== "file") || !!f.parsed || savedCountry(f);
      const fresh = fields.filter((f) => !done.has(f.id) && (!f.filled || refill.has(f.id) || stale(f)));
      // (Auto-apply's first step goes on even when Workday filled all of it: the
      // application is computed and recorded once, then Save and Continue.)
      if (!fresh.length && !(AUTO && !started) && !(isWorkday && newStep && /experience/i.test(step))) {
        lastStep = step;
        // Auto-apply: a step with nothing left to fill (Workday kept it from before)
        // moves on, after its questions are recorded like any other step's.
        if (AUTO && started && isWorkday && newStep) {
          const all = await gen("scan", { readOptions: true }).catch(() => fields);
          const opts = (f) => (f.options || []).map((o) => (typeof o === "string" ? o : o.label)).slice(0, 120);
          trace("step", { step, prefilledStep: true, fields: all.map((f) => ({ id: f.id, label: f.label, description: f.description || "", type: f.type, widget: f.widget || "", required: !!f.required, filledBefore: !!f.filled, section: f.section || "", wd: f.wd || "", domId: f.domId || "", fkit: f.fkit || "", options: opts(f) })), fills: [], results: {}, review: [], attention: [], after: [], errors: [] });
        }
        // The same walk down the step before its button is pressed: nothing to
        // put back here (no fills), so it reads each field and the page's errors.
        if (AUTO && started && step) { const aiAsked = await verify([], { walk: true }); await rescueStuck(Math.max(0, 8 - aiAsked)); }
        if (AUTO && started) await autoAdvance(step);
        return;
      }

      // Nothing fills until the person presses Autofill, once per page or step.
      const stepKey = `${location.pathname}|${step}`;
      if (armNext || AUTO) { armedFor = stepKey; armNext = false; }
      if (armedFor !== stepKey) {
        window.__jwNotify.launcher({
          text: step && started ? `Next step: ${step}. Fill it from your JobWatch profile.` : "Fill this application from your JobWatch profile. You review and submit.",
          onClick: () => { armedFor = stepKey; banner("JobWatch is reading the form…"); setTimeout(tick, 50); },
        });
        return;
      }

      if (!started) {
        header = await gen("pageJob").catch(() => header);
        // Boards that put the company in the URL: apply.workable.com/<company>/..., <company>.bamboohr.com, ...
        if (!header.companyName) {
          const seg = location.pathname.split("/").filter(Boolean)[0] || "";
          const sub = host.split(".")[0];
          const raw = /^(apply|jobs|careers|www|app|ats|recruiting|boards)$/.test(sub) ? seg : sub;
          header.companyName = raw && !/^(en|us|en-us|job|jobs|apply|o)$/i.test(raw) ? raw.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "";
        }
        const st = await ledger("start");
        if (st?.duplicate) { banner(`JobWatch: you already applied to ${st.reason === "same role" ? "this role at this company" : "this job"} on ${fmtDay(st.submittedAt)}. Not filling it again. Add #jwforce to the URL and reload to fill anyway.`); stopped = true; autoReport("skipped", "already applied"); return; }
        if (!st?.ok) warn("ledger(start) failed:", st?.error);
        started = true;
      }
      lastStep = step;
      if (AUTO && isWorkday) await sendMsg({ type: "WORKDAY_FOCUS" });
      banner(`JobWatch is reading the form${step ? `: ${step}` : ""}…`);
      // Read options of the fresh pick lists (opens each dropdown once).
      fields = await gen("scan", { readOptions: true }).catch(() => fields);
      const ids = new Set(fields.filter((f) => !done.has(f.id) && (!f.filled || refill.has(f.id) || stale(f))).map((f) => f.id));
      ids.forEach((id) => done.add(id));
      const fills = (await fillPage(fields, { onlyIds: ids })) || [];
      ids.forEach((id) => refill.delete(id));
      if (stopped) return;
      if (isWorkday && /experience/i.test(step) && pkgCache) {
        await workdayExperience(pkgCache);
        // Copies of the resume left by earlier attempts at this job: one kept.
        const dd = await gen("workdayDedupeFiles").catch(() => null);
        if (dd?.removed) log(`removed ${dd.removed} duplicate upload(s)`);
        const now = await gen("scan", { readOptions: false }).catch(() => []);
        now.forEach((f) => done.add(f.id));
      }
      // The walk down the page: after a fill, always before auto-apply presses
      // the step's button, and once per step otherwise.
      const walkKey = `${location.pathname}|${step}`;
      const walk = fills.length > 0 || !!AUTO || walkedKey !== walkKey;
      walkedKey = walkKey;
      const aiAsked = await verify(fills, { walk });
      await rescueStuck(Math.max(0, 8 - aiAsked));
      const review = await gen("onReviewStep").catch(() => false);
      if (review) banner("JobWatch: this is the review page. Check every answer, then click Submit yourself.");
      else report(step);
      // Ids seen after filling (conditional questions that just appeared are new).
      const seenNow = await gen("scan", { readOptions: false }).catch(() => []);
      for (const f of seenNow) if (f.filled) done.add(f.id);
      if (AUTO && isWorkday) {
        const opts = (f) => (f.options || []).map((o) => (typeof o === "string" ? o : o.label)).slice(0, 120);
        trace("step", {
          step,
          fields: fields.map((f) => ({ id: f.id, label: f.label, description: f.description || "", type: f.type, widget: f.widget || "", required: !!f.required, filledBefore: !!f.filled, section: f.section || "", wd: f.wd || "", domId: f.domId || "", fkit: f.fkit || "", options: opts(f) })),
          fills: stepFills.splice(0),
          results: Object.fromEntries(Object.entries(fillResults)),
          review: stepReview.splice(0),
          attention: [...attention.entries()].map(([label, v]) => ({ label, note: v.note })),
          after: seenNow.map((f) => ({ id: f.id, label: f.label, type: f.type, required: !!f.required, filled: !!f.filled, wd: f.wd || "" })),
          errors: await gen("errors").catch(() => []),
          // The HTML of every field that went wrong: failed fills, required ones still empty.
          problems: await gen("fieldHtml", [...new Set([...Object.entries(fillResults).filter(([, v]) => !v.ok).map(([k]) => k), ...seenNow.filter((f) => f.required && !f.filled).map((f) => f.id)])]).catch(() => []),
        });
        for (const k of Object.keys(fillResults)) delete fillResults[k];
      }
      // Auto-apply: new questions that just appeared are filled first (next tick);
      // otherwise Save and Continue, or stop on Review.
      if (AUTO && !seenNow.some((f) => !f.filled && !done.has(f.id))) await autoAdvance(step);
    } catch (e) {
      warn("tick failed:", e.message);
    } finally {
      busy = false;
    }
  }

  /** An auto-apply tab that went quiet for a minute off the application (after
   *  signing in, Workday sometimes lands on the posting, Candidate Home or an
   *  error page and nothing happened until the 25-minute timeout, 2026-11-10):
   *  record what the page shows, then Continue Application / Apply, else open
   *  the job's Apply Manually link again (three times at most). */
  async function watchdog() {
    // A fill running for four minutes (Johnson Controls' My Experience went silent): say where it is.
    // A step that is a third party's assessment (Centene: "Take Assessment", a
    // tax-credit questionnaire behind inlineAssessmentButton): the person's.
    if (AUTO && isWorkday && !busy && document.querySelector("[data-automation-id=inlineAssessmentButton]")) {
      stopped = true;
      return autoReport("needs_attention", `${header.companyName || "This company"} asks for an assessment (${(document.querySelector("[data-automation-id=inlineAssessmentButton]").innerText || "Take Assessment").trim()}): complete it yourself, then Save and Continue and Submit`);
    }
    if (AUTO && isWorkday && busy && busySince && Date.now() - busySince > 240000 && !busyReported) {
      busyReported = true;
      trace("busy", { minutes: Math.round((Date.now() - busySince) / 60000), work: currentWork, step: lastStep, openLists: document.querySelectorAll("[data-automation-id=activeListContainer], [role=listbox]:not([data-automation-id=selectedItemList])").length,
        text: (document.querySelector("[data-automation-id=applyFlowPage]") || document.body).innerText.replace(/\s+/g, " ").slice(-1500) });
    }
    if (!AUTO || !isWorkday || busy || stopped || Date.now() - lastProgress < 60000) return;
    if (onApplyFlow() && await gen("workdayInApp").catch(() => false)) {
      // On the application but nothing recorded for 6 minutes: end it now so it
      // is tried again, not left for the 25-minute timeout.
      if (Date.now() - lastProgress > 6 * 60000 && !stalledReported) {
        stalledReported = true; stopped = true;
        trace("idle", { stalled: true, step: lastStep, url: location.href.slice(0, 300), text: (document.querySelector("[data-automation-id=applyFlowPage]") || document.body).innerText.replace(/\s+/g, " ").slice(0, 1500) });
        return autoReport("error", `no progress for 6 minutes on ${lastStep || "the application"}; will try again`);
      }
      return;
    }
    const mem = authMem();
    mem.nudges = (mem.nudges || 0) + 1;
    authSave(mem);
    trace("idle", {
      nudge: mem.nudges, url: location.href.slice(0, 300),
      text: (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 1500),
      buttons: [...document.querySelectorAll("button, a[role=button], [data-automation-id=adventureButton], [data-automation-id=continueButton]")].filter((x) => x.offsetParent).map((x) => `${x.getAttribute("data-automation-id") || ""}|${(x.innerText || "").trim().slice(0, 40)}`).slice(0, 40),
    });
    if (mem.nudges > 3) { stopped = true; return autoReport("error", `Workday left the application at ${location.pathname.slice(0, 120)} and did not come back`); }
    if (await gen("workdayPress", "continueButton", "^continue application$").catch(() => false)) return;
    if (await gen("workdayPress", "adventureButton", "^apply$").catch(() => false)) return;
    // An empty page after signing in (Insulet: header only): the Apply Manually
    // link, then the posting (it offers "Continue Application"), then sign in again.
    const posting = String(AUTO.applyUrl || "").replace(/\/apply(\/.*)?$/, "");
    location.href = mem.nudges === 2 && posting ? posting : mem.nudges === 3 ? loginUrl() : AUTO.applyUrl;
  }

  // Start once the page settles, then follow steps and new questions.
  (async () => {
    await sleep(manual() ? 200 : 1500);
    // An Oracle Recruiting Cloud test run (content/oracle.js drives that tab): nothing here.
    if (source === "oracle" && (sessionStorage.getItem("jwOrcTest") === "1" || (await sendMsg({ type: "ORC_TEST_JOB" }))?.job)) { stopped = true; return; }
    if ((isWorkday || isRippling) && window.top === window) {
      const r = await sendMsg({ type: "AUTO_JOB" });
      if (r?.job) {
        AUTO = r.job;
        forced = true; // the runner opened it: no "is this an application?" checks
        if (AUTO.title) header.jobTitle = AUTO.title;
        if (AUTO.companyName) header.companyName = AUTO.companyName;
        log("auto-apply job:", AUTO.companyName, "|", AUTO.title);
        if (isRippling) {
          // Only the posting the runner opened this tab for. A posting that is
          // gone is sent to the board's job list (<board>/jobs).
          if (!ripOwnJob(AUTO)) {
            stopped = true;
            return autoReport(/\/jobs\/?$/.test(location.pathname) ? "error" : "needs_attention",
              /\/jobs\/?$/.test(location.pathname) ? `job closed: Rippling sent the tab to the board's job list (${location.pathname.slice(0, 80)})` : `this tab is on another page (${location.href.slice(0, 120)}), not the job it was given; nothing was filled`);
          }
          setTimeout(ripplingNoForm, 60000);
        }
        // Each page an auto-apply tab loads (some went silent right after signing in).
        if (isWorkday) setTimeout(async () => {
          trace("load", { url: location.href.slice(0, 300), title: document.title.slice(0, 120), step: await gen("stepName").catch(() => ""), password: await gen("hasPassword").catch(() => null),
            inApp: await gen("workdayInApp").catch(() => null), text: (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 400) });
        }, 4000);
      }
    }
    await tick();
    let lastUrl = location.href;
    let quietUntil = 0;
    let waitSince = 0;
    const obs = new MutationObserver(() => { quietUntil = Date.now() + 1200; });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    const t0 = Date.now();
    const timer = setInterval(() => {
      if (stopped || Date.now() - t0 > 90 * 60 * 1000) { clearInterval(timer); obs.disconnect(); return; }
      if (location.href !== lastUrl) { lastUrl = location.href; quietUntil = Date.now() + 1500; }
      watchdog().catch(() => {}); // also while a fill runs: it reports a fill that runs too long
      if (busy) return;
      // A page that never stops changing (a spinner or a ticking banner) held
      // every tick back until the 25-minute timeout (Truist, WGU, 2026-11-19):
      // after 10 seconds of waiting for quiet, go on anyway.
      if (Date.now() < quietUntil) { waitSince = waitSince || Date.now(); if (Date.now() - waitSince < 10000) return; }
      waitSince = 0;
      tick();
    }, 1500);
  })();
})();
