You are building a production-quality web application in this repository. It is a digital twin of the New Assiut water supply network for a Modelling and Simulation course project. Build the whole app in one pass, then verify it against the acceptance list at the end. Do not ask questions; where a detail is not specified, follow the rules in this prompt and label anything derived.

## 0. The repository you are in

The project root already contains: `design/design_v27-final.json` (the design of record), `simulation/` (SimPy model, drivers, `results/results.json`, figures, `README.md`), `maps/` (two PNGs), `docs/` (a long implementation plan in Markdown). Create the app in a subdirectory `web/` and leave those files untouched.

One exception, and it is the only file you may create outside `web/`: `simulation/export_series.py` (section 11). You may add it. You may not modify, move or delete any existing file in `design/`, `docs/`, `maps/`, `simulation/` or the root `README.md`. If the exporter needs something the model does not expose, stop and report that instead of editing the model.

## 1. What the app is

A single-page application with two views of one 3D scene:

- **3D view**: the city and the water network in perspective, on a satellite base image, with real building footprints extruded where they exist.
- **2D view**: the same scene in true orthographic plan view, straight down, no vertical exaggeration.
- **A real morph between them**: the camera projection animates from perspective to orthographic while the vertical exaggeration flattens. It is not a cross-fade, it is not two different renderers, and it is not a camera tilt from 58 degrees to 0 degrees with a perspective camera still running.

Around the scene: a KPI rail of simulation results, an inspector drawer of design data, a bottom strip of distributions and scenarios, and a provenance drawer that shows where every number came from.

The app is a course demo. It must look calm and credible, load fast, and never show a number it cannot source.

## 2. Non-negotiable rules

1. **Provenance.** Every quantity displayed comes from `design/design_v27-final.json` or `simulation/results/results.json`, or from a formula you write in `src/data/metrics.ts` with the formula string attached. Never hardcode a design or simulation value in a component. If a number is not in those files and does not follow from them arithmetically, do not display it.
2. **Geometry honesty.** The design file contains points (plant, intake, 7 tanks, 11 DMA centroids, 50 district centroids) and a skeleton of node-to-node pipe segments with diameter and design length. It has no DMA polygons, no street-level pipe routes and no internal reticulation. Anything you draw that is not a point in the file must be derived by one of the stated rules in section 5 and badged **derived** in the UI.
3. **No invention.** Do not invent street polylines, hourly time series, tank level curves, KPIs, coordinates, incident dates, capacities, "typical" values or analytical fallback curves. Where data is missing, render the missing state explicitly and say why.
4. **No keys, no accounts, no tile services, no backend.** Everything ships in the repo and works offline.
5. **One scene, one camera, one store.** No second 2D renderer, no scene swap.

## 3. Stack (pin these exact versions) and performance mandates

`vite ^7.1.0`, `react ^19.2.0`, `react-dom ^19.2.0`, `typescript ~5.9.0`, `three ^0.180.0`, `@react-three/fiber ^9.3.0`, `@react-three/drei ^10.7.0`, `zustand ^5.0.8`, `zod ^4.6.0`, `tailwindcss ^3.4.17` with `postcss` and `autoprefixer` (v3 config file, not v4 CSS-first), `vite-plugin-compression2 ^2.5.4` (Brotli + gzip on `build`), `@fontsource/inter`, `@fontsource/ibm-plex-sans-arabic`, `@fontsource/jetbrains-mono`. React 19 is required by R3F 9 and this exact set was install-tested; do not downgrade React, do not upgrade anything, and do not add a map, chart or UI kit library. Charts are hand-built SVG.

`npm install` then `npm run dev` must work on a clean clone with no environment variables. `npm run build` must succeed. `npm run typecheck` (`tsc --noEmit`) must pass with strict mode on.

**Draw-call batching (mandatory).** City buildings, roads, the 50 district columns and the network nodes render through merged `BufferGeometry` or `InstancedMesh`, never one mesh per feature. Buildings merge into 1 km tile chunks so frustum culling still works. Budget: at most 12 merged chunks for the buildings and at most 35 WebGL draw calls for the whole scene with every layer on. Report the measured number.

**Background processing (mandatory).** `src/workers/geo.worker.ts` parses `buildings.geojson` and `roads.geojson`, projects them into local metres with the same transform as everything else, and builds the merged position, normal and index arrays as `Float32Array`/`Uint32Array` buffers, returned as transferables. It also returns the per-district footprint counts and the count of polygons that failed to triangulate. The main thread only wraps the returned buffers in `BufferGeometry`. DMA hulls are not computed here: they are computed once at build time in `derive.mjs`. If `Worker` construction throws, fall back to the same module on the main thread behind one interface, log a named warning, and keep the app working.

**Runtime validation.** `src/data/schemas.ts` holds zod schemas for `derived.json`, `results.json` and the two bounds sidecars, validated once at load; a failure renders a named error naming the file and the failing field. Do not run zod over 9,174 GeoJSON features on the main thread - the worker does a structural check and a per-feature guard instead.

**Code splitting.** `ModelTab`, `ValidationTab`, `AttributionTab`, `SensitivityTab`, `AgentsTab` and `ProvenanceDrawer` load through `React.lazy()` with a `<Suspense>` fallback that is a skeleton of the same size, so opening a tab never shifts the layout.

