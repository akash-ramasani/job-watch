/**
 * extPush.cjs — telling the extension the moment there is something to apply to (the owner, 2026-12-12).
 *
 * The extension used to read users/{uid}/syncState/applySignal every second to notice a job that just scored
 * (about 75,000 reads a day). Now the server sends a silent web push when it moves that signal: the extension's
 * service worker wakes, fetches its queue, and goes back to reading the signal only now and then, as a net.
 *
 * Web Push with VAPID (Chrome 121+ lets an extension take pushes with no notification shown:
 * developer.chrome.com/docs/extensions/how-to/integrate/web-push). The extension subscribes with PUBLIC_KEY and
 * hands its subscription to registerExtensionPush, which keeps it in users/{uid}/syncState/extPush. The private
 * key is the EXT_PUSH_VAPID_PRIVATE secret. A subscription the push service says is gone (404/410) is dropped.
 */
const PUBLIC_KEY = "BIEVlqt-kaup8gy5RrXHvd5imjO5URCGXnlt585gg0nnxl9XENr6zSznxANVAC1hkmIRIH33cGVqvLSPvRvZJD4";
const SUBJECT = "mailto:noreply@jobwatch.akashramasani.com";
const MAX_SUBS = 4; // a few Chrome profiles at most
const TTL_S = 120; // a push older than this is no use: the extension's slow check finds the job by then

/** A subscription as the browser gives it, or null when it is not one. */
function cleanSubscription(sub) {
  const endpoint = String(sub?.endpoint || "");
  const p256dh = String(sub?.keys?.p256dh || "");
  const auth = String(sub?.keys?.auth || "");
  if (!/^https:\/\/[^\s]+$/.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) return null;
  return { endpoint, keys: { p256dh, auth } };
}

/** The stored list with this subscription in front (one per endpoint, newest first, at most MAX_SUBS). */
function withSubscription(list, sub, atMs) {
  const rest = (Array.isArray(list) ? list : []).filter((s) => s && s.endpoint !== sub.endpoint);
  return [{ ...sub, at: atMs }, ...rest].slice(0, MAX_SUBS);
}

/**
 * Sends { type, n } to every subscription of the person. Never throws. deps: { db, privateKey, webpush, log }.
 * Returns { sent, dropped }.
 */
async function pushToExtension(uid, payload, { db, privateKey, webpush = require("web-push"), log = () => {} } = {}) {
  if (!uid || !privateKey) return { sent: 0, dropped: 0 };
  const ref = db.collection("users").doc(uid).collection("syncState").doc("extPush");
  let subs = [];
  try { subs = (await ref.get()).data()?.subs || []; } catch (e) { log("read failed", e?.message); return { sent: 0, dropped: 0 }; }
  if (!subs.length) return { sent: 0, dropped: 0 };
  const body = JSON.stringify({ ...payload, at: Date.now() });
  const gone = [];
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, { TTL: TTL_S, urgency: "high", vapidDetails: { subject: SUBJECT, publicKey: PUBLIC_KEY, privateKey } });
      sent++;
    } catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
      else log("send failed", e?.statusCode || "", String(e?.body || e?.message || "").slice(0, 120));
    }
  }));
  if (gone.length) await ref.set({ subs: subs.filter((s) => !gone.includes(s.endpoint)) }, { merge: true }).catch(() => {});
  return { sent, dropped: gone.length };
}

module.exports = { PUBLIC_KEY, SUBJECT, MAX_SUBS, cleanSubscription, withSubscription, pushToExtension };
