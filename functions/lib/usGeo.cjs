/**
 * usGeo.cjs — every US city, town and township with its coordinates, and every
 * ZIP code with its centre, from the 2023 Census Gazetteer files
 * (lib/data/usPlaces.json, lib/data/usZips.json; rebuilt by
 * scripts/build-us-geo.cjs). Used to tell a real place from a word, to give a
 * place its ZIP code (the ZIP whose centre is nearest the place's centre), and
 * to measure how far a place is from a metro.
 */
const path = require("node:path");
const fs = require("node:fs");

let PLACES = null; // ST -> { key: [lat, lon, display|0] | [[lat, lon, display|0], …] }
let ZIPS = null; // [{ zip, lat, lon }]
let ZIP_BY_CODE = null;

function load() {
  if (PLACES) return;
  PLACES = JSON.parse(fs.readFileSync(path.join(__dirname, "data", "usPlaces.json"), "utf8"));
  ZIPS = fs.readFileSync(path.join(__dirname, "data", "usZips.json"), "utf8").replace(/^"|"$/g, "").split(";").map((s) => {
    const [zip, lat, lon] = s.split(",");
    return { zip, lat: Number(lat), lon: Number(lon) };
  });
  ZIP_BY_CODE = new Map(ZIPS.map((z) => [z.zip, z]));
}