**GPU resilience.** `<TwinCanvas />` sits inside an `<ErrorBoundary>` that shows a named error instead of a white screen, handles `webglcontextlost` (prevent default, attempt restore, and if the context does not come back show the error state), and runs `dpr={[1, 2]}` so a 4K screen does not quadruple the fragment cost.

## 4. File tree

```
web/
  public/geo/{basemap.jpg, basemap.bounds.json, basemap_2026.jpg, basemap_2026.bounds.json, buildings.geojson, roads.geojson, README.md}
  scripts/{derive.mjs, check-data.mjs}
  src/main.tsx  src/App.tsx
  src/styles/{tokens.css, global.css}
  src/data/{derived.json, loaders.ts, metrics.ts, schemas.ts, types.ts}
  src/store/useView.ts
  src/workers/geo.worker.ts
  src/components/ui/{ErrorBoundary.tsx, SkeletonCard.tsx}
  src/scene/{TwinCanvas,MorphCamera,Ground,Basemap,Roads,CityBuildings,DistrictColumns,DmaHulls,PipeNetwork,Nodes,Labels3D,ReplayLayer}.tsx
  src/scene/useProjection.ts
  src/panels/{TopBar,KpiRail,BottomStrip,RightDrawer,ProvenanceDrawer,Legend}.tsx
  src/panels/tabs/{AssetTab,ModelTab,ValidationTab,AttributionTab,SensitivityTab,AgentsTab}.tsx
  src/lib/{geo.ts, hull.ts, erlang.ts, geojson.ts, format.ts}
  index.html  package.json  tsconfig.json  vite.config.ts  tailwind.config.js  postcss.config.js  README.md
```

There is no `buildingHeight.ts`, no `constants.ts` holding domain values, and no `config/` directory. Camera presets, colours and layout constants are fine where they live (store, `tokens.css`, the component that uses them); domain values live only in the two JSON files and in `metrics.ts` formulas.

## 5. Data contracts

### 5.1 Read the two JSON files verbatim

`design_v27-final.json` keys: `plant`, `intake`, `tanks[7]`, `pumps[5]`, `prvs[5]`, `districts[50]`, `pipes[9]`, `pipe_schedule[20]`, `params`, `dmas[11]`, `feeders[11]`, `open_items[2]`, `subzones[11]`, `generation[4]`.

`results.json` keys: `monte_carlo`, `sensitivity_pop`, `sensitivity_break`, `sensitivity_pump`, `attribution`, `attribution_paired`, `variant`, `design_p`, `qr_setpoints`, `validation`, `assumptions`, `runtime_s`.

Load both at startup. On parse failure render a full-screen error naming the file and its expected path. Never substitute a fallback dataset and never fall back to "deterministic analytical curves" if `results.json` is missing - a synthetic result set is the one failure this app cannot survive.

Read exactly these paths: shortage hours `monte_carlo.shortage_hours.{mean,sd,median,min,max}`; unserved `monte_carlo.shortage_m3.{...}`; breaks `monte_carlo.breaks.{...}`; break-under-repair `monte_carlo.break_hours.mean`; plant outage `monte_carlo.plant_out_hours.{...}`; run identity `monte_carlo.{n_reps,hours_per_rep,warmup_h,hours_total}`; per-DMA `monte_carlo.dma["DMA-01".."DMA-11"].{short_hours_mean,short_hours_sd,short_hours_max,short_m3_mean,pressure_hours_mean,pressure_hours_sd,pressure_hours_max,events_mean,min_pressure_mean,min_pressure_worst}`; tanks `monte_carlo.tanks["PLANT"|"T-RN"|"T-RH"|"T-Z1"|"T-RE"].{cap,dead,min_mean,min_worst,hours_at_dead_mean,pct_empty_years}`; setpoints `qr_setpoints.{RN,RH,Z1}.{dbar,L_h,L_eff_h,R_reliability,R_op,cap,pump,source,q_refill}`; availability `monte_carlo.availability_sim.*`; attribution `attribution_paired[].{label,n,base_mean,scenario_mean,diff_mean,diff_sd,diff_se,reduced_years,same_years,increased_years}`; sensitivities `sensitivity_pop[]`, `sensitivity_break[]`, `sensitivity_pump[]` each `{label,n,shortage_hours_mean,shortage_hours_sd,shortage_m3_mean,pressure_hours_mean,shortage_dmas_mean}`; `validation[]`, `assumptions[]`, `design_p.*`; design blocks `design.{dmas,pumps,prvs,tanks,generation,subzones,feeders,pipes,pipe_schedule,params,open_items}`; the intake `design.intake.{lat,lon,elev}` (drawn) and `design.intake.superseded` (audit only, never drawn).

District ids are the file's own: 50 entries with ids 1-54, and 22, 23, 24 and 52 absent. Label districts with the file id. Never renumber them to 1-50 and never print a `D01`-`D50` range.

### 5.2 `scripts/derive.mjs` writes `src/data/derived.json`

Node built-ins only, run from `predev` and `prebuild`. Local ENU metres about the plant (27.26058, 31.29488): `x = (lon - lon0) * 98570`, `z = -(lat - lat0) * 110946`. Output `{meta, nodes[], segments[], hulls[], districts[], unlocated[]}` with `meta = {generated_at, design_version: params.version, datum_m: 70, bbox_city, bbox_scene, origin, counts}`, where `bbox_city` covers the 50 district centroids (8.2 x 5.7 km) and `bbox_scene` also covers the intake (17.7 x 5.7 km).

