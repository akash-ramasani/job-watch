// Generates JobWatch logo explorations as SVG, in the style of hairline
// (github.com/lucasmarkes/hairline): isometric line figures, one thin stroke
// weight, filled white plates that hide what is behind them, one accent.
//
//   node scripts/brand/logos.mjs   ->  public/brand/logos/<id>.svg (mark)
//                                      public/brand/logos/<id>-lockup.svg
//                                      src/components/brand/logoMarks.ts (for the page)
//
// Geometry: x runs down-right, y down-left, z up, at the standard isometric
// angles (30deg). Faces are drawn far to near, so a nearer face covers the
// strokes behind it, as hairline's plates do.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INK = "#0a0a0a";
const MID = "#a1a1aa";
const PLATE = "#ffffff";
const ACCENT = "#4f46e5"; // JobWatch indigo: the one lit thing in each mark
const C30 = Math.cos(Math.PI / 6);

const P = ([x, y, z]) => [(x - y) * C30, (x + y) * 0.5 - z];
const f = (n) => Number(n.toFixed(2));
const pts = (list) => list.map((p) => P(p)).map(([a, b]) => `${f(a)},${f(b)}`).join(" ");
const poly = (list, { fill = PLATE, stroke = INK, w = 1 } = {}) =>
  `<polygon points="${pts(list)}" fill="${fill}" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round"/>`;
const line = (a, b, { stroke = INK, w = 1, dash } = {}) => {
  const [x1, y1] = P(a), [x2, y2] = P(b);
  return `<line x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
};
const path3 = (list, { stroke = INK, w = 1, fill = "none", fillOpacity, close = false } = {}) =>
  `<path d="${list.map((p, i) => { const [a, b] = P(p); return `${i ? "L" : "M"}${f(a)},${f(b)}`; }).join("")}${close ? "Z" : ""}" fill="${fill}"${fillOpacity != null ? ` fill-opacity="${fillOpacity}"` : ""} stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;

/** A rounded rectangle in the plane z, as a polygon (corners sampled). */
function roundRect(x0, y0, x1, y1, r, z, steps = 8) {
  const out = [];
  const corner = (cx, cy, a0) => { for (let i = 0; i <= steps; i++) { const a = a0 + (i / steps) * (Math.PI / 2); out.push([cx + r * Math.cos(a), cy + r * Math.sin(a), z]); } };
  corner(x1 - r, y0 + r, -Math.PI / 2);
  corner(x1 - r, y1 - r, 0);
  corner(x0 + r, y1 - r, Math.PI / 2);
  corner(x0 + r, y0 + r, Math.PI);
  return out;
}
/** A circle in the plane z. */
const circle = (cx, cy, r, z, n = 48) => Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [cx + r * Math.cos(a), cy + r * Math.sin(a), z]; });

