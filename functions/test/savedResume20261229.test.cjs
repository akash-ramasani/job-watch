// The saved resume file is read only from where JobWatch keeps files, and within bounds (lib/apply/savedResume.cjs).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { savedResumeB64, allowedHost } = require("../lib/apply/savedResume.cjs");

const file = (bytes, headers = {}) => ({ ok: true, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, arrayBuffer: async () => Buffer.alloc(bytes, 7) });

test("only https, only from JobWatch's own files or Firebase Storage", async () => {
  const asked = [];
  const fetchFn = async (url) => { asked.push(url); return file(1200); };
  assert.equal((await savedResumeB64("https://api.jobwatch.akashramasani.com/files/resumes/u1/resume.pdf", fetchFn)).length, 1600);
  assert.ok(await savedResumeB64("https://firebasestorage.googleapis.com/v0/b/x/o/resumes%2Fu1%2Fresume.pdf?alt=media", fetchFn));
  for (const bad of ["http://api.jobwatch.akashramasani.com/files/x.pdf", "https://169.254.169.254/latest/meta-data/", "http://127.0.0.1:8080/health", "https://evil.example/resume.pdf", "https://api.jobwatch.akashramasani.com.evil.example/x", "file:///etc/passwd", "not a url", ""]) {
    assert.equal(await savedResumeB64(bad, fetchFn), "", bad);
  }
  assert.equal(asked.length, 2, "a refused address is never asked");
  assert.equal(allowedHost("api.example.org", "https://api.example.org"), true, "this server's own public address");
  assert.equal(allowedHost("api.example.org", ""), false);
});

test("too large, or not there: no file", async () => {
  const ok = "https://api.jobwatch.akashramasani.com/files/resumes/u1/resume.pdf";
  assert.equal(await savedResumeB64(ok, async () => file(100, { "content-length": String(50 * 1024 * 1024) })), "", "declared too large: not read");
  assert.equal(await savedResumeB64(ok, async () => file(2000), { maxBytes: 1000 }), "", "too large once read");
  assert.equal(await savedResumeB64(ok, async () => ({ ok: false, status: 404, headers: { get: () => null }, arrayBuffer: async () => Buffer.alloc(9) })), "");
  assert.equal(await savedResumeB64(ok, async () => file(0)), "");
  let signal = null;
  await savedResumeB64(ok, async (_u, opts) => { signal = opts?.signal; return file(10); });
  assert.ok(signal, "the request has a time limit");
});