Rules, in order:
1. Nodes for plant, intake, 7 tanks, 5 pump groups, 5 PRVs, 11 DMA centroids, 50 district centroids, each with `{id, kind, label, label_ar, lat, lon, x, z, elev, located, derived}`.
2. Junctions `PLANT-OUTLET`, `J-CORE`, `BREAK-13DEC` have no coordinates. Place each on the straight chord between the located endpoints of its chain, at the fraction given by cumulative design length: `J-CORE` on PLANT->T-RH at `(398+2066)/(398+2066+6208)`; `BREAK-13DEC` on PLANT->T-RN at `(398+3090)/(398+3090+5245)`. `derived: true`. Never give these three a real coordinate from any other source.
3. Segments from `pipes[]` and `pipe_schedule[]`: two-point chords, carrying `dn_mm`, `length_m`, `kind`, `status`, `derived_geometry: true`. The chord is shorter than `length_m`; never recompute a length from the chord.
4. DMA hulls: convex hull (monotone chain) of member district centroids from `dmas[].districts`. Under three distinct points, a 250 m circle. `derived: true`.
5. Districts: centroid, `elev`, `pop`, `zone`, `dma` (first DMA listing it), Arabic `name`.
6. Every asset with `lat`/`lon` becomes a normal node. Keep the `unlocated[]` mechanism for future gaps, but it is empty: `T-Z1` now carries coordinates (27.269165, 31.342461), 120 m north-east of T-RH on the same plateau. Its `loc_source` and `loc_note` fields say the site comes from the design record and the offset is a drawing rule, so the node is `located: true` and its position is `derived: true`.
7. The intake is a normal located node from `design.intake` (27.2157, 31.1674, elev 55). `intake.superseded` is never used for anything.

### 5.3 `simulation/results/timeseries.json` (the replay input)

```jsonc
{ "meta": {"design_version":"v27","generated_at":"iso","seed":0,"hours":8760,"rep":0},
  "hourly": {"t":[0],"demand_ls":[0],"tanks":{"PLANT":[],"T-RN":[],"T-RH":[],"T-Z1":[]},
             "short_dmas":[[]]},
  "events": [ {"t":1234,"kind":"break|pump_fail|plant_out|inlet_open|inlet_close",
               "asset":"M5-02","dma":"DMA-04","crew":1,"duration_h":6.2,"queued_h":0.0} ] }
```

Nothing else in the app may assume a time series exists.

### 5.4 Selector registry (these paths, no others)

| Figure | Path |
|---|---|
| Shortage hours | `monte_carlo.shortage_hours.{mean,sd,median,min,max}` |
| Unserved volume | `monte_carlo.shortage_m3.{mean,sd,median,min,max}` |
| Breaks per year | `monte_carlo.breaks.{...}` |
| Break-under-repair hours | `monte_carlo.break_hours.mean` |
| Plant outage hours | `monte_carlo.plant_out_hours.{...}` |
| Run identity | `monte_carlo.n_reps`, `.hours_per_rep`, `.warmup_h`, `.hours_total` |
| Per-DMA block | `monte_carlo.dma[id].{short_hours_mean,short_hours_sd,short_hours_max,short_m3_mean,pressure_hours_mean,pressure_hours_sd,pressure_hours_max,events_mean,min_pressure_mean,min_pressure_worst}` |
| Tank block | `monte_carlo.tanks[id].{cap,dead,min_mean,min_worst,hours_at_dead_mean,pct_empty_years}` |
| (Q,R) setpoints | `qr_setpoints.{RN,RH,Z1}.{dbar,L_h,L_eff_h,R_reliability,R_op,cap,pump,source,q_refill}` |
| Availability | `monte_carlo.availability_sim.*` |
| Paired attribution | `attribution_paired[]` |
| Sensitivities | `sensitivity_pop[]`, `sensitivity_break[]`, `sensitivity_pump[]` |
| Validation | `validation[]` |
| Assumptions | `assumptions[]` |
| Design parameters | `design_p.{pop,lpc,kmax,kph,plant_m3d,plant_ls,units,units_under,ppu,zone_hgl,nonres,c,dma_count}` |
| Design blocks | `design.{dmas,pumps,prvs,tanks,generation,subzones,feeders,pipes,pipe_schedule,params,open_items}` |
| Intake | `design.intake.{lat,lon,elev}`; `design.intake.superseded` audit only |

### 5.5 Derived-metric registry (`src/data/metrics.ts`)

Each entry is `{ id, label, unit, formula, compute(data) }`; the formula string is shown next to the value in the provenance drawer.

| id | formula | why it exists |
|---|---|---|
| `peak_hour_total` | sum of `dmas[].q_ph` | The design's own peak-hour demand, 517.7 L/s. |
| `plant_vs_peak` | `design_p.plant_ls` / `peak_hour_total` | "The plant meets 78% of the peak hour; storage carries the rest." |
| `storage_installed` | sum of `tanks[].m3` | 15,750 m3 over 7 tanks. |
| `storage_in_balance` | caps of PLANT + T-RN + T-RH + T-Z1 | 14,000 m3; T-E1 and T-RE are excluded by the design itself. |
| `storage_above_dead` | `storage_in_balance` minus the four dead volumes from `monte_carlo.tanks` | Auditable, unlike the report's rounded 13,000. |
| `pop_by_zone` | `dmas[].pop` grouped by `zone` | Zone legend labels. |
| `subzone_total` | sum of `subzones[].subzones` | 36 metered sub-zones. |
| `dma_rank` | `monte_carlo.dma` sorted by `short_hours_mean` | Drives the shortage ramp and the worst-DMA callout. |
| `crew_rho` | `lambda = breaks.mean / hours_per_rep`, `mu = 1/6`, `rho = lambda / (c*mu)` | The crew-queue panel. |
| `repair_workload_h` | `breaks.mean * 6` | About 21 crew-hours a year. |

