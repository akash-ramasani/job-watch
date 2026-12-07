// Shared helpers for the JD-structure passes.
import fs from "node:fs"; import zlib from "node:zlib";
export const HOSTS = ["greenhouse", "ashby", "lever"];
export async function each(host, fn, { limit = Infinity } = {}) {
  // Split on "\n" only: readline also breaks on U+2028/2029, which postings contain.
  const stream = fs.createReadStream(`corpus-${host}.jsonl.gz`).pipe(zlib.createGunzip()); stream.setEncoding("utf8");
  let buf = "", n = 0;
  const take = (line) => { if (!line) return; const j = JSON.parse(line); j.host = host; if (host === "greenhouse") j.h = decode(j.h || ""); fn(j, n); n++; };
  for await (const chunk of stream) {
    buf += chunk; let i;
    while ((i = buf.indexOf("\n")) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); if (n >= limit) { stream.destroy(); return n; } }
  }
  take(buf);
  return n;
}
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", bull: "•", hellip: "…", middot: "·", trade: "™", reg: "®", copy: "©" };
export const decode = (s) => String(s || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") { const c = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) && c > 0 && c < 0x10ffff ? String.fromCodePoint(c) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
// Inline tags vanish (so "customers</span>." stays "customers."); block tags become a space. Nothing else changes the words.
export const text = (html) => decode(String(html || "").replace(/<\/?(span|strong|b|em|i|u|a|sub|sup|font|code|mark|small|s|abbr|label)\b[^>]*>/gi, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const BLOCK = "p|div|h[1-6]|li|ul|ol|section|article|table|tr|td|th|blockquote|hr|header|footer";
/** HTML -> ordered blocks: { tag, cls (classes of the nearest classed ancestor div), text, bold (whole block is bold/underlined), li } */
export function blocks(html) {
  const out = []; const stack = [];
  const h = String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const re = new RegExp(`<(/?)(${BLOCK})\\b([^>]*)>`, "gi");
  let last = 0, cur = { tag: "p", cls: "" };
  const flush = (end) => {
    const raw = h.slice(last, end);
    for (const piece of raw.split(/\n{1,}/)) {
      const t = text(piece); if (!t) continue;
      const inner = piece.replace(/<(?!\/?(strong|b|u|em|i|span)\b)[^>]+>/gi, "").trim();
      const bold = /^(\s*<(span|em|i|u)[^>]*>)*\s*<(strong|b)\b[^>]*>[\s\S]*<\/(strong|b)>\s*(<\/(span|em|i|u)>\s*)*:?\s*$/i.test(inner) && !/<\/(strong|b)>[\s\S]*\S[\s\S]*<(strong|b)\b/i.test(inner.replace(/<\/(strong|b)>\s*<(strong|b)\b[^>]*>/gi, ""));
      out.push({ tag: cur.tag, cls: stack.map((s) => s.cls).filter(Boolean).join(" "), text: t, bold, li: stack.some((s) => s.tag === "li") });
    }
  };
  let m;
  while ((m = re.exec(h))) {
    flush(m.index); last = re.lastIndex;
    const tag = m[2].toLowerCase(), close = m[1] === "/";
    if (close) { const i = stack.map((s) => s.tag).lastIndexOf(tag); if (i >= 0) stack.length = i; cur = { tag: stack.at(-1)?.tag || "p" }; }
    else if (tag !== "hr") { const cls = /class\s*=\s*["']([^"']*)["']/i.exec(m[3])?.[1] || ""; stack.push({ tag, cls }); cur = { tag }; }
  }
  flush(h.length);
  return out;
}
/** Is this block a section heading? h1-h6, or a short all-bold line, or a short line ending in a colon. */
export const isHeading = (b) => /^h[1-6]$/.test(b.tag) || (!b.li && b.text.length <= 80 && (b.bold || /^[A-Z][^.!?]{2,60}:$/.test(b.text)));
export const norm = (s) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' &/+-]+/g, " ").replace(/\s+/g, " ").trim();
export const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
export const quant = (arr, q) => { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return s[Math.floor(q * (s.length - 1))]; };
export const top = (map, n = 20) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
