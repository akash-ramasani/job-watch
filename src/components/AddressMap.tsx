"use client";

import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { StyleSpecification } from "maplibre-gl";

// The person's address on a map behind the Personal information card, drawn entirely from files this site serves.
//
// The map data is public domain, so it carries no credit and needs no service: Natural Earth's land, lakes, rivers,
// urban areas, highways and state lines (naturalearthdata.com), cut into 2-degree files under /geo/cells by
// scripts/geo/build-cells.py. The place comes from the ZIP code (US Census ZIP centres, /geo/zip) or else the city
// (Natural Earth's populated places, /geo/cities.json). MapLibre, an open-source renderer, draws it in the colours of
// Snazzy Maps' "Assassin's Creed IV": land #4D6059, water #24282B, roads #7F8D89 (highways a step lighter).
//
// The map fills the card's heading and fields (not its footer), fades from 10% on the left to 40% on the right under
// a white haze, and a dot marks the place at the centre of the card's right half.

const LAND = "#4d6059";
const URBAN = "#5b6e67";
const WATER = "#24282b";
const ROAD = "#7f8d89";
const HIGHWAY = "#93a09c";
const BORDER = "#2b2b2b";
const STEP = 2; // degrees per data file
const ZOOM = 9.2; // the city and the land around it

type Place = { lat: number; lng: number };
type Cell = Partial<Record<"land" | "lakes" | "urban" | "rivers" | "roads" | "states", number[][][] | number[][][][]>>;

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

/** Every data file the view around a place touches, merged into one collection per layer. */
async function areaAround(p: Place, spanLng: number, spanLat: number) {
  const keys: string[] = [];
  for (let lng = Math.floor((p.lng - spanLng) / STEP) * STEP; lng <= p.lng + spanLng; lng += STEP)
    for (let lat = Math.floor((p.lat - spanLat) / STEP) * STEP; lat <= p.lat + spanLat; lat += STEP) keys.push(`${lng}_${lat}`);
  const cells = (await Promise.all(keys.map((k) => getJson<Cell>(`/geo/cells/${k}.json`)))).filter(Boolean) as Cell[];
  const fc = (type: "Polygon" | "LineString", key: keyof Cell) => ({
    type: "FeatureCollection" as const,
    features: cells.flatMap((c) => ((c[key] || []) as unknown[]).map((coordinates) => ({ type: "Feature" as const, properties: {}, geometry: { type, coordinates } }))),
  });
  return { land: fc("Polygon", "land"), lakes: fc("Polygon", "lakes"), urban: fc("Polygon", "urban"), rivers: fc("LineString", "rivers"), roads: fc("LineString", "roads"), states: fc("LineString", "states") };
}

function styleFor(data: Awaited<ReturnType<typeof areaAround>>): StyleSpecification {
  const src = (d: unknown) => ({ type: "geojson" as const, data: d as GeoJSON.FeatureCollection });
  return {
    version: 8,
    sources: { land: src(data.land), lakes: src(data.lakes), urban: src(data.urban), rivers: src(data.rivers), roads: src(data.roads), states: src(data.states) },
    layers: [
      { id: "water", type: "background", paint: { "background-color": WATER } },
      { id: "land", type: "fill", source: "land", paint: { "fill-color": LAND } },
      { id: "urban", type: "fill", source: "urban", paint: { "fill-color": URBAN } },
      { id: "lakes", type: "fill", source: "lakes", paint: { "fill-color": WATER } },
      { id: "rivers", type: "line", source: "rivers", paint: { "line-color": WATER, "line-width": 1.2 } },
      { id: "states", type: "line", source: "states", paint: { "line-color": BORDER, "line-width": 1, "line-dasharray": [3, 2] } },
      { id: "roads", type: "line", source: "roads", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ROAD, "line-width": 1.1 } },
      { id: "roads-hi", type: "line", source: "roads", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": HIGHWAY, "line-width": 0.5, "line-opacity": 0.8 } },
    ],
  };
}

type AddressParts = { postalCode: string; city: string; region: string; country: string };

export default function AddressMap({ address }: { address: AddressParts }) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("maplibre-gl").Map | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const key = `${address.postalCode}|${address.city}|${address.region}|${address.country}`;

  // The place, half a second after the person stops typing.
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => { placeOf(address).then((p) => { if (alive) setPlace(p); }); }, 500);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The map around the place: a new map for a new place (the data around it changes).
  useEffect(() => {
    if (!place || !box.current) return;
    let cancelled = false;
    (async () => {
      const [maplibre, data] = await Promise.all([import("maplibre-gl").then((m) => m.default), areaAround(place, 3, 1.6)]);
      if (cancelled || !box.current) return;
      mapRef.current?.remove();
      const map = new maplibre.Map({
        container: box.current,
        style: styleFor(data),
        center: [place.lng, place.lat],
        zoom: ZOOM,
        interactive: false,
        attributionControl: false, // public-domain data: no credit is owed
        fadeDuration: 0,
      });
      // The dot sits at the centre of the right half: the left half is padding the map centres around.
      map.once("load", () => map.jumpTo({ center: [place.lng, place.lat], padding: { top: 0, bottom: 0, right: 0, left: (box.current?.clientWidth || 0) / 2 } }));
      mapRef.current = map;
    })();
    return () => { cancelled = true; };
  }, [place]);

  useEffect(() => () => { mapRef.current?.remove(); mapRef.current = null; }, []);

  if (!place) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-t-2xl">
      {/* the map, 10% on the left to 40% on the right */}
      <div
        className="absolute inset-0"
        style={{ maskImage: "linear-gradient(to right, rgba(0,0,0,0.1), rgba(0,0,0,0.4))", WebkitMaskImage: "linear-gradient(to right, rgba(0,0,0,0.1), rgba(0,0,0,0.4))" }}
      >
        {/* MapLibre makes its container position: relative, so the container is the filled box's child. */}
        <div ref={box} className="h-full w-full" />
      </div>
      {/* the haze: a soft white mist over the map, heaviest at the top and bottom edges */}
      <div className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(255,255,255,0.55),rgba(255,255,255,0.1)_35%,rgba(255,255,255,0.1)_65%,rgba(255,255,255,0.55))] backdrop-blur-[0.5px]" />
      {/* the place: a dot at the centre of the right half */}
      <div className="absolute left-3/4 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 sm:block">
        <span className="absolute inset-0 animate-ping rounded-full bg-[#e4f222]/50" />
        <span className="relative block size-3.5 rounded-full bg-[#e4f222] ring-[3px] ring-[#1a1919] shadow-[0_0_0_6px_rgba(228,242,34,0.25)]" />
      </div>
    </div>
  );
}