/** A slab: a rounded plate with thickness, drawn as its side band then its top. */
function slab(x0, y0, x1, y1, r, z, t, o = {}) {
  const top = roundRect(x0, y0, x1, y1, r, z + t);
  const bot = roundRect(x0, y0, x1, y1, r, z);
  // The visible side: the outline of top and bottom unioned (projected hull of the near half).
  const proj = (l) => l.map(P);
  const hull = convexHull([...proj(top), ...proj(bot)]);
  const side = `<polygon points="${hull.map(([a, b]) => `${f(a)},${f(b)}`).join(" ")}" fill="${o.fill ?? PLATE}" stroke="${INK}" stroke-width="${o.w ?? 1}" stroke-linejoin="round"/>`;
  return side + poly(top, { fill: o.topFill ?? PLATE, w: o.w ?? 1 });
}
function convexHull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo.at(-2), lo.at(-1), q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length >= 2 && cross(hi.at(-2), hi.at(-1), q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
/** A box from (x0,y0,z0) to (x1,y1,z1): the three faces a viewer sees. */
function box(x0, y0, z0, x1, y1, z1, o = {}) {
  const w = o.w ?? 1;
  const top = [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const right = [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]; // faces +x
  const left = [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]; // faces +y
  return poly(right, { fill: o.side ?? PLATE, w }) + poly(left, { fill: o.side2 ?? o.side ?? PLATE, w }) + poly(top, { fill: o.top ?? PLATE, w });
}
const dot = (p, r, fill = ACCENT) => { const [a, b] = P(p); return `<circle cx="${f(a)}" cy="${f(b)}" r="${r}" fill="${fill}"/>`; };
const ellipseDot = (cx, cy, z, r, fill = ACCENT) => poly(circle(cx, cy, r, z, 32), { fill, stroke: fill, w: 0.5 });

// ── The marks ───────────────────────────────────────────────────────────────
// Each returns SVG body in projected units; framing fits it to a 64px square.
const MARKS = [
  {
    id: "stack",
    name: "Stack",
    idea: "Every job board, layered into one feed. Three plates, the top one live.",
    draw: () => [
      slab(0, 0, 24, 24, 4, 0, 2.2),
      slab(0, 0, 24, 24, 4, 6, 2.2),
      slab(0, 0, 24, 24, 4, 12, 2.2),
      ...[4, 8, 12].map((d, i) => line([5, d + 2, 14.2], [5 + [12, 8, 10][i], d + 2, 14.2], { stroke: MID, w: 0.9 })),
      ellipseDot(18.5, 18.5, 14.2, 2.2),
    ],
  },
  {
    id: "lens",
    name: "Lens",
    idea: "Watch, literally: a plate with an aperture, and the pupil lit.",
    draw: () => [
      slab(0, 0, 26, 26, 5, 0, 2.6),
      poly(circle(13, 13, 8.5, 2.6), { fill: PLATE }),
      poly(circle(13, 13, 5.2, 2.6), { fill: PLATE, stroke: MID, w: 0.9 }),
      ellipseDot(13, 13, 2.6, 2.6),
    ],
  },
  {
    id: "tower",
    name: "Watchtower",
    idea: "A post that sees new roles first: a pillar on a pad, a beacon on top.",
    draw: () => [
      slab(0, 0, 24, 24, 4, 0, 1.6),
      box(9, 9, 1.6, 15, 15, 22),
      box(7.5, 7.5, 22, 16.5, 16.5, 24.5),
      dot([12, 12, 28.5], 2.4),
      ...[[-1, 0], [0, -1]].map(([dx, dy]) => line([12 + dx * 6, 12 + dy * 6, 28.5], [12 + dx * 11, 12 + dy * 11, 28.5], { stroke: MID, w: 0.9, dash: "1.5 2" })),
    ],
  },
  {
    id: "terrain",
    name: "Rising field",
    idea: "Jobs going up across the map: a 3×3 field of pillars that climbs to the near corner.",
    draw: () => {
      const out = [slab(-1, -1, 25, 25, 3, 0, 1.4)];
      const h = [[3, 4, 6], [4, 7, 10], [6, 10, 16]];
      // far to near: by x+y
      const cells = [];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cells.push([i, j]);
      cells.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
      for (const [i, j] of cells) {
        const x = 1 + i * 8, y = 1 + j * 8, hh = h[i][j];
        out.push(box(x, y, 1.4, x + 6, y + 6, 1.4 + hh, { top: i === 2 && j === 2 ? ACCENT : PLATE }));
      }
      return out;
    },
  },
  {
    id: "j-block",
    name: "J block",
    idea: "The letter itself, built from three thin blocks on a pad, the dot of the J lit.",
    draw: () => [
      slab(-1, 1, 21, 11, 2.5, 0, 1.2),
      box(2, 4, 1.2, 18, 8, 6.2), // the foot
      box(2, 4, 6.2, 6.5, 8, 11), // the hook's lip
      box(13.5, 4, 6.2, 18, 8, 27), // the stem
      dot([15.75, 6, 32], 2.4),
    ],
  },
  {
    id: "radar",
    name: "Radar",
    idea: "Always scanning: a dish of rings with a sweep, and one find in it.",
    draw: () => [
      slab(0, 0, 26, 26, 13, 0, 2),
      poly(circle(13, 13, 9.5, 2), { fill: "none", stroke: MID, w: 0.9 }),
      poly(circle(13, 13, 5.5, 2), { fill: "none", stroke: MID, w: 0.9 }),
      path3([[13, 13, 2], ...Array.from({ length: 13 }, (_, i) => { const a = -Math.PI / 2 + (i / 12) * (Math.PI / 2.4); return [13 + 12.4 * Math.cos(a), 13 + 12.4 * Math.sin(a), 2]; })], { fill: ACCENT, fillOpacity: 0.12, stroke: ACCENT, w: 1, close: true }),
      ellipseDot(19.5, 6.2, 2, 1.8),
    ],
  },
  {
    id: "case",
    name: "Briefcase",
    idea: "The job, made solid: a case drawn in hairline, its clasp the live dot.",
    draw: () => [
      box(0, 4, 0, 26, 16, 15),
      path3([[9, 10, 15], [9, 10, 19], [17, 10, 19], [17, 10, 15]], { w: 1 }),
      line([0, 16, 9], [26, 16, 9], { stroke: MID, w: 0.9 }),
      line([26, 4, 9], [26, 16, 9], { stroke: MID, w: 0.9 }),
      dot([13, 16, 9], 1.9),
    ],
  },
  {
    id: "window",
    name: "Live window",
    idea: "The feed itself: an app window in layers, one new row lit at the top.",
    draw: () => [
      slab(0, 0, 28, 22, 3, 0, 1.6),
      slab(0, 0, 28, 22, 3, 5.5, 1.6),
      ...[3.4, 6, 8.6].map((x) => poly(circle(x, 3.2, 0.8, 7.1, 16), { fill: PLATE, w: 0.8 })),
      line([2.2, 6, 7.1], [25.8, 6, 7.1], { stroke: MID, w: 0.8 }),
      poly(roundRect(3, 8.5, 25, 12, 1.2, 7.1), { fill: ACCENT, w: 0.8, stroke: ACCENT }),
      line([5, 10.25, 7.1], [16, 10.25, 7.1], { stroke: PLATE, w: 1 }),
      line([4, 14.5, 7.1], [20, 14.5, 7.1], { stroke: MID, w: 0.8 }),
      line([4, 17, 7.1], [15, 17, 7.1], { stroke: MID, w: 0.8 }),
      line([4, 19.5, 7.1], [11, 19.5, 7.1], { stroke: MID, w: 0.8 }),
    ],
  },
];

// ── Framing ─────────────────────────────────────────────────────────────────
function bbox(svgBody) {
  const nums = [...svgBody.matchAll(/(-?\d+\.?\d*),(-?\d+\.?\d*)/g)].map((m) => [+m[1], +m[2]]);
  for (const m of svgBody.matchAll(/c[xy]="(-?[\d.]+)"/g)) void m;
  const cs = [...svgBody.matchAll(/cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="([\d.]+)"/g)].flatMap((m) => [[+m[1] - +m[3], +m[2] - +m[3]], [+m[1] + +m[3], +m[2] + +m[3]]]);
  const ls = [...svgBody.matchAll(/x1="(-?[\d.]+)" y1="(-?[\d.]+)" x2="(-?[\d.]+)" y2="(-?[\d.]+)"/g)].flatMap((m) => [[+m[1], +m[2]], [+m[3], +m[4]]]);
  const all = [...nums, ...cs, ...ls];
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function frame(body, size = 64, pad = 5, mode = "hairline") {
  const [x0, y0, x1, y1] = bbox(body);
  const w = x1 - x0, h = y1 - y0;
  const s = (size - pad * 2) / Math.max(w, h);
  const tx = pad + ((size - pad * 2) - w * s) / 2 - x0 * s;
  const ty = pad + ((size - pad * 2) - h * s) / 2 - y0 * s;
  // Stroke widths are in drawing units; keep them hairline at 64px: scale them back.
  // Hairline's rule: one thin stroke at any size. Strokes do not scale with
  // the drawing (vector-effect), so a mark is 1.25px ink at 16px and at 400px.
  // Small sizes (favicon to 32px) are drawn as a separate file: the grey
  // detail goes, and the stroke scales with the mark so it stays about 1px at
  // 32px instead of filling a 16px icon with ink.
  const scaled = mode === "small"
    ? body
        .replace(/<(line|path|polygon)[^>]*stroke="#a1a1aa"[^>]*\/>/g, "")
        .replace(/stroke-width="([\d.]+)"/g, (_, n) => `stroke-width="${f((+n >= 1 ? 2.1 : 1.6) / s)}"`)
    : body.replace(/stroke-width="([\d.]+)"/g, (_, n) => `stroke-width="${f(+n * 1.25)}" vector-effect="non-scaling-stroke"`);
  return `<g transform="translate(${f(tx)} ${f(ty)}) scale(${f(s)})">${scaled}</g>`;
}

const out = join(ROOT, "public", "brand", "logos");
mkdirSync(out, { recursive: true });
const WORD = (x, y, size) => `<text x="${x}" y="${y}" font-family="Inter, 'Geist', ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="${size}" font-weight="500" letter-spacing="${f(-size * 0.03)}" fill="${INK}">JobWatch</text>`;
const manifest = [];
for (const m of MARKS) {
  const body = m.draw().join("");
  const mark = frame(body);
  const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="JobWatch">${mark}</svg>\n`;
  const lockup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 64" width="260" height="64" role="img" aria-label="JobWatch"><g>${mark}</g>${WORD(70, 42, 28)}</svg>\n`;
  writeFileSync(join(out, `${m.id}.svg`), markSvg);
  const dark = (svg) => svg
    .replaceAll(PLATE, "@PLATE@").replaceAll(INK, "@INK@").replaceAll(MID, "@MID@")
    .replaceAll("@PLATE@", "#0a0a0a").replaceAll("@INK@", "#fafafa").replaceAll("@MID@", "#52525b");
  writeFileSync(join(out, `${m.id}-dark.svg`), dark(markSvg));
  const smallSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="32" height="32" role="img" aria-label="JobWatch">${frame(body, 64, 3, "small")}</svg>\n`;
  writeFileSync(join(out, `${m.id}-small.svg`), smallSvg);
  writeFileSync(join(out, `${m.id}-lockup.svg`), lockup);
  manifest.push({ id: m.id, name: m.name, idea: m.idea });
  writeFileSync(join(out, `${m.id}-lockup-dark.svg`), dark(lockup));
}
const ts = `// Generated by scripts/brand/logos.mjs. Do not edit by hand.\nexport interface LogoMark { id: string; name: string; idea: string }\nexport const LOGO_MARKS: LogoMark[] = ${JSON.stringify(manifest, null, 2)};\n`;
writeFileSync(join(ROOT, "src", "components", "brand", "logoMarks.ts"), ts);
console.log(`wrote ${MARKS.length} marks to public/brand/logos`);