const title = (k) => k.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const NOSPACE = new Map();
/** A state's place names with spaces and punctuation removed → the name as kept. */
function nospace(st) {
  if (!NOSPACE.has(st)) NOSPACE.set(st, new Map(Object.keys(PLACES[st] || {}).map((k) => [k.replace(/[\s.'-]/g, ""), k])));
  return NOSPACE.get(st);
}

/** Great-circle distance in miles. */
function miles(a, b) {
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const VARIANTS = [[/^st\.?\s+/i, "saint "], [/^saint\s+/i, "st. "], [/^mt\.?\s+/i, "mount "], [/^ft\.?\s+/i, "fort "], [/^n\.?\s+/i, "north "], [/^s\.?\s+/i, "south "], [/^e\.?\s+/i, "east "], [/^w\.?\s+/i, "west "]];

/**
 * A real place: { name, state, lat, lon } or null. Two places of one name in a
 * state (New Jersey has two Hamilton townships) resolve to the one nearest
 * `near` ({ lat, lon }, or a function scoring a point) when given, else the first.
 */
function place(city, state, near = null) {
  load();
  const st = String(state || "").toUpperCase();
  const m = PLACES[st];
  if (!m || !city) return null;
  const base = String(city).toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  const keys = [base];
  // "Hamilton Township", "Cranberry Twp": the name without its descriptor, after the name as written ("Panama City").
  if (/\s+(township|twp|village|borough|town|city)$/.test(base)) keys.push(base.replace(/\s+(township|twp|village|borough|town|city)$/, ""));
  for (const [re, rep] of VARIANTS) if (re.test(base)) keys.push(base.replace(re, rep));
  keys.push(base.replace(/\./g, ""), base.replace(/-/g, " "));
  const z = zipcodes();
  for (const k0 of keys) {
    const k = m[k0] ? k0 : nospace(st).get(k0.replace(/[\s.'-]/g, "")) || k0; // "Lavale" is La Vale
    const hit = m[k];
    if (!hit) continue;
    let list = Array.isArray(hit[0]) ? hit : [hit];
    // The post office knows the name too: the Census place of that name nearest its post office ("Southampton, PA" is
    // the Bucks County one, not the township 100 miles west); none within 15 miles: the post office itself.
    const postal = z ? z.lookupByName(title(k), st) || [] : [];
    if (postal.length) {
      const po = postal.map((h) => ({ lat: Number(h.latitude), lon: Number(h.longitude) }));
      const dist = (x) => Math.min(...po.map((p) => miles({ lat: x[0], lon: x[1] }, p)));
      const near15 = list.filter((x) => dist(x) <= 15);
      if (!near15.length) return { name: postal[0].city, state: st, lat: po[0].lat, lon: po[0].lon, postal: true };
      // Several places of the name, some by its post office: the caller's `near` decides among them all (the post
      // office of "Cranberry" is not the one of Cranberry Township near Pittsburgh); without `near`, the post office's.
      if (!near && list.length > 1) list = [near15.reduce((a, b) => (dist(a) <= dist(b) ? a : b))];
    }
    let best = list[0];
    // `near`: a point, or a function scoring a point (lower is better).
    const score = typeof near === "function" ? (x) => near({ lat: x[0], lon: x[1] }) : near ? (x) => miles({ lat: x[0], lon: x[1] }, near) : null;
    if (score && list.length > 1) best = list.reduce((a, b) => (score(a) <= score(b) ? a : b));
    return { name: best[2] || title(k), state: st, lat: best[0], lon: best[1] };
  }
  // Not a Census place but a post office name (Saint Inigoes, Wallops Island): the post office's ZIP centre.
  if (z) {
    for (const k of keys) {
      const hits = z.lookupByName(title(k), st) || [];
      if (hits.length) return { name: hits[0].city, state: st, lat: Number(hits[0].latitude), lon: Number(hits[0].longitude), postal: true };
    }
  }
  return null;
}

/** The states that have a Census place of this name. */
function statesNamed(city) {
  load();
  const k = String(city || "").toLowerCase().replace(/\s+/g, " ").trim();
  return Object.keys(PLACES).filter((st) => PLACES[st][k]);
}

/** Centre of a ZIP code, or null. */
function zipCentre(zip) {
  load();
  return ZIP_BY_CODE.get(String(zip)) || null;
}

let zipcodesMod;
function zipcodes() {
  if (zipcodesMod === undefined) { try { zipcodesMod = require("zipcodes"); } catch { zipcodesMod = null; } }
  return zipcodesMod;
}
function zipInfo(zip) {
  const z = zipcodes();
  return z ? z.lookup(zip) || null : null;
}
function zipState(zip) {
  return (zipInfo(zip) || {}).state || null;
}

/**
 * The ZIP code for a place: of its state's ZIP codes whose post office carries the place's own name (within 60 miles),
 * the one nearest its centre (Tulsa → a Tulsa ZIP, Kingman → 86401); else the ZIP whose centre is nearest (Fridley →
 * 55432, filed under Minneapolis), kept inside the state.
 */
function nearestZip(pt, state = null) {
  load();
  if (pt.name) {
    const want = postalKey(pt.name);
    let best = null, bestD = Infinity;
    for (const z of ZIPS) {
      const d = miles(pt, z);
      if (d > 60 || d >= bestD) continue;
      const info = zipInfo(z.zip);
      if (!info || (state && info.state !== state)) continue;
      if (postalKey(info.city) === want) { best = z; bestD = d; }
    }
    if (best) return best.zip;
  }
  return nearestCentre(pt, state);
}
const postalKey = (s) => String(s || "").toLowerCase().replace(/^st\.?\s+/, "saint ").replace(/^ft\.?\s+/, "fort ").replace(/^mt\.?\s+/, "mount ").replace(/[\s.'-]/g, "");
function nearestCentre(pt, state) {
  let best = null, bestD = Infinity;
  for (const z of ZIPS) {
    const d = (z.lat - pt.lat) ** 2 + ((z.lon - pt.lon) * Math.cos(pt.lat * Math.PI / 180)) ** 2;
    if (d < bestD) { bestD = d; best = z; }
  }
  if (best && state) {
    const s = zipState(best.zip);
    if (s && s !== state) {
      // The nearest centre is across a state line: the nearest one inside the state.
      let alt = null, altD = Infinity;
      for (const z of ZIPS) {
        const d = (z.lat - pt.lat) ** 2 + ((z.lon - pt.lon) * Math.cos(pt.lat * Math.PI / 180)) ** 2;
        if (d < altD && d < bestD * 9 + 0.05 && zipState(z.zip) === state) { altD = d; alt = z; }
      }
      if (alt) best = alt;
    }
  }
  return best ? best.zip : null;
}

module.exports = { place, nearestZip, nearestCentre, zipCentre, miles, statesNamed, postalKey };
