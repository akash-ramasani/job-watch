// Generates JobWatch logo explorations as SVG, in the style of hairline
// (github.com/lucasmarkes/hairline): isometric line figures, one thin stroke
// weight, filled white plates that hide what is behind them, one accent.
//
//   node scripts/brand/logos.mjs   ->  public/brand/logo.svg, logo-small.svg, logo-lockup.svg (each with a -dark copy)
//                                      public/brand/logo-icon.svg, logo-icon-square.svg (the app tile)
//                                      public/favicon.svg
//
// Geometry: x runs down-right, y down-left, z up, at the standard isometric
// angles (30deg). Faces are drawn far to near, so a nearer face covers the
// strokes behind it, as hairline's plates do.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const INK = "#1a1919";
const MID = "#a1a1aa";
const PLATE = "#ffffff";
const ACCENT = "#e4f222"; // Ramp's Solar lime: the one lit thing in each mark (the lantern and its beam)
const TILE = "#1a1919"; // the app icon's tile: near-black, like the site's buttons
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

/** A flat shape with thickness: profile is [x, y] points in the plane z. Sides far to near, then the top. */
function prism(profile, z, t, o = {}) {
  const bot = profile.map(([x, y]) => [x, y, z]);
  const top = profile.map(([x, y]) => [x, y, z + t]);
  const quads = profile.map((_, i) => { const k = (i + 1) % profile.length; return [bot[i], bot[k], top[k], top[i]]; });
  quads.sort((a, b) => a.reduce((n, q) => n + q[0] + q[1], 0) - b.reduce((n, q) => n + q[0] + q[1], 0));
  return quads.map((q) => poly(q, { w: o.w ?? 1 })).join("") + poly(top, { fill: o.topFill ?? PLATE, w: o.w ?? 1 });
}
const disc = (cx, cy, r, z, t, o) => slab(cx - r, cy - r, cx + r, cy + r, r, z, t, o);

