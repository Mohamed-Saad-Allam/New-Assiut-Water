# New Assiut Water Network - Web Digital Twin
## Agreed design and technical specification

Status: agreed with Gemini across three review rounds, Dec 17 2026 (its closing reply: "Agreed", plus three acceptance-criteria refinements now folded in).
Owner: Ahmed Shaban. Course: BAS221 Modelling and Simulation, Sphinx University.
Built by: Antigravity, from the master prompt in `Antigravity_Master_Prompt.md`.

Inputs this spec is written against: `design/design_v27-final.json` (design of record), `simulation/results/results.json` (SimPy Monte Carlo, 30 replications of one simulated year), `simulation/*.py`, `maps/*.png`, `docs/*.md`.

---

## 0. The job

Ahmed rejected a mockup dashboard (Three.js r128 + MapLibre + Tailwind from CDNs, navy `#181B24` and purple `#6C3CE9`, invented metrics) and asked for: something like it but better; 3D and 2D with an animated transition between them; a colour theme that suits water; a clean UI; and the simulation, modelling and multi-agent layers actually present.

Three non-negotiables, applied everywhere below:

1. **Provenance.** Every quantity on screen comes from `design_v27-final.json`, `results.json`, or a named formula in the derived-metric registry (5.5). No design or simulation value appears as a literal in the source.
2. **Geometry honesty.** The design file has points (plant, intake, tanks, 11 DMA centroids, 50 district centroids) and a skeleton of node-to-node pipe segments with DN and length. It has no DMA polygons, no street-level routes and no internal reticulation. Anything drawn that is not a point in the file is derived by a stated rule and badged **derived**.
3. **The morph is real.** 3D and 2D are one scene under two projections. The transition animates the projection and the vertical exaggeration; no scene is mounted, unmounted or cross-faded.

---

## 1. The mockup: keep and reject

| Mockup element | Verdict | Reason |
|---|---|---|
| Map-anchored 3D scene, plant / tanks / trunks as 3D objects | Keep | The right idea; the only way the spatial story reads in a demo. |
| Camera presets | Keep, rebuilt from our node ids | Cheap, and a demo needs reliable framing. |
| Left KPI rail | Keep, re-populated from `results.json` | Right shape, wrong numbers. |
| Bottom scrubber at 30x | Replace | No hourly series exists, so a clock is theatre. Becomes a statistics strip plus a gated replay. |
| Layer chips | Keep | Standard, cheap, useful. |
| "Unmet demand 18.4%" | Delete | Invented. Our mean is 17.0-17.5 shortage hours a year, about 0.2% of the year. |
| Tank gauges for 3,000 / 750 m3 with invented levels | Replace | We have real minimum levels, hours at dead storage and % of years empty per tank. |
| "4 crews / 12 tankers" sliders | Delete | Decorative, and our own numbers show crew capacity is not a constraint (12.3). |
| "Hydraulic layer (WNTR/EPANET)" pressure chart | Delete | No EPANET run exists; it is an open item in the design file. Design-point pressures are real, a solved network is not. |
| "X-RAY sub-surface mode" | Delete | Implies street-level pipe geometry we do not have. |
| MapLibre + CARTO/ESRI raster tiles | Delete as a runtime tile service | Keys, licences and an online dependency. Replaced by one bundled, key-free still image with its acquisition date and attribution (section 8A). |
| Three.js r128 and Tailwind from CDNs | Delete | Not a real build; unpinned and offline-hostile. |
| Navy + purple, heavy frosted glass | Delete | Ahmed asked for water; blur over a 3D scene destroys legibility. |
| Two renderers (MapLibre "2D", Three.js 3D) | Delete | That is why the mockup had no transition to animate. |

---

## 2. Agreed decisions

**D1 - One scene, two projections.** 3D and 2D are the same React Three Fiber scene; 2D is the same camera looking straight down through an orthographic projection. Rejected: two cameras cross-faded (a scene swap in disguise) and a separate 2D renderer.

**D2 - Projection-agnostic primitives, so no geometry morphs.** A pipe is a cylinder of diameter DN; from directly above in an orthographic projection it is a plan-view line of width DN, which is how a water network is drawn. A tank is a vertical cylinder; from above it is a circle. A district is an extruded column; from above it is a footprint at its elevation colour. The transition therefore needs no mesh created or destroyed, which is the failure mode a coding agent hits.

**D3 - Projection matrix lerp.** One camera; each frame of the transition sets `projectionMatrix = lerp(P_persp, P_ortho, e(t))` with `projectionMatrixInverse` kept in sync. A continuous frustum-to-parallel transform is a real morph. The fov-shrink approximation (fov to 4 degrees, camera pulled back, logarithmic near/far) is the accepted fallback if the lerp will not stabilise. Cross-fade is rejected.

**D4 - Bundled base image, no tile service.** The ground carries one georeferenced satellite still, shipped inside the repo with a bounds sidecar, and the UI shows its acquisition date and attribution. No keys, no accounts, no runtime tile requests, and it works offline. If the asset is absent the ground degrades to a flat datum plane with a graticule and a visible "no basemap asset" chip (section 8A).

**D5 - Measured geometry where it exists, derived geometry by stated rule where it does not.** Buildings come from Microsoft Global ML Building Footprints, roads from OpenStreetMap ways. Districts fall back to extruded elevation columns only where no footprints exist; DMA service areas are convex hulls of member district centroids; pipes are straight schematic chords with junction positions proportional to segment length. Everything derived carries `data-derived="true"` and renders the derived badge.

**D6 - Light water palette, one accent, one alert.** Petrol and aqua on a near-white canvas; red reserved exclusively for shortage and unserved volume. Zone identity is a depth ramp (teal, cyan-blue, deep blue), not three unrelated hues.

**D7 - Bilingual typography.** Inter for Latin UI, IBM Plex Sans Arabic for the 50 Arabic district names, JetBrains Mono for every figure, all tabular. Arabic strings render `dir="auto"`. The mockup had no Arabic font, so its labels would have fallen back mid-sentence.

**D8 - Numbers only through a selector registry.** No numeric literal for any design or simulation quantity in `src/`. Panels read named paths (5.4). A `data-src` attribute feeds one global provenance drawer and one delegated tooltip.

**D9 - Derived metrics are formulas, not values** (5.5). Each carries its formula string, shown in the drawer.

**D10 - Sensitivity sliders snap to measured points.** Population 85,344 / 110,000 / 135,000 / 155,000 / 175,000; break rate x1 / x2 / x3 / x4; pump cases base plus three unit-loss runs. No interpolation: the population response is violently non-linear (39.0 h/yr at 110k against 614.6 at 135k) and a smooth slider would draw a curve the model does not support.

**D11 - The 30-year aggregate is a box-and-whisker, never a histogram.** `results.json` stores mean, sd, median, min, max only; a histogram would be fabricated.

**D12 - The exporter is a required build step; the replay stays gated on its file.** `simulation/export_series.py` is step 7 of the build order, not an optional flourish, and the app must build and demo with `timeseries.json` deleted. Absent the file, the replay panel renders the instruction naming the file and the command; it never synthesises or interpolates a year.