## 6. Base map and the real city

All geo assets are local files under `public/geo/`, delivered as a zip the user unpacks there. They may be absent; the app must build, run and demo without them.

```
public/geo/basemap.jpg              4242 x 3146 px, mosaic of two acquisitions
public/geo/basemap.bounds.json      sidecar
public/geo/basemap_2026.jpg         optional Sentinel-2 layer, own sidecar
public/geo/basemap_2026.bounds.json
public/geo/buildings.geojson        9,174 polygons, Microsoft Global ML Building Footprints
public/geo/roads.geojson            3,288 OSM ways
public/geo/README.md                dates and licences as delivered
```

**Base image.** `basemap.bounds.json` carries `north`, `south`, `east`, `west`, `crs:"EPSG:4326"`, `resolution_m`, `acquired_at`, `acquired_at_latest`, `mosaic`, `source`, `attribution`, `license`. Today: `acquired_at` 2024-01-13, `acquired_at_latest` 2025-09-29, and a `mosaic` whose seam is at lon 31.2885 - west of the seam 2025-09-29 GeoEye-1 at 0.46 m, east of it 2024-01-13 WorldView-2 at 0.50 m.

Place `basemap.jpg` on the ground plane with its four corners computed from the sidecar through the same ENU transform as everything else. Do not hand-place it, do not fit it by eye; assert in a dev check that the four corners land within 1 m of the projected bounds.

**Texture size is a hard limit.** The image is 4242 x 3146 px on purpose. A sharper 8483 px version exists and was rejected because a texture wider than 8192 px per side fails on many GPUs. Never upscale, never resample, never replace it with a larger image; if a basemap over 8192 px per side is supplied, refuse it with a named warning instead of rendering a blank ground. There is no second basemap style: no "light map", no tile fallback.

**Legend, once and exactly:** "Imagery 2024-01-13 to 2025-09-29 (two dates, north-south seam at 31.2885 deg E)" plus the `attribution` and `license` strings as delivered. Show the range, not one date: a single date would be a lie about half the map.

**Optional second layer.** `basemap_2026.jpg` is Copernicus Sentinel-2C of 2026-12-13 at 10 m, the newest image of the city. It is a toggle, off by default, labelled "Sentinel-2 2026-12-13, 10 m - shows built-up extent only". It never replaces the default basemap. If the file is absent the toggle is hidden.

**Buildings.** `buildings.geojson` is Microsoft Global ML Building Footprints (ODbL): 9,174 polygons, all 50 districts. It is not OSM; OSM has 861 footprints in the whole box with 23 districts empty, so do not use OSM for buildings.

Height: **6 m for every footprint, stated as an assumption.** None of the 9,174 polygons carries a `height` or `building:levels` tag. There is no three-case rule, no inference from footprint area, no estimator module, and no other source. Do not compute a height from polygon area, levels, neighbours or anything else.

Merge all footprints into `BufferGeometry` chunks by 1 km tile (see section 3), targeting at most 12 chunks. Skip and count any polygon that fails to triangulate. Ground each building at the elevation of the nearest district centroid, badged derived. One material, flat shaded, so the network colours stay the brightest thing on screen.

**Coverage chip**, exactly one, always visible: "Buildings: 9,174 footprints, 50 of 50 districts, heights assumed at 6 m (no height tags in the source)", and a caveat clause that the box includes farmland and riverside villages in the west and south, so 9,174 is not all city. Read the counts from the GeoJSON, do not hardcode them.

**Roads.** `roads.geojson` is OpenStreetMap contributors (ODbL): 3,288 ways, about 671 km. Flat ribbons 0.4 m above ground in 3D, 1 px lines in 2D, neutral grey, no click target, no metrics, width by class only.

Attribution line in the legend: "Buildings: Microsoft Global ML Building Footprints (ODbL). Roads: OpenStreetMap contributors (ODbL)."

**The intake and the raw mains.** The design file's top-level `intake` is at 27.2157, 31.1674, elev 55 - a real located asset 13.5 km south-west of the plant and outside the 8.2 x 5.7 km city box. `intake.superseded` (27.24, 31.245) is audit only: never draw it, never measure from it, never frame on it. Draw both raw mains as straight dashed lines from the intake to the plant, labelled "route unmeasured, 18-20 km published, 13.5 km straight line", with no computed length.

**Degradation, implement exactly:** a district with footprints renders buildings and hides its elevation column; a district without footprints renders its column badged derived; a missing `buildings.geojson` renders columns for all districts with the chip "footprints unavailable - elevation columns shown"; a missing `basemap.jpg` renders the datum plane with a graticule and the chip "no basemap asset - schematic ground"; a missing `roads.geojson` greys out the roads chip; a missing `basemap_2026.jpg` hides that toggle; an unresolved intake disables the raw-mains layer with "intake position unresolved". With all geo assets missing the app still builds, runs and demos.

