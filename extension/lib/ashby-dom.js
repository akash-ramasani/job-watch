// lib/ashby-dom.js — MAIN-world helpers for Ashby application forms.
//
// Injected by the background service worker (chrome.scripting.executeScript,
// world: MAIN) so React sees every change as user input. Everything keys off
// Ashby's STABLE class names (ashby-application-form-input-yesno, -radio-group,
// -checkbox-group, -autocomplete, -date, -text, -textarea, -file) and the
// data-field-path wrapper, never the hashed CSS-module classes
// (_required_f7cvd_91 ...) that change on every Ashby deploy.
//
// Verified against live forms on 2026-10-09:
//   yes/no   .ashby-application-form-input-yesno button[data-option=yes|no]  (aria-pressed)
//   radio    fieldset.ashby-application-form-input-radio-group  label[for] per option
//   checkbox fieldset.ashby-application-form-input-checkbox-group input[type=checkbox] + label[for]
//   location input[role=combobox].ashby-application-form-input-autocomplete -> [role=listbox] [role=option]
//   date     .react-datepicker-wrapper input.ashby-application-form-input-date (calendar click via .ashby-application-form-input-date-popup-title + button[data-direction], typed MM/dd/yyyy fallback)
//   file     input[type=file] (visually hidden) inside .ashby-application-form-input-file

