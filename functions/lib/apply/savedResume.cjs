// savedResume.cjs — the person's saved resume file, for a form's upload.
//
// The address is a field of the person's own profile, which the person can write. It was fetched as it stood, with
// no limit on where, how much or how long, and the bytes went back to the caller: any address the server can
// reach could be read through it, and one large file would have been held whole in the one api process
// (2026-12-29). Now: https only, from the places JobWatch keeps files (its own API's /files, and Firebase Storage
// for links saved before the move), 10 MB and 10 seconds at most. Anything else gives no file, which the form's
// script reports as a missing resume.
"use strict";

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 10000;
const HOSTS = [/^firebasestorage\.googleapis\.com$/i, /^storage\.googleapis\.com$/i, /\.firebasestorage\.app$/i];

/** Hosts a saved resume may be read from: the fixed ones, and this server's own public address. */
function allowedHost(hostname, publicUrl = process.env.PUBLIC_URL || "") {
  const h = String(hostname || "").toLowerCase();
  if (HOSTS.some((re) => re.test(h))) return true;
  let own = "";
  try { own = publicUrl ? new URL(publicUrl).hostname.toLowerCase() : ""; } catch (_) { own = ""; }
  return (!!own && h === own) || h === "api.jobwatch.akashramasani.com";
}

/** The file at `url` as base64, or "" when it may not be read, is too large, or did not come. */
async function savedResumeB64(url, fetchFn = fetch, { maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS, publicUrl } = {}) {
  let u;
  try { u = new URL(String(url || "")); } catch (_) { return ""; }
  if (u.protocol !== "https:" || !allowedHost(u.hostname, publicUrl)) return "";
  const res = await fetchFn(u.href, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res || res.ok === false) return "";
  const declared = Number(res.headers?.get?.("content-length") || 0);
  if (declared > maxBytes) return "";
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length && buf.length <= maxBytes ? buf.toString("base64") : "";
}

module.exports = { savedResumeB64, allowedHost, MAX_BYTES };
