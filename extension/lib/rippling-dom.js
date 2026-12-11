// lib/rippling-dom.js — MAIN-world helpers for Rippling ATS applications
// (ats.rippling.com/<board>/jobs/<id>/apply), 2026-12-05.
//
// Injected after lib/generic-dom.js through EXEC_RIPPLING (background.js) and
// called by content/universal.js with the same action names as __jwGeneric
// (scan, apply, fieldState, errors, pageJob, descriptionText); every other
// action, and every Rippling page without an application form, goes to
// __jwGeneric unchanged.
//
// Why its own helper: the generic scan opened each of Rippling's eight custom
// dropdowns to read its options before anything was filled, so the page
// travelled top to bottom first. Rippling is Next.js and embeds the whole form
// in <script id="__NEXT_DATA__"> (props.pageProps.apiData.jobPost
// .activeJobApplication: basicQuestions + additionalQuestions with titles,
// required flags and choices), so the field list is built from that and the
// DOM, in page order, without opening anything.
//
// The résumé is the first field and Rippling parses it (POST …/parse_resume,
// about a second) and writes first name, last name, email, current company,
// phone and the Location text over whatever is there, on every upload. So the
// upload waits for that request to end (a PerformanceObserver on the page's
// own requests, with the "Parsing the résumé" notice as a second signal) and
// only then are the other fields filled; a résumé uploaded later (the check
// before Submit putting it back) is followed by the answers already given.
//
// Apply (auto-apply, content/universal.js ripplingSubmit): the form posts to
// /api/v1/board/<board>/jobs/<id>/apply; on a 2xx the page shows "You have
// successfully applied to <job>" and moves to ?step=confirmation, which has
// no form (a direct visit to that step is sent back to the form). This helper
// watches that one request (nothing is changed: it passes through), and says
// what the page shows after a press: submitted(), applyState(), formErrors().
//
// fieldsFromSchema() and confirmationOf() are pure and also load in node
// (functions/test/rippling20261205.test.cjs).