Google Earth Engine is not a dependency and must not appear in the app.

## 7. The scene

Two extents. The **city box** (50 district centroids) is 8.2 km east-west by 5.7 km north-south; that is what the basemap covers and what the default camera frames. The **scene box** adds the intake and is 17.7 km east-west by 5.7 km, about 18 km on the diagonal. Datum plane at 70 m. Two vertical scales: `terrainScale` for relief and asset placement (6x in 3D, labelled in the legend, animating to 0.001 in 2D) and `structureScale` for building heights, tank depths and tower stubs (1x, true to scale, also animating to 0.001 in 2D). Never scale to exactly 0.

Framing an 18 km scene so the city stays readable: presets are `Overview` (city box), `Plant`, `Zone 1`, `T-Z1`, `DMA-04`, `Raw mains` (intake to plant) and `Fit all` (scene box). When the intake is off-frustum, show a small edge marker pointing to it with its distance. The 2D view defaults to the city box and can zoom out to the scene box. Draw the raw-mains layer only when `Raw mains`, `Fit all`, or a zoom that includes the intake is active.

**Focus, not isolation.** Selecting a DMA or a zone dims everything outside it to 15% opacity and hides its labels; it never hides a number and never changes a KPI. Focus comes from `dmas[].districts` and `districts[].zone`. There are no invented "zone view" presets with their own coordinates or node counts.

Pipes are `CylinderGeometry` per segment, radius `max(dn_mm/2000, 0.6)` metres in 3D and a minimum 1.5 px stroke in 2D, so a 200 mm feeder is visible at city scale. Colour by kind: manifold and trunks petrol, feeders aqua, raw mains dashed grey from the intake to the plant with the label "route unmeasured, 18-20 km published, 13.5 km straight line" and no computed length (`length_m` is null for both). Assumed links (`status:"A"`) dashed. No animated flow pulses: a pulse implies a measured velocity and direction we do not have. Legend note: "pipe width is symbolic below 1.5 px; DN is in the inspector".

Tanks are vertical cylinders sized from `m3` at the design's 4 m depth (3 m for T-RE), filled to `monte_carlo.tanks[id].min_mean` - the mean of the yearly minimum, and the card must say exactly that, not "current level". A ring marks dead storage. `T-Z1` is a real 2,000 m3 elevated tank on a 32 m tower beside T-RH, at its own coordinates: give it its tower stub from `tower_h`, its fill level like the others, and the derived badge on its position, because the site is from the design record and the exact offset is a drawing rule.

Pump groups show one box per unit with duty units solid and the standby outlined, so N+1 is visible. PRVs are small valve glyphs coloured by `set_bar` and labelled with `hgl_out`. The intake is a ring at its real coordinates, 13.5 km south-west of the plant. Do not model clarifiers or any other plant equipment that is not in the file: the plant is a compound block with its three tanks.

Labels: asset ids always, district names in Arabic at closer zooms, `dir="auto"`, `pointer-events:none` except on their own click target.

## 8. The morph (this is the part most likely to be built wrong)

One store value `morphT` in [0,1]; `mode` is derived from it. Duration 900 ms, `easeInOutCubic`.

- Each frame set `camera.projectionMatrix = lerp(P_persp, P_ortho, e(t))` and keep `projectionMatrixInverse` in sync. Compute both target matrices once per mode change from the same camera pose, not per frame. Do not call `updateProjectionMatrix()` during the flight and do not touch `matrixAutoUpdate`.
- Animate `terrainScale` and `structureScale` from 6/1 to 0.001/0.001 over the same window, applied to the elevation axis of columns, tank heights, tower stubs, node offsets and building heights.
- 0-120 ms: turn off orbit damping, lock rotation, lerp the camera pose to the plan pose (same target, straight down).
- 380-470 ms: fade out 3D-anchored labels and set `pointer-events:none` on them at 380 ms. 430-520 ms: fade in screen-space labels at their projected positions. The 40 ms overlap must never show both at full opacity.
- 0-900 ms: hull fill opacity 0.10 -> 0.18; graticule, north arrow and scale bar fade in over 520-900 ms.
- Toggling mid-flight re-targets from the current `morphT` and current camera pose. It must never jump to 0 or 1 and never freeze.
- On settle, restore R3F's resize handling and re-enable controls; a resize during the flight re-derives the target matrices.
- `prefers-reduced-motion`: 150 ms, same path.
- If the matrix lerp will not stabilise on the target machine, the only acceptable fallback is animating fov 45 -> 4 with the camera distance scaled by `1/tan(fov/2)` and near/far adjusted logarithmically. A cross-fade between two cameras is not acceptable, and neither is a perspective camera tilted to 0 degrees labelled "orthographic-style".

Assert in a dev check: at `morphT = 0` and `1` the projection matrix equals the reference matrices to within 1e-6, and the count of mounted scene components does not change during a transition.

## 9. Theme and typography

Light water palette on a near-white canvas; petrol and aqua; red reserved exclusively for shortage and unserved volume. Put these tokens in `src/styles/tokens.css` and use them; do not invent colours in components. There is no purple, no magenta, no gradient and no glassmorphism anywhere in this app.

