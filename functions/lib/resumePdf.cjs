/**
 * functions/lib/resumePdf.cjs
 *
 * Compile a resume's LaTeX (src/lib/resumeLatex.js output) to PDF with
 * Tectonic, so the PDF a user downloads is the real typeset document and not
 * the jsPDF approximation. Tectonic and a pre-warmed resource cache are put
 * in functions/.tectonic by scripts/setup-tectonic.cjs during the Cloud
 * Functions build (npm "postinstall"), so a compile needs no network: it runs
 * with --only-cached and --untrusted (no shell escape, no reads outside the
 * job directory) and takes well under a second.
 *
 * When the build left no engine behind (a cached node_modules skips npm
 * install, so postinstall never runs), the first compile on an instance
 * installs it into the temp directory instead, which takes a few seconds.
 */
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { installTectonic } = require("./tectonicInstall.cjs");

const TECTONIC_DIR = path.join(__dirname, "..", ".tectonic");
const RUNTIME_DIR = path.join(os.tmpdir(), "tectonic");
const MAX_TEX_CHARS = 200_000;

/** The engine the build installed (or TECTONIC_BIN / TECTONIC_CACHE_DIR for local dev). */
function tectonicPaths() {
  return {
    bin: process.env.TECTONIC_BIN || path.join(TECTONIC_DIR, "bin", "tectonic"),
    cacheDir: process.env.TECTONIC_CACHE_DIR || path.join(TECTONIC_DIR, "cache"),
  };
}

const exists = (p) => fs.access(p).then(() => true, () => false);
let runtimeInstall = null; // one install per instance, shared by concurrent requests

/** Paths of a usable engine, installing one at runtime if the build did not; null if none can be had. */
async function ensureTectonic() {
  const built = tectonicPaths();
  if (await exists(built.bin)) return built;
  if (process.platform !== "linux") return null;
  if (!runtimeInstall) {
    runtimeInstall = installTectonic(RUNTIME_DIR, (m) => console.log(`resumePdf: ${m} (runtime install; the build left none)`)).catch((err) => {
      console.error("resumePdf: runtime tectonic install failed:", err.message);
      runtimeInstall = null; // let a later request try again
      return null;
    });
  }
  return runtimeInstall;
}

async function tectonicAvailable() {
  return !!(await ensureTectonic());
}

/** Throws with a user-readable message when `tex` isn't a resume in our template. */
function validateResumeTex(tex) {
  if (typeof tex !== "string" || !tex.trim()) throw new Error("No LaTeX source was sent.");
  if (tex.length > MAX_TEX_CHARS) throw new Error(`LaTeX source is too large (${tex.length} characters; limit ${MAX_TEX_CHARS}).`);
  for (const marker of ["\\documentclass", "\\begin{document}", "\\end{document}"]) {
    if (!tex.includes(marker)) throw new Error(`LaTeX source is missing ${marker}.`);
  }
  if (!/\\resumeSubheading|\\resumeItem|\\resumeProjectHeading/.test(tex)) throw new Error("LaTeX source doesn't use the resume template.");
  // Belt and braces on top of --untrusted: nothing that reaches outside the job.
  if (/\\write18|\\openout|\\openin|\\input\s*\{\s*[/~]|\\include\s*\{\s*[/~]|\\directlua|\\ShellEscape/.test(tex)) {
    throw new Error("LaTeX source contains a command that isn't allowed.");
  }
  return true;
}

/**
 * @returns {Promise<{ pdf: Buffer, log: string }>}
 */
// Three compiles at a time in one process. Each is a Tectonic process of about a second of one processor, and
// nothing bounded them: a moment with many applications (or one account sending TeX that runs until the kill
// timer) took every processor the server shares with its other work. The rest wait their turn, a second or two.
const COMPILES_AT_ONCE = 3;
const compileGate = (() => { const p = require("p-limit"); return (p.default ?? p)(COMPILES_AT_ONCE); })();
function compileResumeTex(tex, opts = {}) {
  validateResumeTex(tex);
  return compileGate(() => compileResumeTexNow(tex, opts));
}
async function compileResumeTexNow(tex, { timeoutMs = 60_000 } = {}) {
  validateResumeTex(tex);
  const engine = await ensureTectonic();
  if (!engine) throw new Error("The LaTeX compiler is not available on the server.");
  const { bin, cacheDir } = engine;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "resume-"));
  const texPath = path.join(dir, "resume.tex");
  try {
    await fs.writeFile(texPath, tex, "utf8");
    const log = await new Promise((resolve, reject) => {
      const child = spawn(bin, ["--untrusted", "--only-cached", "--chatter", "minimal", "-o", dir, texPath], {
        cwd: dir,
        env: { ...process.env, TECTONIC_CACHE_DIR: cacheDir, HOME: dir },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`timed out after ${timeoutMs} ms`)); }, timeoutMs);
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("error", (err) => { clearTimeout(timer); reject(err); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) return resolve(out);
        // Surface the TeX error lines, not Tectonic's chatter.
        const lines = out.split("\n").filter((l) => /^(error|!)|^l\.\d+/.test(l.trim())).slice(0, 6);
        reject(new Error(lines.join(" | ") || `tectonic exited with code ${code}`));
      });
    });
    const pdf = await fs.readFile(path.join(dir, "resume.pdf"));
    return { pdf, log };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { tectonicPaths, tectonicAvailable, ensureTectonic, validateResumeTex, compileResumeTex, MAX_TEX_CHARS };
