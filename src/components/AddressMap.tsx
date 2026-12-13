"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// The person's address on a map behind the Personal information card, drawn entirely from files this site serves.
//
// The map data is public domain, so it carries no credit and needs no service: Natural Earth's land, lakes, rivers,
// urban areas, highways and state lines (naturalearthdata.com), cut into 2-degree files under /geo/cells by
// scripts/geo/build-cells.py. The place comes from the ZIP code (US Census ZIP centres, /geo/zip) or else the city
// (Natural Earth's populated places, /geo/cities.json).
//
// It is drawn as plain SVG in the colours of Snazzy Maps' "Assassin's Creed IV" (land #4D6059, water #24282B, roads
// #7F8D89, highways a step lighter): no map library, so it appears as soon as its few small files arrive. The area
// behind the form stays white; the map fades in toward the right, and a dot marks the place to the right of the
// form. The footer strip stays plain.

const LAND = "#4d6059";
const URBAN = "#5b6e67";
const WATER = "#24282b";
const ROAD = "#7f8d89";
const HIGHWAY = "#93a09c";
const BORDER = "#2b2b2b";
const STEP = 2; // degrees per data file
const ZOOM = 9.2; // the city and the land around it (web-mercator zoom)
// Where the dot sits across the card: right of the form, which ends near 70% of the card on a wide screen. Below
// xl the form reaches it, so the dot is not drawn there.
const DOT_X = 0.88;

type Place = { lat: number; lng: number };
type Cell = Partial<Record<"land" | "lakes" | "urban" | "rivers" | "roads" | "states", unknown[]>>;

const STATES: Record<string, string> = { AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico" };
const norm = (v: string) => String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const cache = new Map<string, Promise<unknown>>();
function getJson<T>(url: string): Promise<T | null> {
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return cache.get(url) as Promise<T | null>;
}

/** The place from the ZIP code, else the city: from this site's own files, never a lookup service. */
async function placeOf({ postalCode, city, region, country }: { postalCode: string; city: string; region: string; country: string }): Promise<Place | null> {
  const us = !country || /^(us|usa|u\.?s\.?a?\.?|united states( of america)?)$/i.test(country.trim());
  const zip = (postalCode.match(/\b\d{5}\b/) || [])[0];
  if (us && zip) {
    const file = await getJson<Record<string, [number, number]>>(`/geo/zip/${zip[0]}.json`);
    const hit = file?.[zip];
    if (hit) return { lat: hit[0], lng: hit[1] };
  }
  if (!city.trim()) return null;
  const rows = await getJson<[string, string, string, number, number][]>("/geo/cities.json");
  if (!rows) return null;
  const c = norm(city), r = norm(STATES[region.trim().toUpperCase()] || region);
  const same = rows.filter((x) => norm(x[0]) === c);
  const hit = same.find((x) => r && norm(x[1]) === r) || (same.length === 1 ? same[0] : null);
  return hit ? { lat: hit[3], lng: hit[4] } : null;
}

/** Every data file the view around a place touches. */
async function cellsAround(p: Place, spanLng: number, spanLat: number): Promise<Cell[]> {
  const keys: string[] = [];
  for (let lng = Math.floor((p.lng - spanLng) / STEP) * STEP; lng <= p.lng + spanLng; lng += STEP)
    for (let lat = Math.floor((p.lat - spanLat) / STEP) * STEP; lat <= p.lat + spanLat; lat += STEP) keys.push(`${lng}_${lat}`);
  return (await Promise.all(keys.map((k) => getJson<Cell>(`/geo/cells/${k}.json`)))).filter(Boolean) as Cell[];
}

/** Web-mercator pixels at ZOOM. */
const TILE = 512 * 2 ** ZOOM; // 512-pixel tiles, as in vector maps
const px = (lng: number) => ((lng + 180) / 360) * TILE;
const py = (lat: number) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE; };

/** SVG path data for rings or lines, relative to the view's top-left corner. */
function pathOf(shapes: unknown[] | undefined, ox: number, oy: number, closed: boolean): string {
  let d = "";
  const line = (pts: number[][]) => {
    for (let i = 0; i < pts.length; i++) d += `${i ? "L" : "M"}${(px(pts[i][0]) - ox).toFixed(1)} ${(py(pts[i][1]) - oy).toFixed(1)}`;
    if (closed) d += "Z";
  };
  for (const s of shapes || []) {
    if (closed) for (const ring of s as number[][][]) line(ring);
    else line(s as number[][]);
  }
  return d;
}