```css
:root{
  --canvas:#F6FAFB; --surface:#FFFFFF; --surface-2:#EDF5F7;
  --line:#DCE7EA; --line-strong:#C2D4D9;
  --ink:#0A2A33; --ink-2:#3E5C66; --ink-3:#6C8892;
  --water-050:#E8F6FA; --water-100:#CDEAF1; --water-300:#7FCFDE;
  --water-500:#0E9BB5; --water-700:#0B6B80; --petrol-900:#06303B;
  --zone-1:#0F766E; --zone-2:#0E7490; --zone-3:#1E4E8C;
  --alert:#C62828; --alert-soft:#FDECEC; --warn:#B26A00; --ok:#0E7C5A; --derived:#6C8892;
  --r-1:6px; --r-2:10px; --r-3:14px;
  --shadow-1:0 1px 2px rgba(6,48,59,.06),0 8px 24px rgba(6,48,59,.06);
  --s-1:4px; --s-2:8px; --s-3:12px; --s-4:16px; --s-5:24px; --s-6:32px;
}
```

Inter for Latin UI, IBM Plex Sans Arabic for the 50 Arabic district names, JetBrains Mono for every figure with `font-variant-numeric: tabular-nums`. Type scale 11/12/14/16/20/28, weights 400/500/600, panel titles 12 px uppercase with 0.04em tracking. No blur filters, no gradients, no glassmorphism. Derived badges are `--derived` with a 1 px dashed border, never a warning colour. Body text contrast at least 4.5:1 in both Arabic and Latin faces on the real surfaces.

## 10. Panels and behaviour

**Top bar (56 px).** Title "New Assiut - BAS221 digital twin". Right: dataset chips `design v27` and `results run` (the second in a warning state when `results.json` has no `design_version` or one that differs from the design file), the **3D | 2D** segmented toggle, EN/AR toggle, provenance button. No live clock, no GPS readout, no telemetry ticker.

**Left KPI rail (320 px, scrollable).** Five cards, each a figure plus a min-median-max whisker drawn as SVG: shortage hours per year with "median ..., worst year ..."; unserved volume; breaks per year; hours with a break under repair; plant outage hours. Footnote with replications, hours per replication and warm-up. Then the worst-DMA callout computed by sorting `monte_carlo.dma` on `short_hours_mean`.

**Centre canvas.** Layer chips top-left: DMAs, Trunks, Feeders, Raw mains, Tanks, Pumps, PRVs, Generation, Shortage overlay, Districts, Buildings, Roads, Imagery 2026. Camera presets top-right: Overview, Plant, Zone 1, T-Z1, DMA-04, Raw mains, Fit all. Bottom-left: the schematic badge, always on: "Schematic view. Pipes are node-to-node segments with design lengths; routes, DMA boundaries and terrain are derived, not surveyed. No street-level hydraulic model." Bottom-right: the coverage chip and the imagery chips from section 6.

**Right drawer (380 px), six tabs**, the last five lazy-loaded behind `<Suspense>` with skeleton fallbacks of the same size.
- *Asset*: clicking any node shows its full design record from the file (tank: id, name, m3, elev, type, twl, tower_h, hgl, role, status, and `loc_source`/`loc_note` where present; DMA: zone, feed, pop, q_avg, q_ph, lat/lon, emax/emin, feeder dn/length/v/hf, p_high, p_low, p_worst, p_fire, subzones, units, member districts; pump/PRV/generation/subzone rows as in the file) joined to its result block where one exists. At the bottom of this tab, a **district index**: all 50 districts in file-id order, each row showing id, Arabic name, zone, DMA and `pop` from the file, and clicking a row flies the camera to that district. It is an index, not a matrix of invented metrics.
- *Model*: `design_p` parameters, all `assumptions[]` with their labels, plus the app's own stated assumptions - the 6 m building height with no height tags in the source, and the 13.5 km straight-line raw-main distance against the published 18-20 km route - then both `open_items`, and six finding cards each with its numbers from the files: the growth cliff (110k -> 39.0 h/yr against 135k -> 614.6 and 175k -> 4,058.4), a 24-hour balance is not a year of operation (17.0 h/yr, median 8.5, worst 80), zone 3 storage cannot hold its reorder point (R needed 2,854 m3 in a 3,000 m3 tank, cut to 2,700 with a 300 m3 refill), two of seven tanks do nothing in normal operation, the plant not the trunks is the binding constraint (trunks 1,248 L/s against a 405 L/s plant), T-RH cycles about 2,600 times a year. One further line, as text only: demand is modelled as pressure-threshold shortage, not as a pressure-driven-demand curve, so there is no PDD panel and no PDD-derived KPI.
- *Validation*: both analytic-vs-simulated tables from `validation[]` with the error column. It is a validation of the simulation against closed-form results, not a calibration against news incidents; no incident date, district count or timeline may appear here unless it is a row in `validation[]`.
- *Attribution*: the three `attribution_paired` rows with plus/minus s.e. and reduced/same/increased year counts, plus `monte_carlo.availability_sim` showing single mains (M500, H900) against the N+1 pump groups. The comparison is between simulation variants, never "hybrid DES+ABM versus a hydraulic solver".
- *Sensitivity*: three ramps that snap to measured points - population at 85,344 / 110,000 / 135,000 / 155,000 / 175,000, break rate at x1 / x2 / x3 / x4, pump cases base plus three unit-loss runs. Show the measured points as dots and the selected point's full measured output. No interpolation between points, no tornado bars at plus or minus 20 percent, and selecting a scenario changes aggregate cards only (per-DMA detail is base-case only - say so on the panel).
- *Agents*: see section 11.

