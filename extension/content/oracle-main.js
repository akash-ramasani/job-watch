// oracle-main.js — page-world helper for content/oracle.js (Oracle auto-apply and its test runs), 2026-12-10.
//
// Some Oracle sites (Bank Street, St. Olaf) have no file input on the page for an upload: the button makes one when
// pressed and opens the system file dialog, which an unattended run cannot answer. Only while oracle.js has armed it
// (the data-jw-orc-arm attribute on <html>, set just before it presses such a button): the dialog is not
// opened, and that input is kept in the page (marked data-jw-orc-picked) so oracle.js can attach the file to it.
// Never armed, it does nothing: every other page and every click by the person behaves as before.
(function () {
  "use strict";
  if (window.__jwOrcMain) return;
  window.__jwOrcMain = true;
  const proto = HTMLInputElement.prototype;
  const take = (el) => {
    const root = document.documentElement;
    if (!root || root.getAttribute("data-jw-orc-arm") !== "1" || String(el.type).toLowerCase() !== "file") return false;
    root.removeAttribute("data-jw-orc-arm");
    el.setAttribute("data-jw-orc-picked", "1");
    if (!el.isConnected) { el.style.display = "none"; (document.body || root).appendChild(el); }
    return true;
  };
  const click = proto.click;
  proto.click = function () { if (take(this)) return; return click.apply(this, arguments); };
  if (proto.showPicker) {
    const show = proto.showPicker;
    proto.showPicker = function () { if (take(this)) return; return show.apply(this, arguments); };
  }
})();