**D13 - Crew agents have state and a policy.** Idle / en-route / repairing, with a dispatcher switchable between FIFO and trunk-first (M500, then H900, then T1, then feeders).

**D14 - The morph is interruptible.** Toggling mid-flight re-targets from the current value (matrix and exaggeration), never queues and never jumps to 0 or 1. Controls are locked only while flying.

**D15 - Reduce motion respected.** `prefers-reduced-motion` shortens the morph to 150 ms but keeps it a morph.

**D16 - One language at a time for chrome, both always for data.** UI chrome toggles EN/AR with RTL layout; Arabic proper nouns keep their own direction inside English chrome.

### Rejected from Gemini
- **Two cameras cross-faded**: rejected as a scene swap (D1, D3).
- **Cutting `export_series.py` and driving the timeline from aggregates**: rejected, that produces a decorative clock; kept, and the merge with v28 promoted it to a required build step (D12).
- **Dropping per-number provenance for one drawer**: partially taken - drawer plus a cheap `data-src` tooltip (D8).
- **Pins only, no service areas**: partially taken - clipped Voronoi cut, convex hulls kept, because without any area the "which side of the city loses water" story disappears (D5).
- **Its own lambda = 0.0055 per hour** for the crew queue: wrong by a factor of about 14, and it inverted the conclusion. Corrected in 12.3.

---

## 3. Stack (pinned, version-verified)

The original eight-package core (vite, react, react-dom, typescript, three, R3F, drei, zustand) was install-tested in a clean directory: 194 packages, no peer conflicts. The widened set below, which adds `zod` and `vite-plugin-compression2` for the v28 merge, is version-verified against the npm registry today (zod 4.6.7, vite-plugin-compression2 2.5.4) but **not** install-tested as a whole. Treat the first `npm install` in the repo as the test, and report the resolved versions.

| Package | Pin | Note |
|---|---|---|
| vite | ^7.1.0 (7.3.8) | Real build, fast dev server. |
| react / react-dom | ^19.2.0 (19.3.1) | Required by R3F 9. |
| typescript | ~5.9.0 | 5.9, not 7.x, for toolchain stability. |
| three | ^0.180.0 | Pinned minor. |
| @react-three/fiber | ^9.3.0 (9.8.2) | React 19 renderer. |
| @react-three/drei | ^10.7.0 (10.7.9) | `Html` labels, `OrbitControls`. |
| zustand | ^5.0.8 | One store for view state, selection, morph progress. |
| zod | ^4.6.0 (4.6.7) | Runtime validation of `derived.json`, `results.json` and the two bounds sidecars. |
| vite-plugin-compression2 | ^2.5.4 | Brotli + gzip on `build`. Not the older `vite-plugin-compression` (0.5.1), which predates Vite 7. |
| tailwindcss | ^3.4.17 (3.4.19) | v3 with `tailwind.config.js` + PostCSS. v4's CSS-first config is a different syntax and a common codegen failure. |
| @fontsource/inter, @fontsource/ibm-plex-sans-arabic, @fontsource/jetbrains-mono | ^5.3 | Self-hosted fonts, no runtime CDN. |

`npm install && npm run dev` must work on a clean clone with no environment variables and no third-party `fetch` at runtime. `npm run build` must succeed and `npm run typecheck` (`tsc --noEmit`, strict) must pass.

---

## 4. File tree

```
new-assiut-twin/
  design/design_v27-final.json              input, untouched
  simulation/results/results.json           input, untouched
  simulation/results/timeseries.json        replay input, generated by the required exporter (12.4)
  simulation/export_series.py               new, the only file created outside the app directory
  scripts/derive.mjs                        node, runs on predev and prebuild, also computes the DMA hulls
  scripts/check-data.mjs                    asserts both inputs parse, lists what is missing
  public/geo/{basemap.jpg, basemap.bounds.json, basemap_2026.jpg, basemap_2026.bounds.json, buildings.geojson, roads.geojson, README.md}   bundled, no keys
  src/main.tsx  src/App.tsx
  src/styles/{tokens.css, global.css}
  src/data/{derived.json, loaders.ts, metrics.ts, schemas.ts, types.ts}
  src/store/useView.ts
  src/workers/geo.worker.ts                 parses and projects the two GeoJSON files, returns transferables
  src/components/ui/{ErrorBoundary.tsx, SkeletonCard.tsx}
  src/scene/{TwinCanvas,MorphCamera,Ground,Basemap,Roads,CityBuildings,DistrictColumns,DmaHulls,PipeNetwork,Nodes,Labels3D,ReplayLayer,useProjection}.tsx
  src/panels/{TopBar,KpiRail,BottomStrip,RightDrawer,ProvenanceDrawer,Legend}.tsx
  src/panels/tabs/{AssetTab,ModelTab,ValidationTab,AttributionTab,SensitivityTab,AgentsTab}.tsx
  src/lib/{geo.ts, hull.ts, erlang.ts, geojson.ts, format.ts}
  index.html  package.json  tsconfig.json  vite.config.ts  tailwind.config.js  postcss.config.js  README.md
```

There is no `buildingHeight.ts` (heights are a stated 6 m, not a function), no `constants.ts` holding domain values and no `config/` directory. Domain values live only in the two JSON files and in `metrics.ts` formulas; camera presets, colours and layout constants live where they are used.

---

## 5. Data contracts

### 5.1 Inputs, read verbatim
`design_v27-final.json` keys: `plant`, `intake`, `tanks[7]`, `pumps[5]`, `prvs[5]`, `districts[50]`, `pipes[9]`, `pipe_schedule[20]`, `params`, `dmas[11]`, `feeders[11]`, `open_items[2]`, `subzones[11]`, `generation[4]`.
`results.json` keys: `monte_carlo`, `sensitivity_pop`, `sensitivity_break`, `sensitivity_pump`, `attribution`, `attribution_paired`, `variant`, `design_p`, `qr_setpoints`, `validation`, `assumptions`, `runtime_s`.
Both load at startup. A parse failure renders a full-screen error naming the file and the expected path - never a blank canvas and never a fallback dataset.

### 5.2 `src/data/derived.json` (generated)

```jsonc
{
  "meta": { "generated_at": "iso", "design_version": "v27", "datum_m": 70,
            "bbox_city": {"lat_min":27.23915,"lat_max":27.2907,"lon_min":31.2577,"lon_max":31.34659},
            "bbox_scene": {"lat_min":27.2157,"lat_max":27.2907,"lon_min":31.1674,"lon_max":31.34659},
            "origin": {"lat":27.26058,"lon":31.29488},
            "counts": {"nodes":0,"segments":0,"hulls":11,"unlocated":0} },
  "nodes": [ {"id":"PLANT","kind":"plant|tank|pump|prv|junction|dma|district|intake",
              "label":"","label_ar":null,"lat":0,"lon":0,"x":0,"z":0,"elev":0,
              "located":true,"derived":false} ],
  "segments": [ {"id":"M5-01","from":"PLANT","to":"BREAK-13DEC","dn_mm":500,
                 "length_m":3090,"kind":"trunk|manifold|raw|feeder",
                 "status":"P|A|U|derived","derived_geometry":true,"polyline":[[0,0],[0,0]]} ],
  "hulls": [ {"dma":"DMA-01","derived":true,"points":[[0,0]]} ],
  "districts": [ {"id":1,"name_ar":"","dma":"DMA-03","zone":1,"x":0,"z":0,"elev":83.6,"pop":0} ],
  "unlocated": []   // mechanism kept for future gaps; empty today
}
```

