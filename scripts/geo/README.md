# Map data for the Profile address map

`public/geo` is built from public-domain data, so the map needs no tile service, no lookup service and no credit:

- `cells/<lng>_<lat>.json`: Natural Earth 1:10m land, lakes, rivers, urban areas, highways (North America) and state
  lines, clipped to 2-degree squares over North America (lng -170..-50, lat 14..72), simplified to ~150 m and rounded
  to 4 decimals. Keys of each file: land, lakes, urban (polygons), rivers, roads, states (lines).
- `zip/<first digit>.json`: US Census 2023 ZIP Code Tabulation Area centres, `{ "94105": [lat, lng] }`.
- `cities.json`: Natural Earth populated places in the US, Canada, Mexico and Puerto Rico, `[name, state, country, lat, lng]`.

Sources: https://github.com/nvkelso/natural-earth-vector (geojson/ne_10m_*.geojson) and
https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_zcta_national.zip.
`build-cells.py` rebuilds everything from those files (Python with shapely).
