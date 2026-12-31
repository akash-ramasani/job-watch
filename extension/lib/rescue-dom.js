// lib/rescue-dom.js — MAIN-world helpers for the AI rescue of a stuck field.
//
// snapshot(question): find the field block whose question reads `question`,
// tag every control in it (and any dropdown options open elsewhere on the
// page) with data-jw-ref="rN", and return a small, cleaned copy of its HTML,
// whether it is mandatory (a "*" by the question, or required/aria-required),
// and whether it already holds an answer.
// act(steps): run the steps the AI chose on those refs (click, type, select,
// check, uncheck, key), like a person would.
// valueOf(question): the answer the field holds now, as text ("" if none).
// Also loaded in the content scripts' own world, where
// it reads the same DOM.

(function () {
  if (window.__jwRescueDom) return;

  const sleep = (ms) => (window.__jwMainWait ? window.__jwMainWait(ms) : window.__jwWait ? window.__jwWait(ms) : new Promise((r) => setTimeout(r, ms)));
  const nrm = (s) => String(s || "").replace(/[*✱]/g, " ").replace(/\s+/g, " ").trim().toLowerCase().replace(/[:?]$/, "");
  const CONTROL = "input:not([type=hidden]), select, textarea, button, [role=combobox], [role=listbox], [role=option], [role=radio], [role=checkbox], [role=button], [contenteditable=true]";
  const PLACEHOLDER = /^[-–—\s]*(select( one| an option|\.\.\.|…)?|choose( one| an option)?|please (select|choose)( one)?|none selected|search)?[-–—\s]*$/i;

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /** The smallest block that holds the question text and its controls. */
  function findBlock(question) {
    const want = nrm(question);
    if (!want) return null;
    const heads = [...document.querySelectorAll("label, legend, span, div, p, h3, h4, h5")]
      .filter((e) => e.children.length <= 4 && e.textContent.length < want.length + 80)
      // A short name also finds its fuller label: "Location" -> "Location (City)" (Greenhouse, 21 forms).
      .filter((e) => { const t = nrm(e.textContent); return t === want || (want.length > 12 && (t.startsWith(want) || want.startsWith(t) && t.length > 12)) || (t.startsWith(want) && /^\s*[(:*]/.test(t.slice(want.length)) && t.length <= want.length + 30); });
    // An answer option that reads like the question ("LinkedIn" under "How
    // did you hear about us?") is not the question: question labels first,
    // exact text before partial, options only when nothing else matches.
    const isOption = (e) => !!(e.querySelector?.("input[type=radio], input[type=checkbox]")
      || (e.htmlFor && document.getElementById(e.htmlFor)?.matches?.("input[type=radio], input[type=checkbox]"))
      || e.closest?.("label")?.querySelector("input[type=radio], input[type=checkbox]")
      || e.closest?.("[role=option], [role=radio], [role=checkbox]"));
    const rank = (e) => (isOption(e) ? 2 : 0) + (nrm(e.textContent) === want ? 0 : 1);
    heads.sort((a, b) => rank(a) - rank(b));
    // The same question can sit on the page more than once ("End date month"
    // in each Employment block and in Education): the one still empty and
    // not greyed out is the one to fix.
    const blocks = [];
    for (const h of heads) { const b = blockOf(h); if (b && !blocks.includes(b)) blocks.push(b); }
    const open = (b) => !filledOf(b) && [...b.querySelectorAll("input, select, textarea")].some((c) => !c.disabled && !c.closest("[aria-disabled='true'], [class*='is-disabled']"));
    return blocks.find(open) || blocks[0] || null;
  }

  /** Text (question + chosen answer) of the nearest earlier block that holds a form control. */
  function prevQuestionText(block) {
    for (let node = block, up = 0; node && node !== document.body && up < 5; node = node.parentElement, up++) {
      for (let sib = node.previousElementSibling, k = 0; sib && k < 4; sib = sib.previousElementSibling, k++) {
        if (!sib.querySelector?.(CONTROL)) continue;
        const t = (sib.innerText || sib.textContent || "").replace(/\s+/g, " ").trim();
        // A ticked radio or box shows no answer in the text: name it.
        const ticked = [...sib.querySelectorAll("input[type=radio]:checked, input[type=checkbox]:checked")]
          .map((c) => (c.labels?.[0]?.textContent || c.closest("label")?.textContent || c.value || "").replace(/\s+/g, " ").trim()).filter(Boolean);
        if (t.length > 8) return `${t.slice(-400)}${ticked.length ? ` (chosen: ${ticked.join(", ")})` : ""}`;
      }
    }
    return "";
  }

  /** The smallest block around a question heading that holds its controls. */
  function blockOf(h) {
    let node = h;
    for (let k = 0; node && k < 6 && node !== document.body; k++, node = node.parentElement) {
      const controls = [...node.querySelectorAll(CONTROL)].filter((c) => visible(c) || c.type === "radio" || c.type === "checkbox");
      if (!controls.length) continue;
      // One question per block: stop before swallowing the next questions.
      // (Option labels wrapping a checkbox or radio are answers, not questions.)
      const questions = [...node.querySelectorAll("label, legend")].filter((l) => !l.querySelector("input, select, textarea")
        && !(l.htmlFor && document.getElementById(l.htmlFor)?.matches?.("input[type=radio], input[type=checkbox]"))).length;
      // A long <select>'s options are not the block's own text.
      let textLen = node.textContent.length;
      for (const sel of node.querySelectorAll("select")) textLen -= sel.textContent.length;
      if (textLen > 4000 || questions > 12) break;
      return node;
    }
    return null;
  }

  function requiredOf(block, question) {
    if (block.querySelector("[required], [aria-required=true]")) return true;
    const head = [...block.querySelectorAll("label, legend, span, div, p")].find((e) => nrm(e.textContent).startsWith(nrm(question).slice(0, 20)));
    if (/[*✱]/.test(head ? head.textContent : block.textContent.slice(0, question.length + 40))) return true;
    // A star drawn by the stylesheet is not in the text (Ashby: a "required"
    // class on the label and a ::after "*"; EvenUp, 2026-12-05, read as optional).
    for (const e of [head, ...block.querySelectorAll("label, legend")].filter(Boolean).slice(0, 6)) {
      if (/(^|[\s_-])required([\s_-]|$)/i.test(String(e.className || ""))) return true;
      try { if (/[*✱]/.test(`${getComputedStyle(e, "::after").content}${getComputedStyle(e, "::before").content}`)) return true; } catch (_) { /* no styles */ }
    }
    return false;
  }

  /** The choice an Ashby search box holds ("Where are you located?", "How did you hear about us?"). Ashby keeps the
   *  chosen suggestion as the box's text and empties the box when it loses focus with nothing chosen, so a box with
   *  text that is closed or not being typed in holds the choice. Any other picker's search box holds typing, not the
   *  choice. Bland, 2026-12-30: the location was filled right, the check before Submit read it as empty, and the
   *  repair cleared the box to search again and never got it back. */
  function ashbyPick(el) {
    if (!el || el.tagName !== "INPUT" || (el.getAttribute("role") !== "combobox" && !el.hasAttribute("aria-autocomplete"))) return "";
    const ashby = (el.classList && el.classList.contains("ashby-application-form-input-autocomplete"))
      || (/(^|\.)ashbyhq\.com$/i.test(String(window.location?.hostname || "")) && !!el.closest("[data-field-path]"));
    if (!ashby) return "";
    if (el.getAttribute("aria-expanded") === "true" && document.activeElement === el) return "";
    return String(el.value || "").trim();
  }

  function filledOf(block) {
    for (const el of block.querySelectorAll("input, select, textarea")) {
      if (el.type === "hidden" || el.type === "file" || el.type === "submit" || el.type === "button") continue;
      if ((el.type === "radio" || el.type === "checkbox") && el.checked) return true;
      if (el.tagName === "SELECT" && el.value && !PLACEHOLDER.test(el.options[el.selectedIndex]?.textContent || "")) return true;
      if (!["radio", "checkbox"].includes(el.type) && el.tagName !== "SELECT" && el.getAttribute("role") !== "combobox" && el.value?.trim()) return true;
      if (ashbyPick(el)) return true;
    }
    // Custom pickers show the chosen value next to the box.
    if (block.querySelector("[class*=single-value i], [class*=singleValue], [class*=multi-value i], [class*=multiValue], [data-automation-id=selectedItem], [aria-selected=true][role=option]")) return true;
    // Text typed into a picker's search box is not a choice.
    return false;
  }

  const KEEP = new Set(["id", "name", "type", "role", "placeholder", "value", "for", "checked", "selected", "disabled", "required", "data-jw-ref", "href", "maxlength", "multiple"]);
  function cleanHtml(root) {
    const clone = root.cloneNode(true);
    clone.querySelectorAll("script, style, svg, img, noscript, iframe, link, meta").forEach((n) => n.remove());
    const walk = (el) => {
      for (const a of [...el.attributes]) if (!KEEP.has(a.name) && !a.name.startsWith("aria-")) el.removeAttribute(a.name);
      for (const c of el.children) walk(c);
    };
    walk(clone);
    // A long list (every university) is cut to its ends; any option can still be
    // chosen by its exact text with "select".
    for (const sel of clone.querySelectorAll("select")) {
      const opts = [...sel.querySelectorAll("option")];
      if (opts.length <= 80) continue;
      opts.slice(40, -20).forEach((o) => o.remove());
      sel.setAttribute("data-options-shown", `first 40 and last 20 of ${opts.length}`);
    }
    // A long open list inside the field (Greenhouse's 333 disciplines) is cut to its first 10, as the note under
    // the HTML says: whole, it filled the 12,000 characters and hid the rest.
    for (const lb of clone.querySelectorAll("[role=listbox]")) {
      const opts = [...lb.querySelectorAll("[role=option]")];
      if (opts.length > 10) opts.slice(10).forEach((o) => o.remove());
    }
    // Current values, which live in properties rather than attributes.
    const live = root.querySelectorAll("input, select, textarea");
    clone.querySelectorAll("input, select, textarea").forEach((n, i) => {
      const src = live[i];
      if (!src) return;
      if (src.type === "radio" || src.type === "checkbox") { if (src.checked) n.setAttribute("checked", ""); }
      else if (src.tagName !== "SELECT" && src.value) n.setAttribute("value", src.value.slice(0, 200));
    });
    return clone.outerHTML.replace(/\s+/g, " ").replace(/>\s+</g, "><");
  }

  const OPTION = "[role=listbox] [role=option], [role=menu] [role=menuitem], [data-automation-id=promptOption], [class*=option i][id*=option i]";
  const shownOptions = (block) => [...document.querySelectorAll(OPTION)]
    .filter((o) => visible(o) && !/^no (options|results|matches)/i.test(o.textContent.trim()));
  /** A search-as-you-type list whose options are not on the page until it
   *  opens (Greenhouse's "Current Location:" at Ooma: the AI saw an empty box
   *  holding the typed "San Francisco, California, United States" and "No
   *  options", 2026-11-13): clear the typed search and open it, so the AI
   *  sees the real options and their format. */
  async function openList(block) {
    if (shownOptions(block).length) return "";
    const box = block.querySelector("input[role=combobox], [role=combobox] input, input[aria-autocomplete], [aria-haspopup=listbox], button[aria-haspopup]");
    if (!box) return "";
    // What was typed and found nothing: the AI is told, so it narrows or picks the closest option instead of
    // typing the same thing every round (InterSystems' Discipline had no "Computer Science", 2026-12-08).
    // An Ashby box holding its choice is not a missed search: clearing it lost Bland's location (2026-12-30).
    if (ashbyPick(box)) return "";
    const missed = box.tagName === "INPUT" ? box.value.trim() : "";
    if (missed) setNative(box, "");
    box.focus();
    realClick(box);
    // The extension's timed wait, not the page's: in a tab hidden for a while Chrome runs page timers about once a
    // minute, and these eleven waits took ~11 minutes, past the job's timeout (Blank Metal, Perplexity, OpenArt,
    // 2026-12-05..08).
    for (let i = 0; i < 10 && !shownOptions(block).length; i++) await sleep(100);
    if (!shownOptions(block).length && box.tagName === "INPUT") { press(box, "ArrowDown"); await sleep(400); }
    return missed;
  }

  async function snapshot(question) {
    const block = findBlock(question);
    if (!block) return { ok: false, error: "field not found on the page" };
    const missed = await openList(block).catch(() => "");
    document.querySelectorAll("[data-jw-ref]").forEach((e) => e.removeAttribute("data-jw-ref"));
    let n = 0;
    const tag = (el) => { if (!el.hasAttribute("data-jw-ref")) el.setAttribute("data-jw-ref", `r${n++}`); };
    block.querySelectorAll(CONTROL).forEach(tag);
    block.querySelectorAll("label").forEach(tag);
    // Options of a dropdown this field opened (often rendered elsewhere on the
    // page): all of them when there are 10 or fewer; else the first 10 and how
    // many there are, so the AI sees the format and types to narrow the list.
    const all = shownOptions(block).filter((o) => !block.contains(o) || o.closest("[role=listbox]"));
    const open = all.slice(0, all.length > 10 ? 10 : all.length);
    open.forEach(tag);
    let html = cleanHtml(block);
    // A follow-up ("If yes, please explain.") means nothing alone: the question
    // just before it and its answer go along (Humana's "If yes" got a
    // sponsorship story after "Have you worked for Humana? No", 2026-11-11).
    if (/^\s*(if (yes|no|so|applicable)\b|please (explain|provide|describe|specify|list)\b|explain\b|details?\b)/i.test(question)) {
      const before = prevQuestionText(block);
      if (before) html = `<!-- the question just before this one on the form, with its answer: ${before.replace(/--/g, "-")} -->\n${html}`;
    }
    if (missed) html += `\n<!-- typing "${missed.replace(/--/g, "-").slice(0, 120)}" in this box found no option: the list has no such entry. Type one shorter word of it (for example its first word) to see what the list does have, then click the closest one -->`;
    if (open.length) html += `\n<!-- open dropdown options: ${all.length > 10 ? `the first 10 of ${all.length}; this is their format. To pick one not shown, type part of it in the box to narrow the list, then click it` : `all ${all.length}; pick the one that fits, as written`} -->\n<ul>${open.map((o) => `<li data-jw-ref="${o.getAttribute("data-jw-ref")}">${o.textContent.replace(/\s+/g, " ").trim().slice(0, 140)}</li>`).join("")}</ul>`;
    return { ok: true, html: html.slice(0, 12000), required: requiredOf(block, question), filled: filledOf(block), refs: n };
  }

  function setNative(node, value) {
    const proto = node.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : node.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    const old = node.value;
    if (setter) setter.call(node, value); else node.value = value;
    if (node._valueTracker) node._valueTracker.setValue(old);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function realClick(el) {
    // While JobWatch's check before Submit walks the form it alone moves the
    // page: the field is already in the middle, so only a nudge if needed.
    el.scrollIntoView({ block: document.documentElement.hasAttribute("data-jw-verifying") ? "nearest" : "center" });
    const r = el.getBoundingClientRect();
    const opt = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) el.dispatchEvent(new (t.startsWith("pointer") ? PointerEvent : MouseEvent)(t, opt));
    el.click();
  }
  function press(el, key) {
    const code = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Tab: 9, " ": 32 }[key] || 0;
    for (const type of ["keydown", "keypress", "keyup"]) el.dispatchEvent(new KeyboardEvent(type, { key, code: key === " " ? "Space" : key, keyCode: code, which: code, bubbles: true, cancelable: true }));
  }

  async function act(steps) {
    const log = [];
    for (const s of steps || []) {
      const el = document.querySelector(`[data-jw-ref="${CSS.escape(String(s.ref))}"]`);
      if (!el) { log.push(`${s.ref}: gone`); continue; }
      // Never undo an attached file: a remove / delete / replace control next
      // to an upload (the resume's trash icon) is off limits to the rescue.
      const ctl = el.closest("button, [role=button], a") || el;
      const said = `${ctl.textContent || ""} ${ctl.getAttribute("aria-label") || ""} ${ctl.getAttribute("title") || ""}`;
      const nearFile = !!ctl.closest("[data-field-path], .field, div")?.querySelector("input[type=file]") || /\.(pdf|docx?)\b/i.test(ctl.parentElement?.textContent || "");
      if (s.op === "click" && nearFile && (/remove|delete|trash|clear|replace/i.test(said) || (!said.trim() && ctl.querySelector("svg")))) { log.push(`${s.ref}: refused (would remove an attached file)`); continue; }
      try {
        if (s.op === "click") realClick(el);
        else if (s.op === "type") {
          const node = el.matches("input, textarea") ? el : el.querySelector("input, textarea") || el;
          // Pickers open on a press plus focus; a background tab may never send focus.
          realClick(node);
          node.focus();
          node.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
          node.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
          setNative(node, "");
          let typed = "";
          for (const ch of String(s.text || "")) { typed += ch; setNative(node, typed); await sleep(12); }
          node.dispatchEvent(new Event("change", { bubbles: true }));
        } else if (s.op === "select") {
          const sel = el.tagName === "SELECT" ? el : el.querySelector("select");
          if (sel) {
            const want = nrm(s.text);
            const o = [...sel.options].find((x) => nrm(x.textContent) === want) || [...sel.options].find((x) => nrm(x.textContent).startsWith(want));
            if (o) { setNative(sel, o.value); sel.dispatchEvent(new Event("change", { bubbles: true })); } else log.push(`${s.ref}: no option "${s.text}"`);
          } else realClick(el);
        } else if (s.op === "check" || s.op === "uncheck") {
          const box = el.matches("input") ? el : el.querySelector("input[type=checkbox], input[type=radio]") || el;
          const want = s.op === "check";
          if (box.checked !== want) { realClick(box.closest("label") || box); await sleep(150); if (box.checked !== want) realClick(box); }
        } else if (s.op === "key") press(el, String(s.text || "Enter"));
        log.push(`${s.op} ${s.ref}: ok`);
      } catch (e) { log.push(`${s.op} ${s.ref}: ${e.message}`); }
      await sleep(400);
    }
    return { ok: true, log };
  }

  function valueOf(question) {
    const block = findBlock(question);
    if (!block) return "";
    const out = [];
    const labelOf = (el) => (el.labels?.[0]?.textContent || el.closest("label")?.textContent || el.getAttribute("aria-label") || el.value || "").replace(/\s+/g, " ").trim();
    for (const el of block.querySelectorAll("input, select, textarea")) {
      if (["hidden", "file", "submit", "button", "password"].includes(el.type)) continue;
      if (el.type === "radio" || el.type === "checkbox") { if (el.checked) out.push(labelOf(el)); continue; }
      if (el.tagName === "SELECT") { const t = el.options[el.selectedIndex]?.textContent?.trim() || ""; if (el.value && !PLACEHOLDER.test(t)) out.push(t); continue; }
      // A picker's search box holds typing, not the choice (Ashby's holds the choice: ashbyPick).
      if (ashbyPick(el)) { out.push(ashbyPick(el)); continue; }
      if (el.getAttribute("role") === "combobox" || el.closest("[class*=select__] , [class*=Select]")) continue;
      if (el.value?.trim()) out.push(el.value.trim());
    }
    for (const el of block.querySelectorAll("[class*=single-value i], [class*=singleValue], [class*=multi-value__label i], [class*=multiValue] [class*=label i], [data-automation-id=selectedItem]")) {
      if (el.closest(".phone-input__country, .iti__country-container")) continue;
      const t = el.textContent.replace(/\s+/g, " ").trim();
      if (t) out.push(t);
    }
    return [...new Set(out.filter(Boolean))].join("; ").slice(0, 300);
  }

  /** Every question on the page with the answer it holds now, in page order:
   *  [{ question, answer, required }] for the review before Submit. File
   *  boxes, option labels and hidden blocks are left out. */
  function formAnswers() {
    const out = [];
    const seen = new Set();
    const heads = [...document.querySelectorAll("label, legend")].filter((h) => !h.querySelector("input, select, textarea")
      && !(h.htmlFor && document.getElementById(h.htmlFor)?.matches?.("input[type=radio], input[type=checkbox], input[type=file]")));
    for (const h of heads) {
      const question = String(h.textContent || "").replace(/[*✱]/g, " ").replace(/\s+/g, " ").trim();
      if (!question || question.length > 1200) continue;
      const own = h.htmlFor && document.getElementById(h.htmlFor);
      const block = blockOf(h);
      if (!block || seen.has(block) || !visible(block)) continue;
      if (own && own.type === "file") continue;
      if (block.querySelector("input[type=file]") && !block.querySelector("textarea, select, input[type=text]")) continue;
      seen.add(block);
      out.push({ question: question.slice(0, 600), answer: valueIn(block), required: requiredOf(block, question) });
      if (out.length >= 120) break;
    }
    return out;
  }
  /** The answer a block holds (like valueOf, for a block already found, and
   *  not cut at 300 characters: the review must see a long answer whole). */
  function valueIn(block) {
    const vals = [];
    for (const el of block.querySelectorAll("input, select, textarea")) {
      if (["hidden", "file", "submit", "button", "password"].includes(el.type)) continue;
      // A checked box's own label ("Yes", "LinkedIn"); a box with no words of
      // its own (Ashby's Yes/No keeps a hidden one whose value is "on") is
      // read from its buttons below, never as "on".
      if (el.type === "radio" || el.type === "checkbox") {
        if (!el.checked) continue;
        const t = (el.labels?.[0]?.textContent || el.closest("label")?.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
        if (t) vals.push(t);
        else if (el.value && !/^(on|off|true|false|\d+)$/i.test(el.value)) vals.push(el.value);
        continue;
      }
      if (el.tagName === "SELECT") { const t = el.options[el.selectedIndex]?.textContent?.trim() || ""; if (el.value && !PLACEHOLDER.test(t)) vals.push(t); continue; }
      // A picker's search box holds typing, not the choice (Ashby's holds the choice: ashbyPick).
      if (ashbyPick(el)) { vals.push(ashbyPick(el)); continue; }
      if (el.getAttribute("role") === "combobox" || el.closest("[class*=select__] , [class*=Select]")) continue;
      if (el.value?.trim()) vals.push(el.value.trim());
    }
    for (const el of block.querySelectorAll("[class*=single-value i], [class*=singleValue], [class*=multi-value__label i], [class*=multiValue] [class*=label i], [data-automation-id=selectedItem]")) {
      // The phone's Country picker ("+1") is not part of the phone answer.
      if (el.closest(".phone-input__country, .iti__country-container")) continue;
      vals.push(el.textContent.replace(/\s+/g, " ").trim());
    }
    // Toggle buttons: Ashby's Yes/No ("_active_"), aria-pressed, role=radio.
    for (const el of block.querySelectorAll("button[aria-pressed=true], [role=radio][aria-checked=true], [class*=_yesno_] button[class*=_active], [class*=yesno] button[class*=active]")) vals.push(el.textContent.replace(/\s+/g, " ").trim());
    return [...new Set(vals.filter(Boolean))].join("; ").slice(0, 1500);
  }

  window.__jwRescueDom = { snapshot, act, valueOf, formAnswers };
})();