**Bottom strip (72 px).** Box-and-whisker for shortage hours and unserved volume built from mean/sd/median/min/max (never a histogram - the file has no samples). Scenario chips. Replay transport, disabled with the exact command when `simulation/results/timeseries.json` is absent. Legend keyed to the active mode, including the imagery date, attribution and licence.

**Provenance drawer.** Every figure currently on screen with its JSON path or its formula string, plus file modification times, and a line naming the worker state ("geometry parsed in worker" or "worker unavailable - main thread"). Implement one delegated hover handler that reads a `data-src` attribute; do not wire tooltips per component.

## 11. Simulation, modelling and multi-agent layers

**Simulation layer.** The 30-replication Monte Carlo output shown as distributions: the five KPI cards with whiskers, the per-DMA block driving the map's shortage colour ramp (sorted by `short_hours_mean`, red only for shortage), the tank block driving fill heights and dead-storage rings, and the paired attribution table. Nothing animates over time here unless `timeseries.json` exists.

**Modelling layer.** The *Model* tab above. It must read as the M&S argument: parameters, labelled assumptions, open items, and the six design-versus-simulation findings. There is no WNTR and no EPANET run behind this app, and the Model tab must not claim one: `open_items[0]` is exactly that gap and it stays open.

**Multi-agent layer.** The agents are the ones the model actually has:
- *Crew agents* (2): state `idle -> en-route -> repairing -> idle`, each with assigned asset, queue wait, service time and a log.
- *Pump-group agents* (P-01..P-05): `running / unit-lost`, showing `units` with the duty units solid and the standby outlined.
- *Tank inlet valve agents* (T-RN, T-RH, T-Z1): `open / closed` with their `qr_setpoints` values (`R_op`, `q_refill`, `source`).
- *Dispatcher*: one policy switch, `FIFO` or `trunk-first` (M500, then H900, then T1, then feeders), applied when two tickets compete.

Two sub-panels:

1. *Crew queue, analytic against simulated.* Always available. Compute in the app from documented parameters: `lambda = monte_carlo.breaks.mean / monte_carlo.hours_per_rep`, `mu = 1/6` per hour, for `c = 1, 2, 3` compute rho, Erlang C and Wq in `src/lib/erlang.ts`, and show them next to `attribution_paired`. State the conclusion in one line, with the computed numbers: rho is 0.24% at one crew and 0.12% at two, total repair workload is about 21 crew-hours a year, so crew capacity is not the binding constraint and one crew would do; what costs water is repair duration and tank storage, not crew availability. There is no crew slider and no tanker slider: crew count is not a decision the model supports, and tankers are not modelled at all.
2. *Dispatch replay.* Only when `simulation/results/timeseries.json` exists (`meta`, `hourly.t`, `hourly.demand_ls`, `hourly.tanks`, `hourly.short_dmas`, `events[]` with `{t, kind, asset, dma, crew, duration_h, queued_h}`). Then: crew markers move to the break site, the segment flashes, the repair clock runs, a queue builds when two events overlap, and the chosen policy visibly reorders the tickets. When the file is absent, the panel shows one line - "Event replay needs `simulation/results/timeseries.json`. Run `python simulation/export_series.py`." - and nothing else. Do not synthesise a year and do not interpolate one from the aggregates.

**The exporter is a required build step** (step 7 in section 12), not an optional flourish. Add `simulation/export_series.py` (~60 lines importing the existing model, same seed as replication 0) that writes the schema in 5.3 plus a run-identity block added to `results.json`: `design_version`, `generated_at`, `simulation_seed_count`, `horizon_hours`, `schema_version`. It may add that one file; it may not edit the model. If the model does not expose per-hour tank levels or the event log, report that as a blocker and leave the replay empty state in place - never invent the series. After it runs, the app must still build and demo with the file deleted, which is an acceptance criterion either way.

## 12. Build order

1. Skeleton: pinned stack, tokens, top bar, error boundary, `npm run typecheck`. Checkpoint: `npm run dev` renders, no console errors, fonts load locally, `tsc --noEmit` clean.
2. Data: `check-data.mjs`, `derive.mjs`, zod schemas, loaders, one KPI card from the file. Checkpoint: the number on screen matches the JSON, and a corrupted copy of `results.json` produces the named error.
3. Scene in 3D: ground, base image, roads, buildings, columns fallback, pipes, nodes, labels, lights, orbit controls, all geometry through the worker. Checkpoint: recognisable network, buildings on the ground, draw-call count reported, 60 fps.
4. 2D and the morph, with the dev assertions. Checkpoint: continuous animation, no jump, matrices match at both ends.
5. Panels: KPI rail, six tabs (five lazy), bottom strip, provenance drawer. Checkpoint: every figure carries `data-src` and appears in the drawer.
6. Sensitivity and agents. Checkpoint: ramps land exactly on measured points and the numbers match the file.
7. Exporter, then replay. Checkpoint: with `timeseries.json` present the replay runs; with it deleted the app still builds and demos.
8. Polish: reduced motion, keys `3` and `2` to switch modes, `Esc` to close the drawer, focus rings, empty and error states, compression on, README.

## 13. Acceptance criteria - verify each one and report the result