// ── Motion ──────────────────────────────────────────────────────────────────
// Every mark moves, always. Two means, both of which run when the SVG is an
// <img>: CSS keyframes in the file's own <style> for lifts, pulses and fades,
// and SMIL <animate> where a part turns in the isometric plane (a beam, a
// clock hand, a door), since that is not a CSS transform: the frames are
// projected here and written into the file.
const STYLE = `<style>
.bob{animation:bob 3.2s ease-in-out infinite}
.build{animation:build 3.6s cubic-bezier(.34,1.3,.64,1) infinite}
.bounce{animation:bounce .55s ease-out infinite alternate}
.pulse{animation:pulse 2s ease-in-out infinite}
.blink{animation:pulse 1.1s ease-in-out infinite}
.glow{animation:glow 3.5s ease-in-out infinite}
.halo{animation:halo 3.5s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
.swell{animation:swell 5.4s cubic-bezier(.25,.6,.4,1) infinite;transform-box:fill-box;transform-origin:center}
.beat{animation:beat 2s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
.ring{animation:ring 2.4s ease-out infinite;transform-box:fill-box;transform-origin:center}
.march{animation:march 1s linear infinite}
.draw{stroke-dasharray:1;animation:draw 3.2s ease-in-out infinite}
.fall{animation:fall 2.6s ease-in infinite}
.drop{animation:drop 2.4s ease-in infinite}
.slide{animation:slide 1.8s ease-in-out infinite}
.blip{animation:blip 4s linear infinite}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(var(--d,-2px))}}
@keyframes build{0%,100%{transform:translateY(var(--d,-5px))}22%,74%{transform:translateY(0)}}
@keyframes bounce{from{transform:translateY(0)}to{transform:translateY(-6px)}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes beat{0%,100%{transform:scale(1)}50%{transform:scale(1.22)}}
@keyframes ring{0%{transform:scale(.3);opacity:0}15%{opacity:1}100%{transform:scale(1);opacity:0}}
@keyframes glow{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes halo{0%,100%{transform:scale(.8);opacity:.5}50%{transform:scale(1.15);opacity:1}}
@keyframes swell{0%{transform:scale(.45);opacity:0}18%{opacity:.9}100%{transform:scale(1);opacity:0}}
@keyframes march{to{stroke-dashoffset:-7}}
@keyframes draw{0%{stroke-dashoffset:1}50%,88%{stroke-dashoffset:0}100%{stroke-dashoffset:1}}
@keyframes fall{0%{transform:translateY(-5px);opacity:0}15%{opacity:1}65%{transform:translateY(5.5px);opacity:1}80%,100%{transform:translateY(5.5px);opacity:0}}
@keyframes drop{0%{transform:translateY(-36px);opacity:0}8%{opacity:1}86%{transform:translateY(0);opacity:1}100%{transform:translateY(2px);opacity:0}}
@keyframes slide{0%,100%{transform:translate(-1.3px,.75px)}50%{transform:translate(1.3px,-.75px)}}
@keyframes blip{0%{opacity:1}80%,90%{opacity:.12}93%,100%{opacity:1}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}
</style>`;
const G = (cls, parts, style = "") => `<g class="${cls}"${style ? ` style="${style}"` : ""}>${[parts].flat().join("")}</g>`;
/** Nothing drawn: points that only make room in the frame for something that moves there. */
const ghost = (list) => `<polygon points="${pts(list)}" fill="none" stroke="none"/>`;
/** Adds children (SMIL) to a single self-closing element. */
const withKids = (el, kids) => { const tag = /^<(\w+)/.exec(el)[1]; return el.replace(/\/>$/, `>${kids}</${tag}>`); };
const smil = (attr, values, dur, extra = "") => `<animate attributeName="${attr}" values="${values.join(";")}" dur="${dur}s" repeatCount="indefinite"${extra}/>`;
const frames = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
const xy = (p) => { const [x, y] = P(p); return [f(x), f(y)]; };
const ringAt = (p, r) => { const [x, y] = xy(p); return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${ACCENT}" stroke-width="1"/>`; };
const TAU = Math.PI * 2;
/** A round tapered solid (cylinder, frustum or cone): its silhouette, then its top. */
function cone(cx, cy, r0, z0, r1, z1, o = {}) {
  const hull = convexHull([...circle(cx, cy, r0, z0, 72), ...circle(cx, cy, Math.max(r1, 0.01), z1, 72)].map(P));
  const side = `<polygon points="${hull.map(([a, b]) => `${f(a)},${f(b)}`).join(" ")}" fill="${o.fill ?? PLATE}" stroke="${o.stroke ?? INK}" stroke-width="${o.w ?? 1}" stroke-linejoin="round"/>`;
  return side + (r1 > 0.2 ? poly(circle(cx, cy, r1, z1, 72), { fill: o.topFill ?? o.fill ?? PLATE, stroke: o.stroke ?? INK, w: o.w ?? 1 }) : "");
}
/** The half of a ring that faces the viewer, as a stroke. */
const frontArc = (cx, cy, r, z, o) => path3(Array.from({ length: 25 }, (_, i) => { const a = -Math.PI / 4 + (i / 24) * Math.PI; return [cx + r * Math.cos(a), cy + r * Math.sin(a), z]; }), o);

// ── The marks ───────────────────────────────────────────────────────────────
// Each returns SVG body in projected units; framing fits it to a 64px square.
const MARKS = [
  {
    id: "stack",
    name: "Stack",
    idea: "Every job board, layered into one feed. The plates breathe apart; the top one is live.",
    draw: () => [
      slab(0, 0, 24, 24, 4, 0, 2.2),
      G("bob", slab(0, 0, 24, 24, 4, 6, 2.2), "--d:-1.4px"),
      G("bob", [
        slab(0, 0, 24, 24, 4, 12, 2.2),
        ...[4, 8, 12].map((d, i) => line([5, d + 2, 14.2], [5 + [12, 8, 10][i], d + 2, 14.2], { stroke: MID, w: 0.9 })),
        G("pulse", ellipseDot(18.5, 18.5, 14.2, 2.2)),
      ], "--d:-3.2px"),
      ghost([[0, 0, 18]]),
    ],
  },
  {
    id: "lens",
    name: "Lens",
    idea: "Watch, literally: a plate with an aperture. The iris tightens and the pupil beats.",
    draw: () => [
      slab(0, 0, 26, 26, 5, 0, 2.6),
      poly(circle(13, 13, 8.5, 2.6), { fill: PLATE }),
      G("beat", poly(circle(13, 13, 5.2, 2.6), { fill: PLATE, stroke: MID, w: 0.9 }), "animation-delay:.3s"),
      G("beat", ellipseDot(13, 13, 2.6, 2.6)),
    ],
  },
  {
    id: "tower",
    name: "Watchtower",
    idea: "A post that sees new roles first: the beacon blinks, and its signal runs outward.",
    draw: () => [
      slab(0, 0, 24, 24, 4, 0, 1.6),
      box(9, 9, 1.6, 15, 15, 22),
      box(7.5, 7.5, 22, 16.5, 16.5, 24.5),
      G("ring", ringAt([12, 12, 28.5], 6)),
      G("blink", dot([12, 12, 28.5], 2.4)),
      G("march", [[-1, 0], [0, -1]].map(([dx, dy]) => line([12 + dx * 6, 12 + dy * 6, 28.5], [12 + dx * 11, 12 + dy * 11, 28.5], { stroke: MID, w: 0.9, dash: "1.5 2" }))),
      ghost([[12, 12, 36]]),
    ],
  },
  {
    id: "terrain",
    name: "Rising field",
    idea: "Jobs going up across the map: a field of pillars, a wave running through it to the lit corner.",
    draw: () => {
      const out = [slab(-1, -1, 25, 25, 3, 0, 1.4), ghost([[0, 0, 12]])];
      const h = [[3, 4, 6], [4, 7, 10], [6, 10, 16]];
      const cells = [];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cells.push([i, j]);
      cells.sort((a, b) => a[0] + a[1] - (b[0] + b[1]));
      for (const [i, j] of cells) {
        const x = 1 + i * 8, y = 1 + j * 8, hh = h[i][j];
        out.push(G("bob", box(x, y, 1.4, x + 6, y + 6, 1.4 + hh, { top: i === 2 && j === 2 ? ACCENT : PLATE }), `--d:-${f(1 + hh * 0.12)}px;animation-delay:${f((i + j) * 0.22)}s`));
      }
      return out;
    },
  },
  {
    id: "j-block",
    name: "J block",
    idea: "The letter itself, building itself: three blocks settle onto the pad one after another, and the dot of the J bounces above, ringing as it lands.",
    draw: () => [
      ghost([[15.75, 6, 44]]),
      slab(-1, 1, 21, 11, 2.5, 0, 1.2),
      G("build", box(2, 4, 1.2, 18, 8, 6.2), "--d:-3px"),
      G("build", box(2, 4, 6.2, 6.5, 8, 11), "--d:-6px;animation-delay:.18s"),
      G("build", box(13.5, 4, 6.2, 18, 8, 27), "--d:-7px;animation-delay:.36s"),
      G("build", [
        G("ring", ringAt([15.75, 6, 30], 5.5), "animation-duration:1.1s"),
        G("bounce", dot([15.75, 6, 31.4], 2.4)),
      ], "--d:-4px;animation-delay:.5s"),
    ],
  },
  {
    id: "radar",
    name: "Radar",
    idea: "Always scanning: the sweep turns around the dish, and the find lights up each time it passes.",
    draw: () => {
      const wedge = (a) => `M${xy([13, 13, 2]).join(",")}` + Array.from({ length: 13 }, (_, i) => { const t = a + (i / 12) * (Math.PI / 2.4); return `L${xy([13 + 12.4 * Math.cos(t), 13 + 12.4 * Math.sin(t), 2]).join(",")}`; }).join("") + "Z";
      const values = frames(48, (t) => wedge(-Math.PI / 2 + t * TAU));
      return [
        slab(0, 0, 26, 26, 13, 0, 2),
        poly(circle(13, 13, 9.5, 2), { fill: "none", stroke: MID, w: 0.9 }),
        poly(circle(13, 13, 5.5, 2), { fill: "none", stroke: MID, w: 0.9 }),
        `<path d="${values[0]}" fill="${ACCENT}" fill-opacity="0.14" stroke="${ACCENT}" stroke-width="1" stroke-linejoin="round">${smil("d", values, 4)}</path>`,
        G("blip", ellipseDot(19.5, 6.2, 2, 1.8)),
      ];
    },
  },
  {
    id: "case",
    name: "Briefcase",
    idea: "The job, made solid: a case that lifts off the ground, its clasp blinking.",
    draw: () => [
      ghost([[9, 10, 22]]),
      G("bob", [
        box(0, 4, 0, 26, 16, 15),
        path3([[9, 10, 15], [9, 10, 19], [17, 10, 19], [17, 10, 15]], { w: 1 }),
        line([0, 16, 9], [26, 16, 9], { stroke: MID, w: 0.9 }),
        line([26, 4, 9], [26, 16, 9], { stroke: MID, w: 0.9 }),
        G("blink", dot([13, 16, 9], 1.9)),
      ], "--d:-2px"),
    ],
  },
  {
    id: "window",
    name: "Live window",
    idea: "The feed itself: an app window floating over its layer, the newest row pulsing.",
    draw: () => [
      ghost([[0, 0, 10]]),
      slab(0, 0, 28, 22, 3, 0, 1.6),
      G("bob", [
        slab(0, 0, 28, 22, 3, 5.5, 1.6),
        ...[3.4, 6, 8.6].map((x) => poly(circle(x, 3.2, 0.8, 7.1, 16), { fill: PLATE, w: 0.8 })),
        line([2.2, 6, 7.1], [25.8, 6, 7.1], { stroke: MID, w: 0.8 }),
        G("pulse", [
          poly(roundRect(3, 8.5, 25, 12, 1.2, 7.1), { fill: ACCENT, w: 0.8, stroke: ACCENT }),
          line([5, 10.25, 7.1], [16, 10.25, 7.1], { stroke: PLATE, w: 1 }),
        ]),
        line([4, 14.5, 7.1], [20, 14.5, 7.1], { stroke: MID, w: 0.8 }),
        line([4, 17, 7.1], [15, 17, 7.1], { stroke: MID, w: 0.8 }),
        line([4, 19.5, 7.1], [11, 19.5, 7.1], { stroke: MID, w: 0.8 }),
      ], "--d:-2px"),
    ],
  },
  {
    id: "lighthouse",
    name: "Lighthouse",
    idea: "It watches so you do not have to: a striped tower on a stepped plinth, a door and windows, a railed gallery, the lantern glowing under its roof, the beam turning a full circle, the water swelling out from the shore.",
    draw: ({ icon = false } = {}) => {
      // Heights, bottom to top: plinth (two steps), tower, gallery, lantern room, roof.
      const C = 11, Z1 = 2.2, Z2 = 4.4, ZG = 22, ZL0 = 22.9, ZL1 = 26.6, ZR = 30.2;
      const L = [C, C, (ZL0 + ZL1) / 2], R = icon ? 13 : 17, N = 144, DUR = 8;
      const rT = (z) => 5.3 + ((z - Z2) / (ZG - Z2)) * (3.3 - 5.3); // the tower's radius at height z
      const on = (a, z, r = rT(z)) => [C + r * Math.cos(a), C + r * Math.sin(a), z]; // a point on the tower's wall
      const deg = (d) => (d * Math.PI) / 180;
      const arc = (z, a0, a1, r, n = 24) => Array.from({ length: n + 1 }, (_, i) => on(a0 + ((a1 - a0) * i) / n, z, r));
      // A painted band: the wall between two heights, across the half that faces the viewer.
      const band = (z0, z1) => poly([...arc(z1, deg(-45), deg(135)), ...arc(z0, deg(135), deg(-45))], { fill: INK });
      // An opening in the wall (door, window): a patch between two angles, arched on top.
      const opening = (a, half, z0, z1, rise) => poly([on(deg(a - half), z0), on(deg(a - half), z1), on(deg(a - half / 2), z1 + rise * 0.8), on(deg(a), z1 + rise), on(deg(a + half / 2), z1 + rise * 0.8), on(deg(a + half), z1), on(deg(a + half), z0)], { fill: INK, w: 0.6 });

      // The beam leaves from the lantern's glass, not from its centre. Pointing away or sideways it
      // starts on the lantern's wall; as it swings toward the viewer its start moves out past the
      // gallery's edge, so in front it never lies across the lit glass or the roof.
      const GLASS = 2.6, CLEAR = 6.4;
      const start = (a) => GLASS + (CLEAR - GLASS) * Math.max(0, (Math.cos(a) + Math.sin(a)) / Math.SQRT2);
      const at = (r, a) => [L[0] + r * Math.cos(a), L[1] + r * Math.sin(a), L[2]];
      const wedge = (W, len) => (a) => pts([at(start(a), a - W), at(len, a - W), at(len, a + W), at(start(a), a + W)]);
      // Starts pointing up and to the right on screen, which is how the still icon shows it.
      const angles = frames(N, (t) => -Math.PI / 2.6 + t * TAU);
      const near = angles.map((a) => (Math.cos(a) + Math.sin(a) > 0 ? 1 : 0));
      const [gx, gy] = xy(L);
      // It fades with distance (a gradient centred on the lantern) and is drawn twice, behind the
      // tower and in front of it: each copy shows for its half of the turn.
      const beam = (front, W, len, fill) => { const p = angles.map(wedge(W, len)); return `<polygon points="${p[0]}" fill="${fill}" stroke="none" opacity="${front ? near[0] : 1 - near[0]}">${smil("points", p, DUR)}${smil("opacity", near.map((v) => (front ? v : 1 - v)), DUR, ' calcMode="discrete"')}</polygon>`; };
      const beams = (front) => beam(front, 0.34, R, "url(#lh-soft)") + beam(front, 0.13, R, "url(#lh-core)");
      const grad = (id, o) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" r="${f(R * 1.15)}" cx="${gx}" cy="${gy}"><stop offset="0" stop-color="${ACCENT}" stop-opacity="${o}"/><stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/></radialGradient>`;
      // The railing: a ring above the deck on posts (fine detail: left out of the small cut).
      const rail = [poly(circle(C, C, 4.7, ZG + 2.3, 56), { fill: "none", stroke: MID, w: 0.9 }), ...[-20, 15, 45, 75, 110].map((d) => line(on(deg(d), ZG + 0.9, 4.7), on(deg(d), ZG + 2.3, 4.7), { stroke: MID, w: 0.9 }))];
      const mullions = [0, 45, 90].map((d) => line(on(deg(d), ZL0, GLASS), on(deg(d), ZL1, GLASS), { stroke: MID, w: 0.9 }));
      return [
        `<defs>${grad("lh-soft", 0.34)}${grad("lh-core", 0.62)}<radialGradient id="lh-halo"><stop offset="0" stop-color="${ACCENT}" stop-opacity="0.5"/><stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/></radialGradient></defs>`,
        // the water: three swells leaving the shore, one after another (not in the app icon)
        ...(icon ? [] : [ghost(circle(C, C, 17.5, 0, 16)), ...[0, 1.8, 3.6].map((d) => G("swell", poly(circle(C, C, 17, 0, 72), { fill: "none", stroke: MID, w: 0.9 }), `animation-delay:${d}s`))]),
        beams(false),
        // the plinth: two round steps, each with its own height
        disc(C, C, 11, 0, Z1),
        disc(C, C, 7.9, Z1, Z2 - Z1),
        // the tower: round and tapered, two painted bands, a door and two windows
        cone(C, C, rT(Z2), Z2, rT(ZG), ZG),
        band(9.2, 12.4),
        band(15.6, 18.8),
        opening(92, 13, Z2, 7, 1.1),
        opening(20, 7, 13.4, 14.5, 0.5),
        opening(105, 8, 19.6, 20.6, 0.5),
        // the gallery deck and its railing
        disc(C, C, 5, ZG, 0.9),
        ...rail.slice(0, 1),
        `<circle r="7.5" cx="${gx}" cy="${gy}" fill="url(#lh-halo)" class="halo"/>`,
        // the lantern room: glass that glows, under an eave and a conical roof with a ball on top
        cone(C, C, GLASS, ZL0, GLASS, ZL1),
        G("glow", cone(C, C, GLASS, ZL0, GLASS, ZL1, { fill: ACCENT })),
        ...mullions,
        ...rail.slice(1),
        disc(C, C, 3.5, ZL1, 0.5),
        cone(C, C, 3.1, ZL1 + 0.5, 0, ZR),
        line([C, C, ZR], [C, C, ZR + 1.2], { w: 1 }),
        dot([C, C, ZR + 1.4], 0.8, INK),
        beams(true),
      ];
    },
  },
  {
    id: "timepiece",
    name: "Timepiece",
    idea: "The watch in JobWatch: a wristwatch lying flat, and it runs. The lit hand sweeps the dial; minutes are the product.",
    draw: () => {
      const hand = (len, dur, o) => { const ends = frames(60, (t) => xy([13 + len * Math.sin(t * TAU), 13 - len * Math.cos(t * TAU), 2.6])); return withKids(line([13, 13, 2.6], [13, 13 - len, 2.6], o), smil("x2", ends.map((e) => e[0]), dur) + smil("y2", ends.map((e) => e[1]), dur)); };
      return [
        slab(8.5, -9, 17.5, 35, 2, 0, 0.9),
        disc(13, 13, 13, 0, 2.6),
        box(25.2, 11.6, 0.6, 27.6, 14.4, 2),
        poly(circle(13, 13, 10.4, 2.6), { fill: PLATE, stroke: MID, w: 0.9 }),
        ...[0, 1, 2, 3].map((k) => { const a = (k * Math.PI) / 2; return line([13 + 8.4 * Math.cos(a), 13 + 8.4 * Math.sin(a), 2.6], [13 + 10.4 * Math.cos(a), 13 + 10.4 * Math.sin(a), 2.6], { stroke: MID, w: 0.9 }); }),
        hand(4.6, 72, { w: 1.1 }),
        hand(8.4, 6, { stroke: ACCENT, w: 1.6 }),
        ellipseDot(13, 13, 2.6, 1.1, INK),
      ];
    },
  },
  {
    id: "pin",
    name: "Map pin",
    idea: "From the live map on the dashboard: the pin hops on its spot, and the spot answers.",
    draw: () => [
      ghost([[17.3, 9, 21]]),
      slab(0, 0, 26, 26, 4, 0, 1.6),
      line([8.7, 0.6, 1.6], [8.7, 25.4, 1.6], { stroke: MID, w: 0.9 }),
      line([17.3, 0.6, 1.6], [17.3, 25.4, 1.6], { stroke: MID, w: 0.9 }),
      G("march", path3([[5, 21, 1.6], [5, 16, 1.6], [12, 16, 1.6], [12, 9, 1.6], [17.3, 9, 1.6]], { stroke: MID, w: 0.9 }).replace("/>", ' stroke-dasharray="1.5 2"/>'), "animation-direction:reverse"),
      G("beat", poly(circle(17.3, 9, 2.2, 1.6, 24), { fill: "none", w: 0.9 }), "animation-duration:1.4s"),
      G("bob", [line([17.3, 9, 1.6], [17.3, 9, 12], { w: 1 }), dot([17.3, 9, 14.6], 3.4)], "--d:-3px;animation-duration:1.4s"),
    ],
  },
  {
    id: "inbox",
    name: "Inbox",
    idea: "New roles land here first: card after card drops into the open tray.",
    draw: () => [
      ghost([[5, 4, 20]]),
      box(0, 0, 0, 26, 20, 7),
      poly([[1.5, 1.5, 7], [24.5, 1.5, 7], [24.5, 18.5, 7], [1.5, 18.5, 7]]),
      line([1.5, 1.5, 7], [1.5, 1.5, 2], { stroke: MID, w: 0.9 }),
      line([1.5, 1.5, 2], [19.5, 1.5, 2], { stroke: MID, w: 0.9 }),
      line([1.5, 1.5, 2], [1.5, 13.5, 2], { stroke: MID, w: 0.9 }),
      G("fall", slab(5, 4, 21, 16, 1.6, 14, 0.9, { topFill: ACCENT })),
    ],
  },
  {
    id: "steps",
    name: "Steps",
    idea: "A career, one step at a time: a lit ball climbs the four steps, over and over.",
    draw: () => {
      const top = (i) => [i * 6 + 3, 7, 1.2 + (4 - i) * 5 + 1.5];
      const stops = [3, 2, 1, 0].map(top);
      const path = [];
      stops.forEach((p, k) => { path.push(p); const n = stops[k + 1]; if (n) path.push([(p[0] + n[0]) / 2, 7, n[2] + 2.6]); });
      path.push([stops[3][0], 7, stops[3][2]]);
      const s2 = path.map(xy);
      const ball = `<circle cx="${s2[0][0]}" cy="${s2[0][1]}" r="1.6" fill="${ACCENT}">${smil("cx", s2.map((e) => e[0]), 3.2)}${smil("cy", s2.map((e) => e[1]), 3.2)}${smil("opacity", [1, 1, 1, 1, 1, 1, 1, 0], 3.2)}</circle>`;
      return [
        ghost([[3, 7, 27]]),
        slab(-2, -2, 26, 16, 3, 0, 1.2),
        ...[0, 1, 2, 3].map((i) => box(i * 6, 0, 1.2, i * 6 + 6, 14, 1.2 + (4 - i) * 5)),
        ball,
      ];
    },
  },
  {
    id: "door",
    name: "Open door",
    idea: "An opening, literally: the door swings on its hinge, and the light of the next role comes through.",
    draw: () => {
      const phis = frames(32, (t) => (90 - 22 * (1 - Math.cos(t * TAU))) * (Math.PI / 180));
      const leaf = (phi) => { const e = [7 + 9 * Math.cos(phi), 9 + 9 * Math.sin(phi)]; return pts([[7, 9, 1.2], [e[0], e[1], 1.2], [e[0], e[1], 21], [7, 9, 21]]); };
      const knob = phis.map((phi) => xy([7 + 7 * Math.cos(phi), 9 + 7 * Math.sin(phi), 11]));
      return [
        slab(0, 0, 24, 22, 3, 0, 1.2),
        box(4, 7, 1.2, 20, 9, 24),
        G("pulse", poly([[7, 9, 1.2], [17, 9, 1.2], [17, 9, 21], [7, 9, 21]], { fill: ACCENT }), "animation-duration:4s"),
        `<polygon points="${leaf(phis[0])}" fill="${PLATE}" stroke="${INK}" stroke-width="1" stroke-linejoin="round">${smil("points", phis.map(leaf), 4)}</polygon>`,
        `<circle cx="${knob[0][0]}" cy="${knob[0][1]}" r="0.9" fill="${INK}">${smil("cx", knob.map((k) => k[0]), 4)}${smil("cy", knob.map((k) => k[1]), 4)}</circle>`,
      ];
    },
  },
  {
    id: "signal",
    name: "Signal",
    idea: "An alert going out the minute a role opens: rings leave the mast one after another.",
    draw: () => [
      ghost(circle(13, 13, 15, 11, 16)),
      ...[0, 0.8, 1.6].map((d) => G("ring", poly(circle(13, 13, 15, 11, 64), { fill: "none", w: 1 }), `animation-delay:${d}s`)),
      disc(13, 13, 7, 0, 1.4),
      line([13, 13, 1.4], [13, 13, 9], { w: 1 }),
      G("beat", dot([13, 13, 11], 2.6), "animation-duration:.8s"),
    ],
  },
  {
    id: "cube",
    name: "Monogram cube",
    idea: "One solid block, and the J writes itself onto its face, again and again.",
    draw: () => [
      ghost([[0, 0, 23]]),
      G("bob", [
        box(0, 0, 0, 20, 20, 20),
        path3([[8, 20, 16.5], [14.5, 20, 16.5], [14.5, 20, 8], [13.6, 20, 5.6], [11.6, 20, 4.2], [9, 20, 3.8], [6.6, 20, 4.8], [5.2, 20, 7], [5, 20, 9.4]], { stroke: ACCENT, w: 3 }).replace("<path ", '<path class="draw" pathLength="1" '),
      ], "--d:-1.6px"),
    ],
  },
  {
    id: "riffle",
    name: "Riffle",
    idea: "Thousands of postings, one that fits: a wave runs through the cards, and the match stands tallest.",
    draw: () => [
      ghost([[14.4, 2, 21]]),
      slab(0, 0, 31, 14, 2.5, 0, 1.4),
      ...[0, 1, 2, 3, 4, 5, 6].map((i) => G("bob", box(3 + i * 3.8, 2, 1.4, 3.9 + i * 3.8, 12, i === 3 ? 15 : 8.4, { side: i === 3 ? ACCENT : PLATE }), `--d:-${i === 3 ? 4.5 : 2.4}px;animation-duration:2.1s;animation-delay:${f(i * 0.14)}s`)),
    ],
  },
  {
    id: "funnel",
    name: "Funnel",
    idea: "Every board in, your matches out: a lit drop falls through the three plates and comes out the bottom.",
    draw: () => [
      ghost([[13, 13, 30]]),
      G("drop", dot([13, 13, -9.5], 2.4)),
      disc(13, 13, 5, 0, 1.6),
      disc(13, 13, 9, 9, 1.6),
      disc(13, 13, 13, 18, 1.6),
      G("beat", poly(circle(13, 13, 8, 19.6), { fill: "none", stroke: MID, w: 0.9 }), "animation-duration:2.4s"),
    ],
  },
  {
    id: "arrow",
    name: "Arrow",
    idea: "Up and to the right: a solid arrow that keeps pushing forward along its pad.",
    draw: () => [
      slab(0, -3, 24, 29, 4, 0, 1.2),
      G("slide", prism([[12, 1], [20.5, 10.5], [15, 10.5], [15, 25], [9, 25], [9, 10.5], [3.5, 10.5]], 1.2, 2.6, { topFill: ACCENT })),
    ],
  },
  {
    id: "check",
    name: "Applied",
    idea: "The moment that matters: the check draws itself on the plate. Found, matched, applied.",
    draw: () => [
      slab(0, 0, 26, 26, 5, 0, 2.6),
      path3([[6.5, 19, 2.6], [15, 19, 2.6], [15, 4.5, 2.6]], { stroke: ACCENT, w: 3.2 }).replace("<path ", '<path class="draw" pathLength="1" '),
    ],
  },
  {
    id: "orbit",
    name: "Orbit",
    idea: "Two thousand companies around one search: the boards circle a centre that beats.",
    draw: () => {
      const sat = (r, a0, dur, rad) => { const p = frames(48, (t) => xy([13 + r * Math.cos(a0 + t * TAU), 13 + r * Math.sin(a0 + t * TAU), 0])); return `<circle cx="${p[0][0]}" cy="${p[0][1]}" r="${rad}" fill="${PLATE}" stroke="${INK}" stroke-width="1">${smil("cx", p.map((e) => e[0]), dur)}${smil("cy", p.map((e) => e[1]), dur)}</circle>`; };
      return [
        ghost(circle(13, 13, 15, 0, 16)),
        poly(circle(13, 13, 13, 0, 64), { fill: "none", w: 1 }),
        poly(circle(13, 13, 7.5, 0, 48), { fill: "none", stroke: MID, w: 0.9 }),
        G("beat", dot([13, 13, 0], 3.2), "animation-duration:1.6s"),
        ...[0.5, 2.6, 4.5].map((a) => sat(13, a, 12, 1.7)),
        sat(7.5, 1.4, 5, 1.3),
      ];
    },
  },
  {
    id: "board",
    name: "Board",
    idea: "The applications board: cards in three columns, the live one hovering over Applied.",
    draw: () => [
      ghost([[20.5, 9.5, 10]]),
      slab(0, 0, 30, 22, 3, 0, 1.4),
      line([10.75, 2, 1.4], [10.75, 20, 1.4], { stroke: MID, w: 0.9 }),
      line([19.25, 2, 1.4], [19.25, 20, 1.4], { stroke: MID, w: 0.9 }),
      slab(3, 3, 9.5, 8, 1, 1.4, 0.7),
      slab(12, 3, 18, 8, 1, 1.4, 0.7),
      slab(3, 9.5, 9.5, 14.5, 1, 1.4, 0.7),
      slab(12, 9.5, 18, 14.5, 1, 1.4, 0.7),
      slab(3, 16, 9.5, 20, 1, 1.4, 0.7),
      G("march", line([23.75, 12, 2.2], [23.75, 12, 5], { stroke: MID, w: 0.9, dash: "1.2 1.8" })),
      G("bob", slab(20.5, 9.5, 27, 14.5, 1, 5.4, 0.7, { topFill: ACCENT }), "--d:-2.6px;animation-duration:2.2s"),
    ],
  },
  {
    id: "compass",
    name: "Compass",
    idea: "A direction for the search: the needle swings and settles, its north lit.",
    draw: () => {
      const th = frames(32, (t) => 0.5 * Math.sin(t * TAU) + 0.18 * Math.sin(t * TAU * 3));
      const tri = (sign) => (a) => { const d = [Math.sin(a), -Math.cos(a)], q = [Math.cos(a) * 2.8, Math.sin(a) * 2.8]; return pts([[13 + sign * 9.5 * d[0], 13 + sign * 9.5 * d[1], 2.6], [13 + q[0], 13 + q[1], 2.6], [13 - q[0], 13 - q[1], 2.6]]); };
      const needle = (sign, fill) => `<polygon points="${tri(sign)(th[0])}" fill="${fill}" stroke="${INK}" stroke-width="1" stroke-linejoin="round">${smil("points", th.map(tri(sign)), 4.5)}</polygon>`;
      return [
        disc(13, 13, 13, 0, 2.6),
        poly(circle(13, 13, 10.2, 2.6), { fill: "none", stroke: MID, w: 0.9 }),
        needle(1, ACCENT),
        needle(-1, PLATE),
        ellipseDot(13, 13, 2.6, 0.9, INK),
      ];
    },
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
function frame(body, size = 64, pad = 5, mode = "hairline", weight = 1) {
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
        .replace(/stroke-width="([\d.]+)"/g, (_, n) => `stroke-width="${f(((+n >= 1 ? 2.1 : 1.6) * weight) / s)}"`)
    : body
        .replace(/stroke-width="([\d.]+)"/g, (_, n) => `stroke-width="${f(+n * 1.25)}" vector-effect="non-scaling-stroke"`)
        // A stroke that draws itself is dashed by pathLength, which a non-scaling stroke breaks: those scale.
        .replace(/<path class="draw"[^>]*>/g, (el) => el.replace(' vector-effect="non-scaling-stroke"', "").replace(/stroke-width="([\d.]+)"/, (_, n) => `stroke-width="${f(+n / s * 0.75)}"`));
  return `<g transform="translate(${f(tx)} ${f(ty)}) scale(${f(s)})">${scaled}</g>`;
}

// ── Output ──────────────────────────────────────────────────────────────────
// The final mark is the Lighthouse. The other marks above are the explorations
// it was picked from; they are kept as drawings but no longer written out.
const FINAL = "lighthouse";
const out = join(ROOT, "public", "brand");
mkdirSync(out, { recursive: true });
const WORD = (x, y, size) => `<text x="${x}" y="${y}" font-family="Inter, 'Geist', ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="${size}" font-weight="500" letter-spacing="${f(-size * 0.03)}" fill="${INK}">JobWatch</text>`;
const dark = (svg) => svg
  .replaceAll(PLATE, "@PLATE@").replaceAll(INK, "@INK@").replaceAll(MID, "@MID@")
  .replaceAll("@PLATE@", "#1a1919").replaceAll("@INK@", "#fcfbfa").replaceAll("@MID@", "#52525b");
// The app icon: white lines on a near-black tile, the lantern and beam lit in amber.
const onTile = (svg) => svg
  .replaceAll(PLATE, "@PLATE@").replaceAll(INK, "@INK@")
  .replaceAll("@PLATE@", TILE).replaceAll("@INK@", "#ffffff");

const m = MARKS.find((x) => x.id === FINAL);
const body = m.draw().join("");
const mark = frame(body);
const svg = (inner, w = 64, h = 64, size = [w, h]) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${size[0]}" height="${size[1]}" role="img" aria-label="JobWatch">${STYLE}${inner}</svg>\n`;
const files = {
  "logo.svg": svg(mark),
  // Small sizes: no water (so the tower fills the box), no grey detail, lighter scaled strokes.
  "logo-small.svg": svg(frame(m.draw({ icon: true }).join(""), 64, 2, "small", 0.42), 64, 64, [32, 32]),
  "logo-lockup.svg": svg(`<g>${mark}</g>${WORD(70, 42, 28)}`, 260, 64),
};
for (const [name, text] of Object.entries(files)) {
  writeFileSync(join(out, name), text);
  writeFileSync(join(out, name.replace(".svg", "-dark.svg")), dark(text));
}
const iconBody = m.draw({ icon: true }).join("");
const tile = (rx) => svg(`<rect width="64" height="64" rx="${rx}" fill="${TILE}"/>${onTile(frame(iconBody, 64, 9, "small", 0.5))}`);
writeFileSync(join(out, "logo-icon.svg"), tile(14));
writeFileSync(join(out, "logo-icon-square.svg"), tile(0)); // full bleed, for platforms that round it themselves
// The browser tab shows the lighthouse itself, in its own colours, on a white tile (so it reads on
// dark tab bars too), not the black app tile.
writeFileSync(join(ROOT, "public", "favicon.svg"), svg(`<rect width="64" height="64" rx="14" fill="${PLATE}"/>${frame(iconBody, 64, 5, "small", 0.5)}`));
console.log(`wrote the ${m.name} logo to public/brand and public/favicon.svg`);
