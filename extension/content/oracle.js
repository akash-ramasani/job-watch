// oracle.js — Oracle Recruiting Cloud (Candidate Experience): auto-apply (2026-12-11) and the test runs it grew
// from (2026-12-09).
//
// Only in a tab the background opened for an Oracle job (it answers ORC_TEST_JOB with the job): the auto-apply
// runner's tab (job.auto) or the ORC test runner's. Any other Oracle page is left to universal.js. The run, on
// https://<pod>.fa.<region>.oraclecloud.com/hcmUI/CandidateExperience/en/sites/<site>/job/<id>/apply/email:
//   1. Email step: the address the runner names (the connected Gmail, else the Profile's), the terms box ticked.
//      The hidden "honeypot" box is never touched.
//   2. A returning candidate gets a PIN by email: read from Gmail by the background, typed into the PIN boxes.
//   3. Each form page: every field read (label, kind, options, required, value), the answers computed by the server
//      (prepareGenericApplication, source "oracle"), filled top to bottom, the page's errors read, then Next.
//      Work and education entries are added from the résumé where the page asks for them.
//   4. The last page (the one with Submit). Auto-apply: Submit is pressed when nothing is left for the person, and
//      the application is recorded like every other board's (APPLICATION_EVENT: start, filled, submitted).
//      A test run: STOP. Nothing is submitted.
// Every step goes to the background as ORC_TRACE (users/{uid}/oracleTraces) and the end as ORC_RESULT.
//
// In a test tab Submit is impossible by code, not by convention: a capture listener on the window stops every
// click, key press and form submit aimed at a Submit button (Oracle's .apply-flow-pagination__submit-button, or a
// button reading Submit / Send / Apply / Finish), before the page's own handlers see it; and this script's own click
// helper refuses such a button.

