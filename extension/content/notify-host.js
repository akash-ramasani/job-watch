// notify-host.js — the top page's side of the JobWatch card when the form is in a frame (see content/notify.js).
//
// Put in the tab's top page by the background, after content/notify.js, the first time a framed form asks for the
// card (JW_CARD). It draws what it is told (JW_CARD_DRAW: the method of __jwNotify and its arguments) and, when a
// button on the card is pressed, tells the background which handler in which frame to run (JW_CARD_CLICK).
(function () {
  "use strict";
  if (window.__jwCardHost) return;
  window.__jwCardHost = true;

  /** A handler's id back into a function that asks the frame to run it. */
  const unpack = (v, frameId) => {
    if (v && typeof v === "object" && typeof v.__jwHandler === "string") {
      const id = v.__jwHandler;
      return () => { try { chrome.runtime.sendMessage({ type: "JW_CARD_CLICK", id, frameId }, () => { void chrome.runtime.lastError; }); } catch (_) { /* extension reloaded */ } };
    }
    if (Array.isArray(v)) return v.map((x) => unpack(x, frameId));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x, frameId)]));
    return v;
  };

  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.type !== "JW_CARD_DRAW") return undefined;
    try {
      const fn = window.__jwNotify?.[m.method];
      if (typeof fn !== "function") { reply({ ok: false }); return undefined; }
      fn(...unpack(Array.isArray(m.args) ? m.args : [], m.frameId));
      reply({ ok: true });
    } catch (e) {
      reply({ ok: false, error: String(e?.message || e) });
    }
    return undefined;
  });
})();
