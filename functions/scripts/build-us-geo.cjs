// Builds functions/lib/data/usPlaces.json and usZips.json from the 2023 Census Gazetteer files.
const fs = require("fs"), path = require("path");
// Inputs: the 2023 Census Gazetteer place, county-subdivision and ZCTA files, unzipped into one folder (argv[2]):
//   https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_{place,cousubs,zcta}_national.zip
// Run: node functions/scripts/build-us-geo.cjs <folder>
const G = process.argv[2] || __dirname, OUT = path.join(__dirname, "..", "lib", "data");
const rows = (f) => fs.readFileSync(path.join(G, f), "utf8").split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split("\t").map((x) => x.trim()));
const SUFFIX = /\s+(city and borough|consolidated government \(balance\)|metro(politan)? government \(balance\)|unified government \(balance\)|urban county|\(balance\)|municipality|city|town|township|village|borough|CDP|plantation|charter township|corporation|comunidad|zona urbana)$/i;
// One legal descriptor comes off the end ("Panama City city" → "Panama City", "Nashville-Davidson metropolitan
// government (balance)" → "Nashville-Davidson"), never a word of the name itself.
const clean = (n) => n.replace(SUFFIX, "").trim().replace(/\s*\(.*?\)\s*$/, "").trim();
const places = {}; // ST -> { key: [lat, lon, display, kind(0 place,1 cousub), sqmi] }
const add = (st, name, lat, lon, kind, sqmi) => {
  const disp = clean(name); if (!disp || /^(county subdivisions not defined|unorganized)/i.test(disp)) return;
  const key = disp.toLowerCase(); const m = (places[st] ||= {});
  const cur = m[key]; const rec = [Number(lat), Number(lon), disp, kind, Number(sqmi)];
  if (!cur) { m[key] = rec; return; }
  // An incorporated city wins over a census-designated place, which wins over a county subdivision.
  if (kind > cur[3]) return;
  if (kind < cur[3]) { m[key] = rec; return; }
  (cur.dups ||= []).push(rec); // same kind, same name: keep all, decided later
};
for (const r of rows("2023_Gaz_place_national.txt")) add(r[0], r[3], r[10], r[11], r[5] === "S" ? 1 : 0, r[8]);
for (const r of rows("2023_Gaz_cousubs_national.txt")) { if (!/\b(town|township|borough|city|village|plantation)$/i.test(r[3])) continue; add(r[0], r[3], r[9], r[10], 2, r[7]); }
const zips = rows("2023_Gaz_zcta_national.txt").map((r) => [r[0], Number(r[5]), Number(r[6])]);
// flatten: same-name duplicates kept as extra entries
const outPlaces = {}; let n = 0, d = 0;
for (const [st, m] of Object.entries(places)) { const o = (outPlaces[st] = {}); for (const [k, v] of Object.entries(m)) { n++; const list = [v, ...(v.dups || [])].map((x) => [Math.round(x[0] * 1e4) / 1e4, Math.round(x[1] * 1e4) / 1e4, x[2] === titleOf(k) ? 0 : x[2]]); if (list.length > 1) d++; o[k] = list.length === 1 ? list[0] : list; } }
function titleOf(k) { return k.replace(/\b[a-z]/g, (c) => c.toUpperCase()); }
fs.writeFileSync(path.join(OUT, "usPlaces.json"), JSON.stringify(outPlaces));
fs.writeFileSync(path.join(OUT, "usZips.json"), JSON.stringify(zips.map(([z, a, b]) => `${z},${Math.round(a * 1e4) / 1e4},${Math.round(b * 1e4) / 1e4}`).join(";")));
console.log("places", n, "same-name groups", d, "zips", zips.length, "sizes", fs.statSync(path.join(OUT, "usPlaces.json")).size, fs.statSync(path.join(OUT, "usZips.json")).size);
