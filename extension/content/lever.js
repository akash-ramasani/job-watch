// lever.js — auto-fill a Lever application form (jobs.lever.co/<site>/<id>/apply).
//
// Flow: scrape the form (lib/lever-dom.js scan, MAIN world) -> ask the background
// for the computed application (prepareLeverApplication) -> fill every field
// top to bottom, typing like a person -> one check before Submit, top to bottom
// (content/highlight.js __jwVerify), reading the board's own errors -> record the attempt in the ledger -> STOP before submit. You
// solve the hCaptcha and click "Submit application" yourself.
// Auto-apply (a tab the background runner opened): fills without the
// Autofill button and submits when nothing is left for the person; a visible
// hCaptcha challenge or a field it cannot finish is reported back and the tab
// stays open.

(function () {
  "use strict";
  const TAG = "[JobWatch/Lever]";
  const log = (...a) => console.log(TAG, ...a);
  const warn = (...a) => console.warn(TAG, ...a);
  const sleep = (ms) => (window.__jwWait ? window.__jwWait(ms) : new Promise((r) => setTimeout(r, ms)));
  const sendMsg = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, res));
  async function lever(action, ...args) {
    const r = await sendMsg({ type: "EXEC_LEVER", action, args });
    if (!r?.ok) throw new Error(r?.error || `EXEC_LEVER ${action} failed`);
    return r.result;
  }

  // ── Page identity ─────────────────────────────────────────────────────────
  function pageIds() {
    const m = location.href.match(/jobs\.(eu\.)?lever\.co\/([^/?#]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return m ? { eu: !!m[1], site: decodeURIComponent(m[2]), id: m[3].toLowerCase() } : null;
  }
  function pageJob() {
    const title = (document.querySelector(".posting-headline h2, .posting-header h2, h2")?.textContent || "").trim().slice(0, 200);
    // <title>Veeva Systems - Role</title>; the logo alt reads "Veeva Systems logo".
    const alt = (document.querySelector(".main-header-logo img")?.getAttribute("alt") || "").replace(/\s*logo\s*$/i, "").trim();
    const fromTitle = (document.title || "").split(" - ")[0].trim();
    const company = (alt || fromTitle).slice(0, 120);
    const locationName = (document.querySelector(".posting-categories .location, .posting-category.location")?.textContent || "").trim().slice(0, 120);
    return { jobTitle: title, companyName: company, locationName };
  }

  // ── Application ledger (users/{uid}/applications, one record per form) ────
  function formKeyNow() {
    const ids = pageIds();
    return ids ? { formKey: `lever|${ids.site.toLowerCase()}|${ids.id}`, source: "lever", org: ids.site, postingId: ids.id, applyUrl: location.href.split("#")[0] } : null;
  }
  async function ledger(event, extra = {}) {
    const k = formKeyNow();
    if (!k) return { ok: false, error: "no form key" };
    const force = /jwforce/.test(location.hash);
    const meta = event === "start" ? { ...pageJob(), force } : {};
    try { return (await sendMsg({ type: "APPLICATION_EVENT", event, ...k, ...meta, ...extra })) || { ok: false }; } catch (e) { return { ok: false, error: e.message }; }
  }
  const fmtDay = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "an earlier date"; };
  const jobMeta = (pendingJob) => ({ jobId: pendingJob?.id || "", jobTitle: pendingJob?.title || "", companyName: pendingJob?.companyName || "" });

  // ── One fill, routed by what the page shows for that field ────────────────
  async function applyFill(f, pkg, domByPath) {
    const dom = domByPath.get(f.path);
    if (!dom) return { ok: false, error: "field not on page" };
    switch (f.kind) {
      case "file":
        return pkg.resumeB64 ? lever("setFile", f.path, pkg.resumeB64, pkg.resumeName) : { ok: false, error: "no resume bytes" };
      case "location":
        return lever("location", f.path, f.value, f.match);
      case "multiselect":
        if (dom.type === "radio") return lever("radio", f.path, f.values[0]);
        if (dom.type === "select") return lever("select", f.path, f.values[0]);
        return lever("checkboxes", f.path, f.values);
      case "select":
      case "boolean":
        if (dom.type === "select") return lever("select", f.path, f.value);
        if (dom.type === "checkbox") return lever("checkboxes", f.path, [f.value]);
        if (dom.type === "radio") return lever("radio", f.path, f.value);
        return lever("fillText", f.path, String(f.value ?? ""));
      default:
        if (dom.type === "select") return lever("select", f.path, f.value);
        if (dom.type === "radio") return lever("radio", f.path, f.value);
        if (dom.type === "checkbox") return lever("checkboxes", f.path, [f.value]);
        return lever("fillText", f.path, String(f.value ?? ""));
    }
  }
  const answerOf = (f, r, pkg) => f.kind === "file" ? pkg.resumeName : (f.values ? f.values.join("; ") : (r?.picked || f.value));

  // The moving outline (content/highlight.js) around the question being filled.
  const hl = window.__jwHL || { focus() {}, mark() {}, hide() {} };
  function blockOf(name) {
    const sel = `#application-form [name="${CSS.escape(name)}"]`;
    const el = document.querySelector(`${sel}:not([type=hidden])`) || document.querySelector(sel);
    if (!el) return null;
    return el.closest(".application-question") || el.closest("li, .application-field")?.parentElement || el.parentElement;
  }

  /** Every control of one field (its radios or checkboxes, or its one input). */
  const controlsOf = (name) => [...document.querySelectorAll(`#application-form [name="${CSS.escape(name)}"]`)];
  const leverSubmitButton = () => document.querySelector("#btn-submit, #application-form button[type=submit], button.postings-btn[type=submit]");

  // ── Unattended auto-apply ─────────────────────────────────────────────────
  let AUTO = null;
  // The person approved this page's answers in the review window (the card's "Review first", content/review.js,
  // 2026-12-12): what goes in is what they approved, and from then on the AI changes none.
  let APPROVED = false;
  const autoReport = (status, note) => sendMsg({ type: "AUTO_RESULT", status, note }).catch(() => {});
  /** Submit through the shared flow (content/submit-flow.js): press Submit
   *  even when a field is listed for the person (the form says what it really
   *  wants); fields it marks go to the AI with the form's own words, then
   *  Submit again. Never in a test run (jwNoSubmit), never without the resume. */
  async function autoSubmitLever(manual, pendingJob, answersLog, header = {}) {
    const scanNow = () => lever("scan").then((x) => (Array.isArray(x) ? x : [])).catch(() => []);
    const r = await window.__jwSubmit({
      name: "Lever",
      prefix: "Auto-apply",
      approved: APPROVED,
      say: (t, items) => banner(t, items ? { items } : {}),
      button: leverSubmitButton,
      submitted: async () => { try { return (await lever("submitted")) === true; } catch { return !document.getElementById("application-form"); } },
      errors: async () => (await lever("errors").then((x) => (Array.isArray(x) ? x : [])).catch(() => [])).map((e) => ({ label: e.label || e.path || "", text: e.text || "", path: e.path || "", form: !e.label && !e.path })),
      empty: async () => (await scanNow()).filter((d) => d.required && !d.filled && d.type !== "file").map((d) => d.label),
      resumeMissing: async () => { const d = (await scanNow()).find((x) => x.type === "file" && /resume|cv/i.test(`${x.id} ${x.label}`)); return d && !d.filled ? d.label : null; },
      beforeClick: () => lever("touched").catch(() => {}),
      ledger: (event, extra) => ledger(event, { ...jobMeta(pendingJob), ...extra }),
      answersLog,
      meta: { jobTitle: header.jobTitle || "", companyName: header.companyName || "" },
      needs: [...manual.keys()],
      quietMs: 30000,
    });
    return autoReport(r.status, r.note);
  }

  // ── Main ──────────────────────────────────────────────────────────────────
  // mode "review": the card's "Review first". The application is computed as always, then shown to the person in a
  // window (content/review.js) before anything is filled; what they approve is what goes in.
  async function run(mode = "auto") {
    const ids = pageIds();
    if (!ids) { warn("could not read site/id from URL"); return; }
    const REVIEW = mode === "review" && !AUTO && !!window.__jwApprove;

    // Every form visit is an attempt; a form already submitted is left alone.
    const begin = async () => {
      const started = await ledger("start");
      if (started?.duplicate && AUTO) { autoReport("skipped", "already applied"); return false; }
      if (started?.duplicate) { banner(`JobWatch: you already applied to ${started.reason === "same role" ? "this role at this company" : "this job"} on ${fmtDay(started.submittedAt)}. Not filling it again. Add #jwforce to the URL and reload to fill anyway.`); return false; }
      if (!started?.ok) warn("ledger(start) failed:", started?.error);
      return true;
    };
    // A review starts its attempt when the person approves: a window they close leaves no record behind.
    if (!REVIEW && !(await begin())) return;

    banner("JobWatch is reading the form.");
    const domFields = await lever("scan").then((x) => (Array.isArray(x) ? x : []));
    if (!domFields.length) { warn("no fields found"); banner("JobWatch: no form fields found on this page."); if (AUTO) autoReport("error", "no form fields found"); return; }
    const domByPath = new Map(domFields.map((d) => [d.id, d]));
    log(`scanned ${domFields.length} fields`, domFields.map((d) => `${d.type}:${d.label}`));

    banner("JobWatch is working out your answers.");
    const header = pageJob();
    const res = await sendMsg({ type: "GET_LEVER_FILL_DATA", site: ids.site, id: ids.id, eu: ids.eu, domFields, ...header, ...(REVIEW ? { review: true } : {}) }).catch((e) => ({ ok: false, error: e.message }));
    if (!res?.ok || !res.data) { warn("compute failed:", res?.error); banner(`JobWatch could not compute this application: ${res?.error || "unknown error"}`); ledger("error", { error: String(res?.error || "compute failed") }); if (AUTO) autoReport("error", String(res?.error || "compute failed")); return; }
    const pkg = res.data;
    if (pkg.alreadyApplied && AUTO) { autoReport("skipped", "already applied"); return; }
    if (pkg.alreadyApplied && !/jwforce/.test(location.hash)) { banner(`JobWatch: you already applied to this job on ${fmtDay(pkg.submittedAt)}. Not filling it again. Add #jwforce to the URL and reload to fill anyway.`); return; }
    const pendingJob = res.pendingJob || { title: pkg.jobTitle, companyName: pkg.companyName, locationName: pkg.locationName, externalId: ids.id };
    log(`computed: ${pkg.answered} fills for ${pkg.total} fields, ready=${pkg.ready}, review=${pkg.review.length}`, pkg.review);
    if (REVIEW) {
      banner("JobWatch: read your resume and your answers in the window, then approve.");
      // An answer for a box the form does not show is listed apart: it goes in only if the box appears.
      const approved = await window.__jwApprove.open({ pkg, job: { title: pkg.jobTitle || header.jobTitle, company: pkg.companyName || header.companyName }, key: "path", board: "Lever", later: (f) => !domByPath.has(f.path) });
      // Closed: nothing was filled and nothing recorded. The two buttons again.
      if (!approved) { offer(); return; }
      log("approved in review:", approved);
      if (!(await begin())) return;
      APPROVED = true;
    }

    // Fill top to bottom in page order; failures are retried twice.
    const order = new Map(domFields.map((d, i) => [d.id, i]));
    let pending = [...pkg.fills].filter((f) => domByPath.has(f.path)).sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));
    const skipped = pkg.fills.filter((f) => !domByPath.has(f.path)).map((f) => f.label);
    if (skipped.length) log("not on page (skipped):", skipped);
    const answersLog = {};
    const failures = [];
    // What each field took, in the board's words (the option picked from a list).
    const picked = new Map();
    const noteFilled = (f, r) => {
      answersLog[f.path] = { label: f.label, answer: String(answerOf(f, r, pkg) ?? ""), type: f.kind, source: f.source || "" };
      if (r?.picked != null && String(r.picked) !== "") picked.set(f.path, r.picked);
    };
    banner(`JobWatch is filling ${pending.length} fields, top to bottom.`);
    for (let pass = 1; pass <= 3 && pending.length; pass++) {
      if (pass > 1) await sleep(900);
      const still = [];
      for (const f of pending) {
        try {
          hl.focus(blockOf(f.path), `Filling: ${f.label || f.path}`);
          await lever("scrollTo", f.path).catch(() => {});
          // Sequential: finished before the next field starts. A slow list or
          // a box still mounting gets two more tries right here, not in a
          // later pass after the rest of the form (2026-12-05).
          let r = await applyFill(f, pkg, domByPath);
          for (let t = 1; t <= 2 && !r?.ok && !/no (resume|cover letter) bytes|not on page/.test(r?.error || ""); t++) {
            hl.focus(blockOf(f.path), `Filling: ${f.label || f.path} (waiting for the list)`);
            await sleep(700 * t);
            r = await applyFill(f, pkg, domByPath);
          }
          await sleep(260);
          hl.mark(!!r?.ok);
          if (r?.ok) {
            noteFilled(f, r);
          } else {
            still.push(f);
            if (pass === 3) failures.push({ ...f, error: r?.error, seen: r?.seen });
            warn(`fill failed (pass ${pass}): ${f.label} — ${r?.error || "unknown"}`, r?.seen || "");
          }
        } catch (e) { still.push(f); if (pass === 3) failures.push({ ...f, error: e.message }); }
        await sleep(80);
      }
      pending = still;
    }
    hl.hide();

    // The check before Submit (content/highlight.js __jwVerify), 2026-12-05:
    // one pass down the form in page order, ending on Submit. It replaces four
    // "verify" passes that each scrolled to the top and jumped to every
    // problem, and an AI rescue that then jumped to each stuck field. Every
    // field is read back without focus; empty, flagged by Lever, or not the
    // computed answer: filled again in place; a required one still empty or
    // flagged, or a question parked for the person: the AI right there (8 at
    // most, as before). Same checks as before: required and empty, Lever's
    // own error texts (and the browser's, once the form is "touched"), the
    // computed answers, the AI for what is left.
    await lever("touched").catch(() => {});
    const fillByPath = new Map(pkg.fills.map((f) => [f.path, f]));
    const scanNow = () => lever("scan").then((x) => (Array.isArray(x) ? x : [])).catch(() => []);
    const errorsNow = () => lever("errors").then((x) => (Array.isArray(x) ? x : [])).catch(() => []);
    await sleep(500);
    let after = await scanNow();
    let boardErrors = await errorsNow();
    const rescued = new Set();
    const optional = new Set();
    const rescueNotes = new Map();
    const rescueOne = async (label, error = "") => {
      // Approved by the person in the review window: the AI changes nothing; what will not fill is listed for them.
      if (APPROVED) return { ok: false };
      if (!window.__jwRescue) return { ok: false, why: "no AI rescue" };
      // A field the board flags is fixed even when optional: it blocks Submit all the same.
      const r = await window.__jwRescue(label, { jobTitle: header.jobTitle || "", companyName: header.companyName || "", error, force: !!error });
      log("rescue:", label, r);
      if (r?.ok) { rescued.add(label); answersLog[`rescue:${label}`] = { label, answer: r.answer || "(AI rescue)", type: "ai-rescue", source: "ai" }; }
      else if (r?.why === "optional (no *)") optional.add(label);
      else if (r?.why) rescueNotes.set(label, r.why);
      return r;
    };
    const V = window.__jwVerify;
    const parkedFor = (d) => (pkg.review || []).find((r) => (r.path && r.path === d.id) || (!r.path && r.label === d.label));
    const items = V ? after.map((d) => {
      const block = blockOf(d.id);
      if (!block) return null;
      const f = fillByPath.get(d.id);
      const label = (f && f.label) || d.label || d.id;
      const choice = ["select", "radio", "checkbox", "location"].includes(d.type);
      // What went in, in the board's own words where it picked from a list.
      const want = !f || f.kind === "file" || d.type === "file" ? null : (picked.get(f.path) ?? (f.values?.length ? f.values : f.value));
      return {
        f, label, block, want,
        kind: d.type === "tel" ? "tel" : choice ? "choice" : "text",
        required: !!d.required,
        person: !f && !!parkedFor(d),
        read: async () => {
          // The field's own controls: two fields can share one block.
          const v = V.read(controlsOf(d.id));
          // An upload is shown by its file name beside the input: Lever's scan says.
          if (d.type === "file") { const now = (await scanNow()).find((x) => x.id === d.id); return { filled: !!now?.filled, text: v.text }; }
          return v;
        },
        error: async () => { boardErrors = await errorsNow(); return boardErrors.find((e) => e.path === d.id)?.text || ""; },
        fill: f ? async () => {
          const r = await applyFill(f, pkg, domByPath).catch((e) => ({ ok: false, error: e.message }));
          if (r?.ok) {
            noteFilled(f, r);
            const i = failures.findIndex((x) => x.path === f.path);
            if (i >= 0) failures.splice(i, 1);
          } else if (!failures.some((x) => x.path === f.path)) failures.push({ ...f, error: r?.error, seen: r?.seen });
          return r;
        } : null,
        rescue: (error) => rescueOne(parkedFor(d)?.label || d.label || label, error),
      };
    }).filter(Boolean) : [];
    // A parked question with no field on the page to walk to: the AI first.
    const leftovers = (pkg.review || []).filter((r) => r.label && !after.some((d) => (r.path && r.path === d.id) || d.label === r.label)).map((r) => r.label);
    if (!APPROVED) for (const l of leftovers.slice(0, 3)) { banner(`JobWatch is asking AI how to finish: ${l}`); await rescueOne(l); }
    const checked = V ? await V.run({ items, say: (t) => banner(`JobWatch: ${t}`), submit: leverSubmitButton, maxRescues: APPROVED ? 0 : 8 - Math.min(3, leftovers.length) }) : [];
    log("check before Submit:", checked.map((c) => `${c.state}: ${c.item.label}${c.note ? ` (${c.note})` : ""}`));
    after = await scanNow().then((x) => (x.length ? x : after));
    boardErrors = await errorsNow();

    const stillEmpty = after.filter((d) => d.required && !d.filled);
    const manual = new Map(); // label -> { path, note }
    for (const r of pkg.review || []) {
      if (optional.has(r.label)) continue;
      if (rescued.has(r.label) && !stillEmpty.some((d) => d.label === r.label)) continue;
      manual.set(r.label, { path: r.path || "", note: rescueNotes.has(r.label) ? `${r.note || "needs you"}. AI: ${rescueNotes.get(r.label)}` : r.note || "needs you" });
    }
    for (const d of stillEmpty) {
      if (manual.has(d.label)) continue;
      const why = failures.find((f) => f.path === d.id)?.error || "still empty after the check before Submit";
      manual.set(d.label, { path: d.id, note: rescueNotes.has(d.label) ? `${why}. AI: ${rescueNotes.get(d.label)}` : why });
    }
    for (const e of boardErrors) {
      if (!e.path) continue;
      const d = after.find((x) => x.id === e.path);
      const label = d?.label || e.label || e.path;
      const prev = manual.get(label);
      manual.set(label, { path: e.path, note: prev ? `${prev.note}. The form says: ${e.text}` : `The form says: ${e.text}` });
    }
    const needsAttention = [...manual.entries()].map(([label, v]) => ({ label, path: v.path, note: v.note }));
    const filled = Object.keys(answersLog).length;
    log(`DONE — filled ${filled}/${pkg.fills.length}. answersLog:`, answersLog);
    if (manual.size && window.__jwLearnManual) window.__jwLearnManual([...manual.keys()], { jobTitle: header.jobTitle || "", companyName: header.companyName || "" });
    if (manual.size) {
      banner(`JobWatch filled ${filled}. These still need you, then solve the captcha and submit (saved to your Applications page):`, { items: [...manual.keys()] });
      warn("Needs you:", needsAttention);
    } else {
      banner(`JobWatch filled all ${filled} fields. Submitting…`);
    }
    ledger("filled", {
      ...jobMeta(pendingJob), answersLog, needsAttention,
      filledCount: filled, totalFields: domFields.length, requiredTotal: domFields.filter((d) => d.required).length,
      flow: "engine", schemaSource: "lever-dom", reasons: pkg.reasons || [], ...(APPROVED ? { reviewed: true } : {}),
    }).then((r) => { if (!r?.ok) warn("ledger(filled) failed:", r?.error); });
    // Submit, auto-apply or not (the person's call, 2026-11-02).
    return autoSubmitLever(manual, pendingJob, answersLog, header);
  }

  // The JobWatch card, bottom right (content/notify.js).
  function banner(text, { action = null, items = null } = {}) {
    window.__jwNotify.show(text, undefined, { action, items });
  }

  (async () => {
    for (let i = 0; i < 40; i++) {
      if (document.querySelector("#application-form input[name=name], #application-form input[name=email]")) break;
      await sleep(500);
    }
    try { AUTO = (await sendMsg({ type: "AUTO_JOB" }))?.job || null; } catch { AUTO = null; }
    if (!document.querySelector("#application-form")) {
      if (AUTO) autoReport("error", "no application form (the posting may be closed)");
      return;
    }
    if (AUTO) {
      run().catch((e) => { warn("run failed:", e.message); banner(`JobWatch failed: ${e.message}`); ledger("error", { error: e.message }); autoReport("error", e.message); });
      return;
    }
    // Pressed on the posting's own card a moment ago (content/posting.js): that choice starts here.
    const want = window.__jwNotify.startIntent?.(pageIds()?.id) || "";
    if (want) { banner("JobWatch is reading the form."); run(want).catch((e) => { warn("run failed:", e.message); banner(`JobWatch failed: ${e.message}`); ledger("error", { error: e.message }); }); return; }
    // Nothing fills until the person presses a button.
    offer();
  })();

  // The card's two buttons (2026-12-12). Auto apply: fill this form and submit it, as the one "Autofill" button did.
  // Review first: the same application, shown to the person before anything is filled (run "review").
  function offer() {
    const start = (mode) => async () => {
      await sleep(300);
      run(mode).catch((e) => { warn("run failed:", e.message); banner(`JobWatch failed: ${e.message}`); ledger("error", { error: e.message }); });
    };
    // These buttons are the person's own, one job at a time: there when auto-apply is paused or off, and the card says so.
    const show = (note) => window.__jwNotify.launcher({
      text: `${note}${window.__jwApprove ? "Auto apply fills this form from your JobWatch profile and submits it. Review first shows you the resume and every answer before anything is filled." : "Fill this application from your JobWatch profile and submit it."}`,
      label: "Auto apply",
      onClick: start("auto"),
      second: window.__jwApprove ? { label: "Review first", onClick: start("review") } : null,
    });
    Promise.resolve(window.__jwNotify.pausedNote?.()).then((note) => show(note || ""), () => show(""));
  }
})();
