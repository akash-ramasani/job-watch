// greenhouse.js — auto-fill a Greenhouse application form.
//
// Flow: read token+id from the URL -> ask the background for the computed
// application (prepareGreenhouseApplication) -> fill every field by matching
// the answer's label to the rendered field's label -> upload the resume ->
// STOP before submit. You solve any CAPTCHA and click Submit.
//
// Greenhouse renders a React form: text inputs, custom comboboxes (click then
// pick), file inputs, and a consent checkbox. All DOM mutation that React must
// notice goes through the background's MAIN-world executor (EXEC_MAIN_WORLD).

(function () {
  "use strict";
  const TAG = "[JobWatch/GH]";
  const log = (...a) => console.log(TAG, ...a);
  const warn = (...a) => console.warn(TAG, ...a);
  const sleep = (ms) => (window.__jwWait ? window.__jwWait(ms) : new Promise((r) => setTimeout(r, ms)));
  const sendMsg = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, res));

  // Normalize a label for matching: drop the required "*", trailing ":", and
  // collapse whitespace. "State:*" and "State:" both become "state".
  const norm = (s) => (s || "").replace(/\*+/g, "").replace(/\s+/g, " ").trim().replace(/:$/, "").toLowerCase();

  // ── Read token + id from the URL ─────────────────────────────────────────
  function jobIds() {
    const u = new URL(location.href);
    // embed: ?for=westmonroe4&token=5801015004
    let token = u.searchParams.get("for");
    let id = u.searchParams.get("token");
    // hosted: job-boards.greenhouse.io/{token}/jobs/{id}
    if (!token || !id) {
      const m = location.pathname.match(/\/([^/]+)\/jobs\/(\d+)/);
      if (m) { token = m[1]; id = m[2]; }
    }
    return token && id ? { token, id } : null;
  }

  // ── Find the rendered field element for a given answer label ──────────────
  // Greenhouse gives each field a wrapper; the label text is in a <label>.
  // Space-insensitive compare: the form API says "VeteranStatus" while the
  // page renders "Veteran Status".
  const squash = (s) => norm(s).replace(/\s+/g, "");

  function findFieldByLabel(label) {
    const want = norm(label);
    const wantSquashed = squash(label);
    const labels = [...document.querySelectorAll("label")];
    for (const lab of labels) {
      if (norm(lab.textContent) !== want && squash(lab.textContent) !== wantSquashed) continue;
      // the control is referenced by "for", or sits inside/next to the label
      const forId = lab.getAttribute("for");
      if (forId) {
        const el = document.getElementById(forId);
        if (el) return el;
      }
      const wrap = lab.closest("div");
      const ctrl = wrap && wrap.querySelector("input, textarea, select, [role=combobox]");
      if (ctrl) return ctrl;
    }
    return null;
  }

  // A question answered with a group of checkboxes or radios ("Have you
  // previously been employed by Stitch Fix in any capacity?" -> four
  // checkboxes): the inputs under the label, legend or heading that reads
  // the question, or null.
  // `nth`: the same question asked twice on one form (Pinterest asks work
  // authorization twice): the nth group that reads it, top to bottom.
  function findChoiceGroup(label, nth = 0) {
    const want = norm(label);
    const wantSquashed = squash(label);
    const heads = [...document.querySelectorAll("legend, label, p, span, h3, h4, div")]
      .filter((e) => e.children.length <= 3 && e.textContent.length < 600 && (norm(e.textContent) === want || squash(e.textContent) === wantSquashed));
    const groups = [];
    for (const h of heads) {
      let box = h.closest("fieldset") || h.parentElement;
      for (let k = 0; box && k < 4 && box.tagName !== "FORM"; k++, box = box.parentElement) {
        const inputs = [...box.querySelectorAll("input[type=checkbox], input[type=radio]")];
        // One box is a group too: "Please review the points below" -> "I acknowledge ...".
        if (inputs.length >= 1) { if (!groups.some((g) => g[0] === inputs[0])) groups.push(inputs); break; }
        if (box.querySelector("input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea, select, [role=combobox]")) break;
      }
    }
    return groups[nth] || groups[0] || null;
  }
  /** A question's checkboxes or radios by Greenhouse's own question name
   *  (question_123, question_123[], question_123_0 ...), or null. */
  function choiceGroupByName(name) {
    if (!name || !/^question_\d+/.test(name)) return null;
    const base = name.replace(/\[\]$/, "");
    const own = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|\\[|_|-)`);
    const inputs = [...document.querySelectorAll("input[type=checkbox], input[type=radio]")].filter((i) => own.test(i.name || "") || own.test(i.id || ""));
    if (inputs.length) return inputs;
    const host = document.getElementById(base);
    if (host && !/^(INPUT|SELECT|TEXTAREA)$/.test(host.tagName)) {
      const inside = [...host.querySelectorAll("input[type=checkbox], input[type=radio]")];
      if (inside.length) return inside;
    }
    return null;
  }
  function choiceLabel(input) {
    const lab = (input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`)) || input.closest("label");
    return (lab?.textContent || input.nextElementSibling?.textContent || input.value || "").replace(/\s+/g, " ").trim();
  }
  /** Tick the options whose text matches the answers (exact, then prefix, then contains). */
  async function fillChoices(inputs, values) {
    const picked = [];
    for (const v of values) {
      const want = norm(v);
      const opts = inputs.map((i) => ({ i, t: norm(choiceLabel(i)) }));
      const hit = opts.find((o) => o.t === want) || opts.find((o) => o.t.startsWith(want) || want.startsWith(o.t)) || opts.find((o) => want.length >= 4 && o.t.includes(want));
      if (!hit) continue;
      if (!hit.i.checked) {
        if (hit.i.id) await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghCheck", id: hit.i.id });
        else hit.i.click();
        await sleep(150);
      }
      if (hit.i.checked) picked.push(choiceLabel(hit.i));
    }
    return picked.length ? { ok: true, picked } : { ok: false, error: "no option matched", seen: inputs.map(choiceLabel) };
  }

  // Prefix variant — the location field renders as "Location (City)" while the
  // form JSON labels it "Location".
  function findFieldByLabelPrefix(prefix) {
    const want = norm(prefix);
    for (const lab of [...document.querySelectorAll("label")]) {
      if (!norm(lab.textContent).startsWith(want)) continue;
      const forId = lab.getAttribute("for");
      if (forId) {
        const el = document.getElementById(forId);
        if (el) return el;
      }
      const wrap = lab.closest("div");
      const ctrl = wrap && wrap.querySelector("input, textarea, select, [role=combobox]");
      if (ctrl) return ctrl;
    }
    return null;
  }

  // Greenhouse's own ids for the EEOC survey fields, by the fill's eeo token.
  const EEO_IDS = { race: ["race"], gender: ["gender"], hispanic: ["hispanic_ethnicity"], veteran: ["veteran_status"], disability: ["disability_status"] };

  // Containment variant for EEO fills: "race" finds "Please identify your race".
  // `skip`: labels that belong to other fills (a demographic question that
  // also says "race") are never taken.
  function findFieldByLabelContains(token, skip = []) {
    const want = norm(token);
    const others = new Set(skip.map(norm));
    for (const lab of [...document.querySelectorAll("label")]) {
      if (!norm(lab.textContent).includes(want) || others.has(norm(lab.textContent))) continue;
      const forId = lab.getAttribute("for");
      if (forId) {
        const el = document.getElementById(forId);
        if (el) return el;
      }
      const wrap = lab.closest("div");
      const ctrl = wrap && wrap.querySelector("input, textarea, select, [role=combobox]");
      if (ctrl) return ctrl;
    }
    return null;
  }

  const isCombobox = (el) => el.getAttribute && (el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox");

  // ── Fillers (route through MAIN world). Each returns the MAIN-world result
  // object ({ ok, error?, seen? }) so failures can be logged with details. ──
  async function fillText(el, value) {
    // Type like a person first; fall back to the direct setter if React
    // dropped the typed value.
    let r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "typeHuman", id: el.id, value });
    if (r?.result?.ok) return r.result;
    r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "setInput", id: el.id, value });
    return r?.result || { ok: false, error: "no result" };
  }
  async function fillCombobox(el, value) {
    const r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghSelectCombobox", id: el.id, value });
    return r?.result || { ok: false, error: "no result" };
  }
  async function checkBox(el) {
    const r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghCheck", id: el.id });
    return r?.result || { ok: false, error: "no result" };
  }
  // Which upload slot a file fill belongs to. Greenhouse drops a file input
  // once a file is attached, so the slot must be named explicitly: a resume
  // must never fall through to the cover letter's input on a retry.
  const fileSlot = (f) => (/cover/i.test(f.label || "") || /cover/i.test(f.name || "") ? "cover" : "resume");
  /** The file input for a slot, by Greenhouse's ids first, then by the section it sits in. */
  function findFileInput(slot) {
    const byId = document.getElementById(slot === "cover" ? "cover_letter" : "resume");
    if (byId && byId.type === "file") return byId;
    for (const i of document.querySelectorAll("input[type=file]")) {
      const attrs = `${i.id} ${i.name} ${i.getAttribute("aria-label") || ""}`;
      let sec = "";
      for (let p = i.parentElement, k = 0; p && k < 6 && p.tagName !== "FORM"; p = p.parentElement, k++) {
        const t = (p.textContent || "").replace(/\s+/g, " ");
        if (/resume|\bcv\b|cover/i.test(t)) { sec = t; break; }
      }
      const cover = /cover/i.test(attrs) || (/cover/i.test(sec) && !/resume|\bcv\b/i.test(sec));
      const resume = /resume|\bcv\b/i.test(attrs) || (/resume|\bcv\b/i.test(sec) && !/cover/i.test(sec));
      if (slot === "cover" ? cover : resume) return i;
    }
    return null;
  }
  async function uploadFile(el, b64, name, slot) {
    // el may be null: the resume widget has no <label>. The MAIN-world side
    // then finds the input for `slot` itself, and reports "already attached"
    // when the slot shows a file name instead of an input.
    const r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "setFile", id: el?.id || "", b64Data: b64, fileName: name, which: slot });
    return r?.result || { ok: false, error: "no result" };
  }
  async function fillLocation(el, city, match) {
    const r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghLocation", id: el.id, value: city, match });
    return r?.result || { ok: false, error: "no result" };
  }
  async function pasteCoverLetter(text) {
    const r = await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghCoverText", id: "", value: text });
    return r?.result || { ok: false, error: "no result" };
  }

  // ── Application ledger (users/{uid}/applications, one record per form) ────
  function formKeyNow() {
    const ids = jobIds();
    return ids ? { formKey: `greenhouse|${ids.token.toLowerCase()}|${ids.id}`, source: "greenhouse", org: ids.token, postingId: ids.id, applyUrl: location.href.split("#")[0] } : null;
  }
  function pageJob() {
    const title = (document.querySelector(".job__title h1, .app-title, h1")?.textContent || "").trim().slice(0, 200);
    const company = (document.querySelector(".company-name, .job__company")?.textContent || "").replace(/^at\s+/i, "").trim().slice(0, 120);
    return { jobTitle: title, companyName: company || (jobIds()?.token || "") };
  }
  async function ledger(event, extra = {}) {
    const k = formKeyNow();
    if (!k) return { ok: false, error: "no form key" };
    const force = /jwforce/.test(location.hash);
    const meta = event === "start" ? { ...pageJob(), force } : {};
    try { return (await sendMsg({ type: "APPLICATION_EVENT", event, ...k, ...meta, ...extra })) || { ok: false }; } catch (e) { return { ok: false, error: e.message }; }
  }
  const fmtDay = (iso) => { const d = iso ? new Date(iso) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "an earlier date"; };

  // ── Main ──────────────────────────────────────────────────────────────────
  // mode "review": the card's "Review first" (2026-12-12). The application is computed as always, then shown to the
  // person in a window (content/review.js) before anything is filled; what they approve is what goes in, and from
  // there the AI changes nothing (APPROVED below).
  async function run(mode = "auto") {
    const ids = jobIds();
    if (!ids) { warn("could not read token/id from URL"); banner("JobWatch could not read this job's id from the page address."); return; }
    log("job", ids.token, ids.id, "— requesting computed application...");
    const REVIEW = mode === "review" && !AUTO && !!window.__jwApprove;

    // Every form visit is an attempt; a form already submitted is left alone.
    const begin = async () => {
      const started = await ledger("start");
      if (started?.duplicate) { if (AUTO) autoReport("skipped", "already applied"); banner(`JobWatch: you already applied to ${started.reason === "same role" ? "this role at this company" : "this job"} on ${fmtDay(started.submittedAt)}. Not filling it again. Add #jwforce to the URL and reload to fill anyway.`); return false; }
      if (!started?.ok) warn("ledger(start) failed:", started?.error);
      return true;
    };
    // A review starts its attempt when the person approves: a window they close leaves no record behind.
    if (!REVIEW && !(await begin())) return;

    banner("JobWatch is working out your answers…");
    const pkg = await sendMsg({ type: "GET_GH_FILL_DATA", token: ids.token, id: ids.id, auto: !!AUTO, ...(REVIEW ? { review: true } : {}) });
    if (!pkg || !pkg.ok) { warn("compute failed:", pkg && pkg.error); if (AUTO) autoReport("error", `could not compute: ${pkg?.error || "no answer"}`); banner(`JobWatch could not compute this application: ${pkg?.error || "no answer from the extension"}`, { action: { label: "Try again", onClick: () => run().catch(() => {}) } }); ledger("error", { error: String(pkg?.error || "compute failed") }); return; }
    const data = pkg.data;
    if (data.alreadyApplied && (AUTO || !/jwforce/.test(location.hash))) { if (AUTO) autoReport("skipped", "already applied"); banner(`JobWatch: you already applied to this job on ${fmtDay(data.submittedAt)}. Not filling it again. Add #jwforce to the URL and reload to fill anyway.`); return; }
    // The posting or the form requires US citizenship, a clearance, or says it
    // won't sponsor (General Matter, 2026-11-12): auto-apply leaves it, and
    // the record is dismissed with the reason so it is not queued again.
    if (data.notEligible && AUTO) {
      await ledger("dismiss", { reason: `not eligible: ${data.notEligible}` });
      banner(`JobWatch: not applying. ${data.notEligible}, and your profile says you need sponsorship.`);
      autoReport("skipped", `not eligible: ${data.notEligible}`);
      return;
    }
    if (data.notEligible) warn("not eligible:", data.notEligible);
    log(`computed: ready=${data.ready}, ${data.fills.length} fields, resume=${data.resumeB64 ? "yes" : "no"}`);
    if (REVIEW) {
      banner("JobWatch: read your resume and your answers in the window, then approve.");
      const approved = await window.__jwApprove.open({ pkg: data, job: { title: data.jobTitle || pageJob().jobTitle, company: data.companyName || pageJob().companyName }, key: "name", board: "Greenhouse", also: alsoOnForm(data) });
      // Closed: nothing was filled and nothing recorded. The two buttons again.
      if (!approved) { offer(); return; }
      log("approved in review:", approved);
      if (!(await begin())) return;
      APPROVED = true;
    }
    banner(`JobWatch is filling ${data.fills.length} fields, top to bottom…`);
    if (!data.ready) warn("gate parked this job:", data.reasons);
    const answersLog = {};

    // Where a fill lands on the page, so the form is filled top to bottom.
    function elementFor(f) {
      if (f.el) return f.el.isConnected ? f.el : null; // a box JobWatch found itself (education / employment dates)
      if (f.kind === "file") return findFileInput(fileSlot(f));
      // By the question's own id first: new boards use the question name
      // (question_123) as the input id, and a form can ask the same question
      // twice (Pinterest asks work authorization twice). By label, both fills
      // landed on the first box and the second stayed empty.
      let el = f.name && /^question_\d+/.test(f.name) ? document.getElementById(f.name) : null;
      if (!el) el = findFieldByLabel(f.label);
      if (!el && ["select", "multiselect", "boolean"].includes(f.kind)) el = choiceGroupFor(f)?.[0] || null;
      if (!el && f.kind === "location") el = findFieldByLabelPrefix("location");
      // The EEOC survey by its own ids (new boards: race, gender, ...; old: job_application_race).
      // Containment alone found the board's demographic question "Voluntary
      // Self-Identification of Race/Ethnicity" for Race (Braze), whose options differ.
      if (!el && f.eeo) el = EEO_IDS[f.eeo]?.map((id) => document.getElementById(id) || document.getElementById(`job_application_${id}`)).find(Boolean) || null;
      if (!el && f.eeo) el = findFieldByLabelContains(f.eeo, data.fills.filter((x) => x !== f).map((x) => x.label));
      return el;
    }
    // A choice question's own group: by its question name first, then by its
    // wording, the nth group for the nth fill that asks the same thing
    // (2026-12-05: by label alone the second fill found the first group,
    // saw it ticked and reported success; the second group stayed empty).
    function choiceGroupFor(f) {
      const byName = choiceGroupByName(f.name);
      if (byName) return byName;
      const same = data.fills.filter((x) => ["select", "multiselect", "boolean"].includes(x.kind) && (norm(x.label) === norm(f.label) || squash(x.label) === squash(f.label)));
      return findChoiceGroup(f.label, Math.max(0, same.indexOf(f)));
    }
    const pageTop = (f) => { const el = elementFor(f); return el ? el.getBoundingClientRect().top + window.scrollY : Number.POSITIVE_INFINITY; };
    // The moving outline (content/highlight.js) around the whole question:
    // the smallest block that holds both the control and its label.
    const hl = window.__jwHL || { focus() {}, mark() {}, hide() {} };
    function blockFor(f) {
      let el = elementFor(f);
      if (!el && f.kind === "file") {
        // Attached already: the input is gone, frame the upload group instead.
        const re = fileSlot(f) === "cover" ? /cover/i : /resume|\bcv\b/i;
        el = [...document.querySelectorAll(".file-upload, [class*='file-upload']")].find((g) => re.test(g.textContent || "")) || null;
      }
      if (!el && f.kind === "cover-text") el = document.querySelector("#cover_letter_text, textarea[id*='cover']");
      if (!el) return null;
      let block = el.closest("div.field, div[class*='field'], fieldset") || el.parentElement || el;
      const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      if (lab && !block.contains(lab)) {
        let n = el.parentElement;
        while (n && n.tagName !== "FORM" && n !== document.body && !n.contains(lab)) n = n.parentElement;
        if (n && n.tagName !== "FORM" && n !== document.body) block = n;
      }
      return block;
    }
    async function bringIntoView(f) {
      const el = elementFor(f);
      if (!el) return;
      // A hidden tab draws no smooth scroll: there it jumps (a watched one still glides).
      const hidden = document.visibilityState === "hidden";
      el.scrollIntoView({ behavior: hidden ? "auto" : "smooth", block: "center" });
      await sleep(hidden ? 60 : 380);
    }

    /** Every field on the page, for the check before Submit (one item per
     *  question: a checkbox or radio group is one), with what was meant to go
     *  in and how to put it back. */
    function verifyItems({ isOptional, rescueOne, onFilled, boardNotes }) {
      const V = window.__jwVerify;
      if (!V) return [];
      const items = [];
      const taken = new Set();
      const labelText = (lab) => (lab?.textContent || "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
      const fillEl = new Map(data.fills.map((f) => [f, elementFor(f)]));
      const reviewSet = new Set((data.review || []).map((r) => squash(r.label)));
      const CHOICE = ["select", "multiselect", "boolean"];
      const fillOf = (el, group) => {
        if (group) return data.fills.find((f) => CHOICE.includes(f.kind) && choiceGroupFor(f)?.includes(group[0])) || data.fills.find((f) => group.includes(fillEl.get(f))) || null;
        return data.fills.find((f) => fillEl.get(f) === el) || data.fills.find((f) => f.name && (f.name === el.id || f.name === String(el.name || "").replace(/\[\]$/, ""))) || null;
      };
      const problemFor = (el, group, label) => ghProblems().find((p) => (el?.id && p.id === el.id) || (group && group.some((i) => i.id && i.id === p.id)) || p.label === label) || null;
      const fieldBlock = (el, lab) => {
        let block = el.closest("div.field, div[class*='field'], fieldset") || el.parentElement || el;
        if (lab && !block.contains(lab)) {
          let n = el.parentElement;
          while (n && n.tagName !== "FORM" && n !== document.body && !n.contains(lab)) n = n.parentElement;
          if (n && n.tagName !== "FORM" && n !== document.body) block = n;
        }
        return block;
      };
      const make = ({ el, group, label, block, f, required }) => {
        const isPhone = !!el && !!PHONE_WANT && el === phoneBox();
        const kind = isPhone ? "tel" : group || (el && (isCombobox(el) || el.tagName === "SELECT")) || ["location", ...CHOICE].includes(f?.kind) ? "choice" : f?.kind === "date" ? "date" : "text";
        const want = isPhone ? PHONE_WANT : !f || f.kind === "file" || f.kind === "cover-text" || f.kind === "date" ? null : f.values?.length ? f.values : f.value;
        const controls = group || (el && el.type !== "file" ? [el] : null);
        const optional = isOptional(label) || (f && f.required === false);
        return {
          f, label, block, kind, want,
          required: !!required && !optional,
          person: !f && reviewSet.has(squash(label)) && !optional,
          read: () => V.read(controls || block),
          error: () => problemFor(el, group, label)?.error || "",
          fill: isPhone
            ? async () => { await fixPhone("check before Submit"); return { ok: phoneOk(phoneBox()?.value) }; }
            : f && f.kind !== "file" ? async () => {
              phoneStep = `checking ${f.label}`;
              const res = await fillOne(f);
              if (res?.ok) {
                onFilled(f);
                answersLog[f.name || f.label] = { label: f.label, answer: String(f.value ?? ""), type: f.kind === "cover-text" ? "cover-letter" : f.kind || "text", source: f.kind === "cover-text" ? "ai" : f.source || "" };
              }
              return res;
            } : f ? async () => { const res = await fillOne(f); if (res?.ok) onFilled(f); return res; } : null,
          rescue: optional ? null : (error) => rescueOne(label, error),
          onResult: () => { const p = problemFor(el, group, label); if (p?.error) boardNotes.set(label, p.error); else boardNotes.delete(label); },
        };
      };
      for (const lab of document.querySelectorAll("label")) {
        const forId = lab.getAttribute("for");
        const el = (forId && document.getElementById(forId)) || lab.closest("div")?.querySelector("input, textarea, select, [role=combobox]");
        if (!el || taken.has(el) || el.type === "hidden" || el.closest("#jw-notify")) continue;
        if (el.disabled || el.closest("[aria-disabled='true'], [class*='is-disabled'], [class*='--disabled']")) continue;
        let label = labelText(lab);
        let group = null;
        let block;
        let required;
        if (el.type === "checkbox" || el.type === "radio") {
          let g = el.closest("fieldset, [role=group], [role=radiogroup]");
          for (let n = el.parentElement; !g && n && n.tagName !== "FORM"; n = n.parentElement) if (n.querySelectorAll(`input[type=${el.type}]`).length > 1) g = n;
          group = g ? [...g.querySelectorAll("input[type=checkbox], input[type=radio]")] : [el];
          const legend = g?.querySelector("legend, [class*='legend'], [id$='-label']");
          if (legend && !legend.contains(el)) label = labelText(legend);
          group.forEach((i) => taken.add(i));
          block = g || fieldBlock(el, lab);
          required = /\*/.test((legend || lab).textContent || "") || !!g?.querySelector("[aria-required='true'], [required]") || el.required;
        } else {
          taken.add(el);
          block = fieldBlock(el, lab);
          const next = lab.nextElementSibling;
          required = /\*/.test(lab.textContent || "") || el.required || el.getAttribute("aria-required") === "true" || (!!next && !next.matches("input, select, textarea, div") && /^\s*\*\s*$/.test(next.textContent || ""));
        }
        if (!label || !block || !block.getClientRects().length) continue;
        items.push(make({ el, group, label, block, f: fillOf(el, group), required }));
      }
      // Fills no label carries (the resume once attached, the cover letter box).
      for (const f of data.fills) {
        if (items.some((i) => i.f === f)) continue;
        const block = blockFor(f);
        if (!block || !block.getClientRects().length || items.some((i) => i.block === block || i.block.contains(block) || block.contains(i.block))) continue;
        items.push(make({ el: f.kind === "file" ? null : elementFor(f), group: null, label: f.label, block, f, required: f.required !== false }));
      }
      return items;
    }

    // Attempt one fill; returns the MAIN-world result ({ ok, error?, seen? }).
    async function fillOne(f) {
      if (typeof f.run === "function") return f.run();
      // Choice questions rendered as checkboxes or radios: tick the options.
      if (["select", "multiselect", "boolean"].includes(f.kind)) {
        const group = choiceGroupFor(f);
        if (group) return fillChoices(group, f.values?.length ? f.values : [f.value]);
      }
      const el = elementFor(f);
      // File and cover-text fills locate their targets in the MAIN world.
      if (!el && f.kind !== "file" && f.kind !== "cover-text") return { ok: false, error: "no field for label" };
      if (f.kind === "file") {
        const slot = fileSlot(f);
        if (slot !== "resume") return { ok: false, error: `no file for the ${slot} slot` }; // the cover letter goes in as text
        return data.resumeB64 ? uploadFile(el, data.resumeB64, data.resumeName, slot) : { ok: false, error: "no resume bytes" };
      }
      if (f.kind === "cover-text") return pasteCoverLetter(f.value);
      // The phone already holds the number (Greenhouse prefills it from a
      // MyGreenhouse profile): leave it. Typing over it made the page rewrite
      // it to "5109356846+1" (log: "(510) 935-6846" -> "5109356846+1"
      // during "filling Phone", Cloudflare, 2026-11-09).
      if (f.name === "phone" && phoneOk(el.value)) return { ok: true, kept: el.value };
      if (f.kind === "location") return fillLocation(el, f.value, f.match);
      if (el.type === "checkbox") return checkBox(el);
      if (f.kind === "select" || f.kind === "multiselect" || f.kind === "boolean" || isCombobox(el)) {
        return fillCombobox(el, f.value);
      }
      // Already holds this answer (Greenhouse prefilled it from MyGreenhouse):
      // leave it; typing over prefilled boxes is what garbled the phone.
      const same = (a, b) => String(a ?? "").replace(/\s+/g, " ").trim().toLowerCase() === String(b ?? "").replace(/\s+/g, " ").trim().toLowerCase();
      if (el.tagName !== "SELECT" && same(el.value, f.value)) return { ok: true, kept: el.value };
      return fillText(el, f.value);
    }

    // Fill in multiple passes: anything missed or failed (field not mounted
    // yet, slow option list, ...) is retried up to 2 more times.
    const MAX_PASSES = 3;
    let ok = 0;
    const filledLabels = new Set();
    // The card's bar: required questions on the form, counted before the
    // fill (the board's own count, else the required answers plus the ones
    // parked for the person), then how many are in.
    const reqFills = new Set(data.fills.filter((f) => f.required !== false).map((f) => f.label));
    const reqTotal = Math.max(Number(data.requiredTotal) || 0, reqFills.size + (data.review || []).filter((r) => r.label && !reqFills.has(r.label)).length);
    const reqDone = new Set();
    const meterNow = () => { try { window.__jwNotify?.progress?.({ total: reqTotal, filled: reqDone.size, checked: 0, checkTotal: 0 }); } catch (_) { /* no card */ } };
    meterNow();
    // Top to bottom, no rush: the order a person would go in.
    // The phone's Country picker, set BEFORE the number is typed, as a person
    // does: Greenhouse's phone box runs intl-tel-input in strict mode, and a
    // country chosen after the number rewrites it to "5109356846+1"
    // (Smartsheet, CoreWeave, 2026-11-09). The number goes in without +1.
    async function setPhoneCountry() {
      try {
        const lab = [...document.querySelectorAll("label")].find((l) => /^country\s*\*?$/i.test((l.textContent || "").trim()));
        const ctl = lab && (document.getElementById(lab.htmlFor) || lab.parentElement?.querySelector("[role=combobox], select"));
        const box = ctl && (ctl.closest("[class*='select__control'], [class*='-control']") || ctl.parentElement);
        // Already chosen: a value, or the flag and "+1" the newer picker shows
        // (choosing it again put "+1" after the number: "5109356846+1", Smartsheet).
        const shown = (box?.textContent || "").replace(/\s+/g, " ").trim();
        const empty = ctl && !(ctl.tagName === "SELECT" ? ctl.value : box?.querySelector("[class*='single-value'], [class*='singleValue'], img, [class*='flag']") || /\+\d|united states/i.test(shown));
        if (empty && /^(us|usa|united states)/i.test(String(data.country || "United States"))) {
          const r = await fillCombobox(ctl, "United States");
          log("phone country:", r);
        }
      } catch (e) { warn("phone country:", e.message); }
    }
    // The number as it should be typed, whatever came in: a country code tacked
    // on the end ("5109356846+1", "5109356846; +1") is dropped, and a leading
    // +1 / 1 on a US number too. The fill itself is corrected to match.
    const cleanPhone = (v) => {
      let t = String(v || "").replace(/\s*;?\s*\+\d{1,3}\s*$/, "").trim();
      const d = t.replace(/\D/g, "");
      if (d.length === 11 && d[0] === "1") t = d.slice(1);
      else if (d.length === 10) t = d;
      return t;
    };
    for (const f of data.fills) if (f.name === "phone") f.value = cleanPhone(f.value);
    PHONE_WANT = String(data.fills.find((f) => f.name === "phone")?.value || "");
    if (PHONE_WANT) { sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghPhoneTrap" }).catch(() => {}); watchPhone(); phoneStep = "phone country"; await setPhoneCountry(); }
    // The education and employment boxes JobWatch fills from the resume
    // (dates by id, so they never land in each other's boxes) join the same
    // top-to-bottom walk: filled after Discipline, before LinkedIn, in their
    // place on the page (they used to wait for the end, 2026-12-05).
    const extraFills = [];
    {
      const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const isEmpty = (el) => el && !String(el.value || "").trim() && !el.closest("[class*='select__control']")?.querySelector("[class*='single-value'], [class*='singleValue']");
      const add = (el, label, value) => {
        if (!el || value == null || value === "" || !isEmpty(el)) return;
        if (data.fills.some((x) => elementFor(x) === el)) return; // the server already fills this box
        extraFills.push({ el, name: `jw:${el.id || label}`, label, value: String(value), kind: isCombobox(el) ? "select" : "text", source: "resume",
          run: async () => (isEmpty(el) ? (isCombobox(el) ? fillCombobox(el, String(value)) : fillText(el, String(value))) : { ok: true, kept: el.value }) });
      };
      const eds = Array.isArray(data.education) ? data.education : [];
      eds.forEach((e, i) => {
        const box = (id) => document.getElementById(`${id}--${i}`);
        if (e.start) { add(box("start-month"), "Start date month", MON[(e.start.month || 8) - 1]); add(box("start-year"), "Start date year", e.start.year); }
        if (e.end) { add(box("end-month"), "End date month", MON[(e.end.month || 5) - 1]); add(box("end-year"), "End date year", e.end.year); }
      });
      const jobs = Array.isArray(data.employment) ? data.employment : [];
      jobs.forEach((e, i) => {
        const box = (id) => document.getElementById(`${id}-${i}`);
        if (!box("company-name")) return; // blocks added with "Add another" are filled after the walk
        add(box("company-name"), "Company name", e.company);
        add(box("title"), "Title", e.title);
        if (e.start?.month) add(box("start-date-month"), "Start date month", MON[e.start.month - 1]);
        if (e.start?.year) add(box("start-date-year"), "Start date year", e.start.year);
        if (!e.current && e.end) {
          if (e.end.month) add(box("end-date-month"), "End date month", MON[e.end.month - 1]);
          if (e.end.year) add(box("end-date-year"), "End date year", e.end.year);
        }
      });
    }
    // Reading order: top to bottom, and left to right on one row ("End date
    // month" before "End date year", which sit side by side; the year went
    // first when it came from the server and the month from the resume).
    const pageLeft = (f) => { const el = elementFor(f); return el ? el.getBoundingClientRect().left : 0; };
    let pending = [...data.fills, ...extraFills].map((f, i) => ({ f, i, top: pageTop(f), left: pageLeft(f) }))
      .sort((a, b) => (Math.abs(a.top - b.top) > 30 ? a.top - b.top : (a.left - b.left) || (a.top - b.top) || (a.i - b.i))).map((x) => x.f);
    // Race shows only once "Are you Hispanic/Latino?" is answered: unseen at
    // sorting time it went last, after the whole survey. It goes right after
    // that question, in its place on the page.
    {
      // (Some boards keep the race box in the page but hidden; it failed on
      // pass 1 and was filled on the retry, after Veteran Status.)
      const race = pending.find((f) => f.eeo === "race");
      const hisp = pending.findIndex((f) => f.eeo === "hispanic");
      if (race && hisp >= 0) { pending = pending.filter((f) => f !== race); pending.splice(hisp + 1, 0, race); }
    }
    for (let pass = 1; pass <= MAX_PASSES && pending.length; pass++) {
      if (pass > 1) {
        log(`pass ${pass}: retrying ${pending.length} unfilled field(s)...`);
        await sleep(1200);
      }
      const stillFailing = [];
      for (const f of pending) {
        // Settled: its list answered "not there" or the person typed in it. No more retyping; the AI rescue
        // (after the walk) or the person finishes it.
        if (f.settled) { stillFailing.push(f); continue; }
        try {
          hl.focus(blockFor(f), `Filling: ${f.label}`); phoneStep = `filling ${f.label}`;
          await bringIntoView(f);
          // Sequential: a field is finished before the next one starts. A
          // list still loading from the network (School, Degree, Discipline)
          // or a box not mounted yet gets two more tries right here, instead
          // of waiting for a later pass after the rest of the form.
          let res = await fillOne(f);
          // A location search that came back without this place (or the person took the box over) is an answer,
          // not a slow list: retyping it for minutes kept the box out of the person's hands (PublicInput,
          // 2026-12-08). It goes to the AI rescue at once.
          const final = (r) => r.userTyped || (f.kind === "location" && r.error === "no matching location option");
          if (!res.ok && final(res)) { f.settled = true; if (res.userTyped) f.userOwned = true; }
          for (let t = 1; t <= 2 && !res.ok && !res.kept && !f.settled && !["cover letter section not found", "no resume bytes"].includes(res.error); t++) {
            hl.focus(blockFor(f), `Filling: ${f.label} (waiting for the list)`);
            await sleep(700 * t);
            res = await fillOne(f);
            if (!res.ok && final(res)) { f.settled = true; if (res.userTyped) f.userOwned = true; }
          }
          await sleep(document.visibilityState === "hidden" ? 100 : 260);
          if (f.eeo === "hispanic" && res.ok) {
            // Race appears once this is answered: wait for it (up to 3 s) so it is filled next.
            const race = pending.find((x) => x.eeo === "race");
            const shown = () => { const el = race && elementFor(race); const box = el && (el.closest("div.field, div[class*='field'], fieldset") || el); return !!box && box.getClientRects().length > 0 && getComputedStyle(box).visibility !== "hidden"; };
            for (let w = 0; race && w < 15 && !shown(); w++) await sleep(200);
            await sleep(300);
          }
          hl.mark(!!res.ok);
          if (res.ok && reqFills.has(f.label)) { reqDone.add(f.label); meterNow(); }
          if (res.ok) {
            ok++;
            filledLabels.add(f.label);
            log("filled:", f.label, "=>", f.kind === "file" ? "<resume>" : f.kind === "cover-text" ? "<cover letter>" : f.value);
            // The cover letter's own text, so the Applications page shows what was sent.
            answersLog[f.name || f.label] = { label: f.label, answer: f.kind === "file" ? data.resumeName || "resume" : String(f.value ?? ""), type: f.kind === "cover-text" ? "cover-letter" : f.kind || "text", source: f.kind === "cover-text" ? "ai" : f.source || "" };
          }
          else if (res.error === "cover letter section not found" && !f.required) {
            // This form has no cover letter box: nothing to fill. A required
            // one that was not found stays a problem for the person.
            f.absent = true;
            log("no cover letter box on this form");
          }
          else if (res.error === "no field for label" && pass === MAX_PASSES) {
            // The form has no such field (e.g. no "Discipline" in its education
            // section): nothing to fill, nothing for the person to do.
            f.absent = true;
            stillFailing.push(f);
          } else {
            stillFailing.push(f);
            // Earlier passes are retries (a list still loading): only the last one is an error.
            (pass === MAX_PASSES ? warn : log)(`fill failed (pass ${pass}):`, f.label, "—", res.error || "unknown", res.seen ? "| options seen: " + JSON.stringify(res.seen) : "");
          }
        } catch (e) { stillFailing.push(f); warn(`fill error (pass ${pass}):`, f.label, e.message); }
        await sleep(120);
      }
      pending = stillFailing;
    }
    hl.hide();

    if (pending.some((f) => !f.absent)) warn("STILL UNFILLED after all passes:", pending.filter((f) => !f.absent).map((f) => f.label));

    await setPhoneCountry(); // again, in case the page cleared it
    // The newer phone box carries its own flag picker; with no country chosen
    // (a globe) Greenhouse can reject the number. US numbers get United States.
    try {
      const flag = document.querySelector(".iti__selected-country");
      const title = flag?.getAttribute("title") || "";
      if (flag && (!title || /select country/i.test(title))) {
        if (/^(us|usa|united states)/i.test(String(data.country || "United States"))) {
          flag.click();
          await sleep(300);
          const us = document.querySelector("li.iti__country[data-country-code='us']");
          if (us) { us.click(); await sleep(200); log("phone flag:", flag.getAttribute("title")); }
        }
      }
    } catch (e) { warn("phone flag:", e.message); }
    // Picking a country can write its dial code into the number box: put the
    // number back as computed when the digits no longer match.
    try { await fixPhone("after the fill"); } catch (e) { warn("phone fix:", e.message); }
    // The boxes filled below glide into view first, in page order, so typing
    // into one off screen never jumps the page there (2026-12-05).
    const near = async (el) => { if (el && window.__jwHL?.glide) await window.__jwHL.glide(el.closest("div.field, div[class*='field'], fieldset") || el).catch(() => {}); };
    // A second Education block the board added from a saved MyGreenhouse
    // profile, with its School left empty, would hold the application back.
    // JobWatch fills one education entry: remove the empty extras.
    try {
      const blocks = [...document.querySelectorAll(".education--form")];
      for (const b of blocks.slice(1).reverse()) {
        const school = b.querySelector("input[id^='school--']");
        const box = school?.closest("[class*='select__control']");
        const chosen = box?.querySelector("[class*='single-value'], [class*='singleValue']");
        if (school && !school.value && !chosen) {
          b.querySelector("button[aria-label='Remove education']")?.click();
          await sleep(300);
          log("removed an extra education block with no school");
        }
      }
    } catch (e) { warn("education extras:", e.message); }
    // Education dates (start-month--0, end-year--0, ...): by id, so they
    // never land in Employment's boxes of the same name. With no month on
    // the resume, the school year's own (start August, end May).
    try {
      const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const eds = Array.isArray(data.education) ? data.education : [];
      for (let i = 0; i < eds.length; i++) {
        const e = eds[i];
        const box = (id) => document.getElementById(`${id}--${i}`);
        const empty = (el) => el && !String(el.value || "").trim() && !el.closest("[class*='select__control']")?.querySelector("[class*='single-value']");
        const put = async (id, v) => { const el = box(id); if (!el || !empty(el) || !v) return; await near(el); if (isCombobox(el)) await fillCombobox(el, v); else await fillText(el, v); };
        if (e.start) { await put("start-month", MONTHS[(e.start.month || 8) - 1]); await put("start-year", String(e.start.year)); }
        if (e.end) { await put("end-month", MONTHS[(e.end.month || 5) - 1]); await put("end-year", String(e.end.year)); }
      }
    } catch (err) { warn("education dates:", err.message); }
    // Employment blocks (company, title, dates, "Current role"), from the
    // resume: the board's own parser only fills them after an upload it
    // could read. Only empty boxes are touched; "Add another" for more roles.
    try {
      const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const entries = Array.isArray(data.employment) ? data.employment : [];
      const blocks = () => [...document.querySelectorAll(".employment-form")];
      if (blocks().length && entries.length) {
        for (let i = 0; i < entries.length; i++) {
          if (i >= blocks().length) {
            // The section's own "Add another" (Education has one too).
            const inEmployment = (b) => { for (let n = b.parentElement, k = 0; n && k < 4; n = n.parentElement, k++) if (n.querySelector(".employment-form")) return !n.querySelector(".education--form"); return false; };
            const add = [...document.querySelectorAll("button")].find((b) => /add another/i.test(b.textContent || "") && inEmployment(b));
            if (!add) break;
            add.click();
            await sleep(500);
            if (i >= blocks().length) break;
          }
          const e = entries[i];
          const box = (id) => document.getElementById(`${id}-${i}`);
          await near(blocks()[i]);
          const empty = (el) => el && !String(el.value || "").trim() && !el.closest("[class*='select__control']")?.querySelector("[class*='single-value']");
          if (empty(box("company-name"))) await fillText(box("company-name"), e.company);
          if (empty(box("title"))) await fillText(box("title"), e.title);
          if (e.start?.month && empty(box("start-date-month"))) await fillCombobox(box("start-date-month"), MON[e.start.month - 1]);
          if (e.start?.year && empty(box("start-date-year"))) await fillText(box("start-date-year"), String(e.start.year));
          const cur = document.getElementById(`current-role-${i}_1`) || blocks()[i]?.querySelector("input[type=checkbox]");
          if (e.current && cur) { if (!cur.checked) await checkBox(cur); }
          else if (e.end) {
            if (e.end.month && empty(box("end-date-month"))) await fillCombobox(box("end-date-month"), MON[e.end.month - 1]);
            if (empty(box("end-date-year"))) await fillText(box("end-date-year"), String(e.end.year));
          }
          log("employment", i, e.company, e.title);
        }
      }
    } catch (err) { warn("employment:", err.message); }
    // The board's resume parser fills Employment blocks from the resume and
    // glues the job's place onto the title ("Senior Software Engineer
    // Remote", "... San Jose, California"). Keep the title only.
    try {
      for (const lab of document.querySelectorAll("label")) {
        if (!/^title\b/i.test((lab.textContent || "").replace(/\*/g, "").trim())) continue;
        const el = document.getElementById(lab.getAttribute("for") || "") || lab.closest("div")?.querySelector("input");
        const block = el?.closest("fieldset, [class*='employment'], [class*='experience']") || el?.closest("div")?.parentElement?.parentElement;
        if (!el || el.tagName !== "INPUT" || !/company name/i.test(block?.textContent || "")) continue;
        const clean = stripPlace(el.value);
        if (clean && clean !== el.value) { await near(el); await fillText(el, clean); log("employment title:", el.value, "<-", clean); }
      }
    } catch (e) { warn("employment titles:", e.message); }

    // Mandatory consent / acknowledgement boxes the form adds outside its questions.
    const consents = await tickRequiredConsents();
    if (consents.length) { log("ticked required consents:", consents); consents.forEach((c) => (answersLog[`consent:${c}`] = { label: c, answer: "checked", type: "checkbox", source: "rule" })); }

    // The check before Submit (content/highlight.js __jwVerify), 2026-12-05:
    // one pass down the page, top to bottom, ending on Submit. It replaces four
    // "verify" passes that scrolled to the top and jumped to each problem in
    // answer order, then an AI rescue that jumped to each stuck field. Every
    // field is read back without focus; what is empty, flagged by the board or
    // not what was computed is filled again in place, and a required one still
    // empty or flagged (or a question parked for the person) goes to the AI
    // right there. Same checks as before: required and empty, the board's own
    // errors, the computed answers, the AI for what is left (8 at most).
    const boardNotes = new Map(); // label -> error text
    const optionalSet = new Set([...(data.optionalLabels || []), ...data.fills.filter((f) => f.required === false).map((f) => f.label)].map(squash));
    const isOptional = (l) => optionalSet.has(squash(l));
    const rescued = new Set();
    const rescueNotes = new Map();
    // Ask the AI about the page's own label: it looks for "Location (City)",
    // not the fill's name "Location" (which it reported as "field not found").
    const pageLabelFor = (l) => {
      if (!/^location$/i.test(l)) return l;
      const lab = [...document.querySelectorAll("label, legend, [class*=label i]")].find((x) => /^location\b/i.test((x.textContent || "").trim()) && (x.textContent || "").length < 60);
      return lab ? lab.textContent.replace(/\*/g, "").trim() : l;
    };
    const meta = { jobTitle: data.jobTitle || "", companyName: data.companyName || "" };
    const rescueOne = async (stuckLabel, error = "") => {
      const label = pageLabelFor(stuckLabel);
      // Approved by the person in the review window: the AI changes nothing; what will not fill is listed for them.
      if (APPROVED) return { ok: false };
      if (!window.__jwRescue) return { ok: false, why: "no AI rescue" };
      const r = await window.__jwRescue(label, error ? { ...meta, error } : meta);
      log("rescue:", label, r);
      if (r?.ok) { rescued.add(label); rescued.add(stuckLabel); answersLog[`rescue:${label}`] = { label, answer: r.answer || "(AI rescue)", type: "ai-rescue", source: "ai" }; }
      else if (r?.why) { rescueNotes.set(label, r.why); rescueNotes.set(stuckLabel, r.why); }
      return r;
    };
    await sleep(600);
    const items = verifyItems({ isOptional, rescueOne, onFilled: (f) => { if (!filledLabels.has(f.label)) { ok++; filledLabels.add(f.label); } pending = pending.filter((x) => x !== f); }, boardNotes });
    // A stuck fill or parked question no field on the page carries (rare): the AI first.
    const covered = (l) => items.some((i) => squash(i.label) === squash(l) || (i.f && squash(i.f.label) === squash(l)));
    const leftovers = [...new Set([...pending.filter((f) => f.required !== false && !f.absent && !f.userOwned).map((f) => f.label), ...(data.review || []).map((r) => r.label)])].filter((l) => l && !isOptional(l) && !covered(l));
    if (!APPROVED) for (const l of leftovers.slice(0, 4)) { banner(`JobWatch is asking AI how to finish: ${pageLabelFor(l)}`); await rescueOne(l); }
    log(`check before Submit: ${items.length} field(s), top to bottom`);
    const checked = window.__jwVerify
      ? await window.__jwVerify.run({ items, say: (t) => window.__jwNotify.show(`JobWatch: ${t}`, "working"), submit: ghSubmitButton, maxRescues: APPROVED ? 0 : Math.max(0, 8 - Math.min(4, leftovers.length)) })
      : [];
    log("check before Submit:", checked.map((c) => `${c.state}: ${c.item.label}${c.note ? ` (${c.note})` : ""}`));
    log(`DONE — filled ${ok}/${data.fills.length}${pending.length ? `, unfilled: ${pending.length}` : ""}. Review the form, solve any CAPTCHA, then click Submit.`);
    // An optional field that would not fill (a cover letter the form doesn't
    // require, a voluntary survey) never holds the application back.
    const optionalLeft = pending.filter((f) => f.required === false || f.absent);
    if (optionalLeft.length) log("optional fields left empty:", optionalLeft.map((f) => f.label));
    // What is still wrong after the rescue, by the page's own "*" and errors.
    // An optional question (Cover Letter, the voluntary EEO survey) never
    // holds the application back, even when the page marks it.
    const still = new Map(ghProblems().filter((p) => !isOptional(p.label)).map((p) => [p.label, p]));
    // A field filled after its own fill failed (the AI rescue worked on the
    // page's label, "Location (City)" for the fill "Location") is done.
    const filledNow = (f) => {
      if (f.kind === "file" || f.kind === "cover-text") return false;
      const el = elementFor(f);
      if (!el) return false;
      if (el.type === "checkbox" || el.type === "radio") return !!(el.closest("fieldset, [role=group], [role=radiogroup]") || el.parentElement)?.querySelector("input:checked");
      const box = el.closest("[class*='select__control'], [class*='-control']");
      if (box?.querySelector("[class*='single-value'], [class*='singleValue'], [class*='multi-value'], [class*='multiValue']")) return true;
      return !box && !!String(el.value || "").trim();
    };
    const blocking = pending.filter((f) => f.required !== false && !f.absent && !rescued.has(f.label) && !filledNow(f));
    const needs = [...new Set([
      ...blocking.map((f) => f.label),
      ...(data.review || []).map((r) => r.label).filter((l) => !rescued.has(l)),
      ...[...still.keys()],
    ])].filter((l) => l && !isOptional(l) && (still.has(l) || !rescued.has(l)) && !optionalLeft.some((f) => f.label === l && !still.has(l)))
      // The location fill is named "Location"; the page calls it "Location (City)": list it once.
      .filter((l, _i, all) => !(l === "Location" && all.some((x) => x !== l && x.startsWith("Location"))));
    for (const l of rescueNotes.keys()) if (needs.includes(l)) boardNotes.set(l, `${boardNotes.get(l) ? boardNotes.get(l) + ". " : ""}AI: ${rescueNotes.get(l)}`);
    const doneMsg = needs.length
      ? `JobWatch filled ${ok} of ${data.fills.length}. These still need you, then press Submit:`
      : `JobWatch filled all ${ok} fields. Review, solve the CAPTCHA, then press Submit.`;
    banner(doneMsg, { action: submitAction(doneMsg, needs), items: needs });
    // What the person types into these before Submit goes to the answer bank.
    if (needs.length && window.__jwLearnManual) window.__jwLearnManual(needs, { jobTitle: data.jobTitle || "", companyName: data.companyName || "" });
    // Record the attempt: every answer, everything left for the person
    // (fields that would not fill, plus questions the engine parked).
    const needsAttention = [
      ...blocking.map((f) => ({ path: f.name || "", label: f.label, note: boardNotes.has(f.label) ? `could not be filled. The form says: ${boardNotes.get(f.label)}` : "could not be filled on the page" })),
      ...(Array.isArray(data.review) ? data.review.filter((r) => !rescued.has(r.label)).map((r) => ({ path: r.path || "", label: r.label || "", note: rescueNotes.has(r.label) ? `${r.note || "needs you"}. AI: ${rescueNotes.get(r.label)}` : r.note || "needs you" })) : []),
      ...[...boardNotes.entries()].filter(([label]) => !pending.some((f) => f.label === label) && !(data.review || []).some((r) => r.label === label)).map(([label, text]) => ({ path: "", label, note: `The form says: ${text}` })),
    ];
    ledger("filled", { answersLog, needsAttention, filledCount: ok, totalFields: data.totalFields || data.fills.length + needsAttention.length, requiredTotal: data.requiredTotal || 0, flow: "engine", schemaSource: "greenhouse-api", reasons: data.reasons || [], jobTitle: data.jobTitle || "", companyName: data.companyName || "", ...(APPROVED ? { reviewed: true } : {}) })
      .then((r) => { if (!r?.ok) warn("ledger(filled) failed:", r?.error); });
    // Submit, auto-apply or not (the person's call, 2026-11-02): a form
    // JobWatch filled goes in on its own, with the same repair rounds.
    return autoSubmitGreenhouse(needs, answersLog, data);
  }

  // ── Unattended auto-apply (background.js runs the queue) ─────────────────
  let AUTO = null;
  // The person approved this page's answers in the review window (run "review"): from then on the AI changes none.
  let APPROVED = false;
  const autoReport = (status, note) => sendMsg({ type: "AUTO_RESULT", status, note }).catch(() => {});
  const visible = (el) => !!el && el.offsetParent !== null;
  function codeInputs() {
    // The emailed code's own box ("security-input-0", autocomplete one-time-code,
    // "Security code"), never a question: a long agreement that mentions
    // "verifications" once took the code (CannonDesign, 2026-11-09).
    const isCodeBox = (i) => {
      if (/^question_|^job_application_/.test(i.id || "") || /^question_|^job_application\[/.test(i.name || "")) return false;
      const aria = i.getAttribute("aria-label") || "";
      if (aria.length > 60) return false;
      const h = `${i.id} ${i.name} ${aria} ${i.getAttribute("autocomplete") || ""} ${i.getAttribute("placeholder") || ""}`;
      return /security[-_ ]?(code|input)|verification[-_ ]?code|one-time-code|\bcode\b/i.test(h) && !/zip|postal|phone|country|promo|referral|discount/i.test(h);
    };
    return [...document.querySelectorAll("input")].filter((i) => visible(i) && !["hidden", "checkbox", "radio", "file"].includes(i.type) && isCodeBox(i));
  }
  // The thank-you counts only where the board puts it, never in the job
  // description above the form (2026-12-05: a description saying "Thanks for
  // applying!" made a refused Submit read as submitted): by the page address,
  // by text outside the description and the form, or by a line that was not
  // on the page when the form first showed (thanksAtStart).
  const THANKS = /thank you for applying|thanks for applying|application (has been |was )?(successfully )?(submitted|received)|we('ve| have) received your application/i;
  const NOT_CONFIRMATION = ".job__description, .job-post-content, [class*='job__description'], [class*='description' i], #content .job-post, form, #application, #application_form, #application-form, #jw-notify, #jw-hl";
  function thanksOnPage() {
    const out = { all: 0, outside: 0 };
    if (!document.body) return out;
    const seen = new Set();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const p = t.parentElement;
      if (!p || seen.has(p) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName)) continue;
      const txt = (p.textContent || "").length < 400 ? p.textContent : t.nodeValue;
      if (!txt || !THANKS.test(txt)) continue;
      seen.add(p);
      if (!p.getClientRects().length) continue; // hidden
      out.all++;
      if (!p.closest(NOT_CONFIRMATION)) out.outside++;
    }
    return out;
  }
  let thanksAtStart = null; // set when the form first shows
  function confirmed() {
    if (/confirmation|thank/i.test(location.href)) return true;
    if (document.querySelector("#application_confirmation, .application-confirmation, [class*='confirmation' i]:not(form *)") && !ghSubmitButton()) return true;
    const now = thanksOnPage();
    if (now.outside > (thanksAtStart?.outside || 0)) return true;
    return !!thanksAtStart && now.all > thanksAtStart.all;
  }
  /** Auto-apply: press Submit even when a field is listed for the person.
   *  The form says what it really wants; the AI fixes that and it goes again. */
  async function autoSubmitGreenhouse(needs, answersLog) {
    const r = await submitAndRepair({ answersLog, auto: true, needs });
    if (r.status === "submitted") return autoReport("submitted", "");
    return autoReport("needs_attention", r.note);
  }

  /** Press Submit through the shared flow (content/submit-flow.js): the
   *  security code Greenhouse emails is read from Gmail; fields the form
   *  marks go to the AI with the form's own words, then Submit again.
   *  -> { status: "submitted" | "needs_attention", note } */
  async function submitAndRepair({ answersLog = {}, auto = false, needs = [] } = {}) {
    return window.__jwSubmit({
      name: "Greenhouse",
      approved: APPROVED,
      prefix: auto ? "Auto-apply" : "JobWatch",
      say: (t, items) => banner(t, items ? { items, action: submitAction("", items) } : {}),
      button: ghSubmitButton,
      beforeClick: async () => { phoneStep = "Submit"; try { await fixPhone("before Submit"); } catch (e) { warn("phone fix:", e.message); } },
      submitted: () => confirmed() && !codeInputs().length,
      errors: () => ghProblems().filter((p) => p.error).map((p) => ({ label: p.label, text: p.error, path: p.id })),
      empty: () => ghProblems().filter((p) => p.empty && !p.error).map((p) => p.label),
      resumeMissing: () => ghProblems().find((p) => /^(resume|cv)\b/i.test(p.label || ""))?.label || null,
      ledger,
      answersLog,
      meta: { jobTitle: document.title || "", companyName: "" },
      needs,
      quietMs: 30000,
      code: {
        needed: () => codeInputs().length > 0,
        fetch: (since) => sendMsg({ type: "GET_GH_CODE", since, company: new URLSearchParams(location.search).get("for") || location.pathname.split("/")[1] || "" }),
        enter: async (code, { stepMs = 90 } = {}) => (await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghCode", value: { code, stepMs } }))?.result || { ok: false },
      },
    });
  }

  /** Tick every mandatory consent or acknowledgement box ("I acknowledge receipt
   *  of the Privacy Notice", "By checking this box, I consent ..."). Marketing,
   *  SMS and talent-community opt-ins are never ticked. */
  /** The boxes tickRequiredConsents will tick: [{ box, label }]. */
  function requiredConsents() {
    const out = [];
    for (const box of document.querySelectorAll("input[type=checkbox]")) {
      if (box.checked || box.offsetParent === null && !box.closest("label")) continue;
      const lab = (box.id && document.querySelector(`label[for="${CSS.escape(box.id)}"]`)) || box.closest("label");
      const block = box.closest("fieldset, div.field, div[class*='field'], div") || box.parentElement;
      const text = `${lab?.textContent || ""} ${(block?.textContent || "").slice(0, 400)}`.replace(/\s+/g, " ");
      const required = box.required || box.getAttribute("aria-required") === "true" || /\*/.test(text);
      if (!required) continue;
      if (!/\b(consent|acknowledge|agree|certify|confirm|i have read|i understand|attest)\b/i.test(text)) continue;
      if (/marketing|newsletter|promotional|text messages?|\bsms\b|whatsapp|future (job )?opportunit|talent (community|network|pool)|job alerts?/i.test(text)) continue;
      out.push({ box, label: (lab?.textContent || text).trim().slice(0, 80) });
    }
    return out;
  }
  async function tickRequiredConsents() {
    const ticked = [];
    for (const { box, label } of requiredConsents()) {
      if (box.id) await sendMsg({ type: "EXEC_MAIN_WORLD", action: "ghCheck", id: box.id }); else box.click();
      await sleep(150);
      if (box.checked) ticked.push(label);
    }
    return ticked;
  }
  /** For the review window: what this script does on the page beside the computed answers (shown, not changed there). */
  function alsoOnForm(data) {
    const out = [];
    const consents = requiredConsents().map((c) => c.label).filter(Boolean);
    if (consents.length) out.push({ label: "Required acknowledgements JobWatch will tick", value: consents.join("\n"), hint: "Only boxes the form requires. Marketing, SMS and talent-community opt-ins are never ticked." });
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const when = (d) => (d?.year ? `${d.month ? `${MON[d.month - 1]} ` : ""}${d.year}` : "");
    const jobs = Array.isArray(data.employment) ? data.employment : [];
    if (jobs.length && document.querySelector(".employment-form")) {
      out.push({ label: "Work history", value: jobs.map((e) => [e.company, e.title, [when(e.start), e.current ? "Present" : when(e.end)].filter(Boolean).join(" \u2013 ")].filter(Boolean).join(" \u00b7 ")).join("\n"), hint: "From your resume, into the form's empty Employment boxes." });
    }
    return out;
  }

  // Required fields that are still empty, plus every error message the board
  // shows, each tied to its field label.
  // "Senior Software Engineer San Jose, California" -> "Senior Software Engineer".
  const US_STATES = "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|USA|India";
  const ROLE_WORD = /^(engineer|developer|manager|scientist|lead|analyst|designer|architect|intern|consultant|director|specialist|administrator|associate|programmer|researcher|officer|head|ii|iii|iv|i|sr\.?|jr\.?|senior|staff|principal)$/i;
  function stripPlace(title) {
    let t = String(title || "").trim().replace(/\s*[-–|(]?\s*\(?(remote|hybrid|on-?site)\)?$/i, "").trim();
    const m = t.match(new RegExp(`^(.*?),\\s*(?:${US_STATES})$`));
    if (m) {
      const words = m[1].split(/\s+/);
      let n = 0; // the city: up to three words after the last role word
      while (n < 3 && words.length - n > 1 && !ROLE_WORD.test(words[words.length - 1 - n])) n++;
      if (n && ROLE_WORD.test(words[words.length - 1 - n])) t = words.slice(0, words.length - n).join(" ");
    }
    return t.replace(/[\s,–-]+$/, "");
  }

  function ghProblems() {
    const out = [];
    const seen = new Set();
    const labelText = (lab) => (lab?.textContent || "").replace(/\*/g, "").replace(/\s+/g, " ").trim();
    const isEmpty = (el) => {
      if (!el) return false;
      if (el.type === "checkbox" || el.type === "radio") {
        // The whole group ("Australia, Belgium, ..., US"), not the one option's own box.
        let group = el.closest("fieldset, [role=group], [role=radiogroup]");
        for (let n = el.parentElement; !group && n && n.tagName !== "FORM"; n = n.parentElement) if (n.querySelectorAll(`input[type=${el.type}]`).length > 1) group = n;
        return !(group || el.parentElement)?.querySelector("input:checked");
      }
      if (el.type === "file") return !(el.files && el.files.length) && !el.closest("div")?.querySelector("[class*='file'] [class*='name'], .chosen, [data-testid*='file-name']");
      if (isCombobox(el)) {
        // The whole picker, not the input: on new boards the input's own class
        // reads "select__input", so closest("[class*=select]") was the input.
        const box = el.closest("[class*='select__control'], [class*='-control']") || el.parentElement?.parentElement?.parentElement;
        const chosen = box?.querySelector("[class*='single-value'], [class*='singleValue'], [class*='multi-value'], [class*='multiValue']");
        return !el.value && !chosen;
      }
      return !String(el.value || "").trim();
    };
    for (const lab of document.querySelectorAll("label")) {
      let label = labelText(lab);
      if (!label) continue;
      const forId = lab.getAttribute("for");
      const el = (forId && document.getElementById(forId)) || lab.closest("div")?.querySelector("input, textarea, select, [role=combobox]");
      if (!el) continue;
      // One option of a checkbox or radio group ("Top Secret", "Not
      // Applicable"): the problem is the group's question, listed once.
      let groupKey = "";
      if (el.type === "checkbox" || el.type === "radio") {
        const group = el.closest("fieldset, [role=group], [role=radiogroup]");
        const legend = group?.querySelector("legend, [class*='legend'], [id$='-label']");
        const q = legend && !legend.contains(el) ? labelText(legend) : "";
        if (q) { groupKey = `group:${q}`; label = q; if (!/\*/.test(legend.textContent || "") && !group.querySelector("[aria-required='true'], [required]")) groupKey += ":optional"; }
      }
      // A greyed-out box (End date when "Current role" is ticked) can't be filled and isn't asked for.
      if (el.disabled || el.closest("[aria-disabled='true'], [class*='is-disabled'], [class*='--disabled']")) continue;
      const wrap = lab.closest("div.field, div[class*='field'], fieldset, div") || lab.parentElement;
      // Mandatory = a "*" in the question or right after its <label>, or required markers.
      const next = lab.nextElementSibling;
      const required = (groupKey ? !groupKey.endsWith(":optional") : /\*/.test(lab.textContent || "")) || el.required || el.getAttribute("aria-required") === "true"
        || (!!next && !next.matches("input, select, textarea, div") && /^\s*\*\s*$/.test(next.textContent || ""));
      // The error's own element: the input's aria-describedby first, then an
      // error-class element that is not the label or a wrapper holding the
      // question (a "*-error" wrapper around the label made the "error" read as
      // the question itself, and the AI rescue was told so).
      const described = (el.getAttribute("aria-describedby") || "").split(/\s+/).map((id) => id && document.getElementById(id)).filter((e) => e && e.offsetParent !== null && /error|invalid|required/i.test(`${e.id} ${e.className} ${e.textContent}`));
      const errEl = described.find((e) => e.textContent.trim()) || [...((groupKey ? el.closest("fieldset, [role=group], [role=radiogroup]")?.parentElement : wrap)?.querySelectorAll(".field-error, .error-message, [id$='-error'], [class*='error'], [role=alert]") || [])]
        .find((e) => e.offsetParent !== null && e.textContent.trim() && !e.contains(lab) && !e.contains(el) && labelText(e) !== label);
      const error = errEl ? errEl.textContent.replace(/\s+/g, " ").trim().slice(0, 160) : (el.getAttribute("aria-invalid") === "true" ? "this field is not valid" : "");
      if ((required && isEmpty(el)) || error) {
        // Keyed by the box, not the label: two questions can share one wording.
        const key = groupKey || el.id || label;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ label, id: el.id || "", error, empty: isEmpty(el) });
      }
    }
    return out;
  }

  // The JobWatch card, bottom right (content/notify.js).
  function banner(text, { action = null, items = null } = {}) {
    phoneStep = String(text || "").slice(0, 80);
    window.__jwNotify.show(text, undefined, { action, items });
  }

  // ── Phone guard ───────────────────────────────────────────────────────────
  // "5109356846+1" keeps turning up on Greenhouse's phone box (Smartsheet,
  // CoreWeave, C3 AI, 2026-11-09) and could not be reproduced in a clean
  // browser. Every change to the box is logged with the step JobWatch was on,
  // and the number is typed again whenever its digits are wrong: after the
  // fill and before every Submit press.
  let PHONE_WANT = "";
  let phoneStep = "";
  let phoneWatch = null;
  const phoneBox = () => document.getElementById("phone") || document.querySelector("input[type=tel]");
  // Right digits, and no "+" anywhere but the very start ("5109356846+1" is wrong).
  const phoneOk = (v) => { const t = String(v || "").trim(); const d = t.replace(/\D/g, ""); const w = PHONE_WANT.replace(/\D/g, ""); return !!w && !/.\+/.test(t) && (d === w || d === `1${w}`); };
  function watchPhone() {
    if (phoneWatch) return;
    let last = phoneBox()?.value ?? "";
    phoneWatch = setInterval(() => {
      const v = phoneBox()?.value ?? "";
      if (v !== last) { console.log(`[JobWatch/GH ${chrome.runtime.getManifest().version}] phone box: "${last}" -> "${v}" (during: ${phoneStep || "?"})`); last = v; }
    }, 250);
    setTimeout(() => { clearInterval(phoneWatch); }, 20 * 60 * 1000);
  }
  async function fixPhone(why) {
    const ph = phoneBox();
    if (!PHONE_WANT || !ph?.id || phoneOk(ph.value)) return false;
    console.warn(`[JobWatch/GH] phone was "${ph.value}" (${why}): typing it again`);
    const prev = phoneStep;
    // The page can rewrite what is typed (see fillOne): try the number as
    // digits, with +1, and formatted, and keep the first that stays put.
    const d = PHONE_WANT.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    const tries = d.length === 10 ? [d, `+1${d}`, `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`] : [PHONE_WANT];
    for (const v of tries) {
      phoneStep = `fixPhone (${why}): ${v}`;
      await sendMsg({ type: "EXEC_MAIN_WORLD", action: "typeHuman", id: ph.id, value: v });
      await sleep(1200);
      if (phoneOk(ph.value)) { console.log(`[JobWatch/GH] phone fixed with "${v}": "${ph.value}"`); break; }
    }
    phoneStep = prev;
    return phoneOk(ph.value);
  }
  function ghSubmitButton() {
    return document.querySelector("#submit_app, button#submit_app, input#submit_app")
      || [...document.querySelectorAll("button, input[type=submit]")].find((b) => /submit application|^submit$/i.test((b.textContent || b.value || "").trim()))
      || null;
  }
  function submitAction(message, items = null) {
    return { label: "Submit application", onClick: () => submitAndRepair({ needs: items || [] }) };
  }

  // Greenhouse renders the form async; wait for the first name field, then
  // offer Autofill. Nothing fills until the person presses it.
  (async () => {
    let found = false;
    for (let i = 0; i < 40; i++) {
      if (document.querySelector("#first_name, input[id^='question_']")) { found = true; break; }
      await sleep(500);
    }
    if (!found) {
      // A posting page without the form (closed, redirected) in an auto run:
      // the runner gets its answer now instead of waiting out its timeout
      // (2026-12-05). Only the top frame asks, and only when no Greenhouse
      // frame on the page could still hold the form; frames stay silent.
      if (window.top === window && !document.querySelector("iframe[src*='greenhouse.io']")) {
        const job = (await sendMsg({ type: "AUTO_JOB" }).catch(() => null))?.job || null;
        if (job) { AUTO = job; autoReport("error", "the Greenhouse form never appeared (closed or moved posting?)"); }
      }
      return;
    }
    thanksAtStart = thanksOnPage();
    AUTO = (await sendMsg({ type: "AUTO_JOB" }))?.job || null;
    if (AUTO) {
      banner("Auto-apply: filling this application…");
      await sleep(800);
      run().catch((e) => { warn("run failed:", e.message); banner(`JobWatch failed: ${e.message}`); ledger("error", { error: e.message }); autoReport("error", e.message); });
      return;
    }
    offer();
  })();

  // The card's two buttons (2026-12-12). Auto apply: fill this form and submit it, as the one "Autofill" button did.
  // Review first: the same application, shown to the person before anything is filled (run "review").
  function offer() {
    const start = (mode) => async () => {
      banner("JobWatch is reading the form…");
      await sleep(800); // let the rest of the comboboxes mount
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
