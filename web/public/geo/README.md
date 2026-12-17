# web/public/geo - base map and city vectors

Drop these files into `web/public/geo/` exactly as named. The app reads them through the contracts in the spec.

## basemap.jpg + basemap.bounds.json
Sub-metre satellite mosaic of the whole design box (8.3 km east-west by 5.7 km north-south, 47 km2), resampled to 2.39 m per pixel so it is 5.4 MB and loads fast.
Two acquisitions, split by a clean north-south seam at lon 31.2885:
- west of the seam: 2025-09-29, GeoEye-1, 0.46 m (18 of 50 districts)
- east of the seam: 2024-01-13, WorldView-2, 0.50 m (32 districts)
The dates were read from Esri's own metadata at 256 sample points across the box, not assumed. `acquired_at` is the older date, so the app never claims a fresher image than exists; `mosaic` carries both. Show the range in the legend.
Licence: Esri World Imagery, not open data. Attribution is required and is in the sidecar. Fine for this university project; for public or commercial use, use `basemap_2026.jpg` instead.

## basemap_2026.jpg + basemap_2026.bounds.json (optional layer)
Copernicus Sentinel-2C, 2026-12-13, cloud 0.00008%, 10 m, same box. It is the newest image of the city by about 2.5 years, but at 10 m it shows built-up extent only: no streets, no roofs. Offer it as an optional "newest imagery" toggle, labelled with its date and resolution. Never the default.

## buildings.geojson
9,174 building footprints (Polygon, WGS84), Microsoft Global ML Building Footprints, ODbL, Egypt tile of 2026-02-23. Every one of the 50 districts has coverage, from 9 to 985 footprints.
Do not use OSM buildings for this city: OSM has only 861 in the whole box and 23 of the 50 districts have none at all.
Caveat to state in the UI: the box includes farmland and riverside villages in the west and south, so 9,174 is not all "the city". 0 of the 9,174 carry a height or levels tag; the rest take the assumed-height badge.

## roads.geojson
3,288 road centrelines (LineString, WGS84), OpenStreetMap via Overpass, 671 km total, ODbL. Every district centroid has road geometry within 500 m. Context only: no metrics, no click target.

## Attribution strings
- Imagery: Esri, Maxar, GeoEye, Earthstar Geographics, and the GIS User Community
- Sentinel-2: Contains modified Copernicus Sentinel data 2026
- Footprints and roads: Microsoft Global ML Building Footprints (ODbL); OpenStreetMap contributors (ODbL)