(function () {
  if (window.__jwAshby) return;

  const sleep = (ms) => (window.__jwMainWait ? window.__jwMainWait(ms) : new Promise((r) => setTimeout(r, ms)));
  const nrm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  const wrapperOf = (path) => document.querySelector(`[data-field-path="${CSS.escape(path)}"]`);

  function setNativeValue(node, value) {
    const proto = node.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    const old = node.value;
    if (setter) setter.call(node, value); else node.value = value;
    if (node._valueTracker) node._valueTracker.setValue(old);
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function controlOf(wrap) {
    if (!wrap) return null;
    return wrap.querySelector("input:not([type=file]):not([type=radio]):not([type=checkbox]), textarea");
  }

  // ── Scan ─────────────────────────────────────────────────────────────────
  function fieldInfo(wrap, survey) {
    const path = wrap.dataset.fieldPath || "";
    const labelEl = wrap.querySelector(".ashby-application-form-question-title");
    const label = labelEl ? labelEl.textContent.replace(/\s*\*\s*$/, "").trim() : "";
    const descEl = wrap.querySelector(".ashby-application-form-question-description");
    const description = descEl ? descEl.textContent.replace(/\s+/g, " ").trim() : "";
    const required = !!(labelEl && /(^|\s)_required_/.test(labelEl.className)) || !!wrap.querySelector("[required]");

    let type = "text", options = [];
    const yesno = wrap.querySelector(".ashby-application-form-input-yesno");
    const radios = wrap.querySelectorAll("input[type=radio]");
    const checks = wrap.querySelectorAll("input[type=checkbox]:not(.ashby-application-form-input-yesno input)");
    const combo = wrap.querySelector("input[role=combobox], .ashby-application-form-input-autocomplete");
    const dateIn = wrap.querySelector(".ashby-application-form-input-date, .react-datepicker-wrapper input");
    const file = wrap.querySelector("input[type=file]");
    const ta = wrap.querySelector("textarea");
    const input = controlOf(wrap);
    let filled = false;

    const tel = wrap.querySelector("input[type=tel]");
    if (path === "_systemfield_education_history" || wrap.querySelector("[class*='repeatableEducationEntry']")) {
      // School / Degree / dates per school: answered once a school is picked.
      type = "education";
      filled = [...wrap.querySelectorAll("input[role=combobox]")].some((b) => !!b.value.trim());
      return { id: path, label, description, required, type, options, filled, survey };
    } else if (yesno) {
      type = "yesno";
      filled = !!yesno.querySelector("button[aria-pressed=true]");
    } else if (tel && radios.length) {
      // Ashby's Phone field with its SMS-consent radios inside the same block
      // (Virta): a phone box first, consent second — never a radio group.
      type = "tel";
      options = [...radios].map((r) => ({ label: labelFor(r, wrap) }));
      // Filled only when the number is in and every consent group is answered.
      filled = !!tel.value?.trim() && [...new Set([...radios].map((r) => r.name))].every((n) => [...radios].some((r) => r.name === n && r.checked));
      return { id: path, label, description, required, type, options, filled, survey, consent: true };
    } else if (radios.length) {
      type = "radio";
      options = [...radios].map((r) => ({ label: labelFor(r, wrap) }));
      filled = !!wrap.querySelector("input[type=radio]:checked");
    } else if (checks.length) {
      type = "checkbox";
      options = [...checks].map((c) => ({ label: labelFor(c, wrap) }));
      filled = !!wrap.querySelector("input[type=checkbox]:checked");
    } else if (combo) {
      type = "location";
      filled = !!combo.value?.trim();
    } else if (dateIn) {
      type = "date";
      filled = !!dateIn.value?.trim();
    } else if (file || (!ta && !input && fileShown(wrap))) {
      // Uploaded means Ashby shows the file (its name), not just a file sitting
      // in the hidden input: Ashby's own uploader can still reject it. Once a
      // file is in, the box may no longer hold an input at all.
      type = "file";
      filled = fileShown(wrap);
    } else if (ta) {
      type = "textarea";
      filled = !!ta.value?.trim();
    } else if (input) {
      type = input.type === "email" ? "email" : input.type === "tel" ? "tel" : input.type === "url" ? "url" : input.type === "number" ? "number" : "text";
      filled = !!input.value?.trim();
    }
    return { id: path, label, description, required, type, options, filled, survey };
  }

  function labelFor(input, scope) {
    if (input.id) {
      const l = (scope || document).querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (l) return l.textContent.trim();
    }
    const parent = input.closest("label");
    if (parent) return parent.textContent.trim();
    return input.name || input.value || "";
  }

  function scan() {
    const out = [];
    const main = document.querySelector(".ashby-application-form-container");
    const survey = document.querySelector(".ashby-survey-form-container");
    for (const w of document.querySelectorAll("[data-field-path]")) {
      if (!w.dataset.fieldPath) continue;
      // Nested wrappers (the survey re-uses the form container class) count once.
      if (w.parentElement?.closest("[data-field-path]")) continue;
      const inSurvey = !!(survey && survey.contains(w));
      if (!inSurvey && main && !main.contains(w)) continue;
      out.push(fieldInfo(w, inSurvey));
    }
    return out;
  }

  // ── Fillers ──────────────────────────────────────────────────────────────
  const TYPE_STEPS = 6, TYPE_PAUSE_MS = 20; // a typed value arrives in this many pieces (typeInto)
  /** Bring a field into the middle of the screen the way a person scrolls. */
  async function scrollTo(path) {
    const wrap = wrapperOf(path);
    if (!wrap) return { ok: false, error: "field not found" };
    // A hidden tab draws no smooth scroll: there it jumps (a watched one still glides).
    const hidden = document.visibilityState === "hidden";
    wrap.scrollIntoView({ behavior: hidden ? "auto" : "smooth", block: "center" });
    await sleep(hidden ? 60 : 380);
    return { ok: true };
  }
  /** Type like a person: one character at a time with a small pause, faster
   *  for long paragraphs so a whole answer still lands in about a second and
   *  a half. React sees every keystroke as an input event. */
  async function typeInto(node, value) {
    const text = String(value ?? "");
    setNativeValue(node, "");
    // In a few steps, whatever the length. A pause in a hidden tab is a round trip to the extension (about 0.1 s,
    // content/wake.js), so one pause per character made a 27-character email take 3 s and a 500-character answer
    // 54 s (2026-12-10); the page still sees the text arrive in pieces, each an input event.
    const plan = window.__jwTypePlan ? window.__jwTypePlan(text.length) : { size: Math.max(1, Math.ceil(text.length / TYPE_STEPS)), pause: TYPE_PAUSE_MS };
    for (let i = plan.size; i < text.length + plan.size; i += plan.size) {
      setNativeValue(node, text.slice(0, i));
      await sleep(plan.pause);
    }
  }
  async function fillText(path, value) {
    const node = controlOf(wrapperOf(path));
    if (!node) return { ok: false, error: "input not found" };
    for (let attempt = 1; attempt <= 3; attempt++) {
      node.focus();
      node.click();
      await sleep(120);
      if (attempt === 1) await typeInto(node, value); else setNativeValue(node, value);
      await sleep(150);
      node.dispatchEvent(new Event("blur", { bubbles: true }));
      await sleep(150);
      if (node.value === String(value ?? "")) return { ok: true, attempt };
    }
    return { ok: false, error: "React reset the value", actual: node.value };
  }
  /** Focus then leave a field so the form shows its own validation message,
   *  the way it would when a person tabs past it. Returns that message. */
  async function validate(path) {
    const wrap = wrapperOf(path);
    const node = wrap && controlOf(wrap);
    if (!node) return { ok: false, error: "field not found" };
    node.focus();
    await sleep(80);
    node.dispatchEvent(new Event("blur", { bubbles: true }));
    document.body.click();
    await sleep(250);
    const err = errors().find((e) => e.path === path);
    return { ok: true, error: err ? err.text : "" };
  }

  /** Does the field show an uploaded file ("Akash_Ramasani_Resume_X.pdf" with its remove button)? */
  function fileShown(wrap) {
    if (!wrap) return false;
    const text = (wrap.innerText || "").replace(/\s+/g, " ");
    return /[\w)\]-]\.(pdf|docx?|txt|rtf|odt)\b/i.test(text) && !/^\s*(upload file|or drag and drop here|\s)*$/i.test(text);
  }

  async function setFile(path, b64, name) {
    const wrap = wrapperOf(path);
    const node = wrap && wrap.querySelector("input[type=file]");
    if (!node) return { ok: false, error: "file input not found" };
    // A PDF saved under its LaTeX source's name ("Akash_Ramasani.tex") is
    // refused by the form's file types (Ashby, Nash, HappyRobot, 2026-11-10).
    if (b64 && atob(String(b64).slice(0, 8)).startsWith("%PDF") && !/\.pdf$/i.test(name || "")) name = String(name || "resume").replace(/\.[a-z0-9]+$/i, "") + ".pdf";
    const ext = (name || "file.pdf").split(".").pop().toLowerCase();
    const mime = ext === "pdf" ? "application/pdf" : ext === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/octet-stream";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], name || "file.pdf", { type: mime }));
    node.files = dt.files;
    node.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    node.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
    // Wait for Ashby to accept it (the file name appears); else drop it on the box.
    const shown = async (ms) => { for (let t = 0; t < ms; t += 250) { if (fileShown(wrap)) return true; await sleep(250); } return false; };
    // A background tab can take a while to upload and show the name.
    if (await shown(15000)) return { ok: true, actual: name };
    const zone = wrap.querySelector("[class*=drop i]") || wrap.querySelector("[class*=upload i]") || node.parentElement || wrap;
    for (const type of ["dragenter", "dragover", "drop"]) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    if (await shown(10000)) return { ok: true, actual: name, via: "drop" };
    return { ok: false, error: "Ashby did not accept the file", actual: node.files?.[0]?.name };
  }

  async function yesNo(path, answer) {
    const wrap = wrapperOf(path);
    const box = wrap && (wrap.querySelector(".ashby-application-form-input-yesno") || wrap);
    if (!box) return { ok: false, error: "yes/no field not found" };
    const want = /^y/i.test(String(answer)) ? "yes" : "no";
    const btn = box.querySelector(`button[data-option="${want}"]`)
      || [...box.querySelectorAll("button")].find((b) => nrm(b.textContent) === want);
    if (!btn) return { ok: false, error: `no "${want}" button`, seen: [...box.querySelectorAll("button")].map((b) => b.textContent.trim()) };
    if (btn.getAttribute("aria-pressed") !== "true") {
      btn.click();
      await sleep(200);
    }
    return { ok: btn.getAttribute("aria-pressed") === "true", picked: want };
  }

  function bestOption(inputs, scope, wanted) {
    const want = nrm(wanted);
    const labeled = [...inputs].map((i) => ({ i, l: nrm(labelFor(i, scope)) }));
    return labeled.find((x) => x.l === want)
      || labeled.find((x) => x.l.startsWith(want))
      || labeled.find((x) => want.startsWith(x.l) && x.l.length >= 3)
      || labeled.find((x) => x.l.includes(want) && want.length >= 4)
      || null;
  }

  async function clickOption(input, scope) {
    const label = input.id ? scope.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null;
    (label || input).click();
    await sleep(150);
    if (!input.checked) {
      input.click();
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await sleep(150);
    }
    return input.checked;
  }

  /** Phone box plus the SMS-consent radios Ashby can put inside the same field. */
  async function phone(path, value, consent) {
    const wrap = wrapperOf(path);
    const tel = wrap && (wrap.querySelector("input[type=tel]") || controlOf(wrap));
    if (!tel) return { ok: false, error: "phone input not found" };
    const typed = await fillText(path, value);
    if (!typed.ok) return typed;
    const radios = [...wrap.querySelectorAll("input[type=radio]")];
    if (!radios.length) return typed;
    // Every consent group under the phone (SMS, WhatsApp, ...), each answered.
    const want = /^n/i.test(String(consent || "")) ? "no" : "yes";
    const picked = [];
    for (const name of [...new Set(radios.map((r) => r.name))]) {
      const group = radios.filter((r) => r.name === name);
      const labeled = group.map((r) => ({ r, l: nrm(labelFor(r, wrap)), v: nrm(r.value) }));
      const hit = want === "yes"
        ? labeled.find((x) => x.l.startsWith("yes") || x.v === "given") || labeled.find((x) => /consent|agree|opt in/.test(x.l) && !/not|don't|do not/.test(x.l))
        : labeled.find((x) => x.l.startsWith("no") || x.v === "notgiven") || labeled.find((x) => /do not|don't|not consent|opt out|decline/.test(x.l));
      if (!hit) { picked.push(`${name}: no matching option`); continue; }
      if (!hit.r.checked) await clickOption(hit.r, wrap);
      picked.push(`${name}: ${labelFor(hit.r, wrap)}`);
    }
    const allAnswered = [...new Set(radios.map((r) => r.name))].every((n) => radios.some((r) => r.name === n && r.checked));
    return { ok: allAnswered, consent: picked.join("; ") };
  }

  async function radio(path, wanted) {
    const wrap = wrapperOf(path);
    if (!wrap) return { ok: false, error: "radio field not found" };
    const hit = bestOption(wrap.querySelectorAll("input[type=radio]"), wrap, wanted);
    if (!hit) return { ok: false, error: "option not found", want: wanted, seen: [...wrap.querySelectorAll("input[type=radio]")].map((r) => labelFor(r, wrap)) };
    const ok = hit.i.checked || await clickOption(hit.i, wrap);
    return { ok, picked: labelFor(hit.i, wrap) };
  }

  async function checkboxes(path, labels) {
    const wrap = wrapperOf(path);
    if (!wrap) return { ok: false, error: "checkbox field not found" };
    const all = wrap.querySelectorAll("input[type=checkbox]");
    const picked = [];
    for (const l of labels || []) {
      const hit = bestOption(all, wrap, l);
      if (!hit) continue;
      if (hit.i.checked || await clickOption(hit.i, wrap)) picked.push(labelFor(hit.i, wrap));
    }
    return { ok: picked.length > 0, picked, seen: picked.length ? undefined : [...all].map((c) => labelFor(c, wrap)) };
  }

  /** Pick a date on Ashby's react-datepicker. Clicking through the calendar
   *  is the path a person takes, so it is tried first; typing MM/dd/yyyy is
   *  the fallback. `iso` is yyyy-mm-dd. */
  async function date(path, iso) {
    const wrap = wrapperOf(path);
    const node = wrap && (wrap.querySelector(".ashby-application-form-input-date, .react-datepicker-wrapper input") || controlOf(wrap));
    if (!node) return { ok: false, error: "date input not found" };
    const [y, m, d] = String(iso).split("-").map(Number);
    if (!y || !m || !d) return { ok: false, error: "bad iso date " + iso };
    const pad = (n) => String(n).padStart(2, "0");
    const text = `${pad(m)}/${pad(d)}/${y}`;
    const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const holds = () => {
      const v = node.value.trim();
      return v.includes(String(y)) && (v.includes(pad(d)) || new RegExp("\\b" + d + "\\b").test(v));
    };

    // 1. Calendar: open, move to the month, click the day.
    node.focus();
    node.click();
    await sleep(250);
    let pop = document.querySelector(".react-datepicker");
    if (!pop) { node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); await sleep(250); pop = document.querySelector(".react-datepicker"); }
    if (pop) {
      for (let i = 0; i < 36; i++) {
        // Ashby's header: <h4 class="ashby-application-form-input-date-popup-title">October 2026</h4>
        // with data-direction buttons; the month grid also carries aria-label "month  2026-10".
        const grid = (pop.querySelector(".react-datepicker__month")?.getAttribute("aria-label") || "").match(/(\d{4})-(\d{2})/);
        const header = (pop.querySelector(".ashby-application-form-input-date-popup-title, .react-datepicker__current-month")?.textContent || "").trim().toLowerCase();
        const mi = grid ? Number(grid[2]) - 1 : MONTHS.findIndex((mm) => header.startsWith(mm));
        const yy = grid ? Number(grid[1]) : Number((header.match(/\d{4}/) || [])[0]);
        if (mi < 0 || !yy) break;
        const diff = (y - yy) * 12 + (m - 1 - mi);
        if (diff === 0) break;
        const btn = pop.querySelector(diff > 0 ? 'button[data-direction="next"], .react-datepicker__navigation--next' : 'button[data-direction="previous"], .react-datepicker__navigation--previous');
        if (!btn) break;
        btn.click();
        await sleep(120);
      }
      const day = [...pop.querySelectorAll(`.react-datepicker__day--0${pad(d)}`)]
        .find((el) => !el.classList.contains("react-datepicker__day--outside-month") && el.getAttribute("aria-disabled") !== "true" && !el.classList.contains("react-datepicker__day--disabled"));
      if (day) {
        day.click();
        await sleep(250);
        if (holds()) { document.body.click(); await sleep(100); return { ok: true, actual: node.value, how: "calendar" }; }
      }
    }

    // 2. Type it.
    node.focus();
    node.click();
    await sleep(150);
    setNativeValue(node, text);
    await sleep(150);
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    await sleep(150);
    node.dispatchEvent(new Event("blur", { bubbles: true }));
    document.body.click();
    await sleep(200);
    return { ok: holds(), actual: node.value, how: "typed" };
  }

  async function location(path, city, match, alternates) {
    const wrap = wrapperOf(path);
    const box = wrap && (wrap.querySelector("input[role=combobox]") || wrap.querySelector(".ashby-application-form-input-autocomplete") || controlOf(wrap));
    if (!box) return { ok: false, error: "location input not found" };
    const want = nrm(match || city);
    const wantCity = nrm(city);
    // "No results" is a row too; never count it as a suggestion.
    const options = () => [...document.querySelectorAll("[role=listbox] [role=option], .ashby-application-form-input-autocomplete-popup-result")]
      .filter((o) => o.offsetParent !== null && !/^no (results|matches|options)/i.test(o.textContent.trim()));
    // Type like a person: the suggestion list only queries on input events.
    // The bare city first; when the widget finds nothing, the alternates
    // (city + state, the metro's main city, the state) one by one.
    const queries = [...new Set([String(city), ...(Array.isArray(alternates) ? alternates : [])].filter(Boolean))];
    // A row belongs to a query when it holds the query's first word: rows
    // still showing for an earlier prefix ("Co" -> "Corsica, France" while
    // "Colorado" was being typed, LG Ad Solutions 2026-11-11) never count.
    const firstWord = (q) => nrm(q).split(/[ ,]+/)[0] || "";
    // Picked means the box reads the suggestion itself ("San Francisco,
    // California, United States"), not just what was typed: a click that missed
    // left "San Francisco" in the box, which passed as filled while Ashby saved
    // nothing and cleared it ("Missing entry for required field: Location" on
    // every Submit, Lambda 2026-11-14, a minimized window).
    const committed = (text) => nrm(box.value) === nrm(text);
    // The list refreshes as each letter's search comes back (slowly in a
    // minimized window): wait until it holds still, then click the row as it is now.
    const settle = async () => {
      let prev = "";
      for (let i = 0; i < 12; i++) {
        const cur = options().map((x) => x.textContent.trim()).join("|");
        if (cur && cur === prev) return;
        prev = cur;
        await sleep(250);
      }
    };
    const clickOnce = async (o) => {
      o.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      o.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      o.click();
      await sleep(300);
    };
    const click = async (o) => {
      const text = o.textContent.trim();
      for (let k = 0; k < 3 && !committed(text); k++) {
        if (k) {
          // Open the list again on what was typed, then find the row afresh.
          box.focus();
          box.click();
          setNativeValue(box, typed);
          await sleep(400);
        }
        await settle();
        const fresh = options().find((x) => nrm(x.textContent) === nrm(text));
        if (!fresh) continue;
        await clickOnce(fresh);
        if (committed(text)) return true;
        // Keyboard fallback: highlight the option and confirm.
        const i = options().findIndex((x) => nrm(x.textContent) === nrm(text));
        if (i < 0) continue;
        box.focus();
        for (let n = 0; n <= i; n++) box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await sleep(300);
      }
      return committed(text);
    };
    let typed = "";
    const seen = [];
    for (const q of queries) {
      box.focus();
      box.click();
      await sleep(120);
      setNativeValue(box, "");
      await sleep(150);
      typed = "";
      for (const ch of q) {
        typed += ch;
        setNativeValue(box, typed);
        await sleep(45);
      }
      const head = firstWord(q);
      const related = () => options().filter((o) => nrm(o.textContent).includes(head));
      let opts = [];
      for (let i = 0; i < 40 && !opts.length; i++) { await sleep(100); opts = related(); }
      if (!opts.length) {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
        await sleep(600);
        opts = related();
      }
      seen.push(...options().map((o) => o.textContent.trim()).slice(0, 3));
      if (!opts.length) continue;
      const texts = opts.map((o) => nrm(o.textContent));
      let idx = -1;
      if (q === String(city)) {
        // "San Francisco, California" first, then city + state anywhere, then the city.
        idx = texts.findIndex((t) => t.startsWith(want));
        if (idx < 0) idx = texts.findIndex((t) => t.startsWith(wantCity) && (!match || t.includes(nrm(match).split(",").pop().trim())));
        if (idx < 0) idx = texts.findIndex((t) => t.startsWith(wantCity));
      } else {
        // A fallback search: the city with its state, else the search's own name
        // (the metro's main city, the state, the country) exactly.
        idx = texts.findIndex((t) => t.startsWith(wantCity));
        if (idx < 0) idx = texts.findIndex((t) => t === nrm(q) || t.startsWith(nrm(q) + ","));
      }
      if (idx < 0) continue;
      const o = opts[idx];
      const picked = o.textContent.trim();
      if (await click(o)) return { ok: true, picked, actual: box.value, via: q };
      seen.push(`clicked "${picked}" but the box reads "${box.value}"`);
    }
    // Nothing that is the place asked for: leave it for the person, never a stranger's first row.
    setNativeValue(box, "");
    return { ok: false, error: "no matching suggestion", typed, tried: queries, seen: seen.slice(0, 6) };
  }

  /** A choice question drawn as a search box with a list ("How did you hear
   *  about Render?" -> Start typing...): open the list, pick the option whose
   *  text is the answer. Unlike location(), never falls back to the first row. */
  async function choose(path, value) {
    const wrap = wrapperOf(path);
    const box = wrap && wrap.querySelector("input[role=combobox], .ashby-application-form-input-autocomplete");
    if (!box) return { ok: false, error: "dropdown not found" };
    const want = nrm(value);
    const options = () => [...document.querySelectorAll("[role=listbox] [role=option], .ashby-application-form-input-autocomplete-popup-result")]
      .filter((o) => o.offsetParent !== null && !/^no (results|matches|options)/i.test(o.textContent.trim()));
    const find = (opts) => { const t = opts.map((o) => nrm(o.textContent)); let i = t.indexOf(want); if (i < 0) i = t.findIndex((x) => x.startsWith(want) || want.startsWith(x) && x.length > 3); if (i < 0) i = t.findIndex((x) => x.includes(want)); return i < 0 ? null : opts[i]; };
    let opts = [];
    // 1. Open the whole list (toggle button or a click), as a person would.
    box.focus();
    box.click();
    wrap.querySelector("button")?.click();
    for (let i = 0; i < 20 && !(opts = options()).length; i++) await sleep(100);
    let opt = find(opts);
    // 2. Not in view: type the answer to filter the list.
    if (!opt) {
      setNativeValue(box, "");
      let typed = "";
      for (const ch of String(value).slice(0, 40)) { typed += ch; setNativeValue(box, typed); await sleep(35); }
      for (let i = 0; i < 25 && !(opt = find(opts = options())); i++) await sleep(100);
    }
    if (!opt) return { ok: false, error: "option not in the list", seen: opts.slice(0, 8).map((o) => o.textContent.trim()) };
    opt.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    opt.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    opt.click();
    await sleep(300);
    return { ok: !!box.value?.trim(), picked: opt.textContent.trim(), actual: box.value };
  }

  /** Education History: one block per school (newest first), "+ Add
   *  Education" for more. School is a search box; Degree and Field of Study
   *  are text; the dates are plain <select>s ("Month...", "Year...").
   *  entries = [{ school, degree, field, start: {year, month}, end, current }] */
  async function education(path, entries) {
    const wrap = wrapperOf(path);
    if (!wrap) return { ok: false, error: "education field not found" };
    const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const blocks = () => [...wrap.querySelectorAll("[class*='repeatableEducationEntry'], [class*='EducationEntry']")];
    const pickSelect = (sel, label) => {
      if (!sel || !label) return false;
      const o = [...sel.options].find((x) => nrm(x.textContent) === nrm(label));
      if (!o) return false;
      Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set.call(sel, o.value);
      sel.dispatchEvent(new Event("input", { bubbles: true }));
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };
    const options = () => [...document.querySelectorAll("[role=listbox] [role=option], [role=option]")].filter((o) => o.offsetParent !== null && !/^no (results|matches|options)/i.test(o.textContent.trim()));
    const log = [];
    let schoolsDone = 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (i >= blocks().length) {
        const add = [...wrap.querySelectorAll("button")].find((b) => /add education/i.test(b.textContent || ""));
        if (!add) break;
        add.click();
        for (let k = 0; k < 20 && blocks().length <= i; k++) await sleep(100);
        if (blocks().length <= i) break;
      }
      const b = blocks()[i];
      // School: type, then pick the closest name; shorter searches if none.
      const box = b.querySelector("input[role=combobox]");
      if (box && !box.value.trim() && e.school) {
        const want = nrm(e.school);
        const words = want.split(" ");
        const score = (o) => { const have = new Set(nrm(o.querySelector("p, span, div")?.textContent || o.textContent).replace(/[^a-z0-9 ]/g, " ").split(/\s+/)); return words.filter((w) => have.has(w.replace(/[^a-z0-9]/g, ""))).length / words.length; };
        let best = null;
        for (const term of [e.school, words.slice(0, 3).join(" "), words.slice(0, 2).join(" ")]) {
          box.focus(); box.click();
          setNativeValue(box, "");
          let typed = "";
          for (const ch of term.slice(0, 40)) { typed += ch; setNativeValue(box, typed); await sleep(30); }
          let opts = [];
          for (let k = 0; k < 30 && !(opts = options()).length; k++) await sleep(100);
          await sleep(300);
          opts = options();
          const ranked = opts.map((o) => ({ o, s: score(o), exact: nrm(o.textContent).startsWith(want) })).sort((a, z) => (z.exact - a.exact) || (z.s - a.s));
          if (ranked[0] && (ranked[0].exact || ranked[0].s >= 0.75)) { best = ranked[0].o; break; }
        }
        // The campus is not on the list but its university system is ("California State University, East Bay"
        // on a list with only "California State University System", Revin 2026-12-07): the system's own entry.
        if (!best) {
          const sys = String(e.school).match(/^(.*?\b(?:State University|University of [A-Z][\w.]+(?: [A-Z][\w.]+)?|University))\s*(?:,|–|—| - | at )\s*\S/);
          const base = sys ? nrm(sys[1]) : "";
          if (base && base.split(" ").length >= 2) {
            box.focus(); box.click();
            setNativeValue(box, "");
            let typed = "";
            for (const ch of sys[1].slice(0, 40)) { typed += ch; setNativeValue(box, typed); await sleep(30); }
            let opts = [];
            for (let k = 0; k < 30 && !(opts = options()).length; k++) await sleep(100);
            await sleep(300);
            const name = (o) => nrm(o.querySelector("p, span, div")?.textContent || o.textContent).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
            best = options().find((o) => name(o) === `${base} system` || name(o) === base || (name(o).startsWith(base) && /\bsystem\b/.test(name(o)) && name(o).split(" ").length <= base.split(" ").length + 2)) || null;
          }
        }
        if (best) {
          best.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          best.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          best.click();
          await sleep(300);
        }
        log.push(`school ${e.school}: ${box.value.trim() ? "picked " + box.value.trim() : "not in the list"}`);
      }
      if (box?.value.trim()) schoolsDone++;
      // Degree is "...-degree" ("e.g. Bachelor of Science"), Field of Study "...-major".
      const text = (re, v) => { const el = [...b.querySelectorAll("input[type=text], input:not([type])")].find((x) => x.getAttribute("role") !== "combobox" && re.test(`${x.id.split("-").pop()} ${x.placeholder}`)); if (el && v && !el.value.trim()) setNativeValue(el, v); };
      text(/^degree\b|bachelor/i, e.degree);
      text(/^major\b|field of study|computer science/i, e.field);
      const sels = [...b.querySelectorAll("select")];
      // A year alone makes Ashby put in the current month: with no month on
      // the resume, the school year's own (start August, end May).
      const date = (selM, selY, d, dflt) => { if (!d) return; pickSelect(selM, MON[(d.month || dflt) - 1]); pickSelect(selY, String(d.year)); };
      date(sels[0], sels[1], e.start, 8);
      const cur = b.querySelector("input[type=checkbox]");
      if (e.current && cur && !cur.checked) cur.click();
      else date(sels[2], sels[3], e.end, 5);
      await sleep(200);
    }
    return { ok: schoolsDone > 0, log };
  }

  /** Visible validation messages after a submit attempt (best effort). */
  /** What the board itself is complaining about, per field. Ashby renders
   *  field errors inside the field wrapper (hashed _error_ classes, role=alert)
   *  and marks inputs aria-invalid; form-level errors have no wrapper. */
  function errors() {
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll("[role=alert], [aria-invalid=true], [class*='_error'], [class*='Error'], [class*='-error'], .ashby-application-form-field-error")) {
      if (el.offsetParent === null) continue;
      const wrap = el.closest("[data-field-path]");
      const path = wrap?.dataset.fieldPath || null;
      let text = el.getAttribute("aria-invalid") === "true" && !el.textContent.trim() ? "this field is not valid" : el.textContent.replace(/\s+/g, " ").trim();
      if (!text || text.length > 200) continue;
      // Skip the label itself when a wrapper carries an error class.
      if (wrap && text === (wrap.querySelector("label")?.textContent || "").replace(/\s+/g, " ").trim()) continue;
      const key = path + "|" + text;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ path, label: wrap ? (wrap.querySelector("label")?.textContent || "").replace(/\*|\s+/g, " ").trim() : "", text: text.slice(0, 160) });
    }
    // The browser's own check ("Please fill out this field") shows a bubble
    // that is not in the page: read it from the box itself.
    // A box the page already shows as answered (an uploaded resume whose
    // input was emptied after the upload) is not a problem.
    const form = document.querySelector(".ashby-application-form-container") || document;
    let filled = new Set();
    try { filled = new Set(scan().filter((d) => d.filled).map((d) => d.id)); } catch (_) { /* keep all */ }
    for (const el of form.querySelectorAll("input:invalid, textarea:invalid, select:invalid")) {
      if (el.type === "hidden") continue;
      const wrap = el.closest("[data-field-path]");
      const path = wrap?.dataset.fieldPath || null;
      if (!path || filled.has(path)) continue;
      const text = (el.validationMessage || "this field is not valid").slice(0, 160);
      if (seen.has(path + "|" + text) || out.some((o) => o.path && o.path === path)) continue;
      seen.add(path + "|" + text);
      out.push({ path, label: wrap ? (wrap.querySelector("label")?.textContent || "").replace(/\*|\s+/g, " ").trim() : el.name || "", text });
    }
    // A message for the whole form, right before or after the Submit button
    // ("Something went wrong", "flagged as spam", "try again").
    // Ashby's server turned the last Submit away (content/ashby-net.js).
    const last = (window.__jwNet?.submits || []).slice(-1)[0];
    if (last && !last.ok && Date.now() - last.at < 5 * 60 * 1000) out.push({ path: null, label: "form", text: `Ashby replied ${last.status || "with no answer"}: ${last.errors.join("; ") || "no reason given"}`.slice(0, 240) });
    const text = nearSubmit();
    const m = text.match(/[^.!]*(went wrong|try again|could not|couldn't|unable to|failed|flagged|spam|not accepted|error)[^.!]*[.!]?/i);
    if (m && m[0].length < 240) out.push({ path: null, label: "form", text: m[0].trim().slice(0, 200) });
    return out;
  }

  // The text of the few elements around the Submit button that are not questions.
  function nearSubmit() {
    const btn = [...document.querySelectorAll("button")].find((b) => /submit application|^submit$/i.test((b.textContent || "").trim()));
    if (!btn) return "";
    const parts = [];
    const take = (n) => { if (n && !n.matches("[data-field-path]") && !n.querySelector("[data-field-path]")) parts.push(n.innerText || ""); };
    for (let n = btn.previousElementSibling, k = 0; n && k < 3; n = n.previousElementSibling, k++) take(n);
    for (let n = btn.nextElementSibling, k = 0; n && k < 3; n = n.nextElementSibling, k++) take(n);
    for (const a of document.querySelectorAll("[role=alert], [role=status], [class*='toast' i]")) if (!a.closest("[data-field-path]")) parts.push(a.innerText || "");
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  /** Still sending: a submit request without its reply, or the button busy. */
  function sending() {
    if ((window.__jwNet?.pending || 0) > 0) return true;
    const btn = [...document.querySelectorAll("button")].find((b) => /submit/i.test((b.textContent || "").trim()));
    return !!btn && (btn.disabled || /submitting|sending/i.test(btn.textContent || "") || btn.getAttribute("aria-busy") === "true");
  }

  // What the page looks like after a refused Submit, for the log.
  function afterSubmit() {
    const btn = [...document.querySelectorAll("button")].find((b) => /submit|submitting/i.test((b.textContent || "").trim()));
    const invalid = [...document.querySelectorAll("input:invalid, textarea:invalid, select:invalid")].filter((e) => e.type !== "hidden").map((e) => e.closest("[data-field-path]")?.dataset.fieldPath || e.name || e.id || e.type);
    const near = nearSubmit().slice(0, 200);
    const subs = (window.__jwNet?.submits || []).map((x) => `${x.op || "?"} ${x.status}${x.ok ? " ok" : ""}${x.errors.length ? " " + x.errors.join(" | ") : ""} [${x.snippet.slice(0, 160)}]`);
    return `submit replies: ${window.__jwNet ? (subs.length ? subs.join("; ").slice(0, 300) : "none sent") : "not watched"}; button "${(btn?.textContent || "none").trim().slice(0, 30)}"${btn?.disabled ? " disabled" : ""}; invalid boxes: ${invalid.length ? invalid.slice(0, 5).join(", ") : "none"}; near button: ${near || "(nothing)"}; url ${window.location.pathname.slice(-40)}`;
  }

  // Confirmation words counted only where a board puts them, never inside the
  // job description or the form itself (2026-12-05: a description reading
  // "Thanks for applying!" made a refused Submit look submitted). all: every
  // visible match; outside: matches outside `skip`.
  function thanksOnPage(re, skip) {
    const out = { all: 0, outside: 0, nodes: [] };
    if (!document.body) return out;
    const seen = new Set();
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const p = t.parentElement;
      if (!p || seen.has(p) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName)) continue;
      const txt = (p.textContent || "").length < 400 ? p.textContent : t.nodeValue;
      if (!txt || !re.test(txt)) continue;
      seen.add(p);
      if (!p.getClientRects().length) continue;
      out.all++;
      if (!skip || !p.closest(skip)) { out.outside++; out.nodes.push(p); }
    }
    return out;
  }
  const THANKS = /your application (was|has been) (successfully )?submitted|application submitted successfully|thank(s| you) for (applying|your application)/i;
  const NOT_CONFIRMATION = ".ashby-application-form-container, .ashby-job-posting-left-pane, [class*='description' i], [class*='jobPosting' i]:not([class*='success' i]), form, #jw-notify, #jw-hl";
  const thanksAtStart = thanksOnPage(THANKS, NOT_CONFIRMATION);
  function submitted() {
    // The form being gone is not enough on its own: Ashby's Overview tab, a
    // re-render or an error page also remove it, and the job was then recorded
    // as submitted and never retried (review, 2026-11-12). It counts when the
    // submit request was seen to succeed, or when nothing is watching requests.
    const formGone = !document.querySelector(".ashby-application-form-container");
    const net = window.__jwNet;
    const sentOk = !!net && (net.submits || []).some((x) => x.ok);
    return (formGone && (sentOk || !net))
      || /success|submitted|thank/i.test(window.location.href)
      || !!document.querySelector(".ashby-application-success, [class*='successContainer'], [class*='_success_']")
      // The green banner some boards show in place of the form (Harvey,
      // 2026-11-02): outside the form and the posting's text, or new since
      // this helper loaded (before the fill).
      || thanksNow();
  }
  function thanksNow() {
    const now = thanksOnPage(THANKS, NOT_CONFIRMATION);
    return now.outside > thanksAtStart.outside || now.all > thanksAtStart.all;
  }

  window.__jwAshby = { scan, scrollTo, fillText, validate, setFile, yesNo, radio, checkboxes, date, location, choose, education, errors, submitted, sending, afterSubmit, phone };
})();
