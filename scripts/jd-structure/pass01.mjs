import { each, HOSTS, blocks, isHeading, text, pct, quant, top } from "./lib.mjs";
const out = {};
for (const host of HOSTS) {
  const s = { jobs: 0, boards: new Set(), htmlLen: [], textLen: [], tags: new Map(), cls: new Map(), withH: 0, withBoldHead: 0, withColonHead: 0, withList: 0, noHead: 0, empty: 0, headCount: [], nonEnglish: 0, escapedTwice: 0, extraFields: new Map() };
  await each(host, (j) => {
    s.jobs++; s.boards.add(j.b);
    const html = host === "lever" ? [j.h, ...(j.lists || []).map((l) => `<h3>${l.text}</h3>${l.content}`), j.add].filter(Boolean).join("\n") : j.h || "";
    if (!html.trim()) { s.empty++; return; }
    s.htmlLen.push(html.length); const tx = text(html); s.textLen.push(tx.length);
    if (/&lt;\/?(p|div|strong|li)\b/i.test(html)) s.escapedTwice++;
    for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b/gi)) s.tags.set(m[1].toLowerCase(), (s.tags.get(m[1].toLowerCase()) || 0) + 1);
    for (const m of html.matchAll(/class\s*=\s*["']([^"']+)["']/gi)) for (const c of m[1].split(/\s+/)) s.cls.set(c, (s.cls.get(c) || 0) + 1);
    const bs = blocks(html); const heads = bs.filter(isHeading);
    if (bs.some((b) => /^h[1-6]$/.test(b.tag))) s.withH++;
    if (bs.some((b) => !/^h[1-6]$/.test(b.tag) && b.bold && b.text.length <= 80 && !b.li)) s.withBoldHead++;
    if (bs.some((b) => !b.bold && !/^h[1-6]$/.test(b.tag) && /^[A-Z][^.!?]{2,60}:$/.test(b.text) && !b.li)) s.withColonHead++;
    if (bs.some((b) => b.li)) s.withList++;
    if (!heads.length) s.noHead++;
    s.headCount.push(heads.length);
    const nonAscii = (tx.match(/[^\x00-\x7f]/g) || []).length; if (tx.length > 200 && nonAscii / tx.length > 0.2) s.nonEnglish++;
    if (j.pay && (Array.isArray(j.pay) ? j.pay.length : Object.keys(j.pay).length)) s.extraFields.set("pay field filled", (s.extraFields.get("pay field filled") || 0) + 1);
    if (host === "lever") { if (j.lists?.length) s.extraFields.set("lists", (s.extraFields.get("lists") || 0) + 1); if (j.add) s.extraFields.set("additional", (s.extraFields.get("additional") || 0) + 1); if (j.opening) s.extraFields.set("opening", (s.extraFields.get("opening") || 0) + 1); }
  });
  const n = s.jobs - s.empty;
  out[host] = { jobs: s.jobs, boards: s.boards.size, empty: s.empty, htmlChars: { p50: quant(s.htmlLen, 0.5), p90: quant(s.htmlLen, 0.9), max: quant(s.htmlLen, 1) }, textChars: { p10: quant(s.textLen, 0.1), p50: quant(s.textLen, 0.5), p90: quant(s.textLen, 0.9), p99: quant(s.textLen, 0.99) },
    pct: { hTags: pct(s.withH, n), boldLineHeading: pct(s.withBoldHead, n), colonLineHeading: pct(s.withColonHead, n), lists: pct(s.withList, n), noHeadingAtAll: pct(s.noHead, n), nonEnglish: pct(s.nonEnglish, n), stillEscaped: pct(s.escapedTwice, n) },
    headingsPerJob: { p50: quant(s.headCount, 0.5), p90: quant(s.headCount, 0.9) }, topTags: top(s.tags, 14).map(([k, v]) => `${k}:${v}`).join(" "), topClasses: top(s.cls, 14).map(([k, v]) => `${k}:${v}`).join(" "), extra: Object.fromEntries(s.extraFields) };
}
console.log(JSON.stringify(out, null, 1));