Build and architecture
- `npm install && npm run dev` on a clean clone; `npm run build` succeeds; `npm run typecheck` passes with strict mode; no third-party runtime `fetch`; no keys or accounts anywhere.
- `grep -rE "17\.0|17\.5|3987|4073|4063" src/` returns nothing.
- All 9,174 footprints and 3,288 road ways arrive as transferable buffers from `src/workers/geo.worker.ts`; the main thread creates no per-feature mesh. Total draw calls with every layer on are at most 35, and buildings use at most 12 merged chunks; report the measured numbers.
- The five secondary tabs and the provenance drawer load through `React.lazy()` and show a skeleton, not a layout shift, while loading.
- `webglcontextlost` is handled and an error boundary catches a render failure with a named message instead of a white screen.
- `npm run build` emits `.br` and `.gz` assets.

Data and honesty
- Every displayed figure traces to a listed path or a formula, and appears in the provenance drawer.
- Every derived object renders the derived badge; the schematic badge is always visible. `T-Z1` renders as a located elevated tank beside T-RH with its tower stub and its fill level, with the derived badge on its position and the `loc_source`/`loc_note` note in its Asset card.
- The three junction nodes (`PLANT-OUTLET`, `J-CORE`, `BREAK-13DEC`) are placed by the length-fraction rule and carry no coordinate from any other source.
- Renaming `buildings.geojson` leaves the app working with elevation columns and the coverage chip; renaming `basemap.jpg` leaves it working on the schematic ground; renaming `results.json` shows a named error, not a blank canvas and not a fallback dataset.
- The basemap texture renders at 4242 x 3146 px and is never upscaled; a basemap over 8192 px per side is refused with a named warning instead of a blank ground.
- The legend shows "2024-01-13 to 2025-09-29", names the north-south seam at 31.2885 once, and shows both attribution lines (Microsoft Global ML Building Footprints ODbL, OpenStreetMap contributors ODbL).
- The Sentinel-2 2026 layer is off by default, labelled with its date, 10 m and "built-up extent only", and toggling it never replaces the default basemap.
- The coverage chip reads the real counts from the GeoJSON (not hardcoded), states "heights assumed at 6 m (no height tags in the source)", and carries the farmland and riverside-village caveat.
- The intake is drawn at 27.2157 / 31.1674 with both raw mains as dashed lines labelled "route unmeasured, 18-20 km published, 13.5 km straight line"; `intake.superseded` appears nowhere in the scene; `Raw mains` and `Fit all` presets frame the intake.
- The district index lists 50 rows in file-id order with the file's own ids (gaps at 22, 23, 24, 52), and clicking a row flies the camera to that district.

The morph
- The transition is continuous: no cross-fade, no component unmount during the flight, projection matrices match the references to 1e-6 at both ends, and a mid-flight toggle re-targets smoothly.
- No double text during the 40 ms label overlap; outgoing labels are non-interactive at 380 ms.
- `prefers-reduced-motion` completes in 150 ms and still animates the projection.

UI and theme
- 1366x768 and 1920x1080 lay out with no overlap or clipping; body text contrast at least 4.5:1 in both Arabic and Latin faces.
- `--alert` appears only on shortage and unserved elements; all figures are tabular.
- No purple, magenta, gradient or glassmorphism token exists in `tokens.css`.

Modelling and agents
- Model tab shows all 11 assumptions and both open items, and contains no WNTR or EPANET claim.
- Validation shows both tables from `validation[]` and no incident that is not in that array.
- Attribution shows three paired rows with s.e.
- Agents tab computes rho, Erlang C and Wq for c = 1, 2, 3 and states the one-line conclusion; there is no crew slider, no tanker slider, no EGP cost model and no Pareto curve.
- Sensitivity has three ramps that land on measured points only; no tornado chart.
- Replay is disabled with the exact command when the file is absent.

Performance
- 60 fps with all layers on at 1920x1080 on integrated graphics; no frame over 33 ms after warm-up; at most 35 draw calls.

## 14. What not to do

Do not add a tile basemap, a map library, a chart library, a UI kit, a backend, an API key, a login, a dark-mode toggle, an EPANET or WNTR or "hydraulic solver" panel, an x-ray mode, a fake clock, a live tank level, a 24-hour scrubber, a histogram, a smooth interpolated sensitivity curve, a tornado chart, a "12 tankers" control, a crew-count slider, a budget-cap Pareto curve, an EGP cost model, a "Decision Pass" ticket, a 3-tab Overview/Operations/Analytics switcher, or a zone-isolation preset with its own coordinates.

Do not round a figure into a friendlier number. Do not draw a district boundary we do not have without badging it derived. Do not invent a position for any asset: place it from `lat`/`lon` in the design file, and where the position is derived by rule (the three junctions, `T-Z1`'s offset) badge the position as derived and say why in the Asset card. Do not upscale or replace the basemap texture, and do not swap in the 8483 px version. Do not derive a building height from anything: it is 6 m, stated. Do not use OSM for buildings. Do not draw `intake.superseded`. Do not add an analytical or synthetic fallback when `results.json` is missing. Do not claim a hydraulic solver ran, and do not describe the simulation as "hybrid WNTR + SimPy". Do not present pressure-driven demand as a model this app runs.

When you are done, report: the file tree you created, the measured draw-call count, which acceptance items pass, anything you could not verify, and the exact command to run the app.
