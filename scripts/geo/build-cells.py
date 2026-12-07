"""Rebuild public/geo from public-domain sources (see README.md). Run from a folder holding:
  ne_10m_land, ne_10m_lakes, ne_10m_rivers_lake_centerlines, ne_10m_urban_areas, ne_10m_roads,
  ne_10m_admin_1_states_provinces_lines, ne_10m_populated_places_simple (.geojson, Natural Earth), and
  2023_Gaz_zcta_national.txt (US Census). Usage: python build-cells.py <output folder, e.g. public/geo>"""
import json
import sys

from shapely.geometry import box, mapping, shape
from shapely.strtree import STRtree

OUT = sys.argv[1]
LON0, LON1, LAT0, LAT1, STEP = -170, -50, 14, 72, 2


def load(f, keep=lambda p: True):
    fs = [x for x in json.load(open(f + ".geojson"))["features"] if keep(x["properties"] or {})]
    g = [shape(x["geometry"]) for x in fs]
    return [x if x.is_valid else x.buffer(0) for x in g]


area = box(LON0, LAT0, LON1, LAT1)
layers = {
    "land": load("ne_10m_land"),
    "lakes": load("ne_10m_lakes"),
    "urban": load("ne_10m_urban_areas"),
    "rivers": load("ne_10m_rivers_lake_centerlines"),
    "roads": load("ne_10m_roads", lambda p: p.get("continent") == "North America"
                  and p.get("type") in ("Major Highway", "Secondary Highway", "Beltway", "Road", "Bypass")),
    "states": load("ne_10m_admin_1_states_provinces_lines", lambda p: p.get("adm0_a3") in ("USA", "CAN", "MEX")),
}
for k in layers:
    layers[k] = [g for g in layers[k] if g.intersects(area)]
trees = {k: STRtree(v) for k, v in layers.items()}


def rnd(o):
    if isinstance(o, (list, tuple)):
        if o and isinstance(o[0], (int, float)):
            return [round(o[0], 4), round(o[1], 4)]
        return [rnd(x) for x in o]
    return o


def parts(g, poly):
    out = []
    if g.is_empty:
        return out
    gs = [g] if g.geom_type in ("Polygon", "LineString") else list(getattr(g, "geoms", []))
    for x in gs:
        if poly and x.geom_type == "Polygon":
            out.append(rnd(mapping(x)["coordinates"]))
        elif not poly and x.geom_type == "LineString" and len(x.coords) > 1:
            out.append(rnd(mapping(x)["coordinates"]))
        elif x.geom_type in ("MultiPolygon", "MultiLineString", "GeometryCollection"):
            out += parts(x, poly)
    return out


for lon in range(LON0, LON1, STEP):
    for lat in range(LAT0, LAT1, STEP):
        cell = box(lon - 0.02, lat - 0.02, lon + STEP + 0.02, lat + STEP + 0.02)
        data = {}
        for k, tree in trees.items():
            poly = k in ("land", "lakes", "urban")
            res = []
            for i in tree.query(cell):
                g = layers[k][i].intersection(cell)
                if not g.is_empty:
                    res += parts(g.simplify(0.0015, preserve_topology=True), poly)
            if res:
                data[k] = res
        if "land" in data:
            open(f"{OUT}/cells/{lon}_{lat}.json", "w").write(json.dumps(data, separators=(",", ":")))

z = {}
for i, line in enumerate(open("2023_Gaz_zcta_national.txt")):
    if i:
        p = line.split("\t")
        z.setdefault(p[0][0], {})[p[0]] = [round(float(p[5]), 3), round(float(p[6]), 3)]
for d, m in z.items():
    open(f"{OUT}/zip/{d}.json", "w").write(json.dumps(m, separators=(",", ":")))

c = []
for x in json.load(open("ne_10m_populated_places_simple.geojson"))["features"]:
    p = x["properties"]
    if p.get("adm0_a3") in ("USA", "CAN", "MEX", "PRI"):
        c.append([p["nameascii"], p.get("adm1name") or "", p["adm0_a3"], round(p["latitude"], 3), round(p["longitude"], 3)])
open(f"{OUT}/cities.json", "w").write(json.dumps(c, separators=(",", ":")))