Derivation rules, in order:

1. **Projection.** Local ENU metres about the plant. `m_per_deg_lat = 110946`, `m_per_deg_lon = 110946 * cos(27.27 deg) = 98570`. `x = (lon - lon0) * m_per_deg_lon`, `z = -(lat - lat0) * m_per_deg_lat`. At 10 km the error against a true geodesic is under 3 m and the legend says so.
2. **Junction nodes.** `PLANT-OUTLET`, `J-CORE`, `BREAK-13DEC` have no coordinates. Place each on the straight chord between the two located endpoints of its chain at the fraction given by cumulative design length: `J-CORE` on PLANT->T-RH at `(398+2066)/(398+2066+6208)`; `BREAK-13DEC` on PLANT->T-RN at `(398+3090)/(398+3090+5245)`. Both `derived: true`.
3. **Pipe polylines.** Two points per segment, a straight chord. The chord is shorter than `length_m` by design; `length_m` is shown as the design length and is never recomputed from the chord.
4. **DMA hulls.** Convex hull (monotone chain) of member district centroids from `dmas[].districts`. Fewer than three distinct points falls back to a 250 m circle, marked derived. Hulls are computed **here, once, at build time**; `src/workers/geo.worker.ts` never computes them, and there is exactly one hull implementation in the codebase.
5. **District columns.** Height `elev - datum_m`, 220 m square footprint, north-aligned.
6. **Unlocated assets.** Keep the `unlocated` array and the rule that any asset without `lat`/`lon` goes there and is drawn at the plant with a dashed glyph and "location not in design file". It is empty today: `T-Z1` now carries coordinates. Its site comes from the design record (the Implementation Plan names the Al-Rehab site in the zone table and in the PRV-06 row, and its `elev` of 104 m is T-RH's plateau level); the 120 m north-east offset from T-RH is a drawing rule so the two structures do not overlap, not a survey. Both facts live on the record as `loc_source` and `loc_note`, so the node is placed like any other and its **position** carries the derived badge (site from the design record, exact offset a drawing rule).
7. **Intake.** Read the top-level `intake` (27.2157, 31.1674, elev 55) and place it as a located node. `intake.superseded` (27.24, 31.245) exists only for audit: never draw it, never measure from it, never frame the scene on it. `bbox_scene` includes the intake; `bbox_city` does not.

### 5.3 `simulation/results/timeseries.json` (optional)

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
| Per-DMA block | `monte_carlo.dma["DMA-01".."DMA-11"].{short_hours_mean,short_hours_sd,short_hours_max,short_m3_mean,pressure_hours_mean,pressure_hours_sd,pressure_hours_max,events_mean,min_pressure_mean,min_pressure_worst}` |
| Tank block | `monte_carlo.tanks["PLANT"|"T-RN"|"T-RH"|"T-Z1"|"T-RE"].{cap,dead,min_mean,min_worst,hours_at_dead_mean,pct_empty_years}` |
| (Q,R) setpoints | `qr_setpoints.{RN,RH,Z1}.{dbar,L_h,L_eff_h,R_reliability,R_op,cap,pump,source,q_refill}` |
| Availability | `monte_carlo.availability_sim.{P-01..P-05,MAN-01,T1-A,T1-B,M500,H900,F-DMA-01..11}` |
| Paired attribution | `attribution_paired[].{label,n,base_mean,scenario_mean,diff_mean,diff_sd,diff_se,reduced_years,same_years,increased_years}` |
| Population sensitivity | `sensitivity_pop[].{label,n,shortage_hours_mean,shortage_hours_sd,shortage_m3_mean,pressure_hours_mean,shortage_dmas_mean}` |
| Break sensitivity | `sensitivity_break[].{...}` |
| Pump cases | `sensitivity_pump[].{label,shortage_hours_mean,...}` |
| Validation | `validation[]` |
| Assumptions | `assumptions[]` |
| Design parameters | `design_p.{pop,lpc,kmax,kph,plant_m3d,plant_ls,units,units_under,ppu,zone_hgl,nonres,c,dma_count}` |
| Design blocks | `design.{dmas,pumps,prvs,tanks,generation,subzones,feeders,pipes,pipe_schedule,params,open_items}` |
| Intake | `design.intake.{lat,lon,elev}` (drawn); `design.intake.superseded` (audit only, never drawn) |

### 5.5 Derived-metric registry (`src/data/metrics.ts`)

Each entry is `{ id, label, unit, formula, compute(data) }`; the formula string is shown next to the value in the provenance drawer.

| id | formula | why it exists |
|---|---|---|
| `peak_hour_total` | sum of `dmas[].q_ph` | The design's own peak-hour demand, 517.7 L/s. |
| `plant_vs_peak` | `design_p.plant_ls` / `peak_hour_total` | "The plant meets 78% of the peak hour; storage carries the rest." The project's central finding. |
| `storage_installed` | sum of `tanks[].m3` | 15,750 m3 over 7 tanks. |
| `storage_in_balance` | caps of PLANT + T-RN + T-RH + T-Z1 | 14,000 m3; T-E1 and T-RE are excluded by the design itself. |
| `storage_above_dead` | `storage_in_balance` minus the four dead volumes from `monte_carlo.tanks` | Auditable, unlike the report's rounded 13,000 (gap 11). |
| `pop_by_zone` | `dmas[].pop` grouped by `zone` | Zone legend labels. |
| `subzone_total` | sum of `subzones[].subzones` | 36 metered sub-zones. |
| `dma_rank` | `monte_carlo.dma` sorted by `short_hours_mean` | Drives the shortage ramp and the worst-DMA callout. |
| `crew_rho` | `lambda = breaks.mean / hours_per_rep`, `mu = 1/6`, `rho = lambda / (c*mu)` | The crew-queue panel. |
| `repair_workload_h` | `breaks.mean * 6` | About 21 crew-hours a year. |

---

## 6. Coordinates, scale, exaggeration

Origin at the plant. Two extents, and the difference matters:

- **City box**, the 50 district centroids: 8.2 km east-west by 5.7 km north-south. This is what the basemap covers and what the default camera frames.
- **Scene box**, including the intake at 27.2157 / 31.1674: 17.7 km east-west by 5.7 km north-south, about 18 km on the diagonal. The intake sits 13.5 km south-west of the plant.

Datum plane at 70 m; district elevations 72.9 to 110.0 m, so 40 m of relief over 8 km - flat, and that is the truth of the site.

Two independent vertical scales, because they answer different questions:
- `terrainScale` - relief and asset placement. **x6 in 3D**, labelled in the legend; without it the city is a pancake and the 3D view has nothing to show.
- `structureScale` - vertical extents of structures (building heights, tank depths, tower stubs). **x1, true to scale**, with a 3 m floor on buildings so a 4 m shed is still a solid. Exaggerating buildings sixfold would put 70 m towers on a 12 m block and make the city a cartoon.

Both animate to `0.001` in 2D, never exactly 0, because a zero scale collapses normals and breaks raycasting. Perspective 45 deg fov in 3D; orthographic frustum sized to the same bbox in 2D.

**Framing an 18 km scene so the city stays readable.** The default 3D camera frames the city box only, because the city is the story; the intake is 13.5 km away and cannot share a readable frame. So:
- Presets are `Overview` (city), `Plant`, `Zone 1`, `T-Z1`, `DMA-04`, `Raw mains` (intake to plant), and `Fit all` (scene box, city small).
- When the intake is off-frustum, a small edge marker sits at the viewport edge pointing to it with the distance, so nothing is silently missing.
- The 2D view defaults to the city box and can be zoomed out to the scene box; the scale bar makes the difference obvious.
- The raw-mains layer only draws when either the `Raw mains` preset or `Fit all` is active, or when the user zooms out far enough to include the intake.

---

## 7. Screens and panels

One screen. 1366x768 must work, 1920x1080 is the demo target, below 1024 the right drawer becomes a bottom sheet.

**Top bar (56 px).** Title and subtitle "New Assiut - BAS221 digital twin". No live clock, no GPS readout, no telemetry ticker. Right: dataset chips (`design v27`, `results run`, in a warning state when the run's design version does not match - gap 10), the **3D | 2D** segmented toggle, language toggle, provenance button.

**Left KPI rail (320 px, scrollable).** Five cards, each a figure plus a min-median-max whisker: shortage hours per year with "median 8.5, worst year 80"; unserved volume; pipe breaks per year; hours with a break under repair; plant outage hours. Footnote: replications / hours / warm-up. Then the worst-DMA callout from `dma_rank`.

**Centre canvas.** Layer chips top-left (DMAs, Trunks, Feeders, Raw mains, Tanks, Pumps, PRVs, Generation, Shortage overlay, Districts, Buildings, Roads, Imagery 2026). Camera presets top-right (Overview, Plant, Zone 1, T-Z1, DMA-04, Raw mains, Fit all). Schematic badge bottom-left, always visible (section 13). Coverage and imagery chips bottom-right.

**Focus, not isolation.** Selecting a DMA or a zone dims everything outside it to 15% opacity and hides its labels; it never hides a number and never changes a KPI. Focus comes from `dmas[].districts` and `districts[].zone`. There are no invented zone-view presets with their own coordinates or node counts; the `Zone 1` preset simply frames the hull of the zone-1 districts.

**Right drawer (380 px), six tabs**, the last five lazy-loaded behind `<Suspense>` with same-size skeleton fallbacks so opening a tab never shifts the layout. Asset (click any node: full design record joined to its result block, and at the bottom of the tab a district index of all 50 districts in file-id order - ids as they are in the file, gaps at 22, 23, 24 and 52 - each row showing id, Arabic name, zone, DMA and `pop`, with a click that flies the camera to that district; it is an index, not a matrix of invented metrics); Model (parameters, labelled assumptions - including the 6 m building height, two open items, six finding cards); Validation (analytic vs simulated with the error column); Attribution (paired table with s.e. and year counts, plus the availability table); Sensitivity (three snapping ramps); Agents (crew dispatch, section 12).

**Bottom strip (72 px).** Box-and-whisker for shortage hours and unserved volume; scenario chips (Base, Break x2, Pop 135k, Unit lost P-01); replay transport, disabled with an explanation when `timeseries.json` is absent; legend keyed to the active mode.

**Provenance drawer.** Every figure on screen with its JSON path or formula, plus file mtimes, plus one line naming the geometry path ("geometry parsed in worker" or "worker unavailable - main thread"). One delegated handler serves the `data-src` tooltip.

---

## 8. 3D scene graph

```
<Canvas dpr={[1,2]} gl={{antialias:true}} camera={{fov:45,near:50,far:40000}}>
  <MorphRig>                     // owns camera + projection lerp (section 10)
    <ambientLight intensity={0.75} />
    <directionalLight position={[-4000,6000,3000]} intensity={1.1} />
    <Ground />                   // datum plane, 1 km grid, scale bar, north arrow
    <Basemap />                  // georeferenced mosaic, date range + attribution; optional 2026 layer
    <Roads />                    // OSM ways, flat ribbons 0.4 m above ground
    <CityBuildings />            // Microsoft ML footprints, extruded at a stated 6 m
    <DistrictColumns />          // fallback only: districts with no footprints
    <DmaHulls />                 // 11 hull fills at elev_min, opacity 0.10 (3D) / 0.18 (2D)
    <PipeNetwork />              // 29 segments as cylinders between nodes
    <Nodes />                    // 7 tanks, 5 pump groups, 5 PRVs, plant, intake
    <Labels3D />                 // drei <Html>, 3D-anchored
    <ReplayLayer />              // only when timeseries.json is loaded
  </MorphRig>
</Canvas>
```

Materials: `MeshStandardMaterial`, flat palette colours, no textures, no environment map, no post-processing. 60 fps on a laptop projector is the target and visual noise is the enemy.

**Pipes.** `CylinderGeometry` per segment, radius `max(dn_mm/2000, 0.6)` m in 3D, minimum 1.5 px stroke in 2D, so a 200 mm feeder is still visible on an 8 km city map. Colour by kind: manifold and trunks petrol, feeders aqua, raw mains dashed grey (`status: "U"`, no length). Assumed links (`status: "A"`) dashed with a hatch. Legend: "pipe width is symbolic below 1.5 px; DN is in the inspector". No animated flow pulses: a pulse implies a measured velocity and direction we do not have.

**Tanks.** Vertical cylinder, diameter from `m3` at the design's 4 m depth (3 m for T-RE), height = fill. The base view fills to `monte_carlo.tanks[id].min_mean` - the mean of the yearly minimum - and the card says exactly that, not a live level. A second ring marks dead storage. `T-Z1` is a real 2,000 m3 elevated tank on a 32 m tower beside T-RH: it gets its tower stub from `tower_h`, its fill level like the others, and the derived badge on its position, with the one-line note in the Asset tab that the site is from the design record and the exact offset is a drawing rule.

**Pumps.** One box per unit (`units`), the duty units solid and the standby unit outlined, so N+1 is visible as a fact rather than a caption.

**PRVs.** Small valve glyph at the valve elevation, coloured by `set_bar`, label with `hgl_out`.

**Plant and intake.** Plant as a compound block with the three tanks in the file and nothing else - no clarifiers, no skimmer bridges, no equipment that is not in the design file; intake as a ring at its real coordinates 13.5 km south-west, with `R-01`/`R-02` dashed from it to the plant and labelled "route unmeasured, 18-20 km published, 13.5 km straight line".

**Labels.** Two tiers: asset ids (always) and district names in Arabic (zoom-dependent). Labels get `pointer-events: none` except on their own click target.

---

## 8A. Base map and the real city

Three bundled asset families, all local, all key-free, all fetched from `public/geo/` at startup. The app must build and run with none of them present.

### 8A.1 The base image

Assets, all local, all key-free, delivered as a zip the user unpacks into `web/public/geo/`:

```
public/geo/basemap.jpg            4242 x 3146 px, mosaic of two acquisitions
public/geo/basemap.bounds.json    sidecar
public/geo/basemap_2026.jpg       optional Sentinel-2 layer, own sidecar
public/geo/basemap_2026.bounds.json
public/geo/buildings.geojson      9,174 polygons
public/geo/roads.geojson          3,288 ways
public/geo/README.md              dates and licences as delivered
```

`basemap.bounds.json` carries `north`, `south`, `east`, `west`, `crs: "EPSG:4326"`, `resolution_m`, `acquired_at`, `acquired_at_latest`, a `mosaic` array, `source`, `attribution`, `license`. Today's values: `acquired_at` 2024-01-13, `acquired_at_latest` 2025-09-29, and a `mosaic` with the seam at lon 31.2885 - west of the seam 2025-09-29 GeoEye-1 at 0.46 m, east of it 2024-01-13 WorldView-2 at 0.50 m.

**Texture size is a hard constraint.** The image is 4242 x 3146 px on purpose. A sharper 8483 px version exists and was rejected: a texture wider than 8192 px per side fails on many GPUs. The basemap texture must stay under 8192 px per side and nobody "upgrades" it. The app never resamples it up.

Placement: the image goes on the ground plane with its four corners computed from the sidecar through the same ENU transform as everything else, never hand-placed and never fitted by eye; a dev check asserts the four corners land within 1 m of the projected bounds.

Legend, once and exactly: **"Imagery 2024-01-13 to 2025-09-29 (two dates, north-south seam at 31.2885 deg E)"** plus the `attribution` and `license` strings as delivered. A single date would be a lie about half the map, so the range is shown and the seam is stated.

**Optional second layer.** `basemap_2026.jpg` is Copernicus Sentinel-2C of 2026-12-13 at 10 m - the newest image of the city by about two and a half years. It is a toggle, off by default, labelled with its date and resolution and the words "10 m - shows built-up extent only". It never replaces the default basemap, and both can be compared only by toggling.

Missing assets: no `basemap.jpg` renders the datum plane with a graticule and the chip "no basemap asset - schematic ground". No `basemap_2026.jpg` simply hides that toggle. The app never blocks on an image.

The image is context. It is never used to infer geometry.

### 8A.2 Buildings

`buildings.geojson` is **Microsoft Global ML Building Footprints (ODbL)**: 9,174 polygons, covering all 50 districts. OSM has 861 footprints in the whole box with 23 of 50 districts empty, so it is unusable and must not be used for buildings.

**Height: 6 m for every footprint, and this is a stated assumption, not a calculation.** None of the 9,174 polygons carries a `height` or a `building:levels` tag. There is no three-case rule, no inference from footprint area, and no other source. The buildings are massing, and the UI says so.

Geometry and performance:
- All footprints merged into a handful of `BufferGeometry` chunks (by 1 km tile, so frustum culling still works). Target under 30 draw calls for the whole city.
- A polygon that fails to triangulate (self-intersection, fewer than 3 points) is skipped and counted; the count appears in the coverage chip, never as a silent gap.
- Each building sits at the ground elevation of the nearest district centroid, badged derived, because there is no per-building ground survey.
- One material, one colour, flat shaded; the network colours must stay the brightest thing on screen.

Coverage chip, exactly one, always visible: **"Buildings: 9,174 footprints, 50 of 50 districts, heights assumed at 6 m (no height tags in the source)"**. Add the caveat clause: the box includes farmland and riverside villages in the west and south, so 9,174 is not all city.

### 8A.3 Roads

`roads.geojson` is **OpenStreetMap contributors (ODbL)**: 3,288 ways, about 671 km, good coverage. Rendered as flat ribbons 0.4 m above the ground in 3D and 1 px lines in 2D, in a neutral grey that does not compete with the network colours. Roads are context, not data: no click target, no metrics, width by class only.

Attribution line, in the legend: **"Buildings: Microsoft Global ML Building Footprints (ODbL). Roads: OpenStreetMap contributors (ODbL)."**

### 8A.4 The intake and the raw mains

The design file's top-level `intake` now carries the reconciled position: **27.2157, 31.1674, elev 55 m**. The old 27.24/31.245 value survives under `intake.superseded` for audit and **must not be drawn, measured or used for framing**.

The intake is a real located asset 13.5 km south-west of the plant by straight line, outside the 8.3 x 5.7 km design box. The two raw mains `R-01` and `R-02` are drawn as straight dashed lines from the intake to the plant, labelled **"route unmeasured, 18-20 km published, 13.5 km straight line"**, with no computed length and no chord-derived number anywhere.

### 8A.5 Graceful degradation, stated as behaviour

| Condition | Behaviour |
|---|---|
| Footprints cover a district | That district renders its buildings; its elevation column is hidden. |
| No footprints in a district | That district falls back to its extruded elevation column, badged **derived**; the rest of the city is unaffected. Today this should never fire: coverage is 50 of 50. |
| A polygon is broken | Skipped and counted; the district renders the rest. |
| `buildings.geojson` missing | Every district renders its column; a chip reads "footprints unavailable - elevation columns shown". The app never blocks on this file. |
| `roads.geojson` missing | The roads layer chip greys out. |
| `basemap.jpg` missing | Datum plane plus graticule, per 8A.1. |
| `basemap_2026.jpg` missing | Toggle hidden. |
| `intake` absent or only `superseded` | Raw-mains layer disabled with "intake position unresolved". |
| All geo assets missing | The app is the schematic twin described in the rest of this document and still runs, builds and demos. |

### 8A.6 Google Earth Engine

Not a build dependency and not mentioned in the app. If it is ever worth doing, it belongs in the design document as an optional future upgrade, and it would need: a Google Cloud project with Earth Engine access, a service account and key management, one export task per AOI into Drive or Cloud Storage, quota and cost monitoring, and a licence review of the imagery used - which is a different project from building the app. The spec deliberately stops at "a still image someone exported once, checked in, with its date".

---

## 9. The 2D representation

The same scene from directly above: columns become elevation-tinted footprints, tanks become circles with a fill arc and a TWL ring, pipes become true-width lines with the 1.5 px floor, and three things appear that only make sense in plan: a 500 m graticule, a north arrow and a scale bar. The default framing is the city box; zooming out to the scene box reveals the intake and the two dashed raw mains, and the scale bar makes the 13.5 km gap obvious. The legend swaps to plan conventions. Nothing is re-laid out and no component unmounts; only the projection, the exaggeration and the label tier change.

**Why this is honest:** 2D is not a simplified redraw, it is the plan view of the same model. A tank is a circle because a cylindrical tank is a circle from above. A pipe is a line of its diameter because that is how a plan is drawn. With the base image under it, the 2D view reads as a real plan of a real place, with the network drawn on top in its own colours.

---

## 10. The transition

One store value `morphT` in [0,1]; `mode` is derived from it. Total 900 ms, `easeInOutCubic`.

| Window | What animates |
|---|---|
| 0-900 ms | Projection matrix: `lerp(P_persp, P_ortho, e(t))`, `projectionMatrixInverse` kept in sync, `matrixAutoUpdate` untouched, no `updateProjectionMatrix()` call during the flight. |
| 0-900 ms | Vertical exaggeration `6 -> 0.001`, applied as a scale on the elevation axis of columns, tank heights, tower stubs and node offsets. |
| 0-120 ms | `OrbitControls` damping off and rotation locked; the camera pose lerps to the plan pose (same target, top-down). |
| 380-470 ms | 3D-anchored labels fade out; `pointer-events` disabled on them at 380 ms. |
| 430-520 ms | Screen-space labels fade in at their projected positions, so there is no jump. Overlap is 40 ms with the outgoing set already non-interactive. |
| 0-900 ms | Hull fill opacity 0.10 -> 0.18; graticule, north arrow and scale bar fade in over 520-900 ms. |

Implementation notes:
- Both target matrices are computed once per mode change from the same camera pose, not per frame.
- If the user toggles mid-flight, `morphT` re-targets from its current value and the pose targets are recomputed from the current camera; nothing jumps.
- On settle at 0 or 1, restore R3F's resize behaviour and re-enable controls. A `resize` during the flight re-derives the target matrices.
- Fallback if the matrix lerp misbehaves on the target machine: animate fov 45 -> 4 with the camera distance scaled by `1/tan`, and near/far adjusted logarithmically. Still a morph, still no swap.
- `prefers-reduced-motion`: 150 ms, same path.

---

## 11. Colour and typography tokens

`src/styles/tokens.css`:

```css
:root{
  --canvas:#F6FAFB; --surface:#FFFFFF; --surface-2:#EDF5F7;
  --line:#DCE7EA; --line-strong:#C2D4D9;
  --ink:#0A2A33; --ink-2:#3E5C66; --ink-3:#6C8892;
  --water-050:#E8F6FA; --water-100:#CDEAF1; --water-300:#7FCFDE;
  --water-500:#0E9BB5; --water-700:#0B6B80; --petrol-900:#06303B;
  --zone-1:#0F766E; --zone-2:#0E7490; --zone-3:#1E4E8C;
  --alert:#C62828; --alert-soft:#FDECEC; --warn:#B26A00; --ok:#0E7C5A;
  --derived:#6C8892;
  --r-1:6px; --r-2:10px; --r-3:14px;
  --shadow-1:0 1px 2px rgba(6,48,59,.06),0 8px 24px rgba(6,48,59,.06);
  --s-1:4px; --s-2:8px; --s-3:12px; --s-4:16px; --s-5:24px; --s-6:32px;
  --font-ui:'Inter',system-ui,sans-serif;
  --font-ar:'IBM Plex Sans Arabic','Inter',sans-serif;
  --font-num:'JetBrains Mono',ui-monospace,monospace;
}
```

Rules: body text `--ink` on `--surface` (contrast 12.6:1); secondary `--ink-2` (7.1:1); never `--ink-3` below 12 px. `--alert` only for shortage and unserved. Derived badges are `--derived` with a 1px dashed border, never a colour that reads as a warning. No blur filters anywhere. Figures always `font-variant-numeric: tabular-nums`.

Type scale: 11 / 12 / 14 / 16 / 20 / 28 px; weights 400 / 500 / 600; headings 600, never 700+. Panel titles 12 px uppercase with 0.04em tracking.

---

## 12. Simulation, modelling and multi-agent layers

These are the three things Ahmed said must actually be in the app, and they are the three the mockup faked.

### 12.1 Simulation layer
The 30-replication Monte Carlo output, shown as distributions rather than curves: the five KPI cards with whiskers, the per-DMA block driving the map's shortage ramp, the tank block driving fill heights and dead-storage rings, and the paired attribution table. Nothing animates over time here unless `timeseries.json` exists; the honesty is in the aggregate.

### 12.2 Modelling layer
The `Model` tab carries what an M&S examiner grades: the design parameters, the 11 labelled assumptions, the two open items, and six finding cards - each a contradiction between the design and the simulation with its numbers pulled from the files:
1. Growth claim: at 175,000 people the peak hour is 4,058.4 shortage hours a year; the cliff is between 110,000 (39.0) and 135,000 (614.6).
2. A 24-hour balance is not a year of operation: 17.0 shortage hours a year, median 8.5, worst 80.
3. Zone 3 storage cannot hold its own reorder point: R needed 2,854 m3 in a 3,000 m3 tank, so it is cut to 2,700 and the refill volume to 300.
4. Two of seven tanks do nothing in normal operation: T-Z1 only matters when the plant or T1 is lost; T-RE is excluded by the design.
5. The plant, not the trunk mains, is the binding constraint: trunks can carry 1,248 L/s, the plant delivers 405.
6. T-RH cycles about 2,600 times a year because the refill volume is 300 m3 - a valve-duty problem, not a supply problem.

One further line, as text only: demand is modelled as pressure-threshold shortage, not as a pressure-driven-demand curve, so there is no PDD panel and no PDD-derived KPI.

### 12.3 Multi-agent layer: crew dispatch

Agents and state:
- **Crew agents** (2, from the model): `idle -> en-route -> repairing -> idle`. Each carries its assigned asset, queue-wait, service time and a log.
- **Pump-group agents** (P-01..P-05): `running / unit-lost`, with `units` and the N+1 rule visible as solid duty boxes plus one outlined standby.
- **Tank inlet valve agents** (T-RN, T-RH, T-Z1): `open / closed` with the (Q,R) setpoints from `qr_setpoints` shown on the agent card.
- **Dispatcher**: one policy switch, `FIFO` or `trunk-first` (M500 > H900 > T1 > feeders), applied when two tickets compete.

Two sub-panels:
1. **Crew queue - analytic vs simulated.** Always available, computed in the app from documented parameters: lambda = `monte_carlo.breaks.mean` / `hours_per_rep` = 3.995e-4 per hour, mu = 1/6 per hour, c = 1, 2, 3. Show rho, Erlang C and Wq for each c, next to the simulated `attribution_paired` result. **The honest conclusion, and the panel says it in one line: crew capacity is not the binding constraint - rho is 0.24% at one crew and 0.12% at two, total repair workload is about 21 crew-hours a year, so one crew would do. The mockup's four crews and twelve tankers were decorative. What costs water is repair duration and tank storage, not crew availability.** There is no crew slider and no tanker slider: crew count is not a decision the model supports and tankers are not modelled at all.
2. **Dispatch replay.** Gated on `timeseries.json`: crew markers move to the break site, the pipe flashes, the repair clock runs, the queue builds if two events overlap, and the chosen policy visibly reorders the tickets. Without the file: the panel states "Event replay needs `simulation/results/timeseries.json`. Run `python simulation/export_series.py`." and nothing else.

`src/lib/erlang.ts` implements Erlang C for integer c with the standard recursion, guarded for rho >= 1.

### 12.4 `simulation/export_series.py` (required build step, step 7)

A ~60-line script importing the existing model, run after `run_all.py`:

```
python simulation/export_series.py --rep 0 --out simulation/results/timeseries.json
```

It re-runs one replication with the same seed as replication 0, records hourly `demand_ls`, the four tank levels, the set of DMAs in shortage, and every event with its crew assignment and queue wait, and writes the schema in 5.3. It also adds a run-identity block to `results.json`: `design_version`, `generated_at`, `simulation_seed_count`, `horizon_hours`, `schema_version` (without it the app cannot tell a v22 run from a v27 run, which is exactly the state of the files today, gap 9).

It may create that one file and may not edit the model. If the model exposes no per-hour tank levels or no event log, the exporter reports a blocker and the replay keeps its empty state - the series is never invented. After it runs, the app must still build and demo with the file deleted.

---

## 13. Honesty rules (non-negotiable, and testable)

1. No design or simulation value as a literal in `src/`. Everything through 5.4 or 5.5.
2. Every derived object carries `data-derived="true"` and renders the **derived** badge; the badge has a tooltip with the derivation rule.
3. The schematic badge is always on the canvas: "Schematic view. Pipes are node-to-node segments with design lengths; routes, DMA boundaries and terrain are derived, not surveyed. No street-level hydraulic model."
4. `R-01`/`R-02` are dashed, labelled "18-20 km published, route unmeasured", and never show a computed length.
5. No EPANET panel, no solved-network pressure, no x-ray mode. Design-point pressures are shown with the label "design point (file), not a solved network".
6. `T-E1` and `T-RE` carry "excluded from the daily storage balance" with the reason from their `role`/`note` fields.
7. Sensitivity selections change aggregate cards only. Per-DMA detail is base-case only, and the panel says so.
8. No histogram, no interpolated curve, no synthetic year.
9. The `results run` chip warns when `results.json` carries no `design_version` or one that differs from the design file.
10. Generation costs are strings in the file ("17.5-25.0"). Display as strings; never compute a total.
11. **No analytical or synthetic fallback.** If `results.json` is missing, unreadable or schema-invalid, the app fails visibly with a named error. It never falls back to "deterministic analytical curves", a cached copy or a default dataset. A build step that can substitute numbers is the one failure this app cannot survive.
12. **No WNTR or EPANET claim anywhere.** `open_items[0]` is exactly that gap and it stays open. No panel, tooltip, README line or caption may say a hydraulic solver ran, and the simulation is never described as "hybrid WNTR + SimPy". Demand is modelled as pressure-threshold shortage, not as pressure-driven demand, and no PDD-derived KPI appears.

---

## 14. Build order

Eight steps, each ending in a checkpoint you can see in the browser. Do not start a step before the previous checkpoint passes.

1. **Skeleton.** Vite + React + TS + Tailwind v3 pinned, `vite.config.ts` with the compression plugin, tokens in `tokens.css`, `ErrorBoundary`, `npm run dev` serves an empty shell with the top bar. Checkpoint: page renders, no console errors, fonts load from `@fontsource`, `npm run typecheck` clean.
2. **Data.** `scripts/check-data.mjs`, `scripts/derive.mjs` (which also computes the hulls), the zod schemas, the loaders; `derived.json` produced; the app loads both JSON files and renders one KPI card from `monte_carlo.shortage_hours.mean`. Checkpoint: the number on screen matches the file, and a deliberately corrupted `results.json` produces the named error rather than a fallback.
3. **Scene, 3D only.** Ground, base image, roads, buildings, columns fallback, pipes, nodes, labels, lights, all GeoJSON geometry through `src/workers/geo.worker.ts` as transferable buffers. Orbit controls. Checkpoint: the network is recognisable, buildings sit on the ground, draw-call count reported against the 35 budget, 60 fps.
4. **2D and the morph.** `MorphCamera`, the two scales, label tiers, the timeline in section 10. Checkpoint: the toggle animates continuously with no jump, no double text, and the projection matrix at each end matches the reference matrices to 1e-6.
5. **Panels.** KPI rail, right drawer and its six tabs, bottom strip, provenance drawer. Checkpoint: every figure carries a `data-src` and the drawer lists them.
6. **Sensitivity and agents.** Snapping ramps, the Erlang C panel, the gated replay empty state. Checkpoint: each ramp lands exactly on a measured point and the numbers match `results.json`.
7. **`export_series.py`** (required) and the replay. Checkpoint: with the file present the replay runs; with it deleted the app still builds and demos. If the model exposes no hourly levels or event log, report the blocker and leave the empty state.
8. **Polish.** Reduced motion, keyboard shortcuts (3, 2, Esc), focus rings, empty and error states, compression on, README. Checkpoint: the acceptance list in section 15 passes end to end.

---

## 15. Acceptance criteria

Stack and build
- `npm install && npm run dev` on a clean clone, no environment variables, no network beyond npm.
- `npm run build` succeeds and the built app runs from `npm run preview`.
- No `fetch` to any third-party origin at runtime; no keys, no accounts, no tile requests.
- `grep -rE "17\.0|17\.5|3987|4073|4063" src/` returns nothing: no simulation value is hardcoded.
- `npm run typecheck` (`tsc --noEmit`, strict) passes.
- `npm run build` emits `.br` and `.gz` assets alongside the originals.
- All 9,174 footprints and 3,288 road ways arrive as transferable buffers from `src/workers/geo.worker.ts`; the main thread creates no per-feature mesh.
- Total draw calls with every layer on are at most 35, and buildings use at most 12 merged chunks; both measured numbers are reported.
- The five secondary tabs and the provenance drawer load through `React.lazy()` behind same-size skeletons, with no layout shift while loading.
- `webglcontextlost` is handled (prevent default, attempt restore, named error if it does not return) and an error boundary catches a render failure with a message instead of a white screen.
- `dpr={[1, 2]}` is set on the canvas.

Data and honesty
- Every displayed figure traces to a path in 5.4 or a formula in 5.5, listed in the provenance drawer.
- Every derived object renders the derived badge; the schematic badge is visible at all times.
- `T-Z1` renders as a located elevated tank beside T-RH with its tower stub and its fill level, carries the derived badge on its position, and its Asset tab shows the `loc_source`/`loc_note` note. The `unlocated` array is empty.
- The three junction nodes are placed by the length-fraction rule and carry no coordinate from any other source.
- The district index lists 50 rows in file-id order with the file's own ids (gaps at 22, 23, 24, 52), and clicking a row flies the camera to that district.
- With `results.json` corrupted, the app shows the named error and no dataset, curve or card is rendered from anything else.
- With `buildings.geojson` renamed, the app still runs and shows elevation columns plus the coverage chip.
- With `basemap.jpg` renamed, the app still runs and shows the schematic ground chip.
- The basemap texture is 4242 x 3146 px and is never upscaled; a basemap over 8192 px per side is refused with a named warning rather than a blank ground.
- The legend shows "2024-01-13 to 2025-09-29", names the north-south seam at 31.2885 once, and shows both attribution lines.
- The Sentinel-2 2026 layer is off by default, labelled with its date, 10 m resolution and "built-up extent only", and toggling it never replaces the default basemap.
- The coverage chip reads "9,174 footprints, 50 of 50 districts, heights assumed at 6 m" and carries the farmland caveat.
- The intake is drawn at 27.2157 / 31.1674 with both raw mains as dashed lines labelled "route unmeasured, 18-20 km published, 13.5 km straight line"; `intake.superseded` appears nowhere in the scene.
- With `results.json` renamed, the app shows a named error, not a blank canvas.
- The coverage chip reports districts with footprints, footprint count and the assumed-height share.

The morph
- The 3D-to-2D transition is continuous: no frame shows a cross-fade, no component unmounts during the flight, and a dev counter of mounted scene components does not change.
- At `morphT = 0` and `morphT = 1` the camera projection matrix equals the reference perspective and orthographic matrices to within 1e-6.
- Toggling mid-flight (before 900 ms) re-targets smoothly from the current progress; it never jumps to 0 or 1 and never freezes.
- During the 40 ms label overlap the outgoing labels have `pointer-events: none`; no double text is visible at any frame.
- `prefers-reduced-motion` completes in 150 ms and still animates the projection.

UI and theme
- 1366x768 and 1920x1080 both lay out with no overlap and no clipped panels.
- Text contrast is at least 4.5:1 for body text in both Latin and Arabic faces, and at least 3:1 for large figures, measured on the actual surfaces including translucent fills.
- `--alert` appears only on shortage and unserved elements; all figures are tabular.
- No purple, magenta, gradient or glassmorphism token exists in `tokens.css` or in any component.
- Every figure is tabular-numeric; no number reflows when it changes.
- Keyboard: `3` and `2` switch modes, `Esc` closes the drawer, focus rings are visible.

Modelling and agents
- The Model tab shows all 11 assumptions and both open items from the files.
- The Validation tab shows both analytic-vs-simulated tables with the error column.
- The Attribution tab shows the three paired rows with s.e. and year counts.
- The Agents tab computes rho, Erlang C and Wq for c = 1, 2, 3 from `monte_carlo.breaks.mean` and states the conclusion in one line.
- The replay panel is disabled with the exact command when `timeseries.json` is absent.

Performance
- 60 fps with the full city, all layers on, at 1920x1080 on integrated graphics; at most 35 draw calls in total and at most 12 building chunks; no frame over 33 ms after warm-up.
- First meaningful paint under 3 s on a warm cache with the base image present.

---

## 16. Data gaps and how the app handles each

| # | Gap | Handling |
|---|---|---|
| 1 | `R-01`/`R-02` have `length_m: null` | Dashed, "18-20 km published, route unmeasured", no computed length anywhere. |
| 2 | Junction nodes `PLANT-OUTLET`, `J-CORE`, `BREAK-13DEC` unlocated | Placed on the chord between located endpoints at length-proportional fractions, badged derived. |
| 3 | No DMA polygons, no street-level pipe routes | Convex hulls and straight chords, badged derived, stated in the schematic badge. |
| 4 | No hourly or per-year series | Box-and-whisker only; replay gated on `timeseries.json`. |
| 5 | No per-DMA results for the sensitivity scenarios | Scenario cards are aggregate only; the panel says per-DMA detail is base-case only. |
| 6 | No EPANET run (an open item in the design file) | No hydraulic panel; design-point pressures labelled "design point, not a solved network". |
| 7 | `T-E1`, `T-RE` are outside the daily balance | Badged with the reason from their own `role`/`note` fields. |
| 8 | Generation costs are strings | Displayed as strings; no totals computed. |
| 9 | `results.json` has no `design_version`, so a v22 run and a v27 design can sit side by side silently (which is the state of the files today: the attached run reports 17.03 h/yr and 3,987 m3, the v27 rerun reports 17.53 and 4,073) | The `results run` chip shows the run's own numbers and a mismatch warning; `export_series.py` adds `design_version`, `generated_at`, `simulation_seed_count`, `horizon_hours`, `schema_version`. |
| 10 | The report's rounded "13,000 m3 usable" does not match the file's arithmetic (14,000 gross minus 712 dead = 13,288) | The app shows `storage_above_dead` with its formula rather than quoting either figure; the discrepancy is flagged for the report. |
| 11 | No height or `building:levels` tag on any of the 9,174 footprints | Single stated height of 6 m, badged assumed, repeated in the Model tab and the coverage chip. No inference from footprint area. |
| 12 | Footprint coverage may be thin in new districts | Per-district fallback to the elevation column plus the coverage chip. Today coverage is 50 of 50, so it should not fire. |
| 12b | The building box includes farmland and riverside villages in the west and south | The coverage chip says so; 9,174 is not "the city". |
| 13 | Imagery date may be missing from the sidecar | "Imagery date unknown", never a guessed date. |
| 14 | 36 metered sub-zones have no geometry | Shown as a count and a per-DMA bar, never on the map. |
| 15 | The exporter depends on model instrumentation the SimPy model may not expose (per-hour tank levels, an event log with crew assignment) | The exporter reports the blocker by name, the replay keeps its empty state, and the app remains complete without it. The series is never interpolated from aggregates. |

---

## 17. Risks and their guards

| Risk | Guard |
|---|---|
| Antigravity invents data to fill a gap | The one-sentence rule in the prompt, the acceptance grep in 15, and the gap table in 16 with an explicit handling for each. |
| The projection lerp fights R3F's resize handling | Target matrices computed once per mode change; `matrixAutoUpdate` untouched; a resize during flight re-derives them; the fov fallback is specified. |
| Building geometry blows the frame budget | Five height bands, merged geometry, a 20,000-footprint cap, and a stated draw-call budget. |
| The base image is misaligned | Corners computed from the sidecar, with a 1 m corner assertion and no hand placement. |
| Arabic text renders in a fallback font | `@fontsource/ibm-plex-sans-arabic` imported and asserted in the acceptance pass; `dir="auto"` on every Arabic string. |
| The demo depends on `timeseries.json` existing | The app must be complete and demo-able without it; that is an acceptance criterion, not a hope. |
| Someone reads the schematic as a hydraulic model | The always-on schematic badge, the derived badges, and no EPANET panel anywhere. |
| The worker fails to construct in some browser | The same module runs on the main thread behind one interface, a named warning is logged, and the provenance drawer states which path ran. |
| Someone "improves" the basemap to a sharper texture | The 8192 px per side limit is in the spec, the prompt and the acceptance list; the app never resamples up. |
| The two-date mosaic is reported as one date | The legend shows the range and names the seam once. |