type AddressParts = { postalCode: string; city: string; region: string; country: string };

export default function AddressMap({ address }: { address: AddressParts }) {
  const box = useRef<HTMLDivElement>(null);
  const key = `${address.postalCode}|${address.city}|${address.region}|${address.country}`;
  const [place, setPlace] = useState<Place | null>(null);
  const [cells, setCells] = useState<Cell[] | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const first = useRef(true);

  // The card's size, so the map is drawn at 1:1.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The place: at once on the first draw, then half a second after the person stops typing.
  useEffect(() => {
    let alive = true;
    const run = () => placeOf(address).then((p) => { if (alive) setPlace(p); });
    if (first.current) { first.current = false; run(); return () => { alive = false; }; }
    const t = setTimeout(run, 500);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The data around the place: the files the view covers (four or six, a few KB each).
  useEffect(() => {
    if (!place) return; // nothing is drawn without a place (paths below), whatever data is still held
    let alive = true;
    cellsAround(place, 1.2, 0.6).then((c) => { if (alive) setCells(c); });
    return () => { alive = false; };
  }, [place]);

  const paths = useMemo(() => {
    if (!place || !cells || !size.w) return null;
    // The place sits in the space right of the form (it is max-w-3xl, about 768px).
    const ox = px(place.lng) - size.w * DOT_X, oy = py(place.lat) - size.h / 2;
    // One path per data file for areas: files overlap a little at their edges, and inside one even-odd path the overlap
    // would cancel out and show as a seam. Lines can share a path.
    const areas = (k: keyof Cell) => cells.map((c) => pathOf(c[k], ox, oy, true)).filter(Boolean);
    const lines = (k: keyof Cell) => pathOf(cells.flatMap((c) => c[k] || []), ox, oy, false);
    return { land: areas("land"), urban: areas("urban"), lakes: areas("lakes"), rivers: lines("rivers"), states: lines("states"), roads: lines("roads") };
  }, [place, cells, size.w, size.h]);

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-t-2xl">
      {/* White behind the form; the map fades in toward the right, to 35% at the edge. */}
      <div
        ref={box}
        className={`absolute inset-0 transition-opacity duration-280 ease-out ${paths ? "opacity-100" : "opacity-0"}`}
        style={{ maskImage: "linear-gradient(to right, transparent 0%, transparent 50%, rgba(0,0,0,0.12) 68%, rgba(0,0,0,0.35) 100%)", WebkitMaskImage: "linear-gradient(to right, transparent 0%, transparent 50%, rgba(0,0,0,0.12) 68%, rgba(0,0,0,0.35) 100%)" }}
      >
        {paths && (
          <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="block">
            <rect width={size.w} height={size.h} fill={WATER} />
            {paths.land.map((d, i) => <path key={`l${i}`} d={d} fill={LAND} fillRule="evenodd" />)}
            {paths.urban.map((d, i) => <path key={`u${i}`} d={d} fill={URBAN} fillRule="evenodd" />)}
            {paths.lakes.map((d, i) => <path key={`w${i}`} d={d} fill={WATER} fillRule="evenodd" />)}
            <path d={paths.rivers} fill="none" stroke={WATER} strokeWidth={1.2} />
            <path d={paths.states} fill="none" stroke={BORDER} strokeWidth={1} strokeDasharray="3 2" />
            <path d={paths.roads} fill="none" stroke={ROAD} strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />
            <path d={paths.roads} fill="none" stroke={HIGHWAY} strokeWidth={0.5} strokeOpacity={0.8} strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      {/* the haze: a soft white mist over the map, heaviest at the top and bottom edges */}
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(255,255,255,0.5),rgba(255,255,255,0)_30%,rgba(255,255,255,0)_70%,rgba(255,255,255,0.5))]" />
      {/* the place: a dot right of the form */}
      {place && (
        <div className="absolute left-[88%] top-1/2 hidden -translate-x-1/2 -translate-y-1/2 xl:block">
          <span className="absolute inset-0 animate-ping rounded-full bg-[#1a1919]/30" />
          <span className="relative block size-3.5 rounded-full bg-white ring-[3px] ring-[#1a1919] shadow-[0_0_0_6px_rgba(26,25,25,0.12)]" />
        </div>
      )}
    </div>
  );
}