(function () {
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const nrm = (s) => clean(s).toLowerCase().replace(/[\u2018\u2019]/g, "'");
  const plain = (html) => clean(String(html ?? "").replace(/<(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"'));
  const opt = (x) => ({ label: String(x), value: String(x) });

  // Rippling's equal-opportunity lists are in its bundle, not in the page
  // data: the lists as the form shows them (2026-12-05). The fill opens the
  // list and picks by name, so a changed list fails loudly, never silently.
  const EEO = {
    gender: { label: "Gender", options: ["Male", "Female", "Non-binary", "Choose not to disclose"] },
    race: { label: "Please identify your race", options: ["American Indian or Alaskan Native", "Asian", "Black or African American", "Middle Eastern or North African", "White", "Native Hawaiian or other Pacific Islander", "Two or more races", "Choose not to disclose"] },
    hispanicOrLatino: { label: "Are you Hispanic/Latino?", options: ["Yes", "No", "Choose not to disclose"] },
    veteranStatus: { label: "Veteran Status", options: ["I am not a protected veteran", "I identify as one or more of the classifications of a protected veteran", "Choose not to disclose"] },
  };
  const PRONOUNS = ["She/her/hers", "He/him/his", "They/them/theirs", "She/her/hers, they/them/theirs", "He/him/his, they/them/theirs", "Just use my name"];

  function jobPostOf(data) { return data?.props?.pageProps?.apiData?.jobPost || null; }
  function i18nOf(data) {
    const n = data?.props?.pageProps?._nextI18Next;
    const store = n?.initialI18nStore || {};
    const loc = store[n?.initialLocale] || store[Object.keys(store)[0]] || {};
    return loc?.atsFe?.atsFe || {};
  }

  /** The application form in the page's data, as the server's field list:
   *  [{ id, key, kind, label, description, type, required, options }] in the
   *  data's order (scan() puts them in page order). id "rip:<key>" is stable:
   *  the basic question's oid, "customQuestions.<formId>.<uniqueKey>" (the
   *  page's own data-testid), "eeoc.<name>". Returns [] without a form. */
  function fieldsFromSchema(data) {
    const jp = jobPostOf(data);
    const app = jp?.activeJobApplication;
    if (!app) return [];
    const t = i18nOf(data);
    const out = [];
    const add = (key, kind, f) => out.push({ id: `rip:${key}`, key, kind, description: "", options: [], ...f, label: clean(f.label) });
    for (const q of app.basicQuestions || []) {
      if (!q?.oid) continue;
      const base = { label: q.title || q.oid, required: !!q.required };
      const ft = String(q.fieldType || "").toUpperCase();
      if (ft === "FILE") add(q.oid, "basic", { ...base, type: "file" });
      else if (ft === "PRONOUN") {
        const p = t.component?.pronounLabels;
        // "Just use {{name}}" is a template and "Enter my pronouns" opens a box of its own: not offered.
        const labels = p ? Object.entries(p).filter(([k, v]) => !/dynamic|custom/i.test(k) && v && !/\{\{/.test(v)).map(([, v]) => v) : PRONOUNS;
        add(q.oid, "basic", { ...base, type: "select", options: (labels.length ? labels : PRONOUNS).map(opt) });
      } else if (ft === "PHONE_NUMBER") add(q.oid, "basic", { ...base, type: "tel" });
      else if (q.oid === "location") add(q.oid, "basic", { ...base, type: "location" });
      else if (q.oid === "email") add(q.oid, "basic", { ...base, type: "email" });
      else if (/url|linkedin|website|github|portfolio/i.test(q.oid)) add(q.oid, "basic", { ...base, type: "url" });
      else add(q.oid, "basic", { ...base, type: /LONG|PARAGRAPH/.test(ft) ? "textarea" : "text" });
    }
    // The four-step scale ("Strong No / No / Yes / Strong Yes") is offered as
    // No / Yes only: a profile's yes or no is never a "Strong" one.
    const scale = [t.common?.no || "No", t.common?.yes || "Yes"];
    for (const form of app.additionalQuestions || []) {
      for (const q of form?.form?.questions || []) {
        if (!q?.uniqueKey || !form.id) continue;
        const qt = String(q.questionType || "").toUpperCase();
        const dt = String(q.dataType || "").toLowerCase();
        const choices = (q.strChoices || []).map((x) => clean(x)).filter(Boolean);
        const base = { label: q.title || "", description: plain(q.description), required: !!q.isRequired };
        const key = `customQuestions.${form.id}.${q.uniqueKey}`;
        if (/^YES_NO_SCALE/.test(qt)) add(key, "custom", { ...base, type: "radio", options: scale.map(opt), scale: true });
        else if (qt === "DATE" || dt === "date") add(key, "custom", { ...base, type: "date" });
        else if (/FILE|ATTACH|UPLOAD/.test(qt) || dt === "file") add(key, "custom", { ...base, type: "file" });
        else if (choices.length && (/MULTI_SELECT|CHECKBOX/.test(qt) || (q.isMultiSelectEnabled && !/KNOCKOUT|SINGLE/.test(qt)))) add(key, "custom", { ...base, type: "checkbox", options: choices.map(opt) });
        else if (choices.length && /RADIO/.test(qt)) add(key, "custom", { ...base, type: "radio", options: choices.map(opt) });
        else if (choices.length) add(key, "custom", { ...base, type: "select", options: choices.map(opt) });
        else if (/LONG|PARAGRAPH|ESSAY/.test(qt)) add(key, "custom", { ...base, type: "textarea" });
        else add(key, "custom", { ...base, type: dt === "number" && !(q.intChoices || []).length ? "number" : "text" });
      }
    }
    if (jp.eeocQuestionnaireEnabledForJobPost) {
      for (const [k, v] of Object.entries(EEO)) add(`eeoc.${k}`, "eeo", { label: v.label, required: false, type: "select", options: v.options.map(opt) });
    }
    return out;
  }
  /** { jobTitle, companyName, locationName, descriptionText } from the page's data. */
  function jobFromSchema(data) {
    const jp = jobPostOf(data);
    if (!jp) return null;
    const d = jp.description;
    const text = typeof d === "string" ? plain(d) : d && typeof d === "object" ? Object.values(d).filter((x) => typeof x === "string").map(plain).filter(Boolean).join(" ") : "";
    return { jobTitle: clean(jp.name), companyName: clean(jp.companyName || jp.board?.companyName), locationName: clean((jp.workLocations || [])[0]), descriptionText: text.slice(0, 20000) };
  }

  /** The words Rippling shows for this posting, from the page's own strings:
   *  { ok: "You have successfully applied to <job>", fail: "Unable to apply
   *  for <job>", apply: "Apply", verifyFailed, video } (English when the page
   *  carries no strings). */
  function wordsOf(data) {
    const t = i18nOf(data);
    const ja = t.page?.jobApplication || {};
    const name = clean(jobPostOf(data)?.name);
    const put = (tpl, fallback) => clean(String(tpl || fallback).replace(/\{\{\s*jobPostName\s*\}\}/g, name).replace(/\{\{[^}]*\}\}.*$/, ""));
    return {
      ok: put(ja.successfullyApplied, "You have successfully applied to {{jobPostName}}"),
      // The same sentence without the job's name (a name the page writes another way).
      okStart: clean(String(ja.successfullyApplied || "You have successfully applied to {{jobPostName}}").replace(/\{\{[^}]*\}\}.*$/, "")),
      // "Unable to apply for <job>. Please try again later." / "…: <why>": the part both share.
      fail: put(ja.unableToApplyWithMoreDetail, "Unable to apply for {{jobPostName}}: {{moreDetail}}").replace(/[.:\s]+$/, ""),
      apply: clean(t.common?.apply) || "Apply",
      verifyFailed: clean(t.component?.turnstileContainer?.verificationFailed) || "There was an error while verifying you are a human",
      video: (data?.props?.pageProps?.apiData?.videoScreeningQuestions || []).length > 0,
    };
  }
  /** Whether what the page shows is Rippling's confirmation of this
   *  application. Pure: seen = { text, step, fields, button, accepted }.
   *  Rippling's sentence must be on the page, and with it either this page's
   *  apply request answered 2xx, or the sentence naming this job on the
   *  confirmation step with the form gone. Never the sentence alone, never
   *  the step alone, never the reply alone. */
  function confirmationOf(words, seen) {
    const text = nrm(seen?.text);
    if (seen?.accepted) return !!words?.okStart && words.okStart.length >= 12 && text.includes(nrm(words.okStart));
    return !!words?.ok && words.ok.length > (words.okStart || "").length && text.includes(nrm(words.ok)) && seen?.step === "confirmation" && !seen.fields && !seen.button;
  }

  // Node (the tests): the pure part only.
  /* global module */
  if (typeof window === "undefined") { module.exports = { fieldsFromSchema, jobFromSchema, wordsOf, confirmationOf, EEO, PRONOUNS }; return; }
  if (window.__jwRippling) return;

  const G = () => window.__jwGeneric;
  const sleep = (ms) => (window.__jwMainWait ? window.__jwMainWait(ms) : new Promise((r) => setTimeout(r, ms)));
  // The check before Submit alone moves the page while it walks (see generic-dom.js).
  const centerOrStay = () => (document.documentElement.hasAttribute("data-jw-verifying") ? "nearest" : "center");
  const textOf = (el) => clean((el?.innerText ?? el?.textContent) || "");
  const shown = (el) => !!el && el.isConnected && el.getClientRects().length > 0;
  const tid = (name, scope = document) => scope.querySelector(`[data-testid="${CSS.escape(name)}"]`);

  // ── The page's data ──────────────────────────────────────────────────────
  let cache = null; // { href, data }
  function nextData() {
    if (cache && cache.href === location.pathname) return cache.data;
    let data = null;
    try { data = JSON.parse(document.getElementById("__NEXT_DATA__")?.textContent || "null"); } catch (_) { data = null; }
    const jp = jobPostOf(data);
    // The posting this URL names (the data stays from the first page of a visit).
    const ok = !!jp?.activeJobApplication && (!jp.uuid || location.pathname.includes(jp.uuid));
    cache = { href: location.pathname, data: ok ? data : null };
    return cache.data;
  }
  /** An application form this helper knows: the data is there and so is the form. */
  function active() {
    return /(^|\.)rippling\.com$/.test(location.hostname) && !!nextData() && !!document.querySelector("[data-testid=field]");
  }

  // ── Scan ─────────────────────────────────────────────────────────────────
  const reg = new Map();      // id -> { id, def, type, block, el, ... }
  const lastFill = new Map(); // id -> the fill that went in (put back after a late résumé parse)

  /** The whole question: Rippling's own field box, with the title above it
   *  when the title sits outside (custom questions, the text-message consent). */
  function blockOf(el) {
    let f = el.closest("[data-testid=field]");
    while (f?.parentElement?.closest("[data-testid=field]")) f = f.parentElement.closest("[data-testid=field]"); // the phone's country box is a field inside the phone field
    if (!f) return el.parentElement || el;
    const p = f.parentElement;
    return p && p.tagName !== "FORM" && p.querySelectorAll("[data-testid=field]").length === 1 && textOf(p).length > textOf(f).length ? p : f;
  }
  /** The control a definition names, and how it is drawn. null: not on the page (skip logic, another step). */
  function locate(def) {
    const k = def.key;
    if (def.type === "file") {
      const el = tid(`input-${k}`) || tid(k)?.querySelector("input[type=file]");
      return el ? { type: "file", el } : null;
    }
    if (def.type === "tel") {
      const el = tid(`input-${k}`);
      return el ? { type: "tel", el, code: tid(`${k}-code`)?.querySelector("[role=combobox]") || null } : null;
    }
    if (def.type === "location") {
      const el = tid(k)?.querySelector("input:not([type=hidden])") || tid(`input-${k}`);
      return el ? { type: "location", el, place: tid("input-externalPlaceId") } : null;
    }
    const box = tid(k) || tid(`${k}_strategy`) || tid(`input-${k}`)?.parentElement;
    if (!box) return null;
    // What is drawn decides the widget; the data gives the title, the choices and "required".
    const radios = [...box.querySelectorAll("[role=radio]")];
    if (radios.length || box.getAttribute("role") === "radiogroup") return { type: "radio", el: box, items: radios };
    const month = box.querySelector("[data-input=month]");
    if (month) return { type: "date", el: month, parts: { month, day: box.querySelector("[data-input=day]"), year: box.querySelector("[data-input=year]") } };
    const combo = box.querySelector("[role=combobox]");
    if (combo) return { type: "select", el: combo };
    const checks = [...box.querySelectorAll("input[type=checkbox]")];
    if (checks.length) return { type: "checkbox", el: checks[0], inputs: checks };
    const file = box.querySelector("input[type=file]");
    if (file) return { type: "file", el: file };
    const area = box.querySelector("textarea");
    if (area) return { type: "textarea", el: area };
    const input = box.querySelector("input:not([type=hidden])");
    return input ? { type: "text", el: input } : null;
  }
  const radioLabel = (i) => clean(i.getAttribute("aria-label") || textOf(i));
  const checkLabel = (i) => textOf(i.closest("label") || i.closest("[role=checkbox]") || i.parentElement?.parentElement?.parentElement) || i.value;
  const comboShown = (el) => {
    if (el.tagName === "INPUT") return clean(el.value);
    const t = textOf(el);
    return t && nrm(t) !== nrm(el.getAttribute("aria-label")) && !/^select(\.\.\.|…)?$/i.test(t) ? t : "";
  };
  /** The uploaded file's name as its chip shows it; a long one is shortened in the middle ("Akash_Ramasani...pdf"). */
  const fileChip = (r) => textOf(r.block.querySelector("[data-testid=chip] [id$=-content]") || r.block.querySelector("[data-testid=chip]"));
  function sameFile(shownName, name) {
    const a = nrm(shownName), b = nrm(name);
    if (!a || !b) return false;
    if (a === b) return true;
    const cut = a.split(/\.{3}|\u2026/);
    return cut.length === 2 && b.startsWith(cut[0]) && b.endsWith(cut[1]);
  }

  /** What a field holds now, read without touching it. */
  function stateOf(r) {
    const el = r.el;
    switch (r.type) {
      case "file": { const name = fileChip(r); return { filled: !!name, text: name }; }
      case "tel": return { filled: !!clean(el.value), text: clean(el.value) };
      case "location": { const v = clean(el.value); const place = tid("input-externalPlaceId"); return { filled: !!v && (!place || !!place.value), text: v }; }
      case "radio": { const on = r.items.filter((i) => i.getAttribute("aria-checked") === "true"); return { filled: on.length > 0, text: on.map(radioLabel).join("; ") }; }
      case "date": { const v = [r.parts.month, r.parts.day, r.parts.year].map((p) => clean(p?.value)); return { filled: v.every(Boolean), text: v.every(Boolean) ? v.join("/") : "" }; }
      case "select": { const v = comboShown(el); return { filled: !!v, text: v }; }
      case "checkbox": { const on = r.inputs.filter((i) => i.checked); return { filled: on.length > 0, text: on.map(checkLabel).join("; ") }; }
      default: return { filled: !!clean(el.value), text: String(el.value ?? "") };
    }
  }

  /** The pick lists the data does not give (an equal-opportunity question
   *  this helper has no list for): read once by opening it, the page put back
   *  where it was. */
  const listCache = new Map();
  async function readList(r) {
    if (listCache.has(r.id)) return listCache.get(r.id);
    const x = scrollX, y = scrollY;
    const opts = (await openList(r.el)).map(optText);
    await closeList(r.el);
    r.el.blur?.();
    window.scrollTo(x, y);
    const out = [...new Set(opts.filter(Boolean))].slice(0, 100);
    listCache.set(r.id, out);
    return out;
  }

  async function scan(opts = {}) {
    if (!active()) return G().scan(opts);
    const data = nextData();
    const defs = fieldsFromSchema(data);
    const known = new Set(defs.map((d) => d.key));
    // On the page and not in the data: other equal-opportunity questions, the text-message consent.
    for (const box of document.querySelectorAll("[data-testid^='eeoc.']")) {
      const key = box.getAttribute("data-testid");
      if (/-item-\d+$/.test(key) || known.has(key)) continue;
      known.add(key);
      defs.push({ id: `rip:${key}`, key, kind: "eeo", label: "", description: "", required: false, type: "select", options: [], unknownList: true });
    }
    if (tid("sms_opt_in") && !known.has("sms_opt_in")) defs.push({ id: "rip:sms_opt_in", key: "sms_opt_in", kind: "sms", label: "", description: "", required: false, type: "radio", options: [] });

    const found = [];
    for (const def of defs) {
      const at = locate(def);
      if (!at) continue;
      const block = blockOf(at.el);
      if (!shown(block)) continue;
      found.push({ id: def.id, def, block, ...at });
    }
    found.sort((a, b) => (a.block === b.block ? 0 : a.block.compareDocumentPosition(b.block) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    reg.clear();
    const out = [];
    const resumeIn = !!found.find((r) => r.def.key === "resume" && stateOf(r).filled);
    for (const r of found) {
      const def = r.def;
      reg.set(r.id, r);
      for (const old of document.querySelectorAll(`[data-jw-id="${CSS.escape(r.id)}"]`)) if (old !== r.el) old.removeAttribute("data-jw-id");
      r.el.setAttribute("data-jw-id", r.id);
      r.block.setAttribute("data-jw-block", r.id);
      const own = textOf(r.block.querySelector("[id$=-label]"));
      let label = def.label || own;
      let description = def.description || "";
      let options = def.options || [];
      let required = !!def.required;
      if (def.kind === "sms") {
        // The consent text is the question; "Yes - I consent…" / "No - I do not consent…" the choices.
        const text = textOf(r.block).replace(r.items.map(radioLabel).join(" "), "").trim();
        label = "Text message (SMS) updates about this application";
        description = text.slice(0, 500);
      }
      if (def.kind !== "basic" && def.kind !== "custom") required = required || r.el.getAttribute("aria-required") === "true" || /\*\s*$/.test(textOf(r.block.querySelector("[id$=-label]")?.parentElement));
      if (r.type === "radio" && !def.scale && r.items.length && (!options.length || def.kind === "sms")) options = r.items.map(radioLabel).filter(Boolean).map(opt);
      if (r.type === "checkbox" && !options.length) options = r.inputs.map(checkLabel).filter(Boolean).map(opt);
      const st = stateOf(r);
      if (r.type === "select" && !options.length && !st.filled && opts.readOptions !== false) options = (await readList(r)).map(opt);
      r.label = label;
      // The widget on the page wins over the data's guess, except where the data knows more (email, url, number).
      const type = r.type === "text" ? (["email", "url", "number", "text"].includes(def.type) ? def.type : "text") : r.type;
      const field = { id: r.id, label, description, type, required, options, filled: st.filled, section: def.kind === "eeo" ? "Equal opportunity" : "" };
      if (["select", "radio"].includes(type) && st.filled) field.current = st.text;
      // Written by Rippling's résumé parser, not by this helper: the profile's answer replaces it.
      if (resumeIn && st.filled && def.kind === "basic" && ["text", "email", "tel", "location"].includes(type) && !lastFill.has(r.id)) field.parsed = true;
      out.push(field);
    }
    return out.filter((f) => f.label);
  }

  // ── Fill ─────────────────────────────────────────────────────────────────
  function setNative(node, value) {
    const proto = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    const old = node.value;
    if (setter) setter.call(node, value); else node.value = value;
    if (node._valueTracker) node._valueTracker.setValue(old);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function focusIn(node) {
    node.focus?.({ preventScroll: true });
    node.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
    node.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }
  function focusOut(node) {
    node.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    node.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    node.blur?.();
  }
  function realClick(el) {
    const b = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, button: 0 };
    el.dispatchEvent(new PointerEvent("pointerover", o));
    el.dispatchEvent(new PointerEvent("pointerdown", o));
    el.dispatchEvent(new MouseEvent("mousedown", o));
    el.dispatchEvent(new PointerEvent("pointerup", o));
    el.dispatchEvent(new MouseEvent("mouseup", o));
    el.dispatchEvent(new MouseEvent("click", o));
  }
  function press(el, key) {
    const code = key === "Enter" ? 13 : key === "Escape" ? 27 : 0;
    for (const type of ["keydown", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key, code: key, keyCode: code, which: code, bubbles: true, cancelable: true }));
  }
  /** Type like a person (about a second for a long answer). */
  async function typeInto(node, value) {
    const text = String(value ?? "");
    focusIn(node);
    setNative(node, "");
    // In a few steps, whatever the length. A pause in a hidden tab is a round trip to the extension (about 0.1 s,
    // content/wake.js), so one pause per character made a 27-character email take 3 s and a 500-character answer
    // 54 s (2026-12-10); the page still sees the text arrive in pieces, each an input event.
    const size = Math.max(1, Math.ceil(text.length / 6));
    for (let i = size; i < text.length + size; i += size) { setNative(node, text.slice(0, i)); await sleep(20); }
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const alnum = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  async function fillText(r, value) {
    const node = r.el;
    const want = String(value ?? "");
    node.scrollIntoView({ block: centerOrStay() });
    await typeInto(node, want);
    await sleep(80);
    focusOut(node);
    await sleep(60);
    return { ok: clean(node.value) === clean(want) || (!!alnum(want) && alnum(node.value) === alnum(want)), actual: node.value };
  }

  // A combobox's own list (aria-controls), never another field's.
  const listOf = (cb) => document.getElementById(cb.getAttribute("aria-controls") || "") || (cb.id && document.getElementById(`${cb.id}-list`)) || null;
  const optionsOf = (cb) => [...(listOf(cb)?.querySelectorAll("[role=option]") || [])].filter((o) => o.getAttribute("aria-disabled") !== "true");
  const optText = (o) => textOf(o);
  async function waitFor(fn, ms = 1500, step = 60) {
    for (const t0 = Date.now(); ;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) return v; await sleep(step); }
  }
  async function openList(cb) {
    if (cb.getAttribute("aria-expanded") !== "true") { realClick(cb); await waitFor(() => optionsOf(cb).length, 900); }
    if (!optionsOf(cb).length) { cb.focus?.({ preventScroll: true }); press(cb, "Enter"); await waitFor(() => optionsOf(cb).length, 700); }
    return optionsOf(cb);
  }
  async function closeList(cb) {
    if (cb.getAttribute("aria-expanded") !== "true" && !optionsOf(cb).length) return;
    press(cb, "Escape");
    await sleep(100);
    if (optionsOf(cb).length) { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); document.body.click(); await sleep(120); }
  }
  /** The option that is the wanted answer: its exact name first, never a
   *  longer option that merely contains it ("Yes" is not "Strong Yes"). */
  function matchOption(items, wanted, textFn) {
    const w = nrm(wanted);
    if (!w) return null;
    const xs = items.map((i) => ({ i, t: nrm(textFn(i)) }));
    return (xs.find((x) => x.t === w) || xs.find((x) => x.t.startsWith(`${w} `) || x.t.startsWith(`${w},`)) || (w.length >= 6 && xs.find((x) => x.t.startsWith(w) || w.startsWith(x.t) && x.t.length >= 6)) || null)?.i || null;
  }
  /** again(): the combobox as it is on the page now (React puts a new one in after a pick). */
  async function fillSelect(r, wanted, { alternates = [], again = () => locate(r.def)?.el, search = "" } = {}) {
    const wants = [wanted, ...alternates].filter(Boolean);
    let combo = again();
    if (!combo) return { ok: false, error: "field not on page" };
    const find = () => { for (const w of wants) { const h = matchOption(optionsOf(combo), w, optText); if (h) return h; } return null; };
    combo.scrollIntoView({ block: centerOrStay() });
    let seen = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      combo = again() || combo;
      await openList(combo);
      let hit = find();
      if (!seen.length) seen = optionsOf(combo).map(optText).slice(0, 12);
      // A long list is drawn a few rows at a time (245 phone countries): search it.
      if (!hit && combo.tagName === "INPUT") {
        const was = combo.value;
        setNative(combo, "");
        let typed = "";
        for (const ch of String(search || wanted)) { typed += ch; setNative(combo, typed); await sleep(25); }
        hit = await waitFor(find, 1500);
        // Nothing by that name: the box goes back to what it showed.
        if (!hit) { setNative(combo, was); await sleep(60); }
      }
      if (!hit) {
        await closeList(combo);
        focusOut(combo);
        if (attempt) return { ok: false, error: "option not found", want: wanted, seen };
        continue;
      }
      const name = optText(hit);
      hit.scrollIntoView({ block: "nearest" });
      realClick(hit);
      await waitFor(() => !combo.isConnected || combo.getAttribute("aria-expanded") !== "true", 900);
      await sleep(120);
      combo = again() || combo;
      if (combo.getAttribute("aria-expanded") === "true") await closeList(combo);
      focusOut(combo);
      await sleep(80);
      const now = comboShown(combo);
      if (now && (nrm(name).startsWith(nrm(now)) || nrm(now).startsWith(nrm(name).slice(0, 20)))) return { ok: true, picked: name };
    }
    return { ok: false, error: "the dropdown did not keep the choice" };
  }

  async function fillRadio(r, wanted) {
    const hit = matchOption(r.items, wanted, radioLabel);
    if (!hit) return { ok: false, error: "option not found", want: wanted, seen: r.items.map(radioLabel) };
    if (hit.getAttribute("aria-checked") !== "true") {
      hit.scrollIntoView({ block: centerOrStay() });
      realClick(hit);
      await waitFor(() => hit.getAttribute("aria-checked") === "true", 700);
      if (hit.getAttribute("aria-checked") !== "true") { hit.focus?.({ preventScroll: true }); press(hit, " "); await waitFor(() => hit.getAttribute("aria-checked") === "true", 500); }
    }
    return { ok: hit.getAttribute("aria-checked") === "true", picked: radioLabel(hit) };
  }
  async function fillChecks(r, wanted) {
    const picked = [];
    for (const w of wanted) {
      const hit = matchOption(r.inputs, w, checkLabel);
      if (!hit) continue;
      if (!hit.checked) { realClick(hit.closest("label") || hit.closest("[role=checkbox]") || hit); await sleep(150); }
      if (!hit.checked) { hit.click(); await sleep(120); }
      if (hit.checked) picked.push(checkLabel(hit));
    }
    return { ok: picked.length > 0, picked, seen: picked.length ? undefined : r.inputs.map(checkLabel) };
  }

  /** "MM/DD/YYYY" or "YYYY-MM-DD" (the engine's start date) into the month / day / year boxes. */
  async function fillDate(r, value, iso) {
    const m = String(iso || "").match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) || String(value || "").match(/^(\d{4})-(\d{1,2})-(\d{1,2})/) || null;
    const u = String(value || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) || null;
    const want = m ? { month: m[2], day: m[3], year: m[1] } : u ? { month: u[1], day: u[2], year: u[3] } : null;
    if (!want) return { ok: false, error: `not a date: ${String(value).slice(0, 40)}` };
    r.el.scrollIntoView({ block: centerOrStay() });
    const num = (k) => Number(r.parts[k]?.value);
    const good = () => ["month", "day", "year"].every((k) => num(k) === Number(want[k]));
    // The widget drops the month the first time it is touched (it moves to the
    // day box by itself after two digits): each box is read back, and one that
    // did not keep its number is typed again.
    for (let pass = 0; pass < 3 && !good(); pass++) {
      for (const k of ["month", "day", "year"]) {
        const box = r.parts[k];
        if (!box) return { ok: false, error: `no ${k} box` };
        if (clean(box.value) && num(k) === Number(want[k])) continue;
        focusIn(box);
        setNative(box, "");
        setNative(box, k === "year" ? want[k] : String(want[k]).padStart(2, "0"));
        box.dispatchEvent(new Event("change", { bubbles: true }));
        await sleep(90);
        focusOut(box);
        await sleep(60);
      }
      await sleep(120);
    }
    document.activeElement?.blur?.();
    return { ok: good(), actual: stateOf(r).text };
  }

  /** The phone: its country box (a search list, "+1 US") and the number without the country code. */
  async function fillPhone(r, value) {
    const raw = String(value ?? "").trim();
    const digits = raw.replace(/\D/g, "");
    if (!digits) return { ok: false, error: "no phone number" };
    // A US number as the profile holds it: ten digits, with or without +1.
    const us = (digits.length === 10 && !/^\+(?!1)/.test(raw)) || (digits.length === 11 && digits.startsWith("1"));
    let national = us ? digits.slice(-10) : digits;
    if (r.code) {
      const now = comboShown(r.code);
      let cc = "";
      if (!us && raw.startsWith("+")) {
        // The country code as written ("+91 98765 43210"), else the longest that leaves a number.
        cc = (raw.match(/^\+(\d{1,3})[\s().-]/) || [])[1] || digits.slice(0, digits.length > 11 ? 2 : 1);
        national = digits.slice(cc.length);
      }
      const dial = us ? "+1" : cc ? `+${cc}` : "";
      // A US number takes "+1 US" (the box may open on another +1 country); any
      // other, the first country with its code unless the box shows that code already.
      const wantLabel = us ? "+1 US" : dial;
      if (dial && !(us ? /^\+1 US\b/.test(now) : now.startsWith(`${dial} `))) {
        const res = await fillSelect(r, wantLabel, { again: () => locate(r.def)?.code, search: us ? "United States" : dial });
        if (!res.ok) return { ok: false, error: `phone country: ${res.error}`, seen: res.seen };
        Object.assign(r, locate(r.def) || {});
      }
    }
    const res = await fillText(r, national);
    const got = String(r.el.value || "").replace(/\D/g, "");
    return { ok: got === national || got === digits, actual: res.actual, country: r.code ? comboShown(r.code) : undefined };
  }

  /** Location: type the city, pick the suggestion that is this city in this
   *  state ("San Francisco, CA, USA", not "San Francisco, Córdoba"). The
   *  choice counts once Rippling has its place id. */
  async function fillLocation(r, f) {
    const el = r.el;
    const place = tid("input-externalPlaceId");
    const queries = [...new Set([f.value, ...(f.alternates || [])].map(clean).filter(Boolean))].slice(0, 5);
    const wants = [...new Set([f.match, ...(f.alternates || []), f.value].map(clean).filter(Boolean))];
    const city = nrm(String(f.value || "").split(",")[0]);
    el.scrollIntoView({ block: centerOrStay() });
    let seen = [];
    for (const q of queries) {
      const before = optionsOf(el).map(optText).join("|");
      await typeInto(el, q);
      // Suggestions for this text (the list of the last query may still be up).
      await waitFor(() => { const o = optionsOf(el).map(optText).join("|"); return o && o !== before; }, 2500, 80);
      await sleep(250);
      const opts = optionsOf(el);
      seen = opts.map(optText).slice(0, 8);
      let hit = null;
      for (const w of wants) { hit = opts.find((o) => nrm(optText(o)) === nrm(w) || nrm(optText(o)).startsWith(`${nrm(w)},`)); if (hit) break; }
      // The typed city alone, when no state is known: the first suggestion that is that city.
      if (!hit && wants.every((w) => !w.includes(","))) hit = opts.find((o) => nrm(optText(o).split(",")[0]) === city);
      if (!hit) continue;
      const name = optText(hit);
      realClick(hit);
      await waitFor(() => !optionsOf(el).length && (!place || !!place.value), 1500);
      focusOut(el);
      await sleep(100);
      const st = stateOf(r);
      if (st.filled) return { ok: true, picked: name, actual: st.text };
    }
    press(el, "Escape");
    focusOut(el);
    return { ok: false, error: seen.length ? "no suggestion for this city" : "the location search showed nothing", want: f.match || f.value, seen };
  }

  // ── Uploads and the résumé parse ─────────────────────────────────────────
  function fileFrom(b64, fileName) {
    // A PDF saved under another extension is refused by the form's file types.
    if (atob(String(b64).slice(0, 8)).startsWith("%PDF") && !/\.pdf$/i.test(fileName || "")) fileName = `${String(fileName || "resume").replace(/\.[a-z0-9]+$/i, "")}.pdf`;
    const ext = (fileName || "file.pdf").split(".").pop().toLowerCase();
    const mime = ext === "pdf" ? "application/pdf" : ext === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : ext === "doc" ? "application/msword" : "application/octet-stream";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], fileName || "resume.pdf", { type: mime });
  }
  const noticeShown = (text) => !!text && [...document.querySelectorAll("[role=alert], [role=status], [aria-live]")].some((e) => shown(e) && textOf(e).includes(text));
  /** What the parser writes, as the boxes show it now. */
  const parsedSnapshot = () => ["input-first_name", "input-last_name", "input-email", "input-current_company", "input-phone_number"].map((t) => tid(t)?.value || "").concat(tid("location")?.querySelector("input")?.value || "").join("\u0001");

  async function fillFile(r, b64, fileName) {
    const isResume = r.def.key === "resume";
    const file = fileFrom(b64, fileName);
    // Already there under this name: never a second copy (and never a second parse).
    if (sameFile(fileChip(r), file.name)) return { ok: true, actual: file.name };
    // Answers already in the form when a résumé goes in late: the parse writes over them.
    const late = isResume ? [...lastFill.entries()].filter(([id]) => reg.get(id)?.def.kind === "basic") : [];
    const t = i18nOf(nextData()).page?.jobApplication || {};
    const loadingText = t.parseResumeLoadingTitle || "Parsing the résumé";
    // Rippling's own requests, as the browser reports them when each ends.
    const ended = { upload: 0, parse: 0 };
    let obs = null;
    try {
      obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (/\/parse_resume(\?|$)/.test(e.name)) ended.parse = Date.now();
          else if (/amazonaws\.com|\/file_upload/.test(e.name) && e.initiatorType !== "img") ended.upload = Date.now();
        }
      });
      obs.observe({ type: "resource", buffered: false });
    } catch (_) { obs = null; }
    const before = parsedSnapshot();
    const t0 = Date.now();
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      r.el.files = dt.files;
      r.el.dispatchEvent(new Event("input", { bubbles: true }));
      r.el.dispatchEvent(new Event("change", { bubbles: true }));
      // The file's chip: the upload is in (half a second for a résumé; 30 s at most).
      const up = await waitFor(() => sameFile(fileChip(r), file.name), 30000, 120);
      if (!up) return { ok: false, error: "the upload did not show" };
      if (!isResume) return { ok: true, actual: file.name };
      // The parse: its request ended, or its notice came and went. A board
      // with parsing off sends no request: 5 s after the upload with neither
      // the notice nor a change in the boxes, go on. 30 s at most.
      let sawNotice = false;
      const upAt = Date.now();
      for (;;) {
        const notice = noticeShown(loadingText);
        sawNotice = sawNotice || notice;
        if (ended.parse) break;
        if (sawNotice && !notice) break;
        if (!sawNotice && Date.now() - upAt > 5000 && parsedSnapshot() === before) break;
        if (Date.now() - t0 > 30000) break;
        await sleep(100);
      }
      // What it found is written a moment after the request ends: wait until the boxes hold still.
      let last = parsedSnapshot(), since = Date.now();
      for (const s0 = Date.now(); Date.now() - s0 < 4000;) {
        await sleep(100);
        const now = parsedSnapshot();
        if (now !== last) { last = now; since = Date.now(); }
        else if (Date.now() - since >= 500) break;
      }
      const parsed = !!ended.parse || sawNotice || last !== before;
      const parseMs = Date.now() - t0;
      // A late upload: the answers given before it go back in, top to bottom.
      let restored = 0;
      const unrestored = []; // ids whose answer would not go back (the caller tries once more)
      for (const [id, f] of late) {
        const rr = live(id);
        if (!rr) continue;
        const res = await applyOne(rr, f, {}).catch(() => null);
        if (res?.ok) restored++; else unrestored.push(id);
      }
      return { ok: true, actual: file.name, parsed, parseMs, restored: late.length ? restored : undefined, unrestored: unrestored.length ? unrestored : undefined };
    } finally {
      try { obs?.disconnect(); } catch (_) { /* gone */ }
    }
  }

  // ── apply ────────────────────────────────────────────────────────────────
  /** The field as it is on the page now: React swaps a control for a new one
   *  after some changes (the file box after an upload, the phone's country box
   *  after a pick), so each call finds it again by its key. null: gone. */
  function live(id) {
    const r = reg.get(id);
    if (!r) return null;
    const at = locate(r.def);
    if (!at) return null;
    for (const k of ["items", "inputs", "parts", "code", "place"]) delete r[k];
    Object.assign(r, at);
    r.block = blockOf(at.el);
    if (r.el.getAttribute("data-jw-id") !== id) { for (const old of document.querySelectorAll(`[data-jw-id="${CSS.escape(id)}"]`)) old.removeAttribute("data-jw-id"); r.el.setAttribute("data-jw-id", id); }
    r.block.setAttribute("data-jw-block", id);
    return r;
  }
  async function applyOne(r, f, extra) {
    if (r.type === "file") return extra.resumeB64 ? await fillFile(r, extra.resumeB64, extra.resumeName) : { ok: false, error: f.file === "cover" ? "no cover letter bytes" : "no resume bytes" };
    const values = f.values || [f.value];
    switch (r.type) {
      case "tel": return await fillPhone(r, values[0]);
      case "location": return await fillLocation(r, f.kind === "location" ? f : { value: f.match || f.value, match: f.match || f.value, alternates: f.alternates || [] });
      case "date": return await fillDate(r, f.value, f.iso);
      case "select": return await fillSelect(r, values[0], { alternates: f.alternates || [] });
      case "radio": {
        // Yes / No answers as the engine words them ("true", "Yes") against the group's own labels.
        const v = /^(true|false)$/i.test(String(values[0])) ? (/^true$/i.test(String(values[0])) ? "Yes" : "No") : values[0];
        return await fillRadio(r, v);
      }
      case "checkbox": return await fillChecks(r, values);
      default: return await fillText(r, f.values ? values.join(", ") : String(f.value ?? ""));
    }
  }
  /** Put one computed fill into its field. extra = { resumeB64, resumeName }. */
  async function apply(id, f, extra = {}) {
    if (!active()) return G().apply(id, f, extra);
    const r = live(id);
    if (!r) return { ok: false, error: "field not on page" };
    try {
      const res = await applyOne(r, f, extra);
      if (res?.ok && r.type !== "file") lastFill.set(id, f);
      return res;
    } catch (e) {
      return { ok: false, error: String(e?.message || e).slice(0, 160) };
    }
  }

  function fieldState(id) {
    if (!active()) return G().fieldState(id);
    const r = live(id);
    return r ? stateOf(r) : null;
  }
  function fieldValues(ids) {
    if (!active()) return G().fieldValues(ids);
    const out = {};
    for (const id of ids || []) { const r = live(id); if (r) out[id] = stateOf(r).text; }
    return out;
  }
  /** What the form flags, per field: { path, label, text }. Rippling marks a
   *  refused control aria-invalid; why is in the field's own box. */
  function errors() {
    if (!active()) return G().errors();
    const out = [];
    for (const id of [...reg.keys()]) {
      const r = live(id);
      if (!r) continue;
      const bad = r.block.querySelector("[aria-invalid=true]");
      // Why: the line under the box the refused control points at ("This is
      // not a valid email.", aria-describedby="field-16-helptext"). A field's
      // ordinary help line is not an error: read only for a refused control.
      const why = bad ? String(bad.getAttribute("aria-describedby") || "").split(/\s+/).map((x) => textOf(document.getElementById(x))).find((x) => x && x.length <= 220) : "";
      const said = why || [...r.block.querySelectorAll("[role=alert], [id^=form-field-tip]")].filter(shown).map(textOf).find((x) => x && x.length <= 220);
      if (bad || (said && r.block.querySelector("[role=alert]"))) out.push({ path: r.id, label: r.label || "", text: said || "flagged as invalid" });
    }
    return out;
  }
  function pageJob() {
    if (!active()) return G().pageJob();
    const j = jobFromSchema(nextData());
    return { jobTitle: j.jobTitle, companyName: j.companyName, locationName: j.locationName };
  }
  function descriptionText() {
    if (!active()) return G().descriptionText();
    return jobFromSchema(nextData()).descriptionText || G().descriptionText();
  }
  /** One page, no steps: the heading ("Application: <job>") is not a step name. */
  const stepName = () => (active() ? "" : G().stepName());

  // ── Apply: what Rippling answered ────────────────────────────────────────
  const onRippling = /(^|\.)rippling\.com$/.test(location.hostname);
  const onApplyPage = () => onRippling && /\/jobs\/[^/]+\/apply\/?$/.test(location.pathname);
  const APPLY_URL = /\/v1\/board\/[^/?#]+\/jobs\/[^/?#]+\/apply\/?(\?|#|$)/;
  // The apply request as the page sent it: { at, status, ok, message }. The
  // same shape content/ashby-net.js publishes (data-jw-net), so the shared
  // Submit flow never presses again after a request Rippling accepted, nor
  // while one is on its way.
  const net = { pending: 0, submits: [] };
  const publish = () => { try { document.documentElement.setAttribute("data-jw-net", JSON.stringify({ pending: net.pending, ok: net.submits.filter((x) => x.ok).map((x) => x.at), failed: net.submits.filter((x) => !x.ok).length })); } catch (_) { /* no document */ } };
  function record(status, body, via) {
    let message = "";
    try { const j = JSON.parse(body || "null"); message = clean(j?.message || j?.detail || j?.error || (Array.isArray(j?.errors) ? j.errors.map((e) => e?.message || e).join("; ") : "")); } catch (_) { message = ""; }
    net.submits.push({ at: Date.now(), status, ok: status >= 200 && status < 300, message: message.slice(0, 240), via });
    if (net.submits.length > 10) net.submits.shift();
    publish();
  }
  if (onRippling && !window.__jwRipNet) {
    window.__jwRipNet = net;
    try {
      const open = XMLHttpRequest.prototype.open;
      const send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) { try { this.__jwApply = /^post$/i.test(String(method || "")) && APPLY_URL.test(String(url || "")); } catch (_) { /* pass through */ } return open.apply(this, arguments); };
      XMLHttpRequest.prototype.send = function () {
        if (this.__jwApply) {
          net.pending++;
          publish();
          this.addEventListener("loadend", () => {
            net.pending = Math.max(0, net.pending - 1);
            let body = "";
            try { body = typeof this.response === "string" ? this.response : this.responseType === "json" ? JSON.stringify(this.response) : ""; } catch (_) { body = ""; }
            try { record(this.status, body, "xhr"); } catch (_) { publish(); }
          });
        }
        return send.apply(this, arguments);
      };
    } catch (_) { /* the page's own requests are never in the way */ }
    // The same request as the browser reports it (should the page ever send it
    // another way): its status only, and only when the watcher above missed it.
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!APPLY_URL.test(e.name) || !/xmlhttprequest|fetch/.test(e.initiatorType || "") || !e.responseStatus) continue;
          if (net.submits.some((x) => Date.now() - x.at < 5000)) continue;
          record(e.responseStatus, "", "timing");
        }
      }).observe({ type: "resource", buffered: false });
    } catch (_) { /* no observer */ }
  }

  const bodyText = () => clean(document.body?.innerText || "");
  /** Rippling's own Apply button: a submit button that says "Apply" (the
   *  page's word for it), the lowest one on the page when there are two. */
  function applyButton() {
    const word = nrm(wordsOf(nextData()).apply);
    const all = [...document.querySelectorAll("button[type=submit]")].filter((b) => shown(b) && nrm(textOf(b)) === word);
    return all.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom || b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0] || null;
  }
  const off = (b) => !!b && (b.disabled || b.getAttribute("aria-disabled") === "true" || b.getAttribute("data-disabled") === "true");
  /** A Cloudflare Turnstile challenge a person has to answer. Rippling draws
   *  the widget in #turnstile-container only when Cloudflare wants a person
   *  (appearance "interaction-only"); a pass nobody sees leaves the box empty
   *  and 0 px high, and the script alone is on every page. A widget that
   *  already holds its token is passed. Also: Rippling's own "error while
   *  verifying you are a human", and a Cloudflare challenge frame on screen. */
  function captcha() {
    if (!onRippling) return "";
    const big = (el) => {
      if (!el || !shown(el)) return false;
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false; }
      const r = el.getBoundingClientRect();
      return r.width >= 100 && r.height >= 30;
    };
    const box = document.getElementById("turnstile-container");
    const token = clean(document.querySelector("#turnstile-container [name=cf-turnstile-response], [name=cf-turnstile-response]")?.value);
    if (box && big(box) && !token) return "Cloudflare is asking to verify you are human";
    if ([...document.querySelectorAll("iframe[src*='challenges.cloudflare.com'], iframe[src*='/cdn-cgi/challenge-platform/']")].some(big) && !token) return "Cloudflare is asking to verify you are human";
    const failed = wordsOf(nextData()).verifyFailed;
    if (failed && nrm(bodyText()).includes(nrm(failed).replace(/[.\s]+$/, ""))) return failed;
    return "";
  }
  /** Rippling confirmed this application (see confirmationOf). */
  function submitted() {
    if (!onApplyPage()) return onRippling ? false : G().submitted();
    const data = nextData();
    if (!data) return false;
    return confirmationOf(wordsOf(data), {
      text: bodyText(),
      step: new URLSearchParams(location.search).get("step") || "",
      fields: document.querySelectorAll("[data-testid=field]").length,
      button: !!applyButton(),
      accepted: net.submits.some((x) => x.ok),
    });
  }
  /** What the whole form says after a refused Apply (no one field's): the
   *  reply to the apply request when it was turned away, Rippling's "Unable to
   *  apply for <job>…" while it shows, and a failed human check. */
  function formErrors() {
    if (!onRippling) return [];
    const out = [];
    const words = wordsOf(nextData());
    const last = net.submits[net.submits.length - 1];
    const text = bodyText();
    const at = words.fail ? nrm(text).indexOf(nrm(words.fail)) : -1;
    const shownNow = at >= 0 ? clean(text.slice(at, at + words.fail.length + 200).split(/(?<=[.!?])\s/)[0]) : "";
    if (last && !last.ok) out.push({ text: `${words.fail || "Unable to apply"}${last.message ? `: ${last.message}` : ` (Rippling answered ${last.status || "with no reply"})`}`, status: last.status });
    else if (shownNow) out.push({ text: shownNow });
    const cap = captcha();
    if (cap) out.push({ text: cap, captcha: true });
    return out;
  }
  /** Where the application stands, in one look (content/universal.js). */
  function applyState() {
    if (!onRippling) return null;
    const data = nextData();
    const b = applyButton();
    return {
      button: !b ? "none" : off(b) ? "disabled" : "ready",
      sending: net.pending > 0,
      accepted: net.submits.some((x) => x.ok),
      submitted: submitted(),
      captcha: captcha(),
      video: !!data && wordsOf(data).video,
      posting: jobPostOf(data)?.uuid || "",
      step: new URLSearchParams(location.search).get("step") || "",
      fields: document.querySelectorAll("[data-testid=field]").length,
      replies: net.submits.map((x) => ({ status: x.status, ok: x.ok, message: x.message, via: x.via })),
    };
  }
  /** Mark Rippling's Apply button for the content script (another world): true when it is there. */
  function markApply() {
    for (const old of document.querySelectorAll("[data-jw-apply]")) old.removeAttribute("data-jw-apply");
    const b = onRippling ? applyButton() : null;
    if (b) b.setAttribute("data-jw-apply", "1");
    return !!b;
  }

  const own = { scan, apply, fieldState, fieldValues, errors, pageJob, descriptionText, stepName, active, fieldsFromSchema, jobFromSchema, submitted, formErrors, applyState, captcha, markApply, wordsOf, confirmationOf };
  // Everything else (hasPassword, onReviewStep, …) is the generic helper's.
  window.__jwRippling = new Proxy(own, { get: (o, k) => (k in o ? o[k] : G()?.[k]) });
})();
