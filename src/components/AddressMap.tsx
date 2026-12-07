"use client";

import { useEffect, useRef, useState } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import type { StyleSpecification } from "maplibre-gl";

// The person's address on a map behind the Personal information card.
//
// The look is Snazzy Maps' "Assassin's Creed IV" (snazzymaps.com/style/72543), which is a Google Maps style and so
// needs a Google Maps API key. Its rules are re-drawn here with MapLibre on OpenFreeMap's free vector tiles (no key):
// land and parks #4D6059, water #24282B, roads #7F8D89 (highways a step lighter), borders near-black, no labels.
//
// The map fills the card, fades from 10% on the left to 40% on the right under a white haze, and the pin sits at the
// centre of the card's right half. The address is turned into a place once (OpenStreetMap's Nominatim, no key) and
// kept in this browser, so the same address is never looked up twice.

const LAND = "#4d6059";
const WATER = "#24282b";
const ROAD = "#7f8d89";
const HIGHWAY = "#93a09c"; // ROAD at Google's "lightness 17"
const BORDER = "#2b2b2b";

const STYLE: StyleSpecification = {
  version: 8,
  sources: { omt: { type: "vector", url: "https://tiles.openfreemap.org/planet" } },
  layers: [
    { id: "land", type: "background", paint: { "background-color": LAND } },
    { id: "landcover", type: "fill", source: "omt", "source-layer": "landcover", paint: { "fill-color": LAND } },
    { id: "park", type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": LAND } },
    { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": WATER } },
    { id: "waterway", type: "line", source: "omt", "source-layer": "waterway", paint: { "line-color": WATER, "line-width": 1.2 } },
    { id: "building", type: "fill", source: "omt", "source-layer": "building", minzoom: 13, paint: { "fill-color": "#46584f" } },
    {
      id: "road-minor", type: "line", source: "omt", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["minor", "service", "tertiary", "track"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ROAD, "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.4, 16, 3] },
    },
    {
      id: "road-major", type: "line", source: "omt", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["primary", "secondary"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ROAD, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.6, 16, 5] },
    },
    {
      id: "highway", type: "line", source: "omt", "source-layer": "transportation",
      filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": HIGHWAY, "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.8, 16, 7] },
    },
    {
      id: "border", type: "line", source: "omt", "source-layer": "boundary",
      filter: ["<=", ["get", "admin_level"], 4],
      paint: { "line-color": BORDER, "line-width": 1.2 },
    },
  ],
};

type Place = { lat: number; lng: number };

/** One lookup per address, kept in this browser. */
async function placeOf(query: string, signal: AbortSignal): Promise<Place | null> {
  const key = `jw:geo:${query.toLowerCase()}`;
  try {
    const hit = localStorage.getItem(key);
    if (hit) return hit === "none" ? null : (JSON.parse(hit) as Place);
  } catch { /* no storage: look it up */ }
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`;
  const r = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!r.ok) return null;
  const rows = (await r.json()) as { lat: string; lon: string }[];
  const place = rows[0] ? { lat: Number(rows[0].lat), lng: Number(rows[0].lon) } : null;
  try { localStorage.setItem(key, place ? JSON.stringify(place) : "none"); } catch { /* fine */ }
  return place;
}

export default function AddressMap({ address }: { address: string }) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("maplibre-gl").Map | null>(null);
  const [place, setPlace] = useState<Place | null>(null);

  // The address as a place, a second after the person stops typing.
  useEffect(() => {
    const q = address.trim();
    if (q.length < 4) { setPlace(null); return; }
    const ac = new AbortController();
    const t = setTimeout(() => { placeOf(q, ac.signal).then(setPlace).catch(() => {}); }, 1000);
    return () => { clearTimeout(t); ac.abort(); };
  }, [address]);

  // The map, made once a place is known; moved when the place changes.
  useEffect(() => {
    if (!place || !box.current) return;
    // The pin sits at the centre of the right half: the left half is padding the map centres around.
    const padding = () => ({ top: 0, bottom: 0, right: 0, left: (box.current?.clientWidth || 0) / 2 });
    if (mapRef.current) { mapRef.current.jumpTo({ center: [place.lng, place.lat], padding: padding() }); return; }
    let cancelled = false;
    (async () => {
      const maplibre = (await import("maplibre-gl")).default;
      if (cancelled || !box.current) return;
      const map = new maplibre.Map({
        container: box.current,
        style: STYLE,
        center: [place.lng, place.lat],
        zoom: 13.5,
        interactive: false,
        // The tiles' own credit (OpenFreeMap, OpenMapTiles, OpenStreetMap), folded into the small "i" button.
        attributionControl: { compact: true },
        fadeDuration: 0,
      });
      map.once("load", () => {
        map.jumpTo({ center: [place.lng, place.lat], padding: padding() });
        map.getContainer().querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      });
      mapRef.current = map;
    })();
    return () => { cancelled = true; };
  }, [place]);

  useEffect(() => () => { mapRef.current?.remove(); mapRef.current = null; }, []);

  if (!place) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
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
      {/* the pin, at the centre of the right half */}
      <div className="absolute left-3/4 top-1/2 hidden -translate-x-1/2 -translate-y-full sm:block">
        <span className="absolute left-1/2 top-full size-10 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full bg-[#e4f222]/40" />
        <svg width="34" height="44" viewBox="0 0 34 44" className="relative drop-shadow-[0_6px_10px_rgba(26,25,25,0.35)]">
          <path d="M17 43C17 43 32 27.5 32 17A15 15 0 0 0 2 17C2 27.5 17 43 17 43Z" fill="#1a1919" />
          <circle cx="17" cy="17" r="6.5" fill="#e4f222" />
        </svg>
      </div>
    </div>
  );
}
