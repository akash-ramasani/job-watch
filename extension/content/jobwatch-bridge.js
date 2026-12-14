/**
 * content/jobwatch-bridge.js
 * Injected into the JobWatch web app.
 * Bridges window.postMessage from the web app to the extension background.
 */

// Note: window.__JW_EXTENSION_INSTALLED__ is set by jobwatch-main.js
// which runs in the page's MAIN world via manifest "world": "MAIN".

// Once per page for this copy of the extension: the background puts this file in again after a reload
// (rebridgeOpenTabs in background.js), and may do so more than once.
if (!window.__jwBridgeOn) {
window.__jwBridgeOn = true;
// The site's header shows this version in the extension dot's tooltip (the DOM is shared with the page; the page's
// own world cannot read the manifest). Set again after a reload re-injects this file, so it is the running copy's.
try { document.documentElement.dataset.jwExtVersion = chrome.runtime.getManifest().version; } catch (_) { /* context gone */ }
window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (!chrome.runtime?.id) return;

  const { type } = event.data || {};

  // ── Auto-apply trigger ────────────────────────────────────────────────────
  if (type === "JOBWATCH_AUTO_APPLY") {
    try {
      chrome.runtime.sendMessage({ type: "AUTO_APPLY", job: event.data.job }, (response) => {
        if (chrome.runtime.lastError) return;
        window.postMessage(
          { type: "JOBWATCH_AUTO_APPLY_ACK", ok: response?.ok ?? false },
          window.location.origin
        );
      });
    } catch (e) {
      console.warn("[JobWatch] Extension was reloaded — please refresh the page.", e.message);
    }
    return;
  }

  // ── Auth sync: web app logged in → sync to extension ─────────────────────
  if (type === "JW_AUTH") {
    try {
      chrome.runtime.sendMessage(
        { type: "JW_AUTH", idToken: event.data.idToken, refreshToken: event.data.refreshToken, uid: event.data.uid, expiresIn: event.data.expiresIn },
        () => { void chrome.runtime.lastError; }
      );
    } catch {}
    return;
  }

  // ── Auth sync: web app logged out → clear extension session ───────────────
  if (type === "JW_LOGOUT") {
    try {
      chrome.runtime.sendMessage({ type: "JW_LOGOUT" }, () => { void chrome.runtime.lastError; });
    } catch {}
    return;
  }

  // ── Ping: web app checks if extension is logged in ────────────────────────
  if (type === "JW_PING") {
    try {
      chrome.runtime.sendMessage({ type: "JW_PING" }, (response) => {
        if (chrome.runtime.lastError) return;
        window.postMessage({ type: "JW_PONG", loggedIn: response?.loggedIn ?? false }, window.location.origin);
      });
    } catch {}
    return;
  }
});
}