(function () {
  "use strict";
  if (window.top !== window) return;
  if (window.__jwOracle) return;
  window.__jwOracle = true;
  if (!/\/hcmUI\/CandidateExperience\//i.test(location.pathname)) return;

  const TAG = "[JobWatch/Oracle]";
  /** A step that may hang (a list that never answers, a lost message): given up after ms. */
  const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => ({ ok: false, error: `${what}: no answer after ${Math.round(ms / 1000)} s`, timedOut: true }))]);
  let lastStep = "";
  const atStep = (what) => { lastStep = what; };
  const log = (...a) => console.log(TAG, ...a);
  const sendMsg = (msg) => new Promise((res) => { try { chrome.runtime.sendMessage(msg, (r) => res(r || { ok: false, error: chrome.runtime.lastError?.message || "no answer" })); } catch (e) { res({ ok: false, error: e.message }); } });
  // The test tab sits in a minimized window, where Chrome lets a page's timers fire as seldom as once a minute: every
  // wait of 400 ms became up to a minute (page 1 took 11 minutes, runs hung "filling Preferred First Name"). Waits are
  // timed by the background instead (its timers are not throttled) and come back as a message.
  const sleep1 = (ms) => (ms < 25 ? new Promise((r) => setTimeout(r, ms)) : sendMsg({ type: "ORC_SLEEP", ms }).then((r) => (r?.ok ? r : new Promise((res) => setTimeout(res, ms)))));
  // The background times a wait of up to 2 minutes at a time: longer ones in turns (the 6-minute PIN wait ended at 2).
  const sleep = async (ms) => { let left = ms; while (left > 120000) { await sleep1(120000); left -= 120000; } return sleep1(left); };
  const nrm = (s) => String(s || "").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => !!el && el.isConnected && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== "hidden";
  const textOf = (el) => clean(el?.innerText || el?.value || el?.getAttribute?.("aria-label") || "");

  // ── The Submit guard ───────────────────────────────────────────────────────
  // On from the first line in a tab that was a test tab before (sessionStorage survives the page's own reloads), and
  // from the runner's answer otherwise.
  let TEST = sessionStorage.getItem("jwOrcTest") === "1";
  let blocked = 0;
  const SUBMIT_TEXT = /^(submit|submit application|submit my application|send|send application|apply|apply now and submit|finish|complete|complete application|confirm and submit)$/i;
  function submitLike(target) {
    const b = target && target.closest ? target.closest("button, [role=button], input[type=submit], input[type=button], a") : null;
    if (!b) return false;
    if (b.matches(".apply-flow-pagination__submit-button, [data-qa*='submit' i], [class*='submit-button']")) return true;
    return SUBMIT_TEXT.test(textOf(b));
  }
  function lastPageVisible() {
    if ([...document.querySelectorAll(".apply-flow-pagination__submit-button")].some(visible)) return true;
    // Easy-apply (one page, Verisk): its own Submit button, outside the multi-page footer.
    return /\/easy-apply/.test(location.pathname) && [...document.querySelectorAll("button, input[type=submit]")].some((b) => visible(b) && submitLike(b));
  }
  function guard(e) {
    if (!TEST) return;
    let hit = false;
    if (e.type === "submit") hit = e.submitter ? submitLike(e.submitter) : lastPageVisible();
    else if (e.type === "keydown") hit = /^(Enter| |Spacebar)$/.test(e.key) && submitLike(e.target);
    else hit = submitLike(e.target);
    if (!hit) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    blocked++;
    if (blocked <= 3) trace("blocked-submit", { event: e.type, button: textOf(e.target?.closest?.("button, [role=button], input, a")).slice(0, 60) });
  }
  for (const ev of ["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "keydown", "submit"]) window.addEventListener(ev, guard, true);
  /** Click an element, never a Submit button. */
  function click(el) {
    if (!el) return false;
    if (submitLike(el)) throw new Error("refused: that is a Submit button");
    el.scrollIntoView?.({ block: "center" });
    el.click();
    return true;
  }

  // ── Runner messages ────────────────────────────────────────────────────────
  let JOB = null;
  const t0 = Date.now();
  let seq = 0;
  function trace(kind, data) {
    if (!JOB) return;
    sendMsg({ type: "ORC_TRACE", kind, seq: ++seq, ms: Date.now() - t0, data: { ...data, page: location.href.slice(0, 300) } });
  }
  let finished = false;
  function finish(status, note, extra = {}) {
    if (finished) return;
    finished = true;
    log("result:", status, note);
    const send = () => sendMsg({ type: "ORC_RESULT", status, note: String(note || "").slice(0, 500), ms: Date.now() - t0, blocked, pages: pageNo, ...extra });
    // Auto-apply: the outcome goes in JobWatch's records first (the tab may close as soon as the result is in).
    // Without it a run that stopped early stayed "in progress" on the Applications page (2026-12-11: 20 Oracle runs).
    if (!AUTO) return send();
    return recordOutcome(status, String(note || "")).catch(() => {}).finally(send);
  }
  // Notes the background reads too (background.js ORC_GMAIL, ORC_BLOCKED).
  const GMAIL_NOTE = "Gmail needs reconnecting in the JobWatch popup: Oracle's PIN email could not be read";
  const BLOCKED = /CAPTCHA|bot check|rate limit/i;
  let filledNeeds = -1; // needs in the last "filled" record of this run (-1: none written)
  function recordOutcome(status, note) {
    if (["submitted", "skipped", "review"].includes(status)) return Promise.resolve();
    if (/^job closed/i.test(note)) return ledger("dismiss", { reason: "the posting is closed" });
    if (status === "error" || BLOCKED.test(note) || note.startsWith(GMAIL_NOTE)) return ledger("error", { error: note });
    // needs_attention: the detailed list when one was just written, else this note as the one item.
    if (filledNeeds > 0) return Promise.resolve();
    return ledger("filled", { needsAttention: [{ label: "The page", note: note.slice(0, 300) }] });
  }

  // ── Auto-apply (2026-12-11) ────────────────────────────────────────────────
  // In a tab the auto-apply runner opened for an Oracle job (the background answers ORC_TEST_JOB with auto: true):
  // the same steps as a test run, the application kept in JobWatch's records like every other board's (start,
  // filled, submitted: APPLICATION_EVENT), and on the last page Submit is pressed when nothing is left for the person.
  let AUTO = false;
  const ANSWERS = {}; // every field filled on every page, for the Applications page
  let answerOrder = 0;
  const POD = location.hostname.split(".")[0].toLowerCase();
  // The key functions/lib/apply/ledger.cjs formKeyFromUrl gives the same job: oracle|<pod>|<requisition id>.
  const formKeyNow = () => ({ formKey: `oracle|${POD}|${String(JOB?.id || "")}`, source: "oracle", org: POD, postingId: String(JOB?.id || ""), applyUrl: JOB?.url || location.href.split("#")[0], jobId: JOB?.jobId || "" });
  function ledger(event, extra = {}) {
    if (!AUTO || !JOB?.id) return Promise.resolve({ ok: false, error: "not an auto-apply tab" });
    if (event === "filled") filledNeeds = Array.isArray(extra.needsAttention) ? extra.needsAttention.length : 0;
    const meta = event === "start" ? { jobTitle: JOB.title || "", companyName: JOB.companyName || "" } : { jobTitle: JOB.title || "", companyName: JOB.companyName || "", answersLog: ANSWERS, filledCount: Object.values(ANSWERS).filter((a) => a.source !== "empty").length, flow: "engine", schemaSource: "oracle-dom" };
    return sendMsg({ type: "APPLICATION_EVENT", event, ...formKeyNow(), ...meta, ...extra });
  }
  const SUBMITTED_KEY = "jwOrcSubmitPressed";
  const submitPressed = () => !!JOB?.jobId && sessionStorage.getItem(SUBMITTED_KEY) === JOB.jobId;
  async function submittedNow(how) {
    trace("submitted", { how, url: location.href.slice(0, 300) });
    const r = await ledger("submitted");
    if (!r?.ok) log("ledger(submitted) failed:", r?.error);
    sessionStorage.removeItem(SUBMITTED_KEY);
    return finish("submitted", `submitted (${how})`);
  }

  // ── Reading the page ───────────────────────────────────────────────────────
  const SPINNERS = ".apply-flow-pagination__spinner, spinner .spinner, dot-loader, .dot-loader, indeterminate-progress-bar, .app-loader, .loading-overlay, .oj-progress-circle";
  const busyNow = () => [...document.querySelectorAll(SPINNERS)].some(visible);
  async function settle(max = 15000) {
    const end = Date.now() + max;
    let quiet = 0;
    while (Date.now() < end) {
      if (busyNow()) { quiet = 0; await sleep(400); continue; }
      quiet += 400;
      if (quiet >= 1200) return true;
      await sleep(400);
    }
    return false;
  }
  function pageKind() {
    const body = (document.body?.innerText || "").slice(0, 6000);
    if ([...document.querySelectorAll("input[name='primary-email'], input[id^='primary-email']")].some(visible)) return "email";
    if ([...document.querySelectorAll(".pin-code-input__input, input[id^='pin-code-']")].some(visible)) return "pin";
    // Easy-apply's "Welcome Back <name>: we have the profile you shared on …" (Verisk): use that profile.
    if (/welcome back/i.test(body) && [...document.querySelectorAll("button, [role=button], a")].some((b) => visible(b) && /^use (my )?profile\b/i.test(textOf(b)))) return "welcome";
    if (/confirm your identity/i.test(body) && /verify your last name/i.test(body) && [...document.querySelectorAll("input")].some((i) => visible(i) && !/email/i.test(i.name || i.id || ""))) return "identity";
    if (/you('ve| have)? already applied|existing (application|submission)|already submitted an application/i.test(body) && !document.querySelector(".apply-flow-block")) return "existing";
    if (/job (is )?no longer available|this job has expired|job (posting )?(was )?not found|page not found|requisition is no longer/i.test(body)) return "closed";
    // Easy-apply's "Let's make this quick: drop your resume here … You can also manually fill out your application"
    // (Computershare): the manual form, where the résumé is uploaded like on any other.
    if ([...document.querySelectorAll("a.quick-apply-flow__manually--link, .quick-apply-flow__manually a")].some(visible) && !document.querySelector(".apply-flow-block")) return "chooser";
    if ([...document.querySelectorAll("iframe[src*='hcaptcha'], iframe[title*='hCaptcha' i], .h-captcha")].some(visible)) return "captcha";
    if ([...document.querySelectorAll(".apply-flow-block, .apply-flow-section, .apply-flow-pagination")].some(visible)) return "form";
    if (/thank you for (applying|your application)|application (has been )?submitted/i.test(body)) return "thanks";
    if ([...document.querySelectorAll("button.apply-now-button")].some(visible)) return "posting";
    return "loading";
  }
  function pageTitle() {
    const h = [...document.querySelectorAll(".apply-flow-header h1, .apply-flow-header h2, .apply-flow-section__title, .apply-flow-navigation-multipage [aria-current], h1, h2")].find(visible);
    return textOf(h).slice(0, 120);
  }
  function pageErrors() {
    const out = [];
    for (const el of document.querySelectorAll(".input-row__validation, .apply-flow-pagination__error-message, .pin-code-error, [role=alert], .oj-message-content, .notification--error, .apply-flow-block__error")) {
      if (!visible(el)) continue;
      const t = textOf(el);
      if (!t || t.length > 300) continue;
      let row = el.closest(".input-row, .datepicker-row, [data-jw-orc]");
      // A message outside its field's row: the field that names it in aria-describedby (Crawford).
      if (!row && el.id) row = document.querySelector(`[aria-describedby~="${CSS.escape(el.id)}"]`)?.closest(".input-row, .datepicker-row, [data-jw-orc]") || null;
      const partner = !row && el.closest(".inline-partner") ? el.closest(".apply-flow-block") : null;
      out.push({ ...(partner ? { partner: textOf(partner.querySelector(".apply-flow-block__title, h2, h3")).slice(0, 80) || "partner step", partnerButtons: [...partner.querySelectorAll("button, a")].filter(visible).map(textOf).slice(0, 6) } : {}), ...(row ? {} : { ctx: (el.parentElement?.parentElement?.outerHTML || "").replace(/ data-bind="[^"]*"/g, "").replace(/\s+/g, " ").slice(0, 1500) }), label: row ? labelOf(row) : "", text: t, id: row?.getAttribute?.(ID_ATTR) || row?.closest?.(`[${ID_ATTR}]`)?.getAttribute(ID_ATTR) || "" });
    }
    return out.filter((e, i, a) => a.findIndex((x) => x.label === e.label && x.text === e.text) === i);
  }

  function labelOf(row) {
    const lab = row.querySelector(".input-row__label, label.input-row__label, form-element-label label, legend, label");
    let t = textOf(lab) || row.getAttribute("aria-label") || row.querySelector("[aria-label]")?.getAttribute("aria-label") || "";
    if (!t) {
      const block = row.closest(".apply-flow-block");
      t = textOf(block?.querySelector(".apply-flow-block__title, .apply-flow-block-title, h2, h3"));
    }
    return clean(t.replace(/\s*\*\s*$/, "").replace(/\(required\)/i, ""));
  }
  function requiredOf(row) {
    return !!row.querySelector(".input-row__label--required, .cx-select__label--required, [aria-required='true'], [required]")
      || /\*\s*$/.test(textOf(row.querySelector("label, .input-row__label")));
  }
  const ID_ATTR = "data-jw-orc";
  let idCount = 0;
  const slug = (s) => nrm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "field";

  /** Options shown now: those of one control's own list (its aria-controls listbox) when given, else any open list.
   *  (Round 1, 2026-12-10: every list read the first open list's options, "2nd Lt. / Capt." for ZIP Code.) */
  // ("how did you hear" lists open a grid: rows of cells, aria-haspopup="grid".)
  const OPTION_SEL = "[role=option], [role=gridcell], .cx-select__list-item, li.oj-listview-item, .oj-listbox-result, .oj-listbox-result-label";
  function listboxOf(ctl) {
    const id = ctl?.getAttribute?.("aria-controls") || ctl?.getAttribute?.("aria-owns");
    return id ? document.getElementById(id) : null;
  }
  function openOptions(ctl = null) {
    const box = ctl ? listboxOf(ctl) : null;
    // A grid popup Oracle draws without the id the input names (Nokia's City, County, Postal Code): the open list on
    // the page, when the input says it is open (other lists are closed by then).
    const open = ctl && (ctl.getAttribute("aria-expanded") === "true" || document.getElementById(`${ctl.id}-toggle-button`)?.getAttribute("aria-expanded") === "true");
    const scope = box || (ctl ? (open ? document : null) : document);
    if (!scope) return [];
    return [...scope.querySelectorAll(OPTION_SEL)]
      .filter(visible).filter((o) => textOf(o) && !/^(no (results|matches|items)|loading|searching)/i.test(textOf(o)));
  }
  async function waitOptions(ms = 3000, ctl = null) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const o = openOptions(ctl); if (o.length) return o; await sleep(150); }
    return [];
  }
  function closeList(ctl = null) {
    const target = ctl || document.activeElement;
    target?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  }
  async function closeAndWait(ctl) {
    closeList(ctl);
    for (let i = 0; i < 10 && ctl && ctl.getAttribute("aria-expanded") === "true"; i++) {
      if (i === 3) { const tog = document.getElementById(`${ctl.id}-toggle-button`); if (tog && tog.getAttribute("aria-expanded") === "true") tog.click(); }
      await sleep(150);
    }
  }
  /** A real mouse press on an option (React lists choose on mousedown or click). */
  function press(el) {
    if (submitLike(el)) throw new Error("refused: that is a Submit button");
    el.scrollIntoView?.({ block: "nearest" });
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
    el.click();
  }
  /** A select's own control: what opens its list. */
  function selectControl(row) {
    return row.querySelector("input[role=combobox], [role=combobox], oj-select-single input, .oj-select-choice, .cx-select button, .cx-select input, button[aria-haspopup], .input-row__control-container button, input.input-row__control");
  }
  /** The pills a small list shows (cx-select-pills): buttons in the row that are not its own controls. */
  function pillsOf(row) {
    return [...row.querySelectorAll(".cx-select-pills button, .cx-select-pills [role=button], .cx-select-pills [role=checkbox], .cx-select-pills [role=radio], .cx-select-pills [role=option], .pill-form-element button, [class*='pills'] button, [class*='pill'] [role=radio], [class*='pill'] [role=option]")].filter(visible);
  }

  /** Lists still loading: a pill list with no pills yet, a list showing its loading placeholder (up to ms). */
  async function waitLoaded(within = document, ms = 12000) {
    const busy = () => [...within.querySelectorAll("ul.cx-select-pills-container, .cx-select--loading")].filter(visible).some((x) => x.matches(".cx-select--loading") || !x.children.length);
    const end = Date.now() + ms;
    while (Date.now() < end && busy()) await sleep(500);
    return !busy();
  }
  /** Every field on the page now, top to bottom. Options of closed lists are read by opening them (readOptions). */
  async function scan({ readOptions = true, within = document } = {}) {
    if (readOptions) await waitLoaded(within);
    const rows = [...within.querySelectorAll(".input-row, .datepicker-row, .input-row--radiogroup, .file-form-element, resume-upload-button, cover-letter-upload-button, file-form-element, .attachment-upload-button, document-types-upload-button")]
      .filter(visible)
      // The innermost: a wrapper (the résumé button around its row, the phone box around country code and number)
      // gives way to the rows inside it.
      .filter((r, i, all) => !all.some((o) => o !== r && r.contains(o)));
    const fields = [];
    for (const row of rows) {
      if (row.closest(".pin-code-form, .cookie-consent, .app-header")) continue;
      const ctl = row.querySelector("input, textarea, select, [role=combobox], oj-select-single, oj-combobox-one, button");
      // A notice drawn as a row with only a label (Emerson's SMS warning, whose "***" read as required): not a field.
      if (!ctl && !row.matches("resume-upload-button, cover-letter-upload-button, .attachment-upload-button, document-types-upload-button")) continue;
      const nameish = `${ctl?.name || ""} ${ctl?.id || ""} ${labelOf(row)}`;
      if (/honey/i.test(nameish)) continue; // the bot trap
      let type = "text";
      let options = [];
      const fileInput = row.querySelector("input[type=file]");
      const radios = [...row.querySelectorAll("input[type=radio]")];
      const checks = [...row.querySelectorAll("input[type=checkbox]")];
      if (fileInput) type = "file";
      else if (row.querySelector(".phone-row, input[type=tel]")) type = "tel";
      // Oracle's address block (geo hierarchy): Address Line 1 is a street search (Oracle Maps), ZIP Code a search list
      // ("94109, San Francisco, San Francisco, CA") that fills City, State and County.
      else if (row.matches(".geo-hierarchy-form-element") || row.querySelector(".geo-hierarchy-form-element")) type = "typeahead";
      else if (row.matches(".datepicker-row") || row.querySelector(".datepicker-row__input, .datepicker-row, .input-row-composite__inputs")) type = "date";
      else if (radios.length) {
        type = "radio";
        options = radios.map((r) => ({ label: textOf(document.querySelector(`label[for="${CSS.escape(r.id)}"]`)) || r.value, value: r.value || r.id }));
      } else if (checks.length === 1 && !row.querySelector("[role=combobox]")) type = "yesno";
      else if (checks.length > 1) { type = "checkbox"; options = checks.map((c) => ({ label: textOf(document.querySelector(`label[for="${CSS.escape(c.id)}"]`)) || c.value, value: c.value || c.id })); }
      else if (row.querySelector("textarea")) type = "textarea";
      else if (row.matches(".input-row--has-picker") || row.querySelector("oj-select-single, [role=combobox][aria-haspopup='listbox'], .cx-select")) {
        type = "select";
        const pills = pillsOf(row);
        if (pills.length) options = pills.map((p) => ({ label: textOf(p), value: textOf(p) }));
      } else if (row.querySelector("oj-combobox-one, .input-row__search-input, [role=combobox]")) type = "typeahead";
      else {
        const inp = row.querySelector("input");
        const t = (inp?.type || "text").toLowerCase();
        type = t === "email" ? "email" : t === "tel" || /phone/i.test(nameish) ? "tel" : t === "number" ? "number" : t === "url" ? "url" : "text";
      }
      let id = row.getAttribute(ID_ATTR);
      if (!id) { id = `${slug(labelOf(row))}:${type}#${++idCount}`; row.setAttribute(ID_ATTR, id); }
      const st = stateOf(row, type);
      // "Y" / "N" are sent as "Yes" / "No" (the answer engine reads words).
      if (options.length === 2 && options.every((o) => /^[yn]$/i.test(o.label))) options = options.map((o) => ({ label: /^y/i.test(o.label) ? "Yes" : "No", value: o.value }));
      const f = { id, label: labelOf(row) || (type === "file" ? "Resume" : ""), type, required: requiredOf(row), options, filled: st.filled, current: st.text, section: textOf(row.closest(".apply-flow-block")?.querySelector(".apply-flow-block__title, .apply-flow-block-title")).slice(0, 80) };
      if (!f.label) continue;
      fields.push(f);
    }
    if (readOptions) {
      for (const f of fields.filter((x) => x.type === "select" && !x.options.length)) {
        const row = rowOf(f.id);
        const c = row && selectControl(row);
        if (!c) continue;
        try {
          click(c);
          let opts = await waitOptions(2500, c);
          // Slow to open (a grid list, Citizens): its arrow button, and longer.
          if (!opts.length) { const tog = document.getElementById(`${c.id}-toggle-button`); if (tog) { tog.click(); opts = await waitOptions(5000, c); } }
          f.options = opts.slice(0, 200).map((o) => ({ label: textOf(o), value: textOf(o) }));
        } catch (_) { /* read as a closed list */ }
        await closeAndWait(c);
        await sleep(150);
        // A list that opened on an earlier read keeps its options: one read while Oracle redraws the section shows
        // none, and as a search list it was typed "5.8" and wiped "5-10 Years" (Emerson, 2026-12-15).
        const mem = `${f.section}|${f.label}`;
        if (f.options.length) optionMemory.set(mem, f.options);
        else if (optionMemory.has(mem)) f.options = optionMemory.get(mem);
        // A list that shows nothing until typed into (a search list): asked for as a typed answer, then picked.
        if (!f.options.length) { f.type = "typeahead"; f.searchList = true; }
      }
    }
    return fields;
  }
  const rowOf = (id) => document.querySelector(`[${ID_ATTR}="${CSS.escape(id)}"]`);
  const optionMemory = new Map(); // "section|label" -> the options a list showed when it opened
  function stateOf(row, type) {
    if (type === "file") {
      const names = [...row.querySelectorAll(".file-upload__filename, .attachment-list-item__name, [class*='file-name'], [class*='filename'], .document-types-attachment-list-item")].map(textOf).filter(Boolean);
      return { filled: names.length > 0 || !!row.querySelector("input[type=file]")?.files?.length, text: names.join("; ") };
    }
    if (type === "radio") { const on = row.querySelector("input[type=radio]:checked"); return { filled: !!on, text: on ? textOf(document.querySelector(`label[for="${CSS.escape(on.id)}"]`)) : "" }; }
    if (type === "yesno") { const c = row.querySelector("input[type=checkbox]"); return { filled: !!c?.checked, text: c?.checked ? "checked" : "" }; }
    if (type === "checkbox") { const on = [...row.querySelectorAll("input[type=checkbox]:checked")]; return { filled: on.length > 0, text: on.map((c) => textOf(document.querySelector(`label[for="${CSS.escape(c.id)}"]`))).join("; ") }; }
    if (type === "select") {
      const pillOn = pillsOf(row).filter((p) => p.getAttribute("aria-pressed") === "true" || p.getAttribute("aria-checked") === "true" || p.getAttribute("aria-selected") === "true" || /selected|active|checked/i.test(p.className));
      if (pillOn.length) return { filled: true, text: pillOn.map(textOf).join("; ") };
      // A "check all that apply" list shows its picks as chips under the box.
      const chips = [...row.querySelectorAll(".cx-multi-select-pill__values li, .cx-multi-select-pill__values [class*='pill']")].map(textOf).filter(Boolean);
      if (chips.length) return { filled: true, text: chips.join("; ") };
      const ctl = row.querySelector("input[role=combobox]");
      const shown = clean(ctl?.value) || textOf(row.querySelector(".oj-select-chosen, .cx-select__value, .oj-select-choice, [role=combobox], input.input-row__control, [class*='single-value'], [class*='selected-value']"));
      return { filled: !!shown && !/^(select|choose|--)/i.test(shown), text: shown };
    }
    if (type === "typeahead" || type === "tel") {
      const inp = row.querySelector(type === "tel" ? "input[type=tel], .phone-row__number input" : "input[role=combobox], input:not([type=hidden])");
      return { filled: !!clean(inp?.value), text: clean(inp?.value).slice(0, 300) };
    }
    if (type === "date") {
      const parts = [...row.querySelectorAll("input, [role=combobox]")].map((x) => clean(x.value || textOf(x))).filter((x) => x && !/^(mm|dd|yyyy|month|day|year|select)/i.test(x));
      return { filled: parts.length >= 2, text: parts.join("/") };
    }
    const inp = row.querySelector("textarea, input:not([type=hidden])");
    return { filled: !!clean(inp?.value), text: clean(inp?.value).slice(0, 300) };
  }

  // ── Filling ────────────────────────────────────────────────────────────────
  function setNative(el, value) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function typeInto(el, value) {
    el.focus();
    setNative(el, "");
    setNative(el, String(value));
    el.dispatchEvent(new KeyboardEvent("keyup", { key: "a", bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: false }));
    el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  }
  /** Type into a search box key by key, so a React list searches as a person typing would. */
  function typeSearch(el, value) {
    el.focus();
    setNative(el, "");
    const v = String(value);
    for (let i = 1; i <= v.length; i++) {
      setNative(el, v.slice(0, i));
      el.dispatchEvent(new KeyboardEvent("keydown", { key: v[i - 1], bubbles: true }));
      el.dispatchEvent(new KeyboardEvent("keyup", { key: v[i - 1], bubbles: true }));
    }
  }
  /** A row's markup, small: for the trace when a field did not take its answer. */
  function rowHtml(row) {
    if (!row) return "";
    const c = row.cloneNode(true);
    c.querySelectorAll("script, style, svg, img").forEach((n) => n.remove());
    return c.outerHTML.replace(/ data-bind="[^"]*"/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").slice(0, 4000);
  }
  /** The best option for a wanted answer: exact, then starts with, then holds every word. */
  function bestOption(opts, want, alternates = []) {
    // A Yes/No list written "Y" / "N" (Butler).
    const yn = /^(yes|no)$/i.test(String(want || "").trim()) ? [String(want).trim()[0]] : [];
    for (const w of [want, ...alternates, ...yn].filter(Boolean)) {
      const n = nrm(w);
      const exact = opts.find((o) => nrm(textOf(o)) === n);
      if (exact) return exact;
      const starts = opts.filter((o) => nrm(textOf(o)).startsWith(n));
      if (starts.length === 1) return starts[0];
      const words = n.split(/[^a-z0-9]+/).filter((x) => x.length >= 2);
      const all = opts.filter((o) => words.length && words.every((x) => nrm(textOf(o)).includes(x)));
      if (all.length) return all.sort((a, b) => textOf(a).length - textOf(b).length)[0];
    }
    return null;
  }
  const STATE_CODES = { alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY", "district of columbia": "DC" };
  const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  function dateParts(v) {
    const s = String(v || "").trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return { y: m[1], m: +m[2], d: +m[3] };
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (m) return { y: m[3], m: +m[1], d: +m[2] };
    m = s.match(/^(\d{1,2})\/(\d{4})$/); if (m) return { y: m[2], m: +m[1], d: 1 };
    m = s.match(/^([a-z]+)\s+(\d{4})$/i); if (m) { const i = MONTHS.indexOf(m[1].toLowerCase()); if (i >= 0) return { y: m[2], m: i + 1, d: 1 }; }
    return null;
  }
  async function pickFromList(row, want, alternates = []) {
    const pills = pillsOf(row);
    if (pills.length) {
      const p = bestOption(pills, want, alternates);
      if (!p) return { ok: false, error: "no matching pill", seen: pills.map(textOf).slice(0, 12) };
      // Pill buttons (role=radio, aria-checked) take a full mouse press; a bare click left Rice's Yes/No unanswered.
      const on = () => p.getAttribute("aria-checked") === "true" || p.getAttribute("aria-pressed") === "true" || /selected|checked|active/i.test(p.className);
      press(p); await sleep(400);
      if (!on()) { p.focus(); p.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true })); p.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true })); await sleep(300); }
      if (!on()) { p.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true })); await sleep(300); }
      return { ok: on(), picked: textOf(p), ...(on() ? {} : { error: "pill pressed but not checked", html: rowHtml(row) }) };
    }
    const c = selectControl(row);
    if (!c) return { ok: false, error: "no list control" };
    click(c);
    let opts = await waitOptions(3000, c);
    // A searchable list: type the answer to narrow it.
    if ((!opts.length || !bestOption(opts, want, alternates)) && c.tagName === "INPUT") { typeSearch(c, want); await sleep(1200); opts = await waitOptions(4000, c); }
    // A search list that knows the answer by another name ("Masters" for "Master of Science"): those names typed in turn.
    for (const alt of alternates.slice(0, 5)) {
      if (bestOption(opts, want, alternates) || c.tagName !== "INPUT") break;
      typeSearch(c, alt); await sleep(1000); opts = await waitOptions(3000, c);
    }
    const o = bestOption(opts, want, alternates);
    if (!o) { const seen = opts.map(textOf).slice(0, 15); await closeAndWait(c); return { ok: false, error: "no matching option", seen }; }
    press(o.closest("[role=option], [role=gridcell], li") || o);
    await sleep(500);
    if (c.getAttribute("aria-expanded") === "true") await closeAndWait(c);
    const st = stateOf(row, "select");
    return { ok: st.filled, picked: textOf(o), shown: st.text, ...(st.filled ? {} : { error: "picked but the box stayed empty", html: rowHtml(row) }) };
  }
  /** The row of a field that Oracle drew again (its mark is lost): the visible row with the same label. */
  function rowByLabel(label) {
    if (!label) return null;
    const rows = [...document.querySelectorAll(".input-row, .datepicker-row, .file-form-element, resume-upload-button, cover-letter-upload-button, file-form-element, .attachment-upload-button")].filter(visible);
    return rows.filter((r) => labelOf(r) === label).pop() || null;
  }
  async function applyFill(f, pkg) {
    let row = rowOf(f.path);
    if (!row) { row = rowByLabel(f.label); if (row) row.setAttribute(ID_ATTR, f.path); }
    // Redrawn after a failed profile import (Cantor Fitzgerald): a moment, then the page is read again.
    if (!row && f.kind !== "file") { await settle(5000); await sleep(1500); row = rowByLabel(f.label); if (row) row.setAttribute(ID_ATTR, f.path); }
    // An upload is found by its label below, whatever became of its row.
    if (!row && f.kind === "file") row = document.body;
    if (!row) return { ok: false, error: "field not on page" };
    const want = Array.isArray(f.values) ? f.values[0] : f.value;
    try {
      if (f.kind === "file") {
        // Oracle redraws its upload button (resume-upload-button / cover-letter-upload-button) and our mark goes with
        // it: the input is found again by its label ("Upload Resume", "Upload Cover Letter").
        let input = row.querySelector("input[type=file]");
        let addSeen = "", dropSeen = "";
        if (!input || !input.isConnected) {
          const want = nrm(f.label).replace(/^upload\s+/, "");
          const lab = [...document.querySelectorAll("label.file-form-element__label, label[for]")].find((l) => nrm(textOf(l)) === nrm(f.label))
            || [...document.querySelectorAll("label.file-form-element__label")].find((l) => nrm(textOf(l)).includes(want));
          input = lab ? document.getElementById(lab.getAttribute("for")) : null;
          // By its component when the label moved (St. Olaf's cover letter: "no file input").
          if (!input) input = document.querySelector(/cover/i.test(f.label) ? "cover-letter-upload-button input[type=file]" : /resume|cv/i.test(f.label) ? "resume-upload-button input[type=file]" : "nothing-matches") || null;
        }
        const b64 = f.file === "cover" ? pkg.coverB64 : pkg.resumeB64;
        const name = f.file === "cover" ? pkg.coverName : pkg.resumeName;
        if (!input && b64) {
          // A button that makes its file input only when pressed and opens the system dialog (Bank Street, St. Olaf):
          // pressed with the page-world helper armed (content/oracle-main.js), which keeps that input instead of
          // opening the dialog.
          const comp = /cover/i.test(f.label) ? "cover-letter-upload-button" : /resume|cv/i.test(f.label) ? "resume-upload-button" : "";
          const add = [...document.querySelectorAll("button, [role=button], a")].find((b) => visible(b) && new RegExp(`(add|upload|attach)\\b.{0,20}${f.file === "cover" || /cover/i.test(f.label) ? "cover letter" : "(resume|cv)"}`, "i").test(textOf(b)) && !submitLike(b))
            || (comp ? [...document.querySelectorAll(`${comp} button, ${comp} [role=button], ${comp} a`)].find((b) => visible(b) && !submitLike(b)) : null);
          addSeen = add ? textOf(add).slice(0, 60) || add.className?.slice?.(0, 60) || add.tagName : "none";
          if (add) {
            document.querySelectorAll("[data-jw-orc-picked]").forEach((x) => x.removeAttribute("data-jw-orc-picked"));
            document.documentElement.setAttribute("data-jw-orc-arm", "1");
            click(add);
            for (let i = 0; i < 8 && !input; i++) {
              await sleep(400);
              input = document.querySelector("input[type=file][data-jw-orc-picked]") || (comp && document.querySelector(`${comp} input[type=file]`)) || null;
            }
            document.documentElement.removeAttribute("data-jw-orc-arm");
            if (!input) input = [...document.querySelectorAll("input[type=file]")].pop() || null;
          }
        }
        // No input at all: Oracle's upload box also takes a dropped file (its drop handler reads
        // event.dataTransfer.files), so the file is dropped on it.
        if (!input && b64) {
          const comp = /cover/i.test(f.label) ? "cover-letter-upload-button" : /resume|cv/i.test(f.label) ? "resume-upload-button" : "";
          const own = rowOf(f.path) || rowByLabel(f.label);
          const zone = (comp && document.querySelector(`${comp} .attachment-upload-button, ${comp} .attachment-upload-button-mobile`))
            || own?.querySelector(".attachment-upload-button, .attachment-upload-button-mobile, [class*='drag-and-drop']")
            || own?.closest(".attachment-upload-button") || null;
          if (zone) {
            const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
            const dt = new DataTransfer();
            dt.items.add(new File([bytes], (f.file === "cover" ? pkg.coverName : pkg.resumeName) || "resume.pdf", { type: "application/pdf" }));
            for (const type of ["dragenter", "dragover", "drop"]) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
            const base = nrm(String((f.file === "cover" ? pkg.coverName : pkg.resumeName) || "").replace(/\.[a-z0-9]+$/i, "")).slice(0, 24);
            const box = zone.closest(comp || ".apply-flow-block") || zone.closest(".apply-flow-block") || document.body;
            for (let i = 0; i < 40; i++) {
              await sleep(750);
              if (base && nrm(box.innerText || "").includes(base)) return { ok: true, picked: f.file === "cover" ? pkg.coverName : pkg.resumeName, verified: true, via: "dropped" };
            }
            dropSeen = "dropped, not shown";
          } else dropSeen = "no drop zone";
        }
        if (!input || !b64) {
          const own = rowOf(f.path) || rowByLabel(f.label);
          const comp = /cover/i.test(f.label) ? document.querySelector("cover-letter-upload-button") : /resume|cv/i.test(f.label) ? document.querySelector("resume-upload-button") : null;
          const near = own && own !== document.body ? own : comp || [...document.querySelectorAll("[class*='upload']")].filter(visible).find((x) => nrm(x.innerText || "").includes(nrm(f.label).replace(/^upload\s+/, "")));
          return { ok: false, error: b64 ? "no file input" : "no resume bytes", add: addSeen, drop: dropSeen, html: near ? rowHtml(near.parentElement || near) : "", inputs: [...document.querySelectorAll("input[type=file]")].map((i) => `${i.id}|${i.closest("[class]")?.className?.slice?.(0, 60)}`).slice(0, 8) };
        }
        const section = input.closest(".file-upload-wrapper__section, resume-upload-button, cover-letter-upload-button") || input.closest(".apply-flow-block")
          || (input.hasAttribute("data-jw-orc-picked") && document.querySelector(/cover/i.test(f.label) ? "cover-letter-upload-button" : /resume|cv/i.test(f.label) ? "resume-upload-button" : "nothing-matches")?.closest(".apply-flow-block")) || document.body;
        const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], name || "resume.pdf", { type: "application/pdf" }));
        input.files = dt.files;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        // Attached only when the page shows the file (its name in the upload section) or says why not; up to 20 s.
        const base = nrm(String(name || "").replace(/\.[a-z0-9]+$/i, "")).slice(0, 24);
        for (let i = 0; i < 40; i++) {
          await sleep(750);
          const sec = section.isConnected ? section : document.body;
          // "Uploading..." and "Loading screen" are progress, not a refusal.
          const errs = [...sec.querySelectorAll("[id^='file-upload-errors'], .attachment-upload-button__error, [role=alert]")].map(textOf).filter((t) => t && !/uploading|loading|please wait|^saved\.?$|^saving/i.test(t));
          if (errs.length) return { ok: false, error: `upload refused: ${errs.join("; ").slice(0, 160)}`, picked: name };
          if (base && nrm(sec.innerText || "").includes(base)) return { ok: true, picked: name, verified: true };
        }
        return { ok: false, error: "the page did not show the uploaded file", picked: name, html: rowHtml(section.isConnected ? section : row) };
      }
      const type = fieldTypes.get(f.path) || "";
      if (type === "tel") {
        // The country code list first ("United States +1"), then the national number in its own box.
        const prefix = row.querySelector(".phone-row__prefix");
        const code = prefix?.querySelector("input[role=combobox]");
        if (prefix && code && !clean(code.value)) await pickFromList(prefix, "United States", ["United States +1", "+1", "US"]).catch(() => null);
        const num = row.querySelector("input[type=tel], .phone-row__number input");
        if (!num) return { ok: false, error: "no phone box" };
        const digits = String(want || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
        typeInto(num, digits);
        await sleep(300);
        return { ok: !!clean(num.value), picked: `${clean(code?.value)} ${num.value}`.trim() };
      }
      if (type === "radio") {
        const radios = [...row.querySelectorAll("input[type=radio]")];
        const labels = radios.map((r) => document.querySelector(`label[for="${CSS.escape(r.id)}"]`)).filter(Boolean);
        const l = bestOption(labels, String(want));
        if (!l) return { ok: false, error: "no matching option", seen: labels.map(textOf) };
        click(l); await sleep(250);
        return { ok: true, picked: textOf(l) };
      }
      if (type === "yesno") {
        const c = row.querySelector("input[type=checkbox]");
        const on = /^(yes|true|checked|1|agree|i agree)/i.test(String(want));
        if (c && c.checked !== on) click(document.querySelector(`label[for="${CSS.escape(c.id)}"]`) || c);
        await sleep(200);
        return { ok: !!c && c.checked === on, picked: c?.checked ? "checked" : "unchecked" };
      }
      if (type === "checkbox") {
        const wants = Array.isArray(f.values) ? f.values : [want];
        const boxes = [...row.querySelectorAll("input[type=checkbox]")];
        const picked = [];
        for (const w of wants) {
          const labs = boxes.map((b) => document.querySelector(`label[for="${CSS.escape(b.id)}"]`)).filter(Boolean);
          const l = bestOption(labs, String(w));
          const box = l && boxes.find((b) => b.id === l.getAttribute("for"));
          if (box && !box.checked) { click(l); await sleep(200); }
          if (box) picked.push(textOf(l));
        }
        return { ok: picked.length > 0, picked: picked.join("; ") };
      }
      if (type === "select") return await pickFromList(row, String(want), f.alternates || []);
      if (type === "date") {
        const p = dateParts(want);
        if (!p) return { ok: false, error: `not a date: ${want}` };
        const out = [];
        for (const part of row.querySelectorAll(".datepicker-row__input, .input-row-composite__input")) {
          const cls = part.className;
          const which = /--month|month/i.test(cls) ? "m" : /--day|day/i.test(cls) ? "d" : /--year|year/i.test(cls) ? "y" : "";
          if (!which) continue;
          const val = which === "m" ? p.m : which === "d" ? p.d : p.y;
          const text = part.querySelector("input:not([role=combobox])");
          if (text && !part.querySelector("[role=combobox], .cx-select, button")) { typeInto(text, String(val)); out.push(val); continue; }
          const r = await pickFromList(part, which === "m" ? MONTHS[p.m - 1].replace(/^./, (c) => c.toUpperCase()) : String(val), which === "m" ? [MONTHS[p.m - 1].slice(0, 3), String(p.m), String(p.m).padStart(2, "0")] : [String(val).padStart(2, "0")]);
          if (!r.ok && text) { typeInto(text, String(val)); out.push(val); } else out.push(r.picked || "");
        }
        // A single text box ("MM/DD/YYYY").
        if (!out.length) { const inp = row.querySelector("input"); if (inp) { typeInto(inp, `${String(p.m).padStart(2, "0")}/${String(p.d).padStart(2, "0")}/${p.y}`); out.push(inp.value); } }
        return { ok: out.length > 0, picked: out.join("/") };
      }
      if (type === "typeahead") {
        // A list still loading shows a placeholder (Country: "cx-select--loading"): wait for its box.
        let inp = null;
        for (let i = 0; i < 80 && !inp; i++) {
          inp = row.querySelector("input[role=combobox]") || row.querySelector("input:not([type=hidden])");
          if (!inp) { await sleep(500); row = rowOf(f.path) || row; }
        }
        if (!inp) return { ok: false, error: "no input (the list did not load)", html: rowHtml(row) };
        if (stateOf(row, "typeahead").filled && nrm(stateOf(row, "typeahead").text).includes(nrm(want))) return { ok: true, picked: inp.value, kept: true };
        const geo = row.matches(".geo-hierarchy-form-element") || !!row.querySelector(".geo-hierarchy-form-element");
        const zip = /zip|postal/i.test(f.label || "");
        typeSearch(inp, String(want));
        await sleep(geo ? 2000 : 1200);
        let opts = await waitOptions(geo ? 6000 : 4000, inp);
        // The address form can still be loading after Country is set (Flagler: every address list empty): once more.
        if (geo && !opts.length) { await settle(8000); await sleep(2500); typeSearch(inp, String(want)); await sleep(2500); opts = await waitOptions(8000, inp); }
        // ZIP: the option that starts with the code; a street: the suggestion that holds the number and street name.
        // In the address block a suggestion must also name the Profile's own city (or ZIP): "1025 Sutter St" took
        // Folsom, CA and "94109" could take a neighbour (2026-12-10, Baylor: City Folsom, County Sacramento).
        const home = geoHome();
        const inHome = (x) => !geo || !home.city || nrm(textOf(x)).includes(nrm(home.city)) || (home.zip && nrm(textOf(x)).includes(home.zip));
        const street = geo && /address line 1|street/i.test(f.label || "");
        const county = geo && /county/i.test(f.label || "");
        const stateBox = geo && /^state\b|province/i.test(f.label || "");
        // A street suggestion must carry the Profile's ZIP: "1025 SUTTER STREET, SAN FRANCISCO BAY AREA, CALIFORNIA,
        // 94590" names San Francisco yet is Vallejo (2026-12-10, round 6). None: the street stays typed, the ZIP list
        // does the rest.
        // Two cities of one name ("San Francisco, San Mateo, CA" / "San Francisco, San Francisco, CA"): the one in the
        // Profile's county. Picking a City fills County and State: the shorter, wrong one made County San Mateo and
        // the ZIP 94109 then matched nothing (JPMorgan Chase, the first Oracle auto-apply, 2026-12-11).
        const byCounty = (list) => {
          if (!geo || !/^city\b|\btown\b/i.test(f.label || "") || !home.county || list.length < 2) return list;
          const c = nrm(home.county).replace(/ county$/, "");
          const hit = list.filter((x) => nrm(textOf(x)).split(",").slice(1).some((part) => part.trim().replace(/ county$/, "") === c));
          return hit.length ? hit : list;
        };
        const streetWords = String(want).toLowerCase().replace(/\bst\b/, "").split(/\s+/).filter((w) => w.length >= 2);
        const alts = [...(f.alternates || []), ...(stateBox ? [STATE_CODES[nrm(want)] || ""] : []), ...(county && home.city ? [home.city] : [])].filter(Boolean);
        const o = zip
          ? opts.find((x) => nrm(textOf(x)).startsWith(nrm(want)) && inHome(x))
          : street
            ? (home.zip ? opts.find((x) => nrm(textOf(x)).includes(home.zip) && streetWords.every((w) => nrm(textOf(x)).includes(w))) : null)
            : county || stateBox
              ? bestOption(opts, String(want), alts) || (opts.length === 1 ? opts[0] : null)
              : bestOption(byCounty(opts.filter(inHome)), String(want), alts) || (opts.length === 1 && inHome(opts[0]) ? opts[0] : null);
        if (o) {
          press(o.closest("[role=option], [role=gridcell], li") || o);
          await sleep(geo ? 2500 : 600);
          await settle(6000);
          const st = stateOf(row, "typeahead");
          return { ok: st.filled, picked: textOf(o), shown: st.text, ...(st.filled ? {} : { error: "picked but the box stayed empty", html: rowHtml(row) }) };
        }
        // A list that does not search by typing: opened with its arrow button, the answer picked from all of it.
        if (!street && !zip) {
          const tog = document.getElementById(`${inp.id}-toggle-button`);
          if (tog) {
            setNative(inp, ""); await sleep(300);
            tog.click();
            const all = await waitOptions(5000, inp);
            const m = bestOption(all, String(want), alts);
            if (m) { press(m.closest("[role=option], [role=gridcell], li") || m); await sleep(700); const st2 = stateOf(row, "typeahead"); if (st2.filled) return { ok: true, picked: textOf(m), shown: st2.text, via: "full list" }; }
            await closeAndWait(inp);
          }
        }
        // Other names typed in turn (a degree list), when the answer itself found nothing.
        if (!street && !zip) {
          for (const alt of (f.alternates || []).slice(0, 5)) {
            typeSearch(inp, alt); await sleep(1000);
            const more = await waitOptions(3000, inp);
            const m = bestOption(more, alt) || (more.length === 1 ? more[0] : null);
            if (m) { press(m.closest("[role=option], [role=gridcell], li") || m); await sleep(600); const st2 = stateOf(row, "typeahead"); if (st2.filled) return { ok: true, picked: textOf(m), shown: st2.text, via: alt }; }
          }
        }
        // No suggestion taken: the list is closed with the typed text kept (a street) or emptied (a list).
        await closeAndWait(inp);
        inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
        inp.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        await sleep(400);
        const st = stateOf(row, "typeahead");
        return { ok: st.filled, picked: inp.value, typedOnly: true, seen: opts.map(textOf).slice(0, 10), ...(st.filled ? {} : { error: "no suggestion matched", html: rowHtml(row), listbox: (listboxOf(inp)?.outerHTML || "").replace(/\s+/g, " ").slice(0, 2000) }) };
      }
      const inp = row.querySelector("textarea, input:not([type=hidden]):not([type=file])");
      if (!inp) return { ok: false, error: "no input" };
      typeInto(inp, String(want ?? ""));
      await sleep(150);
      return { ok: clean(inp.value) === clean(want), picked: inp.value.slice(0, 300) };
    } catch (e) {
      return { ok: false, error: String(e.message || e).slice(0, 200) };
    }
  }

  // ── The steps ──────────────────────────────────────────────────────────────
  let pageNo = 0;
  const fieldTypes = new Map(); // id -> our type (the server's fill kinds differ)
  let pkgCache = null;
  let history = null;
  let emailDone = false;
  let pinTries = 0;

  let emailStuck = 0;
  async function doEmail() {
    if (emailDone) {
      await sleep(1500);
      if (pageKind() !== "email") return;
      const errs = pageErrors();
      if (errs.length) return finish("needs_attention", `email step refused: ${errs.map((e) => e.text).join("; ").slice(0, 200)}`);
      // Next pressed and the email page stays (JPMorgan, 2026-12-10: 40 loops in two minutes): a CAPTCHA the page
      // shows on top, or a check it runs; recorded and stopped, never worked around.
      if (++emailStuck >= 5) {
        const captcha = !!document.querySelector("iframe[src*='hcaptcha'], iframe[src*='recaptcha'], iframe[title*='captcha' i], .h-captcha, .g-recaptcha");
        trace("email-stuck", { captcha, text: (document.body?.innerText || "").slice(0, 2000), html: formHtml().slice(0, 20000) });
        return finish("needs_attention", captcha ? "CAPTCHA shown after the email step" : "the email step did not move on after Next");
      }
      await sleep(4000);
      return;
    }
    const r = await sendMsg({ type: "ORC_EMAIL" });
    if (!r?.ok || !r.email) return finish("error", `no email to apply with: ${r?.error || "none"}`);
    if (r.home) HOME = { ...r.home, ...Object.fromEntries(Object.entries(HOME).filter(([, v]) => v)) };
    const inp = [...document.querySelectorAll("input[name='primary-email'], input[id^='primary-email']")].find(visible);
    typeInto(inp, r.email);
    const box = document.querySelector("#legal-disclaimer-checkbox, .legal-disclaimer-container input[type=checkbox]");
    if (box && !box.checked) click(document.querySelector("label[for='legal-disclaimer-checkbox'], .legal-disclaimer-container") || box);
    await sleep(500);
    trace("email", { terms: !!box, termsChecked: !!box?.checked, emailDomain: String(r.email).split("@")[1] || "" });
    const next = [...document.querySelectorAll(".apply-flow-pagination__button, button[type=submit]")].find((b) => visible(b) && /^next$/i.test(textOf(b)));
    if (!next) return finish("needs_attention", "email step: no Next button");
    emailDone = true;
    click(next);
    await sleep(2500);
    await settle(20000);
  }

  let identityTries = 0;
  /** "Confirm Your Identity: we first need to verify your last name" (a returning candidate, Verisk): the Profile's. */
  async function doIdentity() {
    identityTries++;
    if (identityTries > 2) return finish("needs_attention", "identity check refused the last name twice");
    const r = await sendMsg({ type: "ORC_EMAIL" });
    if (!r?.lastName) return finish("needs_attention", "identity check: no last name in the Profile");
    const inp = [...document.querySelectorAll("input")].find((i) => visible(i) && !/email|honey/i.test(`${i.name} ${i.id}`) && i.type !== "checkbox");
    if (!inp) return finish("needs_attention", "identity check: no box");
    typeInto(inp, r.lastName);
    await sleep(500);
    trace("identity", { typed: true });
    // Next / Verify / Confirm / Continue only: a button reading Submit stays blocked by the guard, even here.
    const next = [...document.querySelectorAll("button")].find((b) => visible(b) && /^(next|verify|confirm|continue)$/i.test(textOf(b)) && !submitLike(b));
    if (!next) return finish("needs_attention", `identity check: no Next/Verify button (${[...document.querySelectorAll("button")].filter(visible).map(textOf).join(" | ").slice(0, 120)})`);
    click(next);
    await sleep(3000);
    await settle(15000);
  }

  async function doPin() {
    pinTries++;
    if (pinTries > 2) return finish("needs_attention", "PIN refused twice");
    const since = Date.now() - 3 * 60 * 1000;
    trace("pin-asked", { digits: document.querySelectorAll(".pin-code-input__input, input[id^='pin-code-']").length });
    const r = await limit(sendMsg({ type: "ORC_PIN", since, host: location.hostname, companyName: JOB.companyName || "" }), 6 * 60 * 1000, "waiting for the PIN");
    if (!r?.ok || !r.code) {
      trace("pin-missing", { error: r?.error || "no code" });
      // Gmail itself refused (its sign-in lapsed: "interaction_required"): not this job's problem. Every Oracle run
      // would stop here until Gmail is reconnected, so it is an error the runner waits out, not one for the person.
      if (/interaction_required|login_required|consent_required|not connected|reconnect gmail|gmail token|invalid_grant|unauthori[sz]ed|\b401\b/i.test(r?.error || "")) return finish("error", `${GMAIL_NOTE} (${String(r.error).slice(0, 60)})`);
      return finish("needs_attention", `PIN email not found: ${r?.error || "no code in Gmail after 5 minutes"}`);
    }
    const boxes = [...document.querySelectorAll(".pin-code-input__input, input[id^='pin-code-']")].filter(visible);
    const code = String(r.code);
    if (boxes.length === 1) typeInto(boxes[0], code);
    else boxes.forEach((b, i) => typeInto(b, code[i] || ""));
    await sleep(800);
    trace("pin-typed", { digits: code.length, boxes: boxes.length });
    const verify = [...document.querySelectorAll(".pin-code-form__action-button, .apply-flow-pagination__button, button")].find((b) => visible(b) && /^(verify|confirm|next|continue)$/i.test(textOf(b)));
    if (verify) click(verify);
    await sleep(3000);
    await settle(20000);
    const errs = pageErrors();
    if (pageKind() === "pin" && errs.length) trace("pin-refused", { errors: errs });
  }

  /** Work and education entries from the résumé where the page shows an empty, required list. */
  async function addTimeline() {
    const blocks = [...document.querySelectorAll(".apply-flow-block")].filter(visible).filter((b) => b.querySelector(".timeline-add-button, .add-item-button, .work-and-education-timeline-add-button, [class*='timeline'] button, profile-items button"));
    const added = [];
    for (const block of blocks) {
      const title = textOf(block.querySelector(".apply-flow-block__title, .apply-flow-block-title"));
      const required = !!block.querySelector(".apply-flow-block__title--required, .apply-flow-block__title--required-star") || /\*/.test(title)
        || /must add at least one (experience|education|entry)/i.test(block.innerText || "") || /must add at least one (experience|education|entry)/i.test(pageErrors().map((e) => e.text).join(" "));
      const items = block.querySelectorAll(".timeline-item, .beautiful-timeline-item, .profile-item-tile:not(.apply-flow-profile-item-tile__new-tile), .apply-flow-profile-item-tile__summary").length;
      if (items || !required || !history) continue;
      // "Work and Education History" asks for both (Trinity: only education was added, "You must add at least one
      // experience and one education").
      const kinds = /experien|employ|work/i.test(title) ? ["work", "education"] : /educat/i.test(title) ? ["education"] : [];
      for (const kind of kinds) {
        const list = kind === "work" ? (history.roles || []).slice(0, 3) : (history.education || []).slice(0, 2);
        for (const entry of list) {
          const addBtn = [...block.querySelectorAll("button, [role=button]")].filter(visible).find((b) => kind === "education" ? /education|school|degree/i.test(textOf(b)) : /experience|employment|work|position|add/i.test(textOf(b)) && !/education/i.test(textOf(b)));
          if (!addBtn) { added.push({ kind, ok: false, error: "no add button", buttons: [...block.querySelectorAll("button")].filter(visible).map(textOf).slice(0, 8) }); break; }
          click(addBtn);
          await sleep(1500);
          const form = [...document.querySelectorAll(".timeline-form-inline, .timeline-form-dialog, .apply-flow-tile-form, form-builder, .profile-item-content")].filter(visible).pop() || block;
          const fields = await scan({ readOptions: true, within: form });
          const results = [];
          for (const fd of fields) {
            fieldTypes.set(fd.id, fd.type);
            const v = timelineValue(fd, kind, entry);
            if (v == null) { results.push({ label: fd.label, type: fd.type, required: fd.required, skipped: true, options: fd.options.slice(0, 15).map((o) => o.label) }); continue; }
            const degreeAlts = /degree|qualification|level/i.test(fd.label) ? degreeNames(v) : [];
            const r = await applyFill({ path: fd.id, label: fd.label, kind: fd.type, value: v, alternates: degreeAlts }, pkgCache || {});
            results.push({ label: fd.label, type: fd.type, required: fd.required, value: v, ...r });
          }
          const SAVE = /^(save|add|done|ok|update|save and close|add (education|experience|item)|save (education|experience))$/i;
          const save = [...form.querySelectorAll("button, [role=button]")].filter(visible).find((b) => SAVE.test(textOf(b)))
            || [...block.querySelectorAll("button, [role=button]")].filter(visible).find((b) => SAVE.test(textOf(b)) && b !== addBtn)
            || [...document.querySelectorAll(".timeline-form-inline button, .timeline-form button, .profile-item-content button, [class*='timeline'] button, [class*='tile-form'] button")].filter(visible).find((b) => SAVE.test(textOf(b)));
          let saved = false;
          if (save && !submitLike(save)) { click(save); saved = true; await sleep(1500); await settle(8000); }
          added.push({ kind, title, entry: kind === "work" ? `${entry.title} | ${entry.company}` : `${entry.degree || ""} | ${entry.school}`, saved, saveButton: textOf(save), fields: results, errors: pageErrors(), ...(saved ? {} : { formHtml: rowHtml(form).slice(0, 4000), buttons: [...block.querySelectorAll("button, [role=button]")].filter(visible).map(textOf).slice(0, 15) }) });
        }
      }
    }
    if (added.length) trace("timeline", { added });
  }
  /** Other names a degree list may use ("Master of Science" -> "Master's Degree", "Masters", "MS"). */
  function degreeNames(v) {
    const d = nrm(v);
    if (/master|m\.?s\b|mba/.test(d)) return ["Master's Degree", "Masters Degree", "Masters", "Master's", "Master", "MS", "M.S.", "Graduate Degree"];
    if (/bachelor|b\.?tech|b\.?s\b|b\.?e\b/.test(d)) return ["Bachelor's Degree", "Bachelors Degree", "Bachelors", "Bachelor's", "Bachelor", "BS", "B.S.", "Undergraduate Degree"];
    if (/ph\.?d|doctor/.test(d)) return ["Doctorate Degree", "Doctorate", "Doctoral Degree", "PhD", "Ph.D."];
    return [];
  }
  function timelineValue(fd, kind, e) {
    const l = nrm(fd.label);
    const ym = (x) => (x?.year ? `${String(x.month || 1).padStart(2, "0")}/${x.year}` : null);
    if (kind === "work") {
      if (/job title|position|title|role/.test(l)) return e.title || null;
      if (/employer|company|organi[sz]ation|business/.test(l)) return e.company || null;
      if (/start|from|begin/.test(l)) return ym(e.from);
      if (/end|to\b|until/.test(l)) return e.current ? null : ym(e.to);
      if (/current|present|presently/.test(l)) return e.current ? "Yes" : null;
      if (/city|location/.test(l)) return e.location || null;
      if (/description|responsibilit|duties/.test(l)) return String(e.description || "").slice(0, 1500) || null;
      return null;
    }
    // "Terminal Degree for Discipline" (Dell): the field's final degree, a doctorate; a master's or bachelor's is not.
    if (/terminal/.test(l)) return /ph\.?d|doctor/i.test(e.degree || "") ? "Yes" : "No";
    // "Highest Education Level" (Texas Instruments): the person's highest degree, whichever entry it sits in.
    if (/highest/.test(l)) {
      const rank = (x) => (/ph\.?d|doctor/i.test(x) ? 4 : /master|mba|m\.?s\b/i.test(x) ? 3 : /bachelor|b\.?tech|b\.?s\b|b\.?e\b/i.test(x) ? 2 : /associate/i.test(x) ? 1 : 0);
      return (history?.education || []).map((x) => x.degree || "").filter(Boolean).sort((a, b) => rank(b) - rank(a))[0] || null;
    }
    if (/school|institution|university|college/.test(l)) return e.school || null;
    if (/degree|qualification|level/.test(l)) return e.degree || null;
    if (/major|field|area of study|discipline|course/.test(l)) return e.field || null;
    if (/start|from|begin/.test(l)) return ym(e.from);
    if (/end|to\b|graduat|complet/.test(l)) return ym(e.to);
    if (/gpa|grade/.test(l)) return e.gpa ? String(e.gpa) : null;
    return null;
  }

  // Fields only the person has: left for them, counted as parked (not a failure). Generic required attachments beyond
  // the résumé and cover letter (transcripts, references, certificates) are the person's too.
  const PERSON_ONLY = /religio|national identifier|national id\b|social security|\bssn\b|last (four|4) digits|driver'?s? licen[cs]e|passport number|reference #?\s*\d|references?\b.{0,40}\b(name|phone|e-?mail|contact)|transcript|certification number|licen[cs]e number/i;
  // A generic upload ("Upload Attachment") is the person's only when its section names such a document (Tennessee:
  // "Unofficial Transcripts"); elsewhere a required one gets the résumé.
  const GENERIC_UPLOAD = /^(upload )?attachments?$|^supporting documents?$|^additional documents?$/i;
  // Messiah: one "Upload Attachment" per section ("Attach - Cover Letter/Letter of Interest", "Attach - Resume/Curriculum
  // Vitae and Transcripts", "Attach - Personal Statement of Faith", "… of Teaching", "Attach - Diversity Statement"):
  // the résumé went into the faith and diversity slots. Each slot now gets what its section names: the résumé, the
  // cover letter written for the job, or nothing (a statement only the person can write).
  const PERSON_SECTION = /transcript|reference|licen[cs]e|certif|writing sample|portfolio|teaching|research statement|diploma|dissertation|publication|letter of recommendation|recommendation|statement|faith|essay|diversity|philosophy/i;
  const RESUME_SECTION = /r[eé]sum[eé]|curriculum vitae|\bcv\b/i;
  const COVER_SECTION = /cover letter|letter of (interest|intent|application)|motivation letter/i;
  const personOnly = (f) => PERSON_ONLY.test(f.label || "") || (GENERIC_UPLOAD.test(f.label || "") && !RESUME_SECTION.test(f.section || "") && !COVER_SECTION.test(f.section || "") && PERSON_SECTION.test(f.section || ""));
  const PARKED = new Set(); // labels left for the person on any page
  const geoRow = (row) => !!row && (row.matches(".geo-hierarchy-form-element") || !!row.querySelector(".geo-hierarchy-form-element"));

  /** The Profile's own place, from the server's answers for the address block (City, ZIP Code, State, County). */
  let HOME = {};
  function geoHome() { return HOME; }
  function learnHome(fills) {
    for (const f of fills || []) {
      const l = nrm(f.label);
      const v = String(Array.isArray(f.values) ? f.values[0] : f.value ?? "").trim();
      if (!v) continue;
      if (/^city\b|\btown\b/.test(l) && !HOME.city) HOME.city = v;
      else if (/zip|postal/.test(l) && !HOME.zip) HOME.zip = v.replace(/\D/g, "").slice(0, 5);
      else if (/^state\b|province/.test(l) && !HOME.state) HOME.state = v;
      else if (/^county\b/.test(l) && !HOME.county) HOME.county = v;
    }
  }
  /** After the address block is filled: City and County must be the Profile's city (wrong city = failure). */
  async function checkHome(fields, results) {
    if (!HOME.city) return [];
    const wrong = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      wrong.length = 0;
      for (const f of fields) {
        const row = rowOf(f.id);
        if (!geoRow(row) || !/^(city|county)\b/i.test(f.label)) continue;
        const st = stateOf(row, "typeahead");
        if (st.filled && !nrm(st.text).includes(nrm(HOME.city))) wrong.push({ id: f.id, label: f.label, value: st.text });
      }
      if (!wrong.length) return [];
      // A City list that named another county (Nokia: "San Francisco, San Mateo, California"): the City again, the
      // option whose county is the city's own, or any other than the one taken.
      const cityF = fields.find((f) => /^city\b/i.test(f.label) && geoRow(rowOf(f.id)));
      const cityRow = cityF && rowOf(cityF.id);
      const cinp = cityRow?.querySelector("input[role=combobox]");
      if (cinp && wrong.some((w) => /county/i.test(w.label))) {
        const before = nrm(cinp.value);
        typeSearch(cinp, HOME.city); await sleep(2000);
        const opts = await waitOptions(6000, cinp);
        const cityN = nrm(HOME.city);
        const twice = opts.find((o) => nrm(textOf(o)).split(cityN).length > 2);
        const other = opts.find((o) => nrm(textOf(o)).startsWith(cityN) && nrm(textOf(o)) !== before);
        const pick = twice || other;
        if (pick) { press(pick.closest("[role=option], [role=gridcell], li") || pick); await sleep(2500); await settle(6000); }
        results[cityF.id] = { ...(results[cityF.id] || {}), repick: pick ? textOf(pick) : "none", seen: opts.map(textOf).slice(0, 8) };
        // The Postal Code list follows the city: once more.
        const pf = fields.find((f) => /zip|postal/i.test(f.label) && geoRow(rowOf(f.id)));
        if (pf && HOME.zip && !stateOf(rowOf(pf.id), "typeahead").filled) results[pf.id] = { ...(results[pf.id] || {}), recheck: await applyFill({ path: pf.id, label: pf.label, value: HOME.zip }, pkgCache || {}) };
        continue;
      }
      // Pick the ZIP again, the option that names the city.
      const zipF = fields.find((f) => /zip|postal/i.test(f.label) && geoRow(rowOf(f.id)));
      if (!zipF || !HOME.zip) break;
      const zrow = rowOf(zipF.id);
      const inp = zrow?.querySelector("input[role=combobox]");
      if (inp) { typeInto(inp, ""); await sleep(400); }
      const r = await applyFill({ path: zipF.id, label: zipF.label, value: HOME.zip }, pkgCache || {});
      results[zipF.id] = { ...(results[zipF.id] || {}), recheck: r, wrongBefore: wrong.map((w) => `${w.label}: ${w.value}`) };
      await settle(6000);
    }
    return wrong.map((w) => `${w.label} is ${w.value}, not ${HOME.city}`);
  }

  /** Answers for these fields from the server (one call), merged into pkgCache. */
  async function compute(fields, all) {
    // A generic upload ("Upload Attachment") goes to the server under its section's name too ("Upload Attachment (Attach -
    // Cover Letter/Letter of Interest)"), so a cover-letter slot gets a letter written for the job.
    const payload = all.map(({ section, filled: _f, current, searchList: _sl, ...f }) => {
      const g = f.type === "file" && GENERIC_UPLOAD.test(f.label) && section ? { ...f, label: `${f.label} (${section})` } : f;
      return fields.some((x) => x.id === f.id) ? g : { ...g, options: [], given: current };
    });
    const res = await sendMsg({ type: "GET_GENERIC_FILL_DATA", source: "oracle", applyUrl: location.href, formKey: "", externalId: JOB.id || "", domFields: payload, jobTitle: JOB.title || "", companyName: JOB.companyName || "", locationName: JOB.locationName || "", descriptionText: "" });
    if (!res?.ok || !res.data) return { error: res?.error || "compute failed" };
    const pkg = res.data;
    pkgCache = { ...(pkgCache || {}), ...pkg, resumeB64: pkg.resumeB64 || pkgCache?.resumeB64, coverB64: pkg.coverB64 || pkgCache?.coverB64 };
    history = history || pkg.history || null;
    return { pkg };
  }

  async function fillAll(pkg, fields, results) {
    const order = new Map(fields.map((f, i) => [f.id, i]));
    for (const f of (pkg?.fills || []).filter((x) => order.has(x.path)).sort((a, b) => order.get(a.path) - order.get(b.path))) {
      const row = rowOf(f.path);
      if (importPaths.has(f.path) || row?.closest?.(".apply-flow-block--profile-import")) { if (!results[f.path]) results[f.path] = { ok: !!importDone, skipped: "profile import block", source: f.source || "" }; continue; }
      // An optional box asking for a length or a number never takes words ("Length of Willing to Relocate": "Yes" was
      // refused with "Enter a whole number").
      const fd = fields.find((x) => x.id === f.path);
      if (fd && !fd.required && /^(length|duration)\b|how (long|many)|number of|percentage|\bpercent\b/i.test(f.label || "") && !/^\s*\d/.test(String(f.value ?? ""))) { results[f.path] = { ok: true, skipped: "optional number box, answer is not a number", value: f.value, source: f.source || "" }; continue; }
      // An optional "I choose not to disclose …" box is left alone (Trinity: ticking it froze the page; the answer is
      // already given in its own list).
      if (fd && !fd.required && /not to disclose|prefer not|decline to (answer|state|identify)/i.test(f.label || "")) { results[f.path] = { ok: true, skipped: "optional decline box left alone", source: f.source || "" }; continue; }
      // City, State, County: filled by the ZIP Code's pick; not typed over.
      if (geoRow(row) && !/address line 1|zip|postal/i.test(f.label || "") && stateOf(row, "typeahead").filled) { results[f.path] = { ok: true, kept: true, picked: stateOf(row, "typeahead").text, value: f.value, source: f.source || "" }; continue; }
      const t1 = Date.now();
      atStep(`filling ${f.label}`);
      let r = await limit(applyFill(f, pkgCache), 60000, `filling ${f.label}`);
      if (!r.ok && !r.timedOut && !/no resume bytes/.test(r.error || "")) { await sleep(700); r = await limit(applyFill(f, pkgCache), 60000, `filling ${f.label}`); }
      results[f.path] = { ...r, value: Array.isArray(f.values) ? f.values : f.value, source: f.source || "", note: f.note || "", ms: Date.now() - t1 };
      await sleep(120);
    }
  }

  // Oracle's profile import ("apply-flow-block--profile-import"): a résumé dropped there is read into the form and the
  // page then empties fields filled before it (Citizens, Coherent, 2026-12-10: "Profile successfully imported." then
  // "The Full Name field is required"). So it goes first on the page, the import is confirmed by that message, and
  // everything is read and filled after it.
  const importPaths = new Set();
  let importDone = false;
  let importRetried = false;
  async function doImport(fields) {
    const block = [...document.querySelectorAll(".apply-flow-block--profile-import")].find(visible);
    const input = block?.querySelector("input[type=file]");
    if (!block || !input || importDone) return null;
    for (const f of fields) { const r = rowOf(f.id); if (r && block.contains(r)) importPaths.add(f.id); }
    if (!pkgCache?.resumeB64) {
      const imp = fields.filter((f) => importPaths.has(f.id));
      const { error } = await limit(compute(imp.length ? imp : fields.slice(0, 1), fields), 150000, "asking the server");
      if (error && !pkgCache?.resumeB64) return { ok: false, error: `no résumé for the import: ${error}` };
    }
    if (!pkgCache?.resumeB64) return { ok: false, error: "no résumé bytes for the import" };
    const bytes = Uint8Array.from(atob(pkgCache.resumeB64), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], pkgCache.resumeName || "resume.pdf", { type: "application/pdf" }));
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    for (let i = 0; i < 60; i++) {
      await sleep(750);
      const text = document.body?.innerText || "";
      if (/profile (was )?successfully imported|successfully imported/i.test(text)) { importDone = true; await settle(10000); await sleep(1500); return { ok: true, verified: true, picked: pkgCache.resumeName, imported: true }; }
      const err = [...block.querySelectorAll("[id^='file-upload-errors'], [role=alert], .notification--error")].map(textOf).find((t) => t && !/uploading|loading|please wait|importing/i.test(t));
      if (err) {
        // "We couldn't import your profile … IMPORT PROFILE AGAIN" (Virginia Wesleyan): once more, then the form is filled
        // without it.
        const again = [...block.querySelectorAll("button, [role=button], a")].find((b) => visible(b) && /import (profile )?again|try again/i.test(textOf(b)) && !submitLike(b));
        if (again && !importRetried) { importRetried = true; click(again); await sleep(2500); i = 0; continue; }
        importDone = true;
        return { ok: false, error: `import refused: ${err.slice(0, 160)}`, carriedOn: true };
      }
    }
    return { ok: false, error: "the page did not confirm the profile import", html: rowHtml(block) };
  }

  async function doForm() {
    await settle(15000);
    pageNo++;
    const started = Date.now();
    const title = pageTitle();
    if (!HOME.city) { const r = await sendMsg({ type: "ORC_EMAIL" }); if (r?.home) HOME = { ...r.home }; }
    atStep("reading the page");
    trace("page-start", { pageNo, title });
    let fields = await limit(scan({ readOptions: true }), 120000, "reading the page");
    if (!Array.isArray(fields)) { trace("page", { pageNo, title, error: fields.error }); return finish("error", `${fields.error} (page ${pageNo})`); }
    for (const f of fields) fieldTypes.set(f.id, f.type);
    atStep("profile import");
    const imported = await limit(doImport(fields), 90000, "profile import");
    if (imported) {
      trace("profile-import", imported);
      if (imported.picked) ANSWERS["résumé import"] = ANSWERS["résumé import"] || { label: "Resume (imported into the form)", answer: String(imported.picked), type: "file", order: answerOrder++, source: "resume" };
      // The page after the import: read again from the top.
      const again = await limit(scan({ readOptions: true }), 120000, "reading the page after the import");
      if (Array.isArray(again)) { fields = again; for (const f of fields) fieldTypes.set(f.id, f.type); }
      for (const f of fields) { const r = rowOf(f.id); const blk = r?.closest(".apply-flow-block--profile-import"); if (blk) importPaths.add(f.id); }
    }
    // An address the employer kept from before (JPMorgan showed City "Palo Alto"): a City / ZIP / street box that
    // already holds something else than the Profile's is answered again.
    for (const f of fields) {
      if (!f.filled || !HOME.city) continue;
      const v = nrm(f.current);
      // The street too: Goldman Sachs kept "519 W 134th St" (New York) and it went out beside San Francisco, 94109
      // (nightly audit 2026-12-17). Its house number and first word must be the Profile's.
      const street = nrm(HOME.street || "").split(/\s+/).slice(0, 2).join(" ");
      const wrong = (/^city\b/i.test(f.label) && !v.includes(nrm(HOME.city))) || (/zip|postal/i.test(f.label) && HOME.zip && !v.includes(HOME.zip)) || (/^county\b/i.test(f.label) && !v.includes(nrm(HOME.city)) && /san francisco/i.test(HOME.city))
        || (/^(street )?address( line)?\s*1\b|^street( address)?$/i.test(f.label) && street && !v.includes(street));
      // A box holding words that only describe it ("Name of Latest Employer", Goldman Sachs, nightly audit 2026-12-17) is
      // empty: it is answered.
      const placeholder = /^(name of|enter (your|the|a)|type (your|here)|your (answer|response)|select one)\b/i.test(String(f.current || "").trim());
      // A State kept from before while the City is still empty (Nokia: "Texas", so no San Francisco in the City list):
      // answered again with the rest of the address.
      const cityEmpty = fields.some((x) => /^city\b/i.test(x.label) && !x.filled);
      const staleState = /^state\b|province/i.test(f.label) && cityEmpty && (!HOME.state || !v.includes(nrm(HOME.state)));
      // "If yes, when?" kept as "N/A" from an earlier try, which the form refuses ("The value must have at least 5
      // characters", DTCC, 6 tries; nightly audit 2026-12-18): answered again.
      const refusedNA = /^n\/?a$/i.test(String(f.current || "").trim()) && /^if (yes|so)\b/i.test(f.label) && /at least \d+ characters/i.test(rowOf(f.id)?.innerText || "");
      if (wrong || staleState || placeholder || refusedNA) { const row = rowOf(f.id); const inp = row?.querySelector("input[role=combobox], input:not([type=hidden])"); if (inp) { typeInto(inp, ""); await sleep(300); } f.filled = false; f.current = ""; f.clearedWrong = true; }
    }
    const results = {};
    if (imported?.ok) for (const p of importPaths) results[p] = { ...imported };
    const timing = [{ scan: Date.now() - started }];
    const allFills = [];
    const askedAgain = new Set(); // required fields asked for at the end (refillEmpty), once each
    const review = [];
    const gate = [];
    const seen = new Set();
    // Up to five rounds: fields that appear after an answer (the address block after Country, follow-up questions;
    // Emerson: visa kind, then F-1 type, then STEM OPT and the OPT end date, one level after another)
    // are read and answered too.
    for (let round = 0; round < 5 && !finished; round++) {
      if (round > 0) {
        await settle(6000);
        const ts = Date.now();
        atStep(`reading the page again (round ${round})`);
        const now = await limit(scan({ readOptions: true }), 120000, "reading the page again");
        if (!Array.isArray(now)) break;
        timing.push({ round, rescan: Date.now() - ts });
        for (const f of now) fieldTypes.set(f.id, f.type);
        // Only new required fields are worth another round trip to the server (each takes tens of seconds).
        let fresh = now.filter((f) => !seen.has(f.id) && !f.filled && f.required);
        // A follow-up list whose options come a moment after its parent's answer (Citizens: "Internet Posting"): read again.
        if (fresh.some((f) => f.type === "select" && !f.options.length)) {
          await sleep(4000); await waitLoaded(document, 15000);
          const again = await limit(scan({ readOptions: true }), 120000, "reading the page again");
          if (Array.isArray(again)) { for (const f of again) { fieldTypes.set(f.id, f.type); const i = now.findIndex((x) => x.id === f.id); if (i >= 0) now[i] = f; else now.push(f); } fresh = now.filter((f) => !seen.has(f.id) && !f.filled && f.required); }
        }
        fields = [...fields, ...now.filter((f) => !fields.some((x) => x.id === f.id))];
        if (!fresh.length) break;
      }
      const send = fields.filter((f) => !seen.has(f.id) && (!f.filled || f.type === "file"));
      for (const f of fields) seen.add(f.id);
      if (!send.length) { if (round > 0) break; continue; }
      const tc = Date.now();
      atStep(`asking the server (round ${round}, ${send.length} fields)`);
      const { pkg, error } = await limit(compute(send, fields), 150000, "asking the server").then((x) => (x.timedOut ? { error: x.error } : x));
      timing.push({ round, compute: Date.now() - tc, fields: send.length });
      if (error) { trace("page", { pageNo, title, fields, error }); return finish("error", `could not compute the answers: ${error}`); }
      allFills.push(...(pkg.fills || []));
      learnHome(pkg.fills);
      review.push(...(pkg.review || []));
      gate.push(...(pkg.reasons || []));
      await fillAll(pkg, fields, results);
    }
    // A required "where did you hear about this position" box the server read as something else (Memphis: "the
    // website or professional publication through which you heard…"): the Profile's own answer (until the server's
    // fix is deployed).
    if (HOME.heard) {
      for (const f of fields.filter((x) => x.required && ["text", "textarea"].includes(x.type) && /(heard|learn(ed)?) (about|of) (this|the) (position|job|opening|role)|through which you (heard|learned)/i.test(x.label))) {
        const row = rowOf(f.id);
        if (!row || stateOf(row, f.type).filled) continue;
        const r = await applyFill({ path: f.id, label: f.label, value: HOME.heard }, pkgCache || {});
        results[f.id] = { ...r, value: HOME.heard, source: "profile", note: "how did you hear (Profile), extension fallback" };
      }
    }
    // A required generic upload whose section asks for nothing only the person has: the résumé, or the cover letter
    // written for the job when the section names a letter.
    for (const f of fields.filter((x) => x.type === "file" && x.required && GENERIC_UPLOAD.test(x.label) && !personOnly(x))) {
      if (results[f.id]?.ok) continue;
      const row = rowOf(f.id);
      if (row && stateOf(row, "file").filled) continue;
      const cover = COVER_SECTION.test(f.section || "") && !RESUME_SECTION.test(f.section || "");
      if (cover && !pkgCache?.coverB64) { results[f.id] = { ok: false, error: "no cover letter was written for this job" }; continue; }
      const r = await limit(applyFill({ path: f.id, label: f.label, kind: "file", file: cover ? "cover" : "resume" }, pkgCache || {}), 60000, `uploading to ${f.label}`);
      results[f.id] = { ...r, source: cover ? "ai" : "profile", note: cover ? `required attachment in "${f.section}": the cover letter written for this job` : "required attachment, section names no other document: résumé" };
    }
    // A link box holding something that is not a web address (St. Olaf: "Enter Link 1 in the format: http://example.com",
    // a value the profile import left): made a full address when it is one without its scheme, else emptied (optional).
    for (const f of fields.filter((x) => x.type === "url" || /^link \d+$/i.test(x.label))) {
      const row = rowOf(f.id); const inp = row?.querySelector("input:not([type=hidden])");
      const v = clean(inp?.value);
      if (!inp || !v || /^https?:\/\/\S+\.\S+/i.test(v)) continue;
      const fixed = /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(v) ? `https://${v}` : (f.required ? null : "");
      if (fixed === null) continue;
      typeInto(inp, fixed);
      results[f.id] = { ...(results[f.id] || {}), ok: true, picked: fixed, note: `not a web address (${v.slice(0, 40)}): ${fixed ? "scheme added" : "emptied (optional)"}` };
    }
    // "If Yes, please provide …" shown although the question before it was answered No (Crawford): "N/A".
    for (let i = 1; i < fields.length; i++) {
      const f = fields[i];
      if (!f.required || !["text", "textarea"].includes(f.type) || !/^if\s*["“']?yes\b/i.test(f.label)) continue;
      const row = rowOf(f.id);
      if (!row || stateOf(row, f.type).filled) continue;
      const prev = fields.slice(0, i).reverse().find((x) => ["select", "radio", "yesno", "typeahead"].includes(x.type));
      const prevVal = prev ? stateOf(rowOf(prev.id) || row, prev.type).text : "";
      if (/^no\b/i.test(prevVal)) { const r = await applyFill({ path: f.id, label: f.label, value: "N/A" }, pkgCache || {}); results[f.id] = { ...r, value: "N/A", source: "rule", note: `follows "${prev.label.slice(0, 50)}" = ${prevVal.slice(0, 30)}` }; }
    }
    // A required answer the page emptied after it was given (a follow-up list loading under it, Citizens): once more.
    // Also an answer whose row was gone when it was given and drawn again under a new id (Cantor Fitzgerald: the
    // address block after a failed profile import, "field not on page" for every address line). Run here and again
    // just before the result is read, since Cantor's rows came back only late.
    async function refillEmpty() {
      const nowAll = await limit(scan({ readOptions: false }), 60000, "reading the page");
      if (!Array.isArray(nowAll)) return 0;
      let n = 0;
      for (const f of nowAll.filter((x) => x.required && !x.filled)) {
        const prevFill = allFills.find((x) => x.path === f.id) || allFills.find((x) => x.label === f.label);
        const prev = prevFill && results[prevFill.path];
        if (!prevFill || !(prev?.ok || /not on page/i.test(prev?.error || ""))) continue;
        if (results[f.id]?.refill?.ok) continue;
        fieldTypes.set(f.id, f.type);
        const r = await limit(applyFill({ ...prevFill, path: f.id }, pkgCache), 60000, `filling ${f.label} again`);
        results[f.id] = { ...(results[f.id] || {}), refill: r };
        n++;
      }
      // A required answer the page showed as given, so never asked for, that the form then reads as empty (Emerson,
      // 2026-12-11: Gender showed "Male" from the profile, and Oracle said "This info is required"): asked for once now.
      const orphans = nowAll.filter((x) => x.required && !x.filled && x.type !== "file" && !askedAgain.has(x.id)
        && !allFills.some((p) => p.path === x.id || p.label === x.label));
      if (orphans.length) {
        for (const f of orphans) askedAgain.add(f.id);
        const withOpts = await limit(scan({ readOptions: true }), 120000, "reading the page again").catch(() => null);
        const all = Array.isArray(withOpts) ? withOpts : nowAll;
        const ask = all.filter((x) => orphans.some((o) => o.id === x.id));
        const { pkg } = await limit(compute(ask, all), 150000, "asking the server").then((x) => (x.timedOut ? {} : x)).catch(() => ({}));
        for (const fill of (pkg?.fills || []).filter((p) => ask.some((x) => x.id === p.path))) {
          allFills.push(fill);
          fieldTypes.set(fill.path, ask.find((x) => x.id === fill.path)?.type);
          const r = await limit(applyFill(fill, pkgCache), 60000, `filling ${fill.label}`);
          results[fill.path] = { ...r, value: Array.isArray(fill.values) ? fill.values : fill.value, source: fill.source || "", note: "required, read as empty at the end: asked for again" };
          n++;
        }
      }
      return n;
    }
    await refillEmpty();
    atStep("checking the address");
    const wrongPlace = await limit(checkHome(fields, results), 90000, "checking the address").then((x) => (Array.isArray(x) ? x : [])).catch(() => []);
    const tt = Date.now();
    atStep("work and education entries");
    await limit(addTimeline(), 180000, "work and education entries").catch((e) => trace("timeline-error", { error: e.message }));
    timing.push({ timeline: Date.now() - tt, total: Date.now() - started });
    await sleep(600);
    await waitLoaded(document, 20000);
    atStep("filling emptied answers again");
    if (await refillEmpty().catch(() => 0)) {
      const cur = await limit(scan({ readOptions: false }), 60000, "reading the page").catch(() => null);
      await limit(checkHome(Array.isArray(cur) ? cur : fields, results), 90000, "checking the address").catch(() => []);
    }
    atStep("reading the result");
    await waitLoaded(document, 20000);
    let after = await limit(scan({ readOptions: false }), 60000, "reading the result");
    if (!Array.isArray(after)) after = [];
    let errors = pageErrors();
    // An upload whose row Oracle redrew: present in the result as filled when the page showed the file.
    for (const [path, r] of Object.entries(results)) {
      if (!r?.verified || after.some((x) => x.id === path)) continue;
      const fd = fields.find((x) => x.id === path);
      if (fd) after.push({ id: path, label: fd.label, type: "file", required: fd.required, filled: true, current: r.picked || "" });
    }
    // An optional box the page refuses ("Enter a whole number" for "Length of Willing to Relocate"): emptied, since a
    // blank optional answer is true and a refused one blocks the page.
    for (const e of errors) {
      const fld = after.find((x) => x.label === e.label);
      const row = fld && rowOf(fld.id);
      if (!fld || fld.required || !row || /^saved$/i.test(e.text)) continue;
      const inp = row.querySelector("textarea, input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio])");
      if (inp && clean(inp.value)) { typeInto(inp, ""); results[fld.id] = { ...(results[fld.id] || {}), cleared: `optional, refused: ${e.text}` }; }
    }
    if (Object.values(results).some((r) => r.cleared)) { await sleep(500); after = await scan({ readOptions: false }); errors = pageErrors(); }
    // "Saved" is a notice, not an error.
    // (The profile import's banner, "Profile successfully imported. The Address1 field is required. …", stays after
    // those fields are filled; a field still empty is counted as empty on its own.)
    errors = errors.filter((e) => !/^saved$|^saving|details added|form loaded|^apply-flow\.|a11y|fields loaded|loading screen|^uploading|^profile (was )?successfully imported|^we couldn.t import your profile/i.test(e.text));
    // Also left for the person: what the answer engine declined honestly ("AI could not answer honestly from the
    // profile", a credential the person does not hold), but not a status question it has no rule for.
    // (and a list where no option is true for the person: "none of the listed options fit", only internal sources)
    // Never an address part: the Profile has the address (Cantor Fitzgerald's County was counted as declined).
    const declined = new Set(review.filter((r) => /could not answer honestly|^only you can answer: (?!citizenship)|none of the (listed )?options|no source option that fits/i.test(r.note || "") && !/^(country|address|city|state|province|county|zip|postal)/i.test(r.label || "")).map((r) => r.label));
    const personal = (f) => personOnly(f) || declined.has(f.label);
    const parked = after.filter((f) => f.required && !f.filled && personal(f)).map((f) => f.label);
    const parkedIds = after.filter((f) => f.required && !f.filled && personal(f)).map((f) => f.id);
    // An error on a field left for the person is that field's, not a failure. An embedded third-party step (Crawford:
    // "Tax Credits - TAKE TAX CREDIT ASSESSMENT", a questionnaire on another site) is the person's too, by its title.
    for (const e of errors) if (e.partner) { const l = `Third-party step: ${e.partner}`; if (!parked.includes(l)) parked.push(l); PARKED.add(l); }
    errors = errors.filter((e) => !(e.id && parkedIds.includes(e.id)) && !e.partner);
    for (const l of parked) PARKED.add(l);
    const diag = after.filter((f) => f.required && !f.filled && !personal(f)).slice(0, 8).map((f) => ({ label: f.label, type: f.type, html: rowHtml(rowOf(f.id)) }));
    // What this page now holds, for the application's record (the Applications page lists it in the form's order):
    // every field (the owner, 2026-12-11: "save all fields"). What JobWatch filled carries its source; what the
    // site filled itself (its résumé import, the person's earlier application on that site) is "prefilled"; a field
    // left blank is kept too, as "empty".
    for (const f of after) {
      const fill = allFills.find((x) => x.path === f.id);
      const ans = !f.filled ? "" : f.type === "file" ? String(results[f.id]?.picked || f.current || "attached") : String(f.current ?? "").slice(0, 2000);
      const had = fields.find((x) => x.id === f.id);
      const source = !clean(ans) ? "empty" : fill?.source ? String(fill.source) : had?.filled ? "prefilled" : "";
      const key = `${f.section || title}|${f.label}`.slice(0, 300);
      if (ANSWERS[key]) { if (clean(ans) || ANSWERS[key].source === "empty") Object.assign(ANSWERS[key], { answer: ans, ...(source ? { source } : {}) }); }
      else ANSWERS[key] = { label: f.label, answer: ans, type: f.type, order: answerOrder++, ...(source ? { source } : {}) };
    }
    // Entries the site keeps as tiles, not boxes (work and education history, licenses, skills, languages: Oracle's
    // résumé import or an earlier application put them there): each block's entries as they read on the page.
    // And every other block with no box in it: Oracle's "easy apply" shows the saved profile (contact details, address,
    // résumé, answers given before) as read-only summaries and asks only for the signature (DTCC, 2026-12-11: the
    // record held nothing but the name).
    for (const blk of [...document.querySelectorAll(".apply-flow-block")].filter((b) => visible(b) && (b.matches(".apply-flow-block--work-and-education-timeline, .apply-flow-block--tile-profile-items, .apply-flow-block--unique-tile-profile-items") || !b.querySelector(`[${ID_ATTR}], input:not([type=hidden]), textarea, select, [role=combobox]`)))) {
      const head = clean(textOf(blk.querySelector(".apply-flow-block__title")) || "");
      const list = blk.querySelector(".apply-flow-block__form-list") || blk;
      // The live text (a detached copy has no line breaks), less the "Add Experience"-style buttons.
      const buttons = new Set([...list.querySelectorAll("button, [role=button]")].map((b) => clean(textOf(b))).filter((t) => /^add\b/i.test(t)));
      const lines = String(list.innerText || "").split(/\n+/).map((l) => clean(l)).filter((l) => l && !buttons.has(l) && !/^(edit|delete|remove|add [a-z ]+|fields to fix:? ?\d*)$/i.test(l));
      if (!head) continue;
      const key = `${title}|tiles|${head}`.slice(0, 300);
      const ans = [...new Set(lines)].join(" · ").slice(0, 3000);
      if (ANSWERS[key]) { ANSWERS[key].answer = ans; ANSWERS[key].source = ans ? "prefilled" : "empty"; }
      else ANSWERS[key] = { label: head, answer: ans, type: "entries", order: answerOrder++, source: ans ? "prefilled" : "empty" };
    }
    // An easy-apply page laid out some other way: its whole text, so the record says what was sent.
    if (/easy-apply/i.test(location.pathname) && !Object.keys(ANSWERS).some((k) => k.startsWith(`${title}|tiles|`))) {
      const root = document.querySelector(".apply-flow-section, .apply-flow-content, apply-flow-section, .apply-flow, main") || document.body;
      const text = String(root.innerText || "").split(/\n+/).map((l) => clean(l)).filter((l) => l && !/^(edit|delete|remove|submit|back|next|cancel)$/i.test(l));
      ANSWERS[`${title}|easy-apply profile`] = { label: "Profile the site sent (easy apply)", answer: [...new Set(text)].join(" · ").slice(0, 4000), type: "entries", order: answerOrder++, source: "prefilled" };
    }
    const snapshot = JOB.firstOfTenant || errors.length || diag.length ? formHtml() : "";
    trace("page", {
      pageNo, title, ms: Date.now() - started,
      fields: fields.map((f) => ({ id: f.id, label: f.label, type: f.type, required: f.required, section: f.section, options: f.options.slice(0, 60).map((o) => o.label), filledBefore: f.filled, before: f.current })),
      fills: allFills.map((f) => ({ path: f.path, label: f.label, kind: f.kind, value: Array.isArray(f.values) ? f.values : typeof f.value === "string" ? f.value.slice(0, 400) : f.value, source: f.source || "", note: f.note || "" })),
      results, review, gate,
      after: after.map((f) => ({ id: f.id, label: f.label, type: f.type, required: f.required, filled: f.filled, value: f.current })),
      errors, parked, diag, timing, wrongPlace, home: { city: HOME.city || "", zip: HOME.zip || "" }, html: snapshot,
    });
    return { fields: after, errors, parked, wrongPlace };
  }
  function formHtml() {
    const root = document.querySelector(".apply-flow-section, .apply-flow-content, apply-flow-section") || document.querySelector(".apply-flow, apply-flow, main") || document.body;
    const copy = root.cloneNode(true);
    copy.querySelectorAll("script, style, svg, img, link, header, .app-header").forEach((n) => n.remove());
    copy.querySelectorAll("input").forEach((i) => { if (i.type === "email" || /email/i.test(i.name || "")) i.setAttribute("value", "[email]"); });
    return copy.outerHTML.replace(/ data-bind="[^"]*"/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").slice(0, 150000);
  }

  async function nextPage() {
    const before = `${pageTitle()}|${document.querySelectorAll(`[${ID_ATTR}]`).length}`;
    const next = [...document.querySelectorAll(".apply-flow-pagination__button")].find((b) => visible(b) && /^(next|continue|save and continue)$/i.test(textOf(b)) && !submitLike(b));
    if (!next) return false;
    click(next);
    const end = Date.now() + 25000;
    while (Date.now() < end) {
      await sleep(700);
      if (busyNow()) continue;
      const now = `${pageTitle()}|${document.querySelectorAll(`[${ID_ATTR}]`).length}`;
      if (now !== before || pageKind() !== "form") return true;
      if (pageErrors().length) return "errors";
    }
    return "stuck";
  }

  /**
   * Entries Oracle's résumé import made with a field missing: after Submit, Oracle lists them ("You have 2 issues that
   * need to be fixed…", each tile "Unnamed Major … Fields to fix: 1"; JPMorgan Chase, 2026-12-11). Each is opened,
   * its empty fields filled from the résumé entry with the same school or employer, and saved.
   */
  // An entry the résumé import left incomplete reads "Unnamed Major …" on its tile before Submit, and "Fields to fix"
  // once Submit refuses it.
  const UNNAMED = /\bunnamed (major|degree|school|institution|university|employer|company|job title|position|title|field of study)\b/i;
  const TO_FIX = new RegExp(`fields to fix|${UNNAMED.source}`, "i");
  async function fixTiles() {
    const out = [];
    const marked = [...document.querySelectorAll("*")].filter((el) => visible(el) && el.children.length <= 12 && TO_FIX.test(el.innerText || "") && ![...el.children].some((c) => TO_FIX.test(c.innerText || "")));
    for (const mark of marked.slice(0, 6)) {
      let tile = mark.closest("button, [role=button], .apply-flow-profile-item-tile, .profile-item-tile, li") || mark;
      // A marker on its own ("Fields to fix: 1", Akamai's work tile): the box around it that names the entry.
      for (let up = 0; up < 3 && !/[a-z]{3,}.*[a-z]{3,}/i.test(textOf(tile).replace(/fields to fix:?\s*\d*/i, "")) && tile.parentElement; up++) tile = tile.parentElement;
      const text = textOf(tile);
      const isEdu = !!tile.closest(".apply-flow-block")?.querySelector(".apply-flow-block__title, apply-flow-block-title") && /educat/i.test(textOf(tile.closest(".apply-flow-block").querySelector(".apply-flow-block__title, apply-flow-block-title"))) || /university|college|school|institute/i.test(text);
      const kind = isEdu ? "education" : "work";
      const list = kind === "education" ? (history?.education || []) : (history?.roles || []);
      const entry = list.find((e) => { const n = nrm(kind === "education" ? e.school : e.company).split(/[^a-z0-9]+/).filter((w) => w.length > 2); return n.length && n.filter((w) => nrm(text).includes(w)).length >= Math.min(2, n.length); });
      if (!entry) { out.push({ kind, tile: text.slice(0, 120), ok: false, error: "no résumé entry with that name" }); continue; }
      // Its edit control: a button in the tile or beside it named edit/fix/update (text, aria-label, title or class: an
      // icon-only pencil on Akamai's one-page form, 2026-12-11), else the tile itself when it is a button.
      const EDIT = /\b(edit|fix|update|change|modify)\b|pencil/i;
      const near = [tile, tile.parentElement, tile.parentElement?.parentElement].filter(Boolean);
      const opener = near.flatMap((n) => [...n.querySelectorAll("button, [role=button], a")]).find((b) => visible(b) && !submitLike(b) && EDIT.test(`${textOf(b)} ${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""} ${b.className || ""}`))
        || (tile.matches("button, [role=button], a") ? tile : null)
        || [...tile.querySelectorAll("button, [role=button], a")].find(visible) || tile;
      const FORMS = ".timeline-form-inline, .timeline-form-dialog, .apply-flow-tile-form, .profile-item-content, [role=dialog], form-builder:not(.esign-form)";
      const before = new Set([...document.querySelectorAll(FORMS)].filter(visible));
      const isSave = (b) => /^save$/i.test(textOf(b)) && !submitLike(b);
      const savesBefore = new Set([...document.querySelectorAll("button, [role=button]")].filter((b) => visible(b) && isSave(b)));
      opener.scrollIntoView?.({ block: "center" });
      opener.click();
      await sleep(1500); await settle(6000);
      // The form the click opened: a new one (the e-signature's "Full Name" form was taken for it: Akamai).
      const opened = [...document.querySelectorAll(FORMS)].filter(visible);
      // Else the box around the Save button the click brought up (Akamai, Texas Instruments: the entry opens in place,
      // Degree, Major, School, GPA, then CANCEL and SAVE).
      const newSave = [...document.querySelectorAll("button, [role=button]")].find((b) => visible(b) && isSave(b) && !savesBefore.has(b));
      let around = newSave?.parentElement || null;
      while (around && around !== document.body && !around.querySelector(".input-row, input, [role=combobox]")) around = around.parentElement;
      const form = opened.filter((f) => !before.has(f)).pop() || (around && around !== document.body ? around : null) || opened.find((f) => tile.contains(f) || f.contains(tile));
      if (!form) { out.push({ kind, tile: text.slice(0, 120), ok: false, error: "the entry did not open", opener: `${textOf(opener).slice(0, 30)} .${String(opener.className || "").slice(0, 60)}`, tileHtml: rowHtml(tile.parentElement || tile).slice(0, 8000) }); continue; }
      const fields = await scan({ readOptions: true, within: form });
      const filled = [];
      for (const fd of fields) {
        if (fd.filled) continue;
        fieldTypes.set(fd.id, fd.type);
        const v = timelineValue(fd, kind, entry);
        if (v == null) continue;
        // A Major list without the résumé's exact name ("Computer Science and Artificial Intelligence", Akamai): its
        // first part, then the broad field.
        const majorAlt = /major|field|area of study|discipline|course/i.test(fd.label) ? [...new Set([String(v).split(/\s+(?:and|&)\s+|,|\(/)[0].trim(), ...(/computer|software|artificial|data/i.test(v) ? ["Computer Science", "Computer Engineering", "Information Technology"] : [])])].filter((x) => x && x !== v) : [];
        const r = await applyFill({ path: fd.id, label: fd.label, kind: fd.type, value: v, alternates: /degree|qualification|level/i.test(fd.label) ? degreeNames(v) : majorAlt }, pkgCache || {});
        filled.push({ label: fd.label, value: v, ok: !!r?.ok });
      }
      // The entry's Save is often outside the form element read above (as when entries are added, addTimeline):
      // the form, then its block, then any open entry form on the page.
      const SAVE = /^(save|add|done|ok|update|save and close|save (education|experience|changes)|add (education|experience|item))$/i;
      const block = tile.closest(".apply-flow-block") || document;
      const save = [...form.querySelectorAll("button, [role=button]")].filter(visible).find((b) => SAVE.test(textOf(b)) && !submitLike(b))
        || [...block.querySelectorAll("button, [role=button]")].filter(visible).find((b) => SAVE.test(textOf(b)) && !submitLike(b))
        || [...document.querySelectorAll(".timeline-form-inline button, .timeline-form button, .profile-item-content button, [class*='timeline'] button, [class*='tile-form'] button, [class*='profile-item'] button")].filter(visible).find((b) => SAVE.test(textOf(b)) && !submitLike(b));
      if (save) { save.click(); await sleep(1500); await settle(8000); }
      const buttons = save ? [] : [...block.querySelectorAll("button, [role=button]")].filter(visible).map((b) => `${textOf(b).slice(0, 30)} .${String(b.className).slice(0, 50)}`).slice(0, 15);
      out.push({ kind, tile: text.slice(0, 120), entry: kind === "education" ? entry.school : entry.company, filled, saved: !!save, ok: filled.length > 0 && filled.every((f) => f.ok) && !!save, ...(save ? {} : { buttons, formHtml: rowHtml(form).slice(0, 6000) }),
        // Nothing to fill found (Akamai, 2026-12-11: the entry opened, no box empty): what the entry showed, to see why.
        ...(filled.length ? {} : { seen: fields.map((x) => [x.label, x.type, x.required ? "req" : "", x.filled ? "filled" : "EMPTY", String(x.current || "").slice(0, 40)]).slice(0, 30), formHtml: rowHtml(form).slice(0, 12000) }) });
    }
    return out;
  }

  /**
   * The last page of an auto-apply run: Submit when nothing is left for the person (no required field empty, no
   * error on the page, nothing parked for the person, no wrong address); else the tab waits for the person, with what
   * is left recorded. After the press: Oracle's thank-you, "already applied" or a page off the application is sent;
   * an error on the page is the person's to fix.
   */
  let fixTried = false;
  async function autoSubmit(page, open, parkedAll) {
    const wrong = [...wrongTotal, ...(page.wrongPlace || [])];
    const needs = [
      ...open.map((f) => ({ label: f.label, path: f.id, note: "required, still empty" })),
      ...parkedAll.map((l) => ({ label: l, note: "left for you" })),
      ...page.errors.map((e) => ({ label: e.label || "The page", path: e.id || "", note: e.text })),
      ...wrong.map((w) => ({ label: "Address", note: `not your address: ${w}` })),
    ];
    if (needs.length) {
      const r = await ledger("filled", { needsAttention: needs });
      if (!r?.ok) log("ledger(filled) failed:", r?.error);
      return finish("needs_attention", `filled to the last page; still needs you: ${needs.map((n) => `${n.label} (${n.note})`).join("; ").slice(0, 260)}`, { emptyRequired: open.length, errorCount: page.errors.length, parked: parkedAll.length });
    }
    await ledger("filled", { needsAttention: [] });
    const btn = [...document.querySelectorAll(".apply-flow-pagination__submit-button")].find(visible)
      || [...document.querySelectorAll("button, input[type=submit]")].find((b) => visible(b) && submitLike(b) && /submit/i.test(textOf(b)));
    if (!btn) return finish("needs_attention", "filled to the last page, but no Submit button was found");
    if (btn.disabled || btn.getAttribute("aria-disabled") === "true") return finish("needs_attention", "filled to the last page, but Submit is disabled");
    atStep("pressing Submit");
    await sendMsg({ type: "AUTO_SUBMITTING" });
    sessionStorage.setItem(SUBMITTED_KEY, JOB.jobId);
    trace("submit", { button: textOf(btn).slice(0, 60), emptyEarlier: emptyEarlier.slice(0, 20) });
    btn.scrollIntoView?.({ block: "center" });
    btn.click();
    for (let i = 0; i < 60; i++) {
      await sleep(1500);
      if (busyNow()) continue;
      // Oracle refused Submit and went back to the page with the problem: entries to fix are fixed once, then the
      // last page and Submit again; a second refusal is the person's, with what Oracle lists.
      const body = document.body?.innerText || "";
      if (/issues? that (needs?|must) (to )?be fixed before you can submit|need to add or modify some information before submitting/i.test(body)) {
        sessionStorage.removeItem(SUBMITTED_KEY);
        const lines = body.split("\n").map((x) => x.trim()).filter(Boolean);
        const toFix = lines.map((x, k) => (/^fields to fix/i.test(x) ? `${lines[k - 2] || ""} ${lines[k - 1] || ""}`.trim() : "")).filter(Boolean).slice(0, 6);
        if (!fixTried) {
          fixTried = true;
          const fixed = await fixTiles();
          trace("fix-tiles", { toFix, fixed });
          if (fixed.length && fixed.every((x) => x.ok)) {
            for (let k = 0; k < 6 && !lastPageVisible(); k++) { const moved = await nextPage(); if (moved !== true) break; }
            if (lastPageVisible()) return autoSubmit(page, [], []);
          }
        }
        const left = (toFix.length ? toFix : ["The page"]).map((l) => ({ label: l, note: "Oracle: fields to fix" }));
        await ledger("filled", { needsAttention: left });
        return finish("needs_attention", `Submit was refused: Oracle lists fields to fix in ${toFix.join("; ").slice(0, 220) || "the application"}`);
      }
      const kind = pageKind();
      if (kind === "thanks" || kind === "existing" || !/\/apply(\/|$)/.test(location.pathname)) return submittedNow(kind === "thanks" ? "thank-you page" : kind === "existing" ? "Oracle shows the application" : `moved to ${location.pathname.slice(0, 80)}`);
      const errs = pageErrors().filter((e) => !/^saved$|^saving|details added|form loaded|^apply-flow\.|a11y|fields loaded|loading screen|^uploading/i.test(e.text));
      if (i >= 2 && errs.length && lastPageVisible()) {
        sessionStorage.removeItem(SUBMITTED_KEY);
        const left = errs.map((e) => ({ label: e.label || "The page", path: e.id || "", note: e.text }));
        await ledger("filled", { needsAttention: left });
        return finish("needs_attention", `Submit was refused: ${errs.map((e) => `${e.label ? `${e.label}: ` : ""}${e.text}`).join("; ").slice(0, 260)}`);
      }
    }
    trace("submit-unconfirmed", { url: location.href.slice(0, 300), title: pageTitle().slice(0, 80), text: (document.body?.innerText || "").slice(0, 2000) });
    return finish("needs_attention", "Submit was pressed, but the page did not confirm it within 90 seconds: check the tab");
  }

  const emptyEarlier = [];
  const wrongTotal = [];
  const parkedTotal = [];
  let chooserTries = 0;
  const preFixed = new Set();
  async function run() {
    let samePage = 0;
    let lastSig = "";
    for (let step = 0; step < 40 && !finished; step++) {
      if (Date.now() - t0 > 14 * 60 * 1000) return finish("error", `timed out after 14 minutes (at: ${lastStep})`);
      await settle(10000);
      const kind = pageKind();
      atStep(`page kind ${kind}`);
      // Submit was pressed and the page reloaded or moved on: off the application, or Oracle's thank-you / "already
      // applied", is the application sent.
      if (AUTO && submitPressed() && (kind === "thanks" || kind === "existing" || !/\/apply(\/|$)/.test(location.pathname))) return submittedNow(`after Submit: ${kind}`);
      if (kind === "loading") {
        await sleep(2000);
        if (pageKind() === "loading" && step > 8) {
          trace("unknown-page", { title: document.title.slice(0, 120), url: location.href.slice(0, 300), text: (document.body?.innerText || "").slice(0, 3000), html: formHtml() });
          // Email sent and the page never moves on, or Oracle's "Error 500" with an empty reCAPTCHA answer in the
          // address (JPMorgan, 2026-12-11, after eight applications in an hour): the site's bot check. Recorded and
          // the site left alone for hours (background.js), never worked around.
          // The site's own limit, with its own wait (UCSF, 2026-12-11: "Too Many Attempts. Try Again Later. You reached
          // the maximum number of attempts. Try again in 30 minutes."): that wait, then again.
          const body = document.body?.innerText || "";
          if (/too many attempts|maximum number of attempts/i.test(body)) { const m = body.match(/try again in (\d+) (minute|hour)/i); return finish("error", `the site's rate limit: too many attempts${m ? `, try again in ${m[1]} ${m[2].toLowerCase()}s` : ""}`); }
          if ((emailDone && /\/(easy-)?apply\/email/i.test(location.pathname)) || /captcha-response=/i.test(location.search)) return finish("error", `the site's bot check stopped the email step (${document.title.slice(0, 60)})`);
          return finish("error", `the page did not load (${document.title.slice(0, 80)})`);
        }
        continue;
      }
      if (kind === "posting") { const b = [...document.querySelectorAll("button.apply-now-button")].find(visible); if (b) click(b); await sleep(4000); continue; }
      if (kind === "closed") return finish("error", "job closed: no longer available");
      // Oracle's "You already applied for this job": the application is there, so it is recorded as submitted (Mayo
      // Clinic, 2026-12-11: the run said so, but its record stayed "in progress").
      if (kind === "existing") { if (AUTO) { const r = await ledger("submitted"); if (!r?.ok) log("ledger(submitted) failed:", r?.error); } return finish("skipped", "already applied (Oracle shows an earlier application)"); }
      if (kind === "captcha") { trace("captcha", {}); return finish("needs_attention", "CAPTCHA shown"); }
      if (kind === "thanks") return finish("error", AUTO ? "a thank-you page before Submit was pressed" : "the page shows a thank-you page (not expected in a test run)");
      if (kind === "email") { await doEmail(); continue; }
      if (kind === "pin") { await doPin(); continue; }
      if (kind === "identity") { await doIdentity(); continue; }
      if (kind === "chooser") {
        if (++chooserTries > 3) return finish("error", "the manual-form link did nothing (easy-apply chooser)");
        const a = [...document.querySelectorAll("a.quick-apply-flow__manually--link, .quick-apply-flow__manually a")].find(visible);
        trace("chooser", { link: textOf(a).slice(0, 40) });
        if (a) click(a);
        await sleep(3000); await settle(15000);
        continue;
      }
      if (kind === "welcome") {
        const b = [...document.querySelectorAll("button, [role=button], a")].find((x) => visible(x) && /^use (my )?profile\b/i.test(textOf(x)) && !submitLike(x));
        trace("welcome", { button: textOf(b).slice(0, 60) });
        if (b) click(b);
        await sleep(3000); await settle(15000);
        continue;
      }
      // A form page.
      const sig = `${pageTitle()}|${location.pathname}`;
      samePage = sig === lastSig ? samePage + 1 : 0;
      lastSig = sig;
      const page = await doForm();
      if (!page || finished) return;
      // Entries the résumé import left incomplete are repaired on their page, before Submit (a refused Submit and its
      // repair took about two minutes: JPMorgan, 2026-12-11). Once per page; Submit's own repair stays as the fallback.
      if (AUTO && !preFixed.has(sig) && UNNAMED.test(document.body?.innerText || "")) {
        preFixed.add(sig);
        atStep("repairing imported entries");
        const fixed = await limit(fixTiles(), 120000, "repairing imported entries").catch(() => []);
        trace("fix-tiles", { before: "Submit", fixed: Array.isArray(fixed) ? fixed : [] });
      }
      if (lastPageVisible() && ![...document.querySelectorAll(".apply-flow-pagination__button")].some((b) => visible(b) && /^next$/i.test(textOf(b)))) {
        const open = page.fields.filter((f) => f.required && !f.filled && !personOnly(f) && !PARKED.has(f.label));
        const parkedAll = [...parkedTotal, ...(page.parked || [])];
        if (AUTO) return autoSubmit(page, open, parkedAll);
        return finish("review", `test run: filled to the last page (Submit not pressed)${open.length ? `; ${open.length} required field(s) still empty: ${open.map((f) => f.label).join("; ").slice(0, 200)}` : ""}${page.errors.length ? `; the page says: ${page.errors.map((e) => e.text).join("; ").slice(0, 200)}` : ""}${parkedAll.length ? `; left for you: ${parkedAll.join("; ").slice(0, 200)}` : ""}${[...wrongTotal, ...(page.wrongPlace || [])].length ? `; WRONG ADDRESS: ${[...wrongTotal, ...(page.wrongPlace || [])].join("; ")}` : ""}`, { wrongPlace: [...wrongTotal, ...(page.wrongPlace || [])], emptyRequired: open.length, errorCount: page.errors.length, parked: parkedAll.length, emptyEarlier: emptyEarlier.length, emptyEarlierLabels: emptyEarlier.slice(0, 20) });
      }
      if (samePage >= 2) return finish("needs_attention", `stopped on "${pageTitle()}": Next did not move on after two tries (${page.errors.map((e) => `${e.label}: ${e.text}`).join("; ").slice(0, 300)})`);
      // Required fields left empty on this page (Oracle lets some pages move on with them empty; Submit would refuse).
      emptyEarlier.push(...page.fields.filter((f) => f.required && !f.filled && !personOnly(f) && !PARKED.has(f.label)).map((f) => `p${pageNo}: ${f.label}`));
      wrongTotal.push(...(page.wrongPlace || []));
      parkedTotal.push(...(page.parked || []));
      const moved = await nextPage();
      if (moved === false) { trace("no-buttons", { buttons: [...document.querySelectorAll("button, [role=button], input[type=submit]")].filter(visible).map((b) => `${textOf(b).slice(0, 40)} .${String(b.className).slice(0, 60)}`).slice(0, 25), html: formHtml().slice(0, 60000) }); return finish("needs_attention", `no Next or Submit button on "${pageTitle()}"`); }
      trace("next", { from: pageNo, result: moved === true ? "moved" : moved, errors: moved === true ? [] : pageErrors() });
    }
    if (!finished) finish("error", "too many steps");
  }

  // For the headless harness (functions/test can't load a page): the internals, only when asked for.
  if (window.__jwOrcExpose) window.__jwOrcInternals = { scan, applyFill, pageKind, submitLike, click, bestOption, dateParts, fieldTypes, pageErrors, setTest: (v) => { TEST = v; } };

  // ── Start ──────────────────────────────────────────────────────────────────
  (async () => {
    await sleep(1200);
    const r = await sendMsg({ type: "ORC_TEST_JOB" });
    // Not a test tab (any more): the guard is off and the page is the person's.
    if (!r?.ok || !r.job) { TEST = false; sessionStorage.removeItem("jwOrcTest"); return; }
    JOB = r.job;
    if (JOB.auto) {
      // Auto-apply: no Submit guard; the application is recorded and Submit pressed at the end (autoSubmit).
      AUTO = true;
      TEST = false;
      sessionStorage.removeItem("jwOrcTest");
      log("Oracle auto-apply:", JOB.companyName, "|", JOB.title);
      if (!submitPressed()) {
        const st = await ledger("start");
        if (st?.duplicate) { trace("load", { duplicate: true }); return finish("skipped", "already applied (JobWatch's records)"); }
      }
    } else {
      TEST = true;
      sessionStorage.setItem("jwOrcTest", "1");
      log("ORC test run:", JOB.companyName, "|", JOB.title);
    }
    trace("load", { title: document.title.slice(0, 120), kind: pageKind(), firstOfTenant: !!JOB.firstOfTenant });
    // A heartbeat every minute: where the run is (a hang shows its last step in the trace).
    const beat = setInterval(() => { if (finished) return clearInterval(beat); trace("heartbeat", { at: lastStep, kind: pageKind(), title: pageTitle().slice(0, 80) }); }, 60000);
    try { await run(); } catch (e) { finish("error", `script error: ${String(e.message || e).slice(0, 200)} (at: ${lastStep})`); }
  })();
})();
