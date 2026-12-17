# New Assiut Water Network — Simulation Project Implementation Plan

**Course:** BAS221 Modeling & Simulation
**Project:** A hybrid simulation model of water supply interruptions in New Assiut City
**Audience:** the project team. This document is the single source of truth for *how* the work is built.
**Status of this document:** execution plan. It contains no results. Every number in it is either a documented fact with a source, or a declared assumption that must be reviewed before it is used.

---

## 0. How to use this document

1. Read sections 1–4 before writing any code. They define the system boundary, the vocabulary, and the data you actually have.
2. Build the stages in order (section 7 onward). Each stage has: inputs, outputs, the library and version, the exact commands, the acceptance criteria, and the pitfalls that cost teams the most time.
3. Do not start a stage until the previous stage's acceptance criteria pass. Every stage writes its outputs to disk, so a broken stage can be re-run without redoing the ones before it.
4. Rules that apply to every stage:
   - **No invented data.** If a value is not in `data/` or in the source list in section 3, it is not a value: it is an assumption, and it must be written into `config/assumptions.yaml` with a `source: declared` field and a one-line justification.
   - **No expected results in the code, comments, or documents.** The model computes; it does not confirm a number someone wrote down first.
   - **Every run is reproducible.** A run is defined by a config file plus a seed. Two people running the same config and seed get the same outputs.
   - **English everywhere in the repository**, including comments, commit messages, and figure labels.
5. This document deliberately does not assign work to people. Assignment lives elsewhere; this document assigns work to *stages*.

---

## 1. The problem in one page

New Assiut City (أسيوط الجديدة) is supplied by a transmission system that runs from a treatment plant, through trunk mains, into storage tanks, and out to 50 numbered/ named districts. When a trunk main breaks, or the plant loses power, districts lose pressure and then water. The documented incidents that motivate the project:

| Date | What happened | Status |
|---|---|---|
| 15 September | Break on the 500 mm main (M500) | Documented (announcement + site observation) |
| 24 November | Power outage at the plant | Documented that it happened; duration is **not published** |
| 13 December | Break on the ring-road main | Documented that it happened; cause is **not published** |

The project answers one question: **given the network as documented, the demand as modelled, and the failure and repair process as declared, which districts lose water, when, for how long, and what does it cost to reduce that?**

The model is a **hybrid discrete-event simulation**:

- a **hydraulic layer** (pressure and flow in the network, solved with the EPANET engine through WNTR),
- a **demand layer** (pressure-driven demand, so that low pressure reduces delivered flow instead of being ignored),
- a **failure and repair layer** (break generation and repair crews as a queueing system),
- an **agent layer** (households and their storage/refill behaviour, which produces the post-outage demand spike),
- a **decision layer** (sensitivity analysis, budget-constrained optimization, and a statistical comparison against the hydraulic-only baseline).

Nothing above is optional. A hydraulic-only model cannot represent repair queues; a queue-only model cannot represent pressure. The value of the project is the coupling.

### 1.1 System boundary

Inside the model:

- from the treatment plant outlet to the district connection points,
- the main transmission pipes: R1 (2 × 800 mm raw water from the Nile intake to the plant, published length 18–20 km, modelled as a fixed-head inflow) and, downstream of the plant, the drinking-water trunk mains T1 (2 × 600 mm, 2,066 m), M500 (500 mm, 8,335 m), H900 (900 mm, 6,208 m) and the 200 mm eastern rotary connection (2,634 m route, `derived`; diameter `declared`), all fed through one 398 m manifold at the plant outlet,
- the storage elements of design v18: two 3,000 m³ ground tanks and one 1,000 m³ elevated tank at the plant, the 3,000 m³ ring-road tank and the 3,000 m³ Al-Rehab tank (`documented`), plus the 750 m³ eastern rotary tank as emergency stock and the new 2,000 m³ elevated tank for zone 1 on a 32 m tower (`declared`) — 15,750 m³ in total,
- eleven zone-pure DMAs with their feeders, boundary valves and five pressure-reducing valves, and 36 metered sub-zones inside them,
- 50 district demand nodes,
- the two documented break locations,
- repair crews and water tankers as resources.

Outside the model (environment):

- the raw-water intake structure and the river (R1 starts at the plant boundary, not in the river),
- the irrigation main (500 mm): it is a separate system from the drinking-water network and is **outside** the model; it appears in the data only so nobody mistakes it for a supply main,
- the electricity grid itself (the plant outage is an *input event*, not a modelled subsystem),
- household plumbing inside buildings,
- the authority's GIS and billing systems.

### 1.2 What the model must be able to answer

- Which districts fall below a service threshold during an incident, and in what order.
- How long an incident lasts under a given crew policy.
- What a change in crews, tankers, or tank capacity does to the interruption, and at what cost.
- How much of the answer depends on parameters we do not know (sensitivity), and how confident the comparison is (statistics).

---

## 2. Fixed vocabulary

Use these terms exactly, in code, config keys, file names, and figures. Do not introduce synonyms.

| Term | Meaning | Not to be confused with |
|---|---|---|
| `district` | One of the 50 demand areas of the city | neighbourhood polygon in OSM |
| `node` | A junction in the hydraulic network | `district` (a district maps to one or more nodes) |
| `trunk_main` | A transmission main between plant, tanks and districts | distribution pipe inside a district |
| `tank` | A storage element (ground, elevated, ring-road) | `reservoir` (the source) |
| `dma` | One of the eleven metered areas, fed by a single feeder and closed by boundary valves | `district` (the 50 named areas) |
| `zone` | A pressure zone (1, 2 or 3), fixed by the highest ground it contains | `dma` (a zone holds several DMAs) |
| `prv` | A pressure-reducing valve at a zone or sub-zone boundary | `pump` |
| `crew` | A repair team, a resource in the queueing layer | `tanker` |
| `tanker` | A water truck used when pressure fails | `crew` |
| `incident` | A failure event plus its repair and recovery | `scenario` |
| `scenario` | A named configuration of inputs the model is run under | `incident` |
| `replication` | One independent run of a scenario with one seed | `run` (a run may contain many replications) |
| `stage` | One build step in this document | `phase` (avoid) |
| `declared assumption` | A value with no published source, written in `config/assumptions.yaml` | `estimate` (avoid: it implies a calculation) |

Status labels for every value, used in code comments, config, and outputs:

- `documented` — traceable to a source in section 3.
- `derived` — computed from documented values; the computation is in code.
- `declared` — an assumption; must carry a justification and a review flag.

There is no fourth label. A value that is none of these does not enter the model.

---

## 3. Data: what exists, what does not

### 3.1 Files provided with this plan

| File | Content | Source | Licence / caveat |
|---|---|---|---|
| `new_assiut_city_boundary.geojson` | City outline polygon (54 vertices), OSM way 611872283, `place=city`, name "New Asyut" | OpenStreetMap API 0.6 map call, fetched 2026-12-16 | © OpenStreetMap contributors, ODbL 1.0. **This is OSM's city outline, not an official administrative boundary.** The authority's own boundary is not published. |
| `new_assiut_neighbourhoods.geojson` | 92 polygons tagged `place=neighbourhood` inside the city bbox, with `name`, `landuse`, `osm_way_id`, and a computed `centroid` | same OSM call | ODbL. Names are incomplete and duplicated (e.g. "منطقة أ" appears 5 times, "منطقة خدمات" 5 times). **Not a district list.** Use for geometry and for cross-checking, never as the 50-district register. |
| `osm_water_features.geojson` | Empty FeatureCollection with an explicit note | same OSM call | ODbL. **Checked and empty**: OSM holds no water network geometry for New Assiut — no towers, works, reservoirs or pipelines in the bbox. Do not draw pipes from OSM. |

### 3.2 Data that exists but is not in these files

| Asset | Where it lives | How to use it |
|---|---|---|
| Trunk main inventory (R1 2×800 mm raw with a published length of 18–20 km, T1 2×600 mm 2,066 m, M500 500 mm 8,335 m, H900 900 mm 6,208 m, the 200 mm eastern rotary connection 2,634 m, and the 398 m plant manifold; the 500 mm irrigation main is listed for completeness and stays outside the model) | Project source document and design v18, pipe table | Enter as `config/network.yaml`; diameters are documented, **street-level routes are not published**, so every route length in v18 is measured on the OSM street graph and is `derived` |
| Tank inventory (2 × 3,000 m³ ground and 1,000 m³ elevated at the plant, 3,000 m³ ring-road at 100 m, 3,000 m³ Al-Rehab at 104 m — all `documented`; the 750 m³ eastern rotary tank at 87 m as emergency stock and the new 2,000 m³ elevated tank for zone 1 on a 32 m tower are `declared`; 15,750 m³ in total, 0.82 day of average demand) | Project source document and design v18 | `config/network.yaml`; **capacities of the district-level tanks are not known** |
| District register (50 areas after merging 2, 3, 4 into one and adding area 52) | Project source document | `data/processed/districts.csv`; **geometry per district is not published** |
| Elevations (SRTM 30 m; zoned by the highest ground in each DMA: up to 94 m, 94–106 m, and above 106 m rising to 118 m; lowest ground 64 m) | SRTM tiles + project document; cross-checked against Copernicus DEM (mean difference 0, max 7 m) | `data/raw/dem/`; sample per node |
| Break history (15 Sep, 24 Nov, 13 Dec) | Project document, announcements | Calibration targets; **cause and duration of most are not published** |

### 3.3 Data that does not exist and must not be fabricated

Write these into the model as declared assumptions, and list them in `docs/open_items.md`:

1. Street-level route of the 500 mm main and the other trunk mains.
2. What feeds the ring-road tank.
3. Storage capacity of each district tank.
4. Cost per crew-hour, per tanker-hour, and per m³ of added tank capacity.
5. Duration of the 24 November plant outage.
6. Cause of the 13 December break.
7. Post-outage refill behaviour of households (the size of the spike).
8. Pipe roughness and minor losses for the existing mains.

The first three are geometry/physics; the next two are cost; the last three are behaviour. The model can run with assumptions for all eight, but every output that depends on them is only as good as the assumption, and the sensitivity stage exists to say how much.

---

## 4. Repository layout

```
new-assiut-water/
├── README.md                     # what the project is, how to run it end to end
├── requirements.txt              # pinned versions (see section 5)
├── Makefile                      # one target per stage: make s1 ... make s9
├── config/
│   ├── network.yaml              # pipes, tanks, plant, nodes, connections
│   ├── districts.yaml            # 50 districts: id, name, node(s), population basis
│   ├── demand.yaml               # per-capita use, persons per unit, daily profile
│   ├── failures.yaml             # break rate, repair time distribution, crew count
│   ├── agents.yaml               # household storage, refill behaviour
│   ├── scenarios.yaml            # the four scenarios (section 17)
│   ├── seeds.json                # the one seed list used by every run
│   ├── calibration.yaml          # parameters searched, ranges, objective
│   ├── sensitivity.yaml          # parameters perturbed, sampling method, sizes
│   ├── optimization_bounds.yaml  # decision variables, unit costs, budget
│   └── assumptions.yaml          # every declared value + justification + review flag
├── data/
│   ├── raw/                      # GeoJSON, DEM tiles, source tables (never edited)
│   └── processed/                # districts.csv, nodes.csv, network.json, demand_profile.csv
├── src/naw/
│   ├── io/                       # readers, writers, schema validation
│   ├── hydraulics/               # WNTR model build, snapshot runner
│   ├── demand/                   # PDD, daily profile, district aggregation
│   ├── failures/                 # break generation, repair queue
│   ├── agents/                   # household agents, storage, refill
│   ├── engine/                   # the discrete-event loop that couples the layers
│   ├── calibration/              # parameter search against documented incidents
│   ├── sensitivity/              # SALib sampling and analysis
│   ├── optimize/                 # budget-constrained option search
│   ├── stats/                    # replications, confidence intervals, comparisons
│   └── viz/                      # figures and tables, one function per output
├── scripts/                      # thin entry points: python -m naw.<...>
├── tests/                        # unit + integration tests, one file per stage
├── outputs/
│   ├── runs/<run_id>/            # per-run artefacts (see 9.4)
│   └── figures/                  # final figures for the report
└── docs/
    ├── data_dictionary.md
    ├── assumptions_log.md
    └── open_items.md
```

Rules:

- `data/raw/` is read-only. Anything derived goes to `data/processed/`.
- `src/naw/` contains no `print`. Logging only, through `logging`.
- `scripts/` contains no logic. It parses arguments and calls `naw`.
- `outputs/runs/<run_id>/` always contains the exact config used, so a run can be reproduced from its own folder.

---

## 5. Environment

Python **3.11** (3.10 also acceptable; do not mix versions across machines).

`requirements.txt` — pin the exact versions you install, and record them:

```
numpy==<pin>
pandas==<pin>
scipy==<pin>
matplotlib==<pin>
pyyaml==<pin>
wntr==1.5.0
networkx==3.7
simpy==4.1.2
salib==1.6.0
mesa==3.5.4
geopandas==<pin>
shapely==<pin>
pyproj==<pin>
rasterio==<pin>
osmnx==2.2.0
optuna==<pin>
pyarrow==<pin>
statsmodels==<pin>
pytest==<pin>
```

Every library named in any stage's command line appears here. If a stage needs a new library, it is added here first, in the same commit that uses it.

The five versions written out above were the current releases on PyPI when this plan was written (December 2026). Everything shown as `<pin>` must be filled by whoever sets up the environment.

**Version trap, verified against PyPI metadata:** `wntr==1.5.0` declares `numpy>=2.2.6`. Older advice to pin `numpy==1.26.4` belongs to `wntr==1.2.x` and will break a 1.5.0 install. If you pin an older WNTR, pin numpy to match *that* release; never mix the two. Check the actual requirement before freezing:

```bash
pip show wntr | grep -i requires
pip check
```

```bash
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
pip freeze > requirements.lock.txt   # this file is what the team commits
```

Rules:

- `wntr` brings its own EPANET engine; do not install a separate EPANET binary and do not call one from the shell. One engine, one set of results.
- `mesa` is only needed if the agent layer is implemented with it. A plain class-based agent loop is acceptable and simpler; decide once, in stage 6, and record the decision in `docs/decisions.md`.
- Commit `requirements.lock.txt`, not just `requirements.txt`.

---

## 6. Stage 0 — Data ingestion

**Goal:** turn the raw files into validated, processed tables the model reads.

**Inputs:** `data/raw/*.geojson`, DEM tiles, the pipe and tank tables from the project document.

**Outputs:**

- `data/processed/nodes.csv` — `node_id, x, y, elevation_m, district_id, source_status` (built first, by `build_nodes`, from the pipe and tank tables; `sample_dem` fills `elevation_m`)
- `data/processed/districts.csv` — `district_id, name, node_ids, population_basis, area_km2, source_status`
- `data/processed/network.json` — pipes (from_node, to_node, length_m, diameter_mm, roughness, status), tanks (id, capacity_m3, base_elevation_m, min_level, max_level), plant (id, head_m)
- `data/processed/demand_profile.csv` — hourly multipliers, 24 rows, one column per scenario profile

**Libraries:** `geopandas`, `shapely`, `pyproj`, `pandas`, `pyyaml`.

**Commands:**

```bash
python -m naw.io.build_nodes     --config config/network.yaml   --out data/processed/nodes.csv     # node table first: it owns the coordinates
python -m naw.io.build_districts --config config/districts.yaml --nodes data/processed/nodes.csv --out data/processed/districts.csv
python -m naw.io.build_network   --config config/network.yaml   --nodes data/processed/nodes.csv --out data/processed/network.json
python -m naw.io.sample_dem      --dem data/raw/dem/ --nodes data/processed/nodes.csv --out data/processed/nodes.csv   # adds elevation_m in place
python -m naw.io.build_profile   --config config/demand.yaml    --out data/processed/demand_profile.csv
```

**Acceptance criteria:**

1. `districts.csv` has exactly 50 rows, one per district, with unique `district_id`.
2. Every row in `nodes.csv` has an elevation, and every elevation is within the SRTM tile coverage; no nulls, no zeros.
3. `network.json` passes `naw.io.validate_network`: every pipe end-point exists in `nodes.csv`, every tank has a capacity and a level range, and the network is connected when tanks are treated as sources.
4. Every value carries `source_status` in {`documented`, `derived`, `declared`}; a `declared` value without an entry in `assumptions.yaml` fails validation.
5. `pytest tests/test_stage0_io.py` passes.

**Pitfalls:**

- Mixing coordinate reference systems: OSM GeoJSON is EPSG:4326 (degrees). Convert to a projected CRS (EPSG:32636, UTM 36N, which covers Assiut) before computing any length or area. Lengths computed in degrees are meaningless.
- Treating the 92 OSM neighbourhood polygons as the 50 districts. They are not the same set; several OSM names repeat. Use OSM for geometry and cross-checks only.
- Filling a missing elevation with 0 or with the city mean. A zero elevation in a hydraulic model produces impossible pressures; a mean hides exactly the 37 m span that the project is about. If an elevation is missing, fail the build and fix the sample.
- Silently defaulting a declared assumption inside code (`value = cfg.get("roughness", 100)`). Defaults hide un-reviewed assumptions. Require the key: `cfg["roughness"]`.

---

## 6b. Stage 0b — Street-network distances

**Goal:** real road distances between districts and between the depot and each district, for tanker travel time in the agent layer.

**Inputs:** `new_assiut_city_boundary.geojson`, `districts.csv` (node coordinates), `config/agents.yaml` (depot location).

**Outputs:** `data/processed/distance_matrix.csv` — square matrix, metres, `district_id` on both axes plus one `depot` row/column; `data/processed/street_graph.graphml` — the cached street graph, so the matrix can be rebuilt offline.

**Libraries:** `osmnx==2.2.0`, `networkx==3.7`, `geopandas`, `shapely`.

**Commands:**

```bash
python -m naw.io.build_street_graph --boundary data/raw/new_assiut_city_boundary.geojson --out data/processed/street_graph.graphml
python -m naw.io.build_distance_matrix --graph data/processed/street_graph.graphml \
    --nodes data/processed/nodes.csv --depot-config config/agents.yaml --out data/processed/distance_matrix.csv
```

**Acceptance criteria:**

1. The matrix is symmetric, has a zero diagonal, and contains no `inf` or `NaN`.
2. The graph is reduced to its largest strongly connected component before routing, and the number of dropped nodes is logged.
3. Distances are in metres in EPSG:32636, not degrees.
4. The graph file is committed (or regenerated by a pinned command), so the matrix does not depend on a live OSM query at run time.

**Pitfalls:**

- Querying OSM live inside the simulation. One network hiccup then changes the model's travel times mid-study.
- Leaving disconnected islands in the graph and getting `NetworkXNoPath` for the far districts.
- Using straight-line distance for tankers. It understates travel time exactly where the road network is sparse, which is the edge of the city.
- Assuming OSM road coverage is complete at the city edge. Check the graph against the boundary polygon and report any district whose nearest road node is implausibly far.

---

## 7. Stage 1 — Hydraulic skeleton

**Goal:** a WNTR network that solves a steady state without warnings, and a snapshot runner that can be called from the event loop.

**Inputs:** `data/processed/network.json`, `nodes.csv`, `config/network.yaml`.

**Outputs:**

- `src/naw/hydraulics/build.py` — `build_model(network_json) -> wntr.network.WaterNetworkModel`
- `src/naw/hydraulics/snapshot.py` — `solve(model, controls) -> Snapshot` where `Snapshot` carries per-node `pressure_m`, `demand_m3s`, `head_m`, plus per-pipe `flow_m3s`, `velocity_mps`, and a `converged: bool`
- `outputs/runs/<run_id>/snapshots/base.json` — one solved steady state at nominal demand
- `outputs/figures/stage1_network.png` — the network plot (nodes, pipes, tanks)

**Library and version:** `wntr==1.5.0` (EPANET engine), `networkx==3.7`, `matplotlib==<pin>`.

**Commands:**

```bash
python -m naw.hydraulics.build --network data/processed/network.json --out outputs/runs/base/model.inp
python -m naw.hydraulics.snapshot --model outputs/runs/base/model.inp --demand nominal --out outputs/runs/base/snapshots/base.json
python -m naw.viz.plot_network --model outputs/runs/base/model.inp --out outputs/figures/stage1_network.png
```

**Acceptance criteria:**

1. The model builds with zero warnings from WNTR's own validation.
2. The nominal steady state converges, and every node has a pressure between the configured minimum and maximum service pressure; any node outside the band is listed by name in the run log, not silently clipped.
3. Total delivered demand at nominal equals the configured total demand within 0.5%. A mismatch means a leak in the model, not in the network.
4. The network is connected and every district node is reachable from at least one tank.
5. `pytest tests/test_stage1_hydraulics.py` passes, including a test that a closed trunk main produces a non-converged or zero-pressure result rather than an exception.

**Pitfalls:**

- Units. WNTR works in SI: metres, cubic metres per second, metres of head. Mixing litres per second into a field named `demand` is the single most common cause of a model that "converges" with absurd pressures. Name every field with its unit.
- A model that converges only because demands are pressure-independent. If you skip stage 2, the model will happily deliver full demand at 2 m of pressure. Do not treat stage 1 output as a service result.
- Forgetting the elevated tank's base elevation. An elevated tank at 0 m elevation flattens the whole pressure field.
- Building the network from the OSM polygons. OSM has no pipes here; the network must come from the pipe table.
- Using the default EPANET headloss formula without recording it. Choose Hazen-Williams or Darcy-Weisbach once, put it in `config/network.yaml`, and state it in the report.

### 7.1 Design basis carried into `config/network.yaml` (design v18, 2026-12-16)

The pipe, tank, pump and valve tables come from design v18, the current revision of the project's engineering design. Every value below is `documented` (source document or published notice), `derived` (computed in the design from those values) or `declared` (an assumption that goes into `assumptions.yaml`). Route lengths are `derived`: they are measured on the OSM street graph because the real routes are not published.

**Pressure zones.** Three, fixed by the highest ground each one contains, not by an average:

| Zone | Highest ground | Design HGL | Fed by |
|---|---|---|---|
| 1 | up to 94 m | 124 m | P-01 at the plant through T1 (PRV-02 at the core); the new 2,000 m³ elevated tank T-Z1 on a 32 m tower at the Al-Rehab site, 120 m north-east of T-RH at 27.2692 N, 31.3425 E (top water level 136 m) through PRV-06 |
| 2 | 94–106 m | 136 m | T-RN and P-02; T-RH through PRV-03 |
| 3 | above 106 m | 148 m | T-RH and P-03 |

**Design criteria.** Velocity ≤ 1.5 m/s; headloss ≤ 5 m per feeder at C = 130 (Hazen-Williams); inlet pressure ≥ 2.5 bar at the highest ground and ≤ 6.0 bar at the lowest. Every pressure in the design is quoted at the DMA inlet, because the internal network is not designed yet: the worst customer is taken as inlet − 1.0 bar, with a 1.5 bar floor.

**DMAs.** Eleven, each fed by one feeder and closed by boundary valves, so no DMA spans two zones. They hold the 50 districts, 85,344 people, 19,119 m³/day at average (221.3 L/s) and 517.7 L/s at peak.

**Feeder schedule.**

| DMA | Fed from | DN (mm) | Length (m) | Peak flow (L/s) | Velocity (m/s) | hf (m) | Inlet pressure, high / low ground (bar) |
|---|---|---|---|---|---|---|---|
| DMA-01 | T-Z1 at Al-Rehab (PRV-06, 136→124) | 300 | 2,401 | 34.2 | 0.48 | 2.1 | 2.74 / 4.40 |
| DMA-02 | T1 (J-CORE) | 200 | 427 | 18.5 | 0.59 | 0.9 | 2.95 / 4.91 |
| DMA-03 | T1 (J-CORE) | 300 | 553 | 70.7 | 1.00 | 1.9 | 2.75 / 5.70 |
| DMA-04 | T-RH (PRV-03, 148→136) | 400 | 3,584 | 46.9 | 0.37 | 1.4 | 2.80 / 5.25 |
| DMA-05 | T-RN | 300 | 927 | 53.8 | 0.76 | 1.9 | 2.95 / 5.70 |
| DMA-06 | T-RN | 300 | 1,182 | 65.8 | 0.93 | 3.5 | 2.70 / 5.25 |
| DMA-07 | T-RH | 300 | 580 | 79.7 | 1.13 | 2.4 | 2.71 / 4.37 |
| DMA-08 | T-RH | 250 | 1,515 | 41.4 | 0.84 | 4.6 | 3.08 / 4.25 |
| DMA-09 | T-RH | 250 | 372 | 47.2 | 0.96 | 1.4 | 3.00 / 5.94 (5.35 after PRV-04) |
| DMA-10 | T-RH | 250 | 3,667 | 16.6 | 0.34 | 2.1 | 3.81 / 6.17 (5.58 after PRV-05) |
| DMA-11 | T-RN (P-04 booster, 136→148) | 200 | 421 | 42.9 | 1.37 | 4.1 | 3.03 / 5.77 |

DMA-09 sits just under the 6.0 bar ceiling at its lowest ground (5.94 bar) and DMA-10 exceeds it (6.17 bar), so each gets an internal PRV on the low part only: PRV-04 and PRV-05 bring the low part to 5.35 and 5.58 bar. Applying either one to the whole DMA would drop the highest ground to about 2.4 bar. DMA-04 and DMA-10 run below self-cleansing velocity at peak (0.37 and 0.34 m/s), so both carry a scheduled flushing programme, or a smaller diameter with a booster.

**Pipe schedule.** Twenty entries: the raw main, the trunks, the shared manifold and the eleven DMA feeders. Lengths are the measured routes, not published ones.

| Diameter (mm) | Total length (m) | Material and class | What it covers |
|---|---|---|---|
| 1000 | 398 | ductile iron, PN10 | the shared plant manifold, counted once |
| 900 | 6,208 | ductile iron, PN10 | H900 to Al-Rehab |
| 600 | 4,132 | ductile iron, PN10 | T1, two lines of 2,066 m |
| 500 | 8,335 | ductile iron, PN10 | M500, two runs through the 13 December break point |
| 400 | 3,584 | ductile iron, PN10 | the DMA-04 feeder |
| 300 | 5,643 | ductile iron, PN10 | the DMA-01, 03, 05, 06 and 07 feeders |
| 250 | 5,554 | PE100, PN16 | the DMA-08, 09 and 10 feeders |
| 200 | 3,482 | PE100, PN16 | the eastern rotary connection, and the DMA-02 and DMA-11 feeders |

37,336 m in total. Ductile iron PN10 from 300 mm up, PE100 PN16 below that. The two raw-main entries (2 × 800 mm) carry no length, because only the published 18–20 km range is known. The internal street network inside each DMA is not designed yet: every diameter above stops at the DMA inlet.

**T-Z1 is storage, not a second feed.** Normal supply to DMA-01, DMA-02 and DMA-03 stays on the T1 main at J-CORE; that is the primary path, and the feeder schedule above is unchanged. T-Z1 is the zone 1 storage tank: P-05 fills it from T1 at 132 m, and it feeds back into the zone 1 network through PRV-06 during outages and at peaks. The 2,401 m feeder recorded against DMA-01 is that connection, not an alternative supply route: it carries flow out of the tank when the zone is short, and back into the tank while P-05 is filling it. The thin operating band in 7c.2 belongs to this tank and this duty, and it changes no feeder diameter.

**Pressure-reducing valves.** Five. PRV-01 was cancelled: no line runs from T-RH to zone 2, and the zone 2 HGL comes from P-02 at T-RN (100 + 36 = 136 m).

| PRV | Boundary | Valve elevation (m) | Outlet HGL (m) | Setpoint (bar) |
|---|---|---|---|---|
| PRV-02 | zone 2 → zone 1, at J-CORE on T1 | 88.5 | 124 | 3.48 |
| PRV-03 | zone 3 → zone 2, T-RH outlet, DMA-04 inlet | 104 | 136 | 3.14 |
| PRV-04 | low part of DMA-09 (ground below 95 m) | 86 | 142 | 5.49 |
| PRV-05 | low part of DMA-10 (ground below 95 m) | 83 | 142 | 5.78 |
| PRV-06 | T-Z1 (136 m) → zone 1, at the Al-Rehab site (27.2692 N, 31.3425 E), DMA-01 inlet | 104 | 124 | 1.96 |

Each setpoint is (outlet HGL − valve elevation) / 10.2, so the valve and the zone are on one datum and cannot drift apart in the config.

**Pump schedule.**

| Group | Duty | Unit flow (L/s) | Head (m) | Peak it must meet (L/s) |
|---|---|---|---|---|
| P-01, plant | 4 × 135 (3 duty + 1 standby = 405 L/s) | 135 | 60 | 89.2 into zone 1 |
| P-02, T-RN | 3 × 85 (2 duty + 1 standby = 170 L/s) | 85 | 36 (100 → 136 m) | 162.5 |
| P-03, T-RH | 3 × 135 (2 duty + 1 standby = 270 L/s) | 135 | 44 (104 → 148 m) | 266.0 |
| P-04, DMA-11 booster | 2 × 65 (1 duty + 1 standby) | 65 | 12 (136 → 148 m) | 42.9, or 57.9 with fire flow |
| P-05, zone 1 tank fill | 2 × 70 (1 duty + 1 standby) | 70 | 6 (132 → 136 m) | fills the zone 1 tank from the T1 main through a level-control valve; the tank serves all of zone 1, 52.7 L/s average and 123.4 L/s at peak |

**Storage.** 15,750 m³: 6,000 m³ ground and 1,000 m³ elevated at the plant, 3,000 m³ at the ring road, 3,000 m³ at Al-Rehab, the 750 m³ eastern rotary tank as emergency stock that needs a booster and stays out of the daily balance, and the 2,000 m³ elevated tank for zone 1, which feeds zone 1 through PRV-06 at 124 m with 12 m of margin above the zone HGL, and is filled by P-05 (two pumps of 70 L/s at 6 m, one duty and one standby) from the T1 main at 132 m to 136 m through a level-control valve. The tank serves the whole of zone 1 — DMA-01, DMA-02 and DMA-03, 20,350 people, 52.7 L/s average and 123.4 L/s at peak — and at 70 L/s its reorder point sits at 1,588 m³ (79.4% of the tank) on a 312 m³ cycle with a 5.0 h fill time. That is 0.82 day of average demand. The 1,000 m³ elevated tank at the plant sits at 97 m, so it cannot feed zone 1 by gravity (124 m); its role is standby supply to the plant area and the first hours of an emergency, through the pumps.

**Fire flow.** 15 L/s for two hours (108 m³) at each DMA inlet, with residual pressure ≥ 1.5 bar. All eleven DMAs pass at their current diameters: 2.53–3.36 bar at the inlet, and 1.53–2.36 bar at the worst customer once the 1.0 bar internal allowance is deducted.

**Sub-zones.** Each DMA is split into metered sub-zones of 300–800 units, one meter at each sub-zone inlet: 36 sub-zones in total.

**Raw water main.** 2 × 800 mm from the Nile intake at El-Wasta (27.2157, 31.1674) to the plant (27.26058, 31.29488). Published length 18–20 km; straight-line distance 13.6 km; the route itself is not published. The 12,031 m figure in the older design was a route estimate, not a published length, and is dropped.

**Production.** The plant produces 35,000 m³/day (405 L/s) against 19,119 m³/day of demand. The surplus is capacity for growth up to about 175,000 people at 200 L/capita/day, not an operating margin.

---

## 7b. The simulation layer — discrete-event framing, analytic checks and validation

Section 7.1 describes the physical system. This section describes the model that is graded: the discrete-event simulation that turns that system into a runnable experiment. Stages 3, 4 and 5 build it; this section fixes what it must contain, what it has to reproduce analytically before any result is reported, and what the report has to show. It does not replace those stages.

### 7b.1 Entities, resources, events and states

| Model element | In this network | Where it comes from |
|---|---|---|
| Entity | a consumer node: one district connection point inside a DMA, carrying its own demand events | the 50 districts, grouped into 11 DMAs (7.1) |
| Resource, storage | the seven tanks, each with a level, a volume and a top water level | 15,750 m³ (7.1) |
| Resource, supply | the five pump groups P-01 to P-05, each with units, unit flow and head | pump schedule (7.1) |
| Resource, control | the five PRVs, each with a setpoint at its valve elevation | PRV table (7.1) |
| Event, demand | a draw on a tank or on the plant, one per consumer node per step | hourly profile, 200 L/capita/day |
| Event, pump | a start or a stop when a tank crosses its level threshold | 7b.3 |
| Event, failure | a pipe failure, the isolation of what it feeds, and a repair | Poisson arrivals, 7b.2 |
| Event, outage | the plant or a pump group going offline | two-state availability, 7b.2 |
| State | tank level per tank, HGL and pressure per node, queue of unsatisfied demand per DMA | this section |

The distinctions that decide the structure: a **tank** is a resource with a state that integrates over time; a **pump group** is a resource that is either available or not; a **PRV** is a constraint, not a server. Modelling a PRV as a server with a service time is the most common structural mistake in a project like this — a valve has no queue and no service time, it has a setpoint and a capacity.

In SimPy terms: **tanks are `Container`s**, **pump groups and repair crews are `Resource`s**, breaks arrive as Poisson events drawn from the declared MTBF, repair times are exponential, and pump and plant outages are scheduled events on the same clock.

### 7b.2 Stochastic inputs

| Input | Distribution | Parameters we have | Status |
|---|---|---|---|
| Household demand | hourly multiplier on a constant per-capita rate | 200 L/capita/day, 85,344 people, peak factor 1.8, average factor 1.3 | documented basis, multipliers declared |
| Demand arrival at a node | Poisson, one arrival per consumer node per step | step length in `config/scenarios.yaml` | declared |
| Repair time | exponential for the analytic check; triangular(2, 5, 12) h for the incident runs | the triangular parameters are the project's own commitment | declared |
| Pipe failures | Poisson process, rate 1/MTBF per feeder | none published: the record holds three incidents in four months (15 Sep, 24 Nov, 13 Dec) | **assumption, swept in stage 7** |
| Pump unit outage | two-state, up and down | MTBF and MTTR; no published values | **assumption, swept in stage 7** |
| Plant outage | two-state, with 24 November as the only observed sample | duration unpublished | **assumption, swept in stage 7** |
| Population growth | scenario multiplier on the 85,344 base | 175,000 is the plant's ceiling at 200 L/capita/day | documented ceiling, growth path declared |

Every row marked assumption goes into `config/assumptions.yaml` with a one-line justification, and stage 7 sweeps it. No row in this table is a measured value for this city, and the report must say so where the table appears.

### 7b.3 SimPy structure

**Run configuration.** One simulated year per run, at hourly steps (8,760 steps), with **30 Monte Carlo replications** per scenario. Every replication carries a **720-hour warm-up** (30 days) that is discarded before any statistic is collected, so the reported means rest on 8,040 simulated hours each. Every figure and every table in the report states the number of replications behind it; a figure without that number is not a result.

One environment, four process types, one owner per state variable:

```python
env = simpy.Environment()
tanks   = {t.id: TankProcess(env, t) for t in design.tanks}
pumps   = {p.id: PumpGroup(env, p, suction=tanks[p.suction]) for p in design.pumps}
demand  = [DemandProcess(env, node, tanks, pumps) for node in nodes]
failure = FailureProcess(env, pipes, valves, demand)
```

- **TankProcess** holds `level_m3` and integrates inflow minus outflow each step. Its `draw(volume)` returns what the tank could actually give, never more than the volume above the minimum operating level. It is the only process that writes the level.
- **PumpGroup** watches its suction tank. It starts when the level falls to the start threshold and stops at the stop threshold, with a dead band between them so the group cannot short-cycle. Both thresholds are config values, not code.
- **DemandProcess** asks for its step demand from a tank or from the plant. When the request cannot be met, the shortfall is recorded as queued demand for that DMA; in the PDD variant the node pressure reduces the delivered flow instead of a hard cut.
- **FailureProcess** draws inter-arrival times from Exp(1/MTBF). On a failure it closes the boundary valves of the affected DMA, samples a repair, and releases the DMA when the repair ends. A DMA with no storage in service loses supply at the instant of the failure; a DMA behind a tank draws that tank down and then loses it.
- **OutageProcess** takes the plant or a pump group out for a sampled duration. A plant outage stops P-01, so zone 1 depends on T-Z1 alone and zone 2 and 3 depend on what their tanks hold.

The coupling rule is the whole design: the tank level is the only state shared between processes and it is written by exactly one of them. Everything else reads it. That is what keeps a run reproducible and a bug findable.

### 7b.4 Analytic checks the simulation must reproduce

Run these before any scenario result is reported. A simulated value that misses its analytic value by more than its target — 2% on the drawdown and (Q,R) checks, 3% on the availability checks — is a model defect, not a finding.

| Check | Formula | Value from this design |
|---|---|---|
| Drawdown of T-RH at the zone 3 peak | t = V / (Q_peak × 3.6) | 3,000 ÷ 957.6 = 3.13 h |
| Drawdown of T-RN at its peak | t = V / (Q_peak × 3.6) | 3,000 ÷ 585.0 = 5.13 h |
| Drawdown of T-Z1 at the zone 1 peak | t = V / (Q_peak × 3.6) | 2,000 ÷ 321.1 = 6.23 h |
| Zone 1 with P-01 down and T-Z1 isolated | no storage in service | 0 h: supply is lost at the outage instant |
| Storage hours quoted at Al-Rehab | gross = V / Q_peak, net after the unusable depth | 3.1 h gross, 2.3 h net |
| Availability of one supply path | A = MTBF / (MTBF + MTTR) | with 2,000 h and 6 h: A = 0.99701 |
| Expected hours unavailable per year, one path | 8,760 × (1 − A) | 26.2 h/year |
| Availability of an N+1 pump group, n units one of them standby | A_group = A^n + n(1 − A)A^(n−1) | for P-02, n = 3: A_group = 0.99997 |
| Expected hours unavailable per year, N+1 group | 8,760 × (1 − A_group) | 0.23 h/year |

The MTBF and MTTR used above are placeholders (2,000 h and 6 h), declared, not measured. They exist so the simulation has a value to be checked against; when the config changes, the table is recomputed by the same formulas in code, never by hand. The "hours unavailable" figure is an upper bound on shortage hours: an outage only becomes a shortage where demand is drawing at that moment.

### 7b.5 Validation table (template)

| Metric | Analytic value | Simulated mean (30 replications) | Error % | Target | Run |
|---|---|---|---|---|---|
| T-RH drawdown to empty at peak (h) | 3.13 | | | ≤ 2% | |
| T-RN drawdown to empty at peak (h) | 5.13 | | | ≤ 2% | |
| T-Z1 drawdown to empty at peak (h) | 6.23 | | | ≤ 2% | |
| T-RN reorder point from 7c.2 (m³) | 1,698 | | | ≤ 2% | |
| T-RH reorder point from 7c.2 (m³) | 1,724 | | | ≤ 2% | |
| Zone 1 hours of supply with P-01 down (h) | 0 | | | exact | |
| Annual hours unavailable, single path (h) | 26.2 | | | ≤ 3% | |
| Annual hours unavailable, N+1 group (h) | 0.23 | | | ≤ 3% | |
| M/M/c mean wait vs closed form, stage 3 (min) | 12.3 | | | ≤ 2% | |

Every simulated cell is filled from a named run folder, and the run folder holds the config, the seed list and the replication count that produced it. An empty cell is a blank in the report, not a zero.

### 7b.6 Sensitivity runs

| Run | What changes | Threshold of the sweep | What it answers |
|---|---|---|---|
| `fail_1x` | the declared break rate, unchanged | 1 × λ = 48 breaks a year | the baseline |
| `fail_2x` | break rate doubled | 2 × λ = 96 a year | how much of the shortage the unknown failure rate drives |
| `fail_3x` | break rate tripled | 3 × λ = 144 a year | the rate at which the one-crew wait passes half an hour (7c.1) |
| `fail_4x` | break rate quadrupled | 4 × λ = 193 a year | the worst case the design should survive |
| `pop_100k` | population 100,000 | +17% on the base | whether demand growth shows up in pressure or in shortage |
| `pop_125k` | population 125,000 | +46% | the middle of the growth path |
| `pop_150k` | population 150,000 | +76% | where the plant ceiling begins to bind |
| `pop_175k` | population 175,000 | +105%, the plant's ceiling at 200 L/capita/day | the last step before the plant is the constraint |
| `pump_loss` | one duty unit out of each group, so N+1 becomes N | P-01 3 of 4, P-02 2 of 3, P-03 2 of 3, P-04 1 of 2, P-05 1 of 2 | the value of the standby unit, in hours |
| `tank_pm1000` | T-RN and T-RH at 4,000 m³ and at 2,000 m³ | ±1,000 m³ on 3,000 | whether storage or pumping is the binding constraint |

Each run keeps the base seed list and the 30 replications, so the comparison is paired, and each is reported as a difference from the baseline with its spread across replications, not as a single number. A sweep whose result lies inside the replication spread is reported as no effect.

### 7b.7 Diagnostic plots

| Plot | What it shows | Source |
|---|---|---|
| Warm-up curve | the moving average of the headline metric (shortage hours) across the 720-hour warm-up, with the line where the statistic is taken: the curve must flatten before hour 720, or the warm-up is too short | one run, one replication, plotted for all 30 |
| Tank level over 7 days | the fill and draw cycle of T-RN, T-RH and T-Z1 against two reference lines drawn on the same axis: the reorder point from 7c.2 (1,698 and 1,724 m³) and the safety-stock floor (904 m³). The plot shows whether the policy the design implies is the policy the model runs | one normal-week run |
| Histogram of DMAs in shortage | how many DMAs are short at the same time, counted per hour across all 30 replications: the concurrency that the queue in 7c.1 cannot see | one incident run |
| Sensitivity sweeps | each row of 7b.6 as a line or bar against the baseline, with the replication spread drawn as an interval | the sweep runs |

Each figure is generated from a run folder by one function in `src/naw/viz/`, and each carries the replication count and the seed list in its caption. A figure drawn by hand is deleted, not trusted.

### 7b.8 Deliverables and ownership

- `src/naw/sim/water_network.py` — the SimPy model: the four process classes and the environment builder.
- `notebooks/simulation_runs.ipynb` — reproduces every run in 7b.6 from a config and a seed, end to end.
- `outputs/figures/` — the four plots in 7b.7.
- `outputs/validation.csv` — the table in 7b.5, filled from runs, with the run id in every row.

Done when: the analytic checks pass within their thresholds, the validation table has no empty simulated cell, and a fresh clone reproduces one scenario and one sensitivity run from config and seed alone.

The simulation layer has no owner assigned yet; Ahmed will assign it.

---

## 7c. The two analytic pillars — repair crews as a queue, tank storage as inventory

The simulation in 7b is the core of the course, but a report that only simulates is weaker than one that also closes the two classic models with formulas. This section does that with this project's own numbers: the crew pool as an M/M/c queue, and each tank as a (Q,R) inventory position. Both give the simulation analytic values to reproduce, and both can be checked by hand, which is the point.

### 7c.1 Repair crews as an M/M/c queue

**Model.** Breaks arrive as a Poisson process with rate λ; c crews repair them one at a time with exponential service at rate μ; a break that finds all crews busy waits in a single queue. This is M/M/c with an infinite population and no abandonment, which is the right first model: a break does not go away because nobody came.

**Parameters, and what they rest on.**

| Parameter | Value | Where it comes from | Status |
|---|---|---|---|
| λ | 11 feeders × 1/2,000 h = 0.0055 per hour, 48 breaks a year | the MTBF declared in 7b.2, one feeder each | **declared assumption** |
| μ | 1/6 per hour, mean repair 6 h | the project's repair-time commitment; the triangular(2, 5, 12) mean is 6.33 h, and the exponential with the same mean is used for the closed form | **declared assumption** |
| c | 1, 2 and 3, compared below | the decision this section exists to make | decision variable |

**Formulas.** With r = λ/μ and ρ = r/c:

- P0 = [ Σ(n=0..c−1) r^n/n! + r^c / (c!(1−ρ)) ]^(−1)
- Lq = P0 · r^c · ρ / (c! (1−ρ)²)
- Wq = Lq / λ, L = Lq + r, W = Wq + 1/μ
- P(wait) = P0 · r^c / (c!(1−ρ)), the probability a break finds every crew busy

**Results at the declared rate.**

| c | ρ | P0 | P(wait) | Lq | Wq | L | W (h) |
|---|---|---|---|---|---|---|---|
| 1 | 3.30% | 0.9670 | 3.30% | 0.00113 | 12.3 min | 0.0341 | 6.20 |
| 2 | 1.65% | 0.9675 | 0.054% | 0.000009 | 0.10 min | 0.0330 | 6.00 |
| 3 | 1.10% | 0.9675 | 0.001% | ≈ 0 | 0.0007 min | 0.0330 | 6.00 |

**Which count the numbers justify.** One crew. At the declared rate a single crew is busy 3.3% of the time, and a break waits 12 minutes on average for a crew to be free — that wait is inside the incident's own repair time, so it changes no scenario result. A second crew cuts the average wait from 12.3 minutes to 6 seconds, which is worth about 48 × 0.2 ≈ 9.8 crew-hours a year: less than two working days. So the second crew belongs on call for a second simultaneous trunk failure, not on shift, and a third crew is indefensible at this rate.

**What the queue does not answer.** The steady-state queue is not the binding constraint; concurrency is. A trunk failure can isolate two or three DMAs at once, and that is a stage 4 question, not a queueing one. The queue also scales with the failure rate, which is the assumption this table rests on: at double the rate (0.011/h) the one-crew wait rises to about 25 minutes, and at five times the rate to about 1.2 hours, which is where the second crew starts to pay.

### 7c.2 Tank storage as a (Q,R) inventory policy

**The mapping, made explicit.** A tank is a stock of water with a replenishment pump, so the inventory vocabulary transfers exactly:

| Inventory term | In this network |
|---|---|
| Stock level | the volume in the tank, m³ |
| Reorder point R | the level at which the pump group starts |
| Order quantity Q | the volume between the pump-start and pump-stop levels, the cycle volume |
| Lead time L | the refill time: the time the pumps need to put Q back into the tank while demand is drawing |
| Safety stock SS | the fire reserve (108 m³) plus the dead storage that cannot be drawn |
| Holding cost H, order cost S | not known for this city; 7c.3 uses placeholders and reports the cost ratio that the operating band implies |

**Formulas.** For a tank serving demand d̄ (m³/day) with daily spread and a refill rate (Q_in − d̄):

- σ_day = d̄ · (k_max − 1) / √12, for a uniform daily spread of 0.7–1.3 of the mean from k_max = 1.3
- L = Q / (Q_in − d̄), the refill time for one cycle
- σ_L = σ_day · √(L/24)
- SS = max(z · σ_L, fire reserve + dead storage), with z = 1.65 for 95% service
- R = d̄ · L/24 + SS
- Q = (stop level − start level) · V, and the pair (Q, R) is solved by iteration because L depends on Q and R sets the start level
- EOQ, for reference: Q* = √(2 · D · S / H), with D the annual demand

**Results for all seven tanks.** Stop level fixed at 95% of capacity; the start level is what the iteration finds. Three tanks have a pump cycle and take a reorder point; the other four do not cycle, and their policy is stated instead of forced into a formula that does not apply.

| Tank | V (m³) | Serves (L/s average) | Refill (L/s) | Policy basis | R (m³) | R as % of V | Q (m³) | L (h) |
|---|---|---|---|---|---|---|---|---|
| T-G1, plant ground 1 | 3,000 | 221.3, the whole city | production, continuous | outage reserve, paired with T-G2 | 3,000, kept full | 100% | — | — |
| T-G2, plant ground 2 | 3,000 | 221.3 | production, continuous | outage reserve, paired with T-G1 | 3,000, kept full | 100% | — | — |
| T-E1, plant elevated | 1,000 | standby for the plant area | P-01 | standby only: at 97 m it cannot feed zone 1 by gravity | 1,000, kept full | 100% | — | — |
| T-RN, ring road | 3,000 | 69.4 (DMA-05, 06, 11) | 170 (P-02, two duty) | pump cycle | 1,698 | 56.6% | 1,152 | 3.18 |
| T-RE, eastern rotary | 750 | 69.4 in an emergency | a booster that is not designed yet | emergency stock, outside the daily balance | 750, kept full | 100% | — | — |
| T-RH, Al-Rehab | 3,000 | 113.8 (DMA-01, 04, 07, 08, 09, 10) | 270 (P-03, two duty) | pump cycle | 1,724 | 57.5% | 1,126 | 2.00 |
| T-Z1, zone 1 | 2,000 | 52.7 (DMA-01, 02, 03) | 70 (P-05, one duty) | pump cycle, with a thin band | 1,588 | 79.4% | 312 | 5.0 |

The dead storage is 796 m³ in each 3,000 m³ tank, derived from the quoted net storage (2.3 h against 3.1 h gross at the zone 3 peak), so the physical floor of 904 m³ sets SS in both cycling tanks, not the statistical term. That is the expected result for tanks this small: each turns over one and a half to three times a day, so the safety stock is dominated by the fire reserve and the unusable depth, not by demand variability.

**What the four reserve tanks are worth.** Their value is coverage time at average demand, not a reorder point: the plant pair (6,000 m³) covers 7.53 h, one plant tank alone 3.77 h, T-E1 1.26 h, and T-RE 3.0 h of zone 2 demand. The declared outage in section 17 is uniform(4, 16) h, a mean of 10 h, which needs 7,967 m³. That leaves a shortfall of about 2,000 m³ against the mean declared outage, and no decision has been taken on it: the plant storage is not adequate for the outage range in section 17, and the report must say so plainly rather than quote the tank volumes as if they were.

**T-Z1, and why the fill pump had to change twice.** The tank does not serve one DMA: it serves all of zone 1 — DMA-01, DMA-02 and DMA-03, 20,350 people, 52.7 L/s average and 123.4 L/s at peak — so the first two attempts at its (Q,R) policy were computed against the wrong demand. At 25 L/s the net refill was below the draw and the tank had no stable point at all; at 35 L/s the pump was still under the 52.7 L/s average, so it could not refill the tank either.

At the 2 × 70 L/s now specified, the policy does settle: R = 1,588 m³ (79.4% of the tank), Q = 312 m³, L = 5.0 h. The margin is thin and the report must say so rather than present it as comfortable:

- The operating band is only 312 m³, 15.6% of the tank, because the reorder point has to sit at 79% to hold the safety stock while the pump catches up.
- From the reorder point down to the safety-stock floor the tank holds 950 m³, which is 2.14 h at the 123.4 L/s peak.
- The whole tank is 10.5 h of average demand, and 7.2 h of it is above the dead storage.
- The band is sensitive to the pump duty: at 60 L/s the reorder point would sit at 87% and the band would fall to 154 m³, and at 55 L/s it would be 92%, which is no cycle at all. Any growth in zone 1 demand eats the band before it eats the tank.

**Sanity check against the design.** Two things do not agree with a conventional setting, and both matter:

1. **The start level comes out at 57% for the two large tanks and at 79% for the zone 1 tank, not near 40%.** A pump-start threshold set low, say at 40% of the tank, sits 500 m³ below the reorder point the policy asks for on T-RN and T-RH, and more than 780 m³ below it on T-Z1, which means the tank is committed to service it may not be able to give before the pumps have refilled it.
2. **The protected buffer is smaller than the headline storage hours.** From R down to the physical reserve, at peak demand, T-RN holds 1.36 h and T-RH holds 0.86 h, against the 5.13 h and 3.13 h full-drawdown figures quoted in 7b.4. The headline figure is the whole tank; the (Q,R) figure is what protects service while the pumps are catching up. Both are true, and the report must quote which one it means.

The implied cost ratio, if the team wants to move the band: at Q = 1,152 m³ and D = 5,996 × 365 = 2.19 million m³ a year, EOQ gives S/H = Q²/(2D) ≈ 0.30 m³ per start. That is a number the team can test against real pump-start and energy costs; it is not a number this document invents.

**The Python that produces both tables.**

```python
import math

def mmc(c, lam, mu):
    r, rho = lam / mu, lam / (c * mu)
    p0 = 1 / (sum(r**n / math.factorial(n) for n in range(c))
              + r**c / (math.factorial(c) * (1 - rho)))
    p_wait = p0 * r**c / (math.factorial(c) * (1 - rho))
    Lq = p_wait * rho / (1 - rho)
    return dict(c=c, rho=rho, p0=p0, p_wait=p_wait, Lq=Lq,
                Wq=Lq / lam * 60, L=Lq + r, W=Lq / lam + 1 / mu)

def qr_policy(V, d_ls, q_in_ls, z=1.65, stop=0.95, fire=108.0, k_max=1.3, net_ratio=2.3 / 3.13):
    d_day = d_ls * 86.4                       # m3/day
    sigma_day = d_day * (k_max - 1) / math.sqrt(12)
    net = (q_in_ls - d_ls) * 3.6              # m3/h
    ss_floor = fire + V * (1 - net_ratio)     # fire reserve + dead storage
    start = 0.5
    for _ in range(200):                      # L depends on Q, Q depends on R, R sets start
        Q = (stop - start) * V
        L = Q / net
        sigma_L = sigma_day * math.sqrt(L / 24)
        SS = max(z * sigma_L, ss_floor)
        R = d_day / 24 * L + SS
        start = R / V
    return dict(Q=Q, L=L, R=R, SS=SS, start=start)
```

Both functions are pure, take their parameters as arguments, and return the table rows — so the report's tables are produced by code, not typed by hand, and a change in λ or in a tank volume regenerates them.

### 7c.3 The order quantity from EOQ, and why the tank wins

The cycle volume above was set by the operating band. The cost model asks the same question differently: how much should each replenishment order be, given what a pump start costs and what holding water costs?

Q* = √(2 · D · S / H), with D the annual demand in m³, S the cost of one pump start, and H the holding cost per m³ per year. Neither S nor H is known for this city, so both below are **placeholders the team replaces with the utility's own tariffs**; the method does not depend on their values, only the verdict does.

| Tank | D (m³/year) | Q* with S = EGP 150, H = EGP 12 | Band Q from the policy | Verdict |
|---|---|---|---|---|
| T-RN | 2,188,598 | 7,397 m³ | 1,152 m³ | Q* is 2.5 times the tank: the tank binds, not the tariff |
| T-RH | 3,588,797 | 9,472 m³ | 1,126 m³ | Q* is 3.2 times the tank: same verdict |
| T-Z1 | 460,426 | 3,393 m³ | 703 m³ at 33 L/s | Q* exceeds the tank as well |

At these tariffs the cost-optimal order is larger than any tank in the network, which says the cheapest policy is to cycle as rarely as the tank allows and let the volume, not the cost, set the order. EOQ would fall to the operating band only if the cost ratio dropped to S/H = Q²/(2D): about 0.30 m³ per start for T-RN and 0.18 for T-RH, which is a start cost near EGP 3.6 or EGP 2.1 at H = EGP 12. That ratio is the one number the team should test against the real tariff: if a pump start really costs a few pounds, the band should be narrow and the pumps run almost continuously; if it costs hundreds, the band should be as wide as the tank permits, which is what the design already does.

---

## 8. Stage 2 — Demand and pressure-driven delivery

**Goal:** demand that responds to pressure, per district, over a daily profile.

**Inputs:** `nodes.csv`, `districts.csv`, `config/demand.yaml`, `demand_profile.csv`.

**Outputs:**

- `src/naw/demand/pdd.py` — `delivered(pressure_m, nominal_demand, p_min, p_ref, exponent) -> m3s`
- `src/naw/demand/profile.py` — hourly multipliers with interpolation to the simulation step
- `outputs/runs/<run_id>/demand/district_demand.csv` — `time_h, district_id, nominal_m3s, delivered_m3s, pressure_min_m`

**Method:**

Pressure-driven demand (PDD) with the standard form:

```
delivered = nominal * ((p - p_min) / (p_ref - p_min)) ** exponent    for p_min < p < p_ref
delivered = nominal                                                  for p >= p_ref
delivered = 0                                                        for p <= p_min
```

- In WNTR the three knobs are `wn.options.hydraulic.demand_model = 'PDD'`, `minimum_pressure`, `required_pressure`, `pressure_exponent`. Set them in config, never inline in the model builder.
- `p_min`, `p_ref`, and `exponent` are **declared assumptions** and go into `assumptions.yaml`. A workable starting set is `minimum_pressure = 5 m`, `required_pressure = 20 m`, `exponent = 0.5`. Note the trade-off: WNTR's own default for `minimum_pressure` is 0, which means a district never becomes fully dry, and the project's question is precisely *who loses water*. A non-zero `p_min` is the defensible choice; test both in the sensitivity stage and report the difference.
- Nominal demand per district comes from population basis × per-capita use × hourly multiplier. Per-capita use and persons per unit are **declared assumptions** and must be marked as such; they are not published figures for this city.

**Libraries:** `numpy==<pin>`, `pandas==<pin>`.

**One owner for delivered demand.** Inside a run, WNTR computes delivered demand with `demand_model = 'PDD'`. `pdd.py` exists for the unit tests and the curve figure only; it is never applied a second time to WNTR's output, or the shortfall is counted twice and the result looks twice as bad as the model says. `demand_profile.csv` is produced once, in stage 0.

**Commands:**

```bash
python -m naw.demand.check_pdd --district D01 --pressures 0,5,10,20,30 --out outputs/figures/stage2_pdd_curve.png
```

**Acceptance criteria:**

1. `delivered` is monotone non-decreasing in pressure, is exactly 0 at `p <= p_min`, and is exactly `nominal` at `p >= p_ref`. Unit tests cover all three boundaries.
2. Total daily delivered volume at nominal pressure equals total daily nominal volume within 0.1%.
3. The PDD curve figure exists and is generated from code, not drawn by hand.
4. Changing `exponent` in config changes the curve and requires no code edit.

**Pitfalls:**

- Applying PDD to the *total* demand instead of per node. Pressure differs per node; a city-average pressure hides exactly the districts the project is about.
- Letting delivered demand exceed nominal. Negative pressure must produce zero, not a negative number that adds water to the system.
- Recomputing the profile inside the loop on every step. Load it once; the profile is data, not logic.
- Confusing the daily profile with the post-outage refill spike. The spike belongs to the agent layer (stage 5), not here.

---

## 9. Stage 3 — Failure and repair layer

**Goal:** breaks arrive, crews repair them, and the waiting line is explicit.

**Inputs:** `config/failures.yaml`, the pipe list from `network.json`.

**Outputs:**

- `src/naw/failures/arrivals.py` — break generation (Poisson process with rate per km-year, or per documented incident)
- `src/naw/failures/repair.py` — an M/M/c queue over crews, with repair time as an exponential (or lognormal) service time
- `outputs/runs/<run_id>/failures/events.csv` — `event_id, time_h, pipe_id, district_affected, crew_id, repair_start_h, repair_end_h, queue_wait_h`

**Method:**

- Arrival rate: derived from the documented break history over the observation window, expressed per km-year so it can be applied to the modelled network length. The derivation is code, and the window is documented in `config/failures.yaml`. Where the observation window is short, the rate is a **declared assumption** and is flagged as such.
- Repair: `c` crews, service rate `mu` (mean repair time). The queue reports utilisation `rho = lambda / (c * mu)`. If `rho >= 1`, the queue is unstable: the model must say so in the log rather than produce an ever-growing backlog.
- Service-time distribution: the project's own model specifies a **triangular(2, 5, 12) hours** repair time (minimum 2 h, mode 5 h, maximum 12 h). Use it as the default, because it is the distribution the project committed to. Keep the exponential service time only for the analytic M/M/c self-test in acceptance criterion 1, where the closed-form comparison requires it; report both and state which one produced which figure.
- Two crew policies are compared: baseline `c` and an expanded fleet. The expansion is a decision variable in stage 8, not a hard-coded constant.

**Libraries:** `simpy==4.1.2` for the queue; `numpy` for sampling.

**Commands:**

```bash
python -m naw.failures.simulate_queue --config config/failures.yaml --replications 100 --out outputs/runs/queue_check/
python -m naw.viz.plot_queue --run outputs/runs/queue_check/ --out outputs/figures/stage3_queue_wait.png
```

**Acceptance criteria:**

1. With **more than one crew** and a stable arrival rate, the simulated mean queue wait matches the analytic M/M/c value within the replication-based confidence interval. Use the project's own parameter set — arrival rate 3 per hour, service rate 1 per hour, 4 crews, utilisation 0.75 — because a single-crew test only exercises M/M/1 and never tests the shared-resource logic that matters when several crews draw from one queue.
2. No event is lost: every generated break has exactly one repair, and every repair has a crew.
3. The log reports `rho` and refuses to run silently when `rho >= 1`.
4. Repair times are sampled from the configured distribution, and the distribution is recorded in the run's config copy.
5. `pytest tests/test_stage3_failures.py` passes.

**Pitfalls:**

- Assuming a repair time from intuition and forgetting to declare it. Mean repair time is a parameter of the answer, not a detail.
- Using a Poisson arrival rate fitted to a window that contains one event. That is not a rate, it is a single observation; mark it declared and let the sensitivity stage say how much the answer moves.
- Modelling tankers as infinite. Tankers are a resource with a queue of their own; if they are unlimited, the model will always look better than reality.
- Ignoring that a break takes a pipe out of service *before* the crew arrives. The pipe is down from the break until the repair ends, not from the repair start.

---

## 10. Stage 4 — The discrete-event engine

**Goal:** one loop that advances time, asks the hydraulic layer for a state, asks the failure layer for events, and records everything.

**Build order note:** write the queue and the agent behaviour first (stages 3 and 5), then write this engine once. An engine written before the agents exist gets rewritten when the refill spike and tanker travel times arrive.

**Inputs:** stages 1–3 outputs, `config/scenarios.yaml`.

**Outputs:**

- `src/naw/engine/sim.py` — the loop: `run(config, seed) -> RunResult`
- `outputs/runs/<run_id>/` — `meta.json` (config hash, seed, git commit), `timeseries.parquet` or `.csv` (per step: time, district, pressure, delivered, tank levels, open events), `events.csv`, `summary.json`
- `outputs/runs/<run_id>/config/` — exact config snapshot

**Method:**

- Discrete-event time advance with a fixed hydraulic resolution: the hydraulic state is re-solved every `dt_hydraulic` (start with 15 minutes, declared), while failure and repair events are processed at their exact times.
- At each event that changes the network (pipe closed, pipe reopened, tank level crossing a threshold), re-solve immediately rather than waiting for the next tick. This is what makes the model event-driven rather than merely time-stepped.
- Tank levels are integrated between hydraulic solves with a simple mass balance using the solved inflow and outflow.
- Two horizons, both configured: **short-horizon** incident runs (hours to days, one incident) and a **long-horizon** steady-state run (the project's design value is 10,000 simulated hours with the first 500 hours discarded as warm-up). The long-horizon run is what the queue statistics and Little's Law checks use; the short-horizon runs are what the incident figures use. Never mix the two in one table without labelling which is which.
- Warm-up: the summary reports whether the recorded series is stationary in its means, and the run fails the check rather than silently averaging a warming-up series.

**Libraries:** `simpy==4.1.2` for the event calendar, `wntr==1.5.0` for each solve, `pandas`, `numpy`, `pyarrow` if parquet is used.

**Commands:**

```bash
python -m naw.engine.sim --scenario normal_day --seed 1 --out outputs/runs/normal_day_s1/
python -m naw.engine.sim --scenario m500_break --seed 1 --out outputs/runs/m500_break_s1/
```

**Acceptance criteria:**

1. Determinism: the same config and seed produce byte-identical `timeseries` and `summary` on a second machine.
2. Conservation: over the run, water entering from the plant plus water released from tanks equals delivered demand plus tank storage change plus any modelled loss, within 1%.
3. Every step records whether the hydraulic solve converged; the summary reports the fraction of non-converged steps, and a run with more than a configured small fraction fails rather than continuing.
4. The event log is ordered by time and has no negative durations.
5. A run of the `normal_day` scenario completes without any failure events.
6. `pytest tests/test_stage4_engine.py` includes a two-event hand-checked scenario: one break, one crew, known times, expected district pressure sequence.

**Pitfalls:**

- Re-solving hydraulics on every event including trivial ones. It is correct but slow; profile it before the sensitivity stage, which multiplies runs by hundreds.
- Letting the tank drain below its minimum level without a rule. Decide the rule (pump cut-off, or pressure collapse) once, implement it as a policy object, and document it.
- Recording only the end state. The whole project is about *when* a district loses water; the time series is the primary output.
- Using wall-clock randomness (`random.random()` without a seeded generator). Every random draw comes from a seeded `numpy.random.Generator` passed down explicitly.
- Writing the config inside the code and copying it out afterwards. The run must read its config from disk and copy that file, unchanged.

---

## 11. Stage 5 — Agent layer

**Goal:** households that store water, run out, and refill — the behaviour that turns a pressure dip into a demand spike after the incident.

**Inputs:** `config/agents.yaml`, district populations, the engine's per-district pressure and delivered-flow series.

**Outputs:**

- `src/naw/agents/household.py` — an agent with: storage capacity, current storage, consumption rate, refill rule, and a `step(pressure, delivered)` method
- `src/naw/agents/crew.py` and `src/naw/agents/tanker.py` — resource agents that occupy a location, travel using `data/processed/distance_matrix.csv` (distance / configured speed), and follow the dispatch rule (critical facilities first, then nearest, then first-come). Without these two, the distance matrix from stage 0b is dead weight and stage 8 has nothing to dispatch
- `src/naw/agents/population.py` — aggregation: agents per district, sampled from the configured distributions
- `outputs/runs/<run_id>/agents/district_storage.csv` — `time_h, district_id, mean_storage_fraction, households_empty, refill_demand_m3s`

**Method:**

- One agent represents a household (or a block of households, with a weight). Agents consume from their own storage when the network delivers less than they need.
- The **refill rule** is the important behaviour: after pressure returns, agents refill storage at a rate that depends on how empty they are and how long they were empty. This produces the post-outage spike that the hydraulic layer must then serve.
- The spike's magnitude is a **declared assumption** (the published record does not quantify it). Its parameters are sensitivity inputs.
- Coupling is two-way: the engine gives agents pressure and delivered flow; agents return a demand multiplier for the next hydraulic solve. Cap the coupling's feedback per step so the loop cannot oscillate.

**Libraries:** `numpy`, `pandas`, `simpy==4.1.2` (the resource agents live in the same event calendar as the repair queue); `mesa==3.5.4` only if a framework is genuinely wanted (see section 5).

**Why crews and tankers belong here:** stage 8 changes their numbers. If they are added there, the engine and the agent layer both get rewritten late. Build them with the households, and stage 8 only changes configuration.

**Commands:**

```bash
python -m naw.agents.calibrate_population --districts data/processed/districts.csv --config config/agents.yaml --out data/processed/agent_population.csv
python -m naw.engine.sim --scenario m500_break --seed 1 --with-agents --out outputs/runs/m500_break_agents_s1/
```

**Acceptance criteria:**

1. With agents disabled, the run reproduces stage 4 exactly. The agent layer is additive, not a rewrite.
2. With agents enabled, total demand never exceeds the configured physical maximum; the spike is bounded and the bound is documented.
3. Agents with full storage and normal pressure consume exactly the nominal demand (no drift).
4. Mass balance still holds across the coupled run (criterion 2 of stage 4, re-run with agents on).
5. The district storage figure shows a visible dip and recovery for at least one incident scenario, and the figure is generated from the run's own data.

**Pitfalls:**

- Agents as decoration: an agent layer that does not change any flow is not a layer, it is a table. Verify that turning it on changes the demand series.
- Feedback oscillation: agents refill, pressure drops, agents stop, pressure rises, agents refill harder. Damp the response and test a long run for oscillation.
- Two sources of truth for demand: if the demand module and the agents both compute consumption, they will disagree. One owner per quantity.
- Calibrating agent parameters against the same incidents used for hydraulic calibration without saying so. Record which targets were used where.
---

## 11b. Stage 5b — Code verification (before any calibration)

**Goal:** prove the code is right before tuning it. Calibrating a broken model produces numbers that fit the incidents for the wrong reason.

**Inputs:** stages 1–5 as built.

**Outputs:** `tests/test_verification.py`, and `outputs/tables/verification.md` — one row per check, with the value computed by the code and the value computed independently.

**The four checks, each against an independent answer:**

1. **Tank drain.** Start one tank full, no inflow, known demand: the level must fall on the analytic line, to within the integration step's error. Report the maximum deviation.
2. **Queue.** With four crews and arrival rate 3 per hour against a service rate of 1 per hour, the simulated mean wait must match the closed-form M/M/c value inside the replication-based confidence interval, after the warm-up is discarded. Four crews, not one: a one-crew test is M/M/1 and proves nothing about shared dispatch.
3. **Little's Law.** `L = lambda * W` over the long-horizon run, for the repair queue: the two sides must agree within the tolerance implied by the replication count. This is the check that catches a lost or double-counted event.
4. **Single PDD node.** One node, one demand, a known pressure: `delivered` must equal the closed-form PDD value at three points (`p <= p_min`, in between, `p >= p_ref`).

**Acceptance criteria:**

1. All four checks pass, and each reports the computed vs independent value rather than just "ok".
2. A deliberately injected bug in each area (for example, forgetting the warm-up, or applying PDD to total demand) makes the corresponding check fail. A check that cannot fail is not a check.
3. `verification.md` is committed and referenced from the report.

**Pitfalls:**

- Running the checks after calibration and calling that verification.
- Comparing the simulation against itself (for example, the same function on both sides).
- Skipping the warm-up in the Little's Law check, which biases the mean wait downward.


---

## 12. Stage 6 — Calibration

**Goal:** parameters that are not published are set so the model reproduces the documented incidents as closely as the record allows, and the fit is reported honestly.

**Inputs:** the three documented incidents, their documented facts only, and the parameter list from `assumptions.yaml`.

**Outputs:**

- `src/naw/calibration/search.py` — parameter search (grid or Latin hypercube, then a local refine)
- `outputs/runs/calibration/` — `trials.csv` (parameter set → objective), `best.json`, `fit_report.md`
- `outputs/figures/stage6_fit.png` — modelled vs documented timeline for each incident

**Method:**

- Objective: a distance between modelled and documented incident signatures. The signature is defined only from documented facts — for example, whether a district lost water at all, the order in which districts lost water, and any documented duration. Where the record gives no duration, the objective uses only the qualitative facts and says so.
- Parameters searched: per-capita use, PDD exponent, mean repair time, break rate, refill spike magnitude. All are declared; calibration narrows them, it does not make them published.
- Report a fit table: parameter, range searched, best value, and how flat the objective is around the best. A flat objective means the data does not identify the parameter — that is a finding, not a failure.

**Libraries:** `numpy`, `pandas`, `scipy==<pin>` (optimize), `matplotlib`.

**Commands:**

```bash
python -m naw.calibration.search --config config/calibration.yaml --trials 500 --out outputs/runs/calibration/
python -m naw.calibration.report --run outputs/runs/calibration/ --out outputs/runs/calibration/fit_report.md
```

**Acceptance criteria:**

1. The calibration uses only documented facts as targets; every target has a source line in `docs/assumptions_log.md`.
2. `best.json` is reproducible: re-running the search with the same seed and trial count gives the same best parameters.
3. The fit report states, for each parameter, whether the objective identifies it (a clear minimum) or not (flat), with the evidence.
4. No calibration target is a number that the model itself produced earlier.
5. The fit figure is generated from the run's data, and each incident's modelled and documented facts appear side by side.

**Pitfalls:**

- Calibrating to a number nobody published, because it "looks right". That is how a model becomes a story.
- Reporting a single best parameter set as truth while the objective is flat. Report the range that fits acceptably.
- Using the same three incidents for calibration and for validation. If all documented incidents are used to fit, say plainly that the model has no held-out validation and that the comparison in stage 9 is internal.
- Overfitting with many parameters and three events. Fewer parameters, honestly reported, is stronger.

---

## 13. Stage 7 — Sensitivity

**Goal:** say how much of every conclusion depends on parameters nobody published.

**Inputs:** the calibrated model, the declared-parameter list, `config/sensitivity.yaml`.

**Outputs:**

- `src/naw/sensitivity/sample.py` — parameter sampling (Morris screening first, then Sobol if budget allows)
- `src/naw/sensitivity/analyze.py` — indices and ranking
- `outputs/tables/sensitivity_indices.csv` — parameter, first-order index, total-order index, rank
- `outputs/figures/stage7_tornado.png` — one-way ±20% effects on the headline metrics, ordered by magnitude

**Libraries:** `salib==1.6.0`, `numpy`, `pandas`, `matplotlib`.

**Commands:**

```bash
python -m naw.sensitivity.sample  --config config/sensitivity.yaml --method morris --trajectories 40 --out outputs/runs/sensitivity_morris/
python -m naw.sensitivity.analyze --run outputs/runs/sensitivity_morris/ --out outputs/tables/sensitivity_indices.csv
python -m naw.sensitivity.tornado --run outputs/runs/calibration/ --params config/sensitivity.yaml --out outputs/figures/stage7_tornado.png
```

**Method:**

- Parameters: per-capita use, PDD exponent and `minimum_pressure`, mean repair time, break rate, refill spike magnitude, crew count, tank capacity. The last two are decisions rather than unknowns; include them anyway, because the answer to "does adding a crew help?" is itself uncertain.
- Screening first: Morris gives a ranking cheaply. Only promote the top parameters to Sobol, which costs hundreds of runs.
- Report the ranking as a result in its own right: if one parameter dominates, the report should say that the model's answer is mostly a statement about that parameter, and that measuring it is the highest-value field work.

**Acceptance criteria:**

1. Every parameter in the analysis has an entry in `assumptions.yaml` with a status.
2. Sample sizes are recorded, and the analysis reports whether the indices have converged (compare two halves of the sample).
3. The tornado figure is generated from the run's data and labelled with the metric it perturbs.
4. The report states the ranking in words, not only as a table.

**Pitfalls:**

- One-at-a-time sensitivity dressed up as a global analysis. OAT cannot see interactions; if you use it, say so.
- Sampling from ranges that include physically impossible values (negative repair times, pressures above the tank head).
- Comparing indices computed on different sample sizes without saying so.
- Running Sobol on 12 parameters and a 10-minute simulation: the budget explodes. Screen first.

---

## 14. Stage 8 — Budget-constrained optimization

**Goal:** for a stated budget, which combination of options reduces the interruption the most, and what does the trade-off curve look like.

**Inputs:** the calibrated model, `config/optimization_bounds.yaml` (options, unit costs, budget), the sensitivity ranking.

**Outputs:**

- `src/naw/optimize/search.py` — the search over option combinations
- `outputs/tables/pareto.csv` — cost, expected interruption metric, option set, per-replication spread
- `outputs/figures/stage8_pareto.png` — cost on one axis, interruption on the other, chosen set marked
- `outputs/runs/optimize/best_config.yaml` — the winning option set, ready to re-run

**Options to search (all from the project's own decision space):**

1. Number of repair crews (baseline vs +1, +2).
2. Number of water tankers.
3. Added storage capacity at the districts with the worst service.
4. Pre-positioning a crew or a tanker near the northern trunk section.

Unit costs are **declared assumptions** and are the weakest input in this stage. That is why the output is a curve with a spread, not a single "optimal" number.
- Search budget: screen candidates with a small number of replications (10), then confirm only the top three feasible combinations with the full 30 replications. Running 30 replications inside every trial is the main reason this stage overruns.

**Libraries:** `optuna` (or a plain grid if the space is small — a grid is easier to defend), `numpy`, `pandas`, `matplotlib`.

**Commands:**

```bash
python -m naw.optimize.search --config config/optimization_bounds.yaml --budget <value> --replications 30 --out outputs/runs/optimize/
python -m naw.viz.plot_pareto --run outputs/runs/optimize/ --out outputs/figures/stage8_pareto.png
```

**Acceptance criteria:**

1. Every point on the curve is a full simulation result with replications, not an analytical estimate.
2. The chosen set is feasible under the stated budget, and the budget arithmetic is printed in the run log.
3. The curve is monotone in the expected direction: more budget never yields a worse expected metric, apart from replication noise, which is shown.
4. The best configuration can be re-run from `best_config.yaml` and reproduces its own result.

**Pitfalls:**

- Optimizing a metric that the sensitivity analysis showed to be dominated by an unknown parameter. Say so, and optimize the metric that is stable.
- Costs invented without a source and presented as if they were budget lines. Mark them declared, and show the curve's sensitivity to them.
- Reporting the single best point. The interesting output is the shape of the trade-off.
- Optimizing with one replication per candidate. Noise then drives the search.
---

## 14b. Stage 8b — Scenario sweep and ablation

**Goal:** produce the run set that every later table and figure draws from, including the ablation that isolates what the added layers actually do.

**Inputs:** the calibrated model, `config/scenarios.yaml`, one fixed seed list.

**Outputs:**

- `outputs/runs/scenarios/<scenario>/<variant>/<rep>/` — one folder per replication
- `outputs/tables/scenario_replications.csv` — one row per (scenario, variant, replication) with the four fixed measures
- `outputs/tables/ablation.csv` — hydraulic-only vs hybrid, per scenario

**Method:**

- Four scenarios × two variants × 30 replications, all on the same seed list (common random numbers).
- The ablation is the scientific core: the hydraulic-only variant is the same network, the same demand model and the same incidents, with the queueing and agent layers switched off. Any difference between the two variants is attributable to those layers, not to a different network.
- The sweep is produced once, in stage 8b, and stored. Every later stage reads it; nothing re-runs scenarios inside the statistics stage. Re-running scenarios inside the statistics stage is how two tables end up disagreeing.

**Commands:**

```bash
python -m naw.stats.run_scenarios --scenarios config/scenarios.yaml --replications 30 \
    --variants hydraulic_only,hybrid --seeds config/seeds.json --out outputs/runs/scenarios/
python -m naw.stats.ablation --run outputs/runs/scenarios/ --out outputs/tables/ablation.csv
```

**Acceptance criteria:**

1. 240 completed run folders (4 scenarios × 2 variants × 30), none missing, none duplicated.
2. Every folder contains its config copy and seed.
3. The ablation table states, per scenario, the difference in each measure with its interval.
4. Re-running one folder from its own config reproduces its row exactly.

**Pitfalls:**

- Running the sweep with different seed lists per scenario.
- Changing the model between the sweep and the statistics stage.
- Reporting the hybrid results without the hydraulic-only column, which removes the only evidence that the added layers matter.


---

## 15. Stage 9 — Statistical comparison

**Goal:** a defensible statement about whether the hybrid model differs from the hydraulic-only baseline, with intervals, not adjectives.

**Inputs:** runs of both model variants under identical scenarios and seeds.

**Outputs:**

- `src/naw/stats/compare.py` — paired comparison across replications
- `outputs/tables/comparison.csv` — metric, baseline mean, hybrid mean, difference, 95% CI, test statistic, p-value, effect size
- `outputs/figures/stage9_ci.png` — difference with confidence intervals per scenario

**Method:**

- 30 replications per scenario per variant (a starting number; justify it with a pilot estimate of variance, and record the calculation).
- Paired design with **common random numbers (CRN)**: the same seed set for both variants *and across scenarios*, so that random variation cancels and the paired test is valid. The code enforces one seed list for the whole study, not a fresh list per run.
- Performance measures, fixed for the whole project (one name each, no synonyms): `unmet_demand_ratio`, `low_pressure_hours`, `crew_wait_time`, `max_outage_duration`. Add a measure only by a recorded decision.
- Report a 95% confidence interval for the difference and an effect size. A p-value alone says nothing about whether the difference matters.
- Test: paired t-test on the differences (`scipy.stats.ttest_rel`) after checking the paired differences are not wildly non-normal; otherwise a bootstrap interval. State which check was run and its outcome.
- If a difference is not significant, the script writes `not_significant` explicitly. It never omits the row and never rounds a p-value up into a claim.

**Libraries:** `scipy==<pin>`, `statsmodels==<pin>`, `numpy`, `pandas`, `matplotlib`.

**Commands:**

```bash
python -m naw.stats.compare --run outputs/runs/scenarios/ --out outputs/tables/comparison.csv
```

**Acceptance criteria:**

1. Both variants consume the same scenario definitions and seed set; the code enforces it rather than relying on discipline.
2. Every reported difference comes with an interval and a stated test.
3. The number of replications is justified in the run log, not chosen by feel.
4. Results are reported per scenario, never pooled across scenarios without saying so.

**Pitfalls:**

- Comparing variants run with different seeds or different warm-up periods.
- Reporting "significant" as "important". Report the size of the difference in the metric's own units.
- Multiple comparisons across many metrics without correction; if you test ten metrics, say so.
- Using a test whose assumptions were never checked because the sample is small.
---

## 15b. Validation limits, and how to report them honestly

The published record supports three incidents. All three are used for calibration, which means there is **no held-out set** for out-of-sample predictive validation. This is a data limitation, not a modelling failure, and the report says so plainly rather than implying a validation that did not happen.

What to do, in order:

1. **State the limitation in one sentence**, in the limitations section and in the honesty table: three documented incidents were all used in a joint calibration, so no independent hold-out exists for predictive validation.
2. **Run a leave-one-out check anyway.** Calibrate on two incidents, then test on the third without refitting, and record the gap. The 13 December break is the natural hold-out candidate because its repair duration is the best documented of the three (about 5 hours). Report the gap as a number, then do the final calibration on all three and say that the final parameters come from the joint fit.
3. **Separate the kinds of checking that were done**, because they are not the same thing:
   - *Code verification* — the four checks in stage 5b.
   - *Structural / qualitative validation* — the model reproduces the documented ordering of failures (the northern districts on the 500 mm main lose water completely during an M500 break; a plant outage hits every zone at once).
   - *Uncertainty bounds* — the sensitivity results say how far the answer moves when a declared parameter moves.
4. **Scope the claim.** The model is a **comparative decision-support tool**, not a predictive oracle. Relative comparisons between interventions under identical conditions remain meaningful even where absolute outage hours carry an unknown error. Write that sentence; it is true, and it is the strongest honest claim available.

Do not: invent a validation set, present the calibration fit as validation, or describe the model as "validated" without naming which of the three checks above is meant.


---

## 16. Outputs

The project's final outputs, each generated by one function in `src/naw/viz/`, never drawn by hand:

| Output | Content | Source run |
|---|---|---|
| Network figure | nodes, trunk mains, tanks, plant, the two documented break locations | stage 1 |
| PDD curve | delivered vs pressure at the configured `p_min`, `p_ref`, exponent | stage 2 |
| Queue figure | waiting time vs arrival rate, with the analytic M/M/c curve | stage 3 |
| Incident timeline | per-district pressure and delivered flow through one incident | stage 4/5 |
| District storage | mean storage fraction and empty households over time | stage 5 |
| Calibration fit | modelled vs documented facts for each incident | stage 6 |
| Tornado chart | sensitivity ranking | stage 7 |
| Budget curve | cost vs interruption, chosen set marked | stage 8 |
| Comparison figure | differences with confidence intervals | stage 9 |

Table outputs: `sensitivity_indices.csv`, `pareto.csv`, `comparison.csv`, plus one summary table per scenario with the replication spread.

Rule: a figure in the report must be traceable to a run folder, and that folder must contain the config that produced it.

---

## 17. Scenarios

Four scenarios, defined once in `config/scenarios.yaml` and used identically by every stage:

| Scenario | Definition | Purpose |
|---|---|---|
| `normal_day` | No failures; diurnal demand profile | Baseline; proves the model is stable without incidents |
| `m500_break` | Break on the 500 mm main, repaired under the configured crew policy | The main incident case |
| `plant_outage` | Plant offline for the declared outage duration, tanks only | The second incident class |
| `mitigation` | `m500_break` plus the selected mitigation package from stage 8 | The decision case |

Scenario parameters and where each comes from:

- `m500_break`: repair time sampled from triangular(2, 5, 12) h — the distribution the project committed to. Break location: the documented 500 mm main.
- `plant_outage`: outage duration sampled from uniform(4, 16) h. This range is a **declared assumption**; the published record confirms the outage happened but not its length.
- `mitigation`: the option set selected in stage 8, applied to `m500_break` unchanged in every other respect, so the comparison is like-for-like.

Documented qualitative targets that calibration must reproduce, in words before numbers:

- During an M500 break, refill to the ring-road tank stops, so the northern DMAs it serves (DMA-05, DMA-06 and DMA-11) draw down the 3,000 m³ in storage and then lose supply, while the DMAs on T1 and on the Al-Rehab main see a pressure drop rather than a full loss. The stored water is what makes the northern loss a matter of hours rather than the instant of the break, and the model must show that, not assume it away.
- During a plant outage, every zone loses supply at the same time, and what differs between districts is how long their stored water lasts.

These two statements are the only service facts the published record supports. Everything else about timing and volume is model output, and must be reported as such.

Rules:

- A scenario changes inputs only. It never changes code paths.
- Each scenario declares: start conditions (tank levels), event list, duration, warm-up, and replications.
- The 15 September and 13 December breaks are the two documented break cases; the 24 November outage is the documented outage case. Their durations are partly unpublished, so the scenarios carry declared durations and the sensitivity stage quantifies the effect.

---

## 17b. Standby generation — the outage layer

The three failure modes above need something the network did not have. The one recorded plant outage was a grid power cut: the works were fine and the pumps were dead. This section records the standby generation that is now in the base design.

| Site | Backs up | Load (kW) | Duty kVA | Configuration | Fuel | Indicative cost (EGP million) |
|---|---|---|---|---|---|---|
| Plant | P-01, 4 × 135 L/s (3 duty + 1 standby) | 331 | 414 | 2 × 625 kVA (1 duty + 1 standby), ATS and VFD/soft starter, 15–20% allowance for auxiliary loads | 24 h, 3,000 L | 17.5–25.0 |
| Ring-road tank | P-02, 3 × 85 L/s | 83 | 104 | 2 × 150 kVA, ATS and VFD | 24 h, 1,000 L | 4.2–6.0 |
| Al-Rehab tank | P-03, 3 × 135 L/s | 162 | 202 | 2 × 250 kVA, ATS and VFD | 24 h, 1,500 L | 7.0–10.0 |
| DMA-11 booster | P-04, 2 × 65 L/s | 10 | 13 | 2 × 50 kVA, ATS | 24 h, 300 L | 0.7–1.4 |

29.4–42.4 million EGP in total, which is roughly 14,000–20,000 EGP per kVA of duty rating.

**Why generation sits in the base design and not in Phase 2.** The outage on record was a power cut, not a mechanical failure: the treatment works were intact and the pumps had no power. Storage that cannot be pumped is not storage — without standby power the 6,000 m³ at the plant sits behind dead pumps and the 7.53 hours it represents never starts. Phase 2 as written buys 2,000 m³ more of the same trapped water; generation is what makes the water in either tank reach the network.

**Mechanical redundancy is not electrical redundancy.** P-04 is 2 × 65 L/s mechanically, one duty and one standby, but a single 50 kVA genset would make it N+0 electrically while it is feeding DMA-11 — and DMA-11 has no gravity backup, because it sits above the zone 1 tank. That is the rule the table follows: the electrical N+1 has to match the mechanical N+1, or the standby pump has no power to run on.

**Outage-Resilience Matrix.** Two layers, three failure modes:

| Failure mode | Layer 1: standby generation | Layer 2: ground storage at the plant | What actually binds |
|---|---|---|---|
| Power only | all four sites covered, pumps running | the storage stays full and usable | the fuel: 24 h |
| Source only (no raw water, or the plant out of service) | generators have nothing to pump | 6,000 m³ = 7.53 h at average demand, 5.79 h at the maximum day | the storage: 7.5 h |
| Both at once | the weaker of the two | the same 7.5 h against 24 h of fuel | the storage: 7.5 h |

The matrix is the answer to "how long can the city last": 24 hours if the grid fails and the source holds, about 7.5 hours if the source fails and the grid holds, and 7.5 hours when both fail. No layer covers the other's gap, which is why both are in the design.

**Phase 2, unchanged.** The extra 2,000 m³ of ground storage at the plant. It would take the source-only and both-modes coverage from 7.53 h to about 10 h at average demand, and it is the only item in Phase 2 that moves the binding number.

---

## 18. Integration tests and definition of done

A stage is done when its own acceptance criteria pass **and** the integration test for the whole chain passes:

```bash
pytest -q            # unit tests
python -m naw.engine.sim --scenario normal_day --seed 1 --out /tmp/smoke/
python -m naw.stats.run_scenarios --scenarios config/scenarios.yaml --replications 2 --variants hydraulic_only,hybrid --out /tmp/smoke_scen/   # smoke only; the real sweep is stage 8b
```

Definition of done for the whole model:

1. A fresh clone plus `pip install -r requirements.lock.txt` reproduces one scenario end to end with one command.
2. Every parameter in the model is traceable to `assumptions.yaml` with a status.
3. Every figure in the report is regenerated by code from a run folder.
4. `docs/open_items.md` lists every declared assumption that still needs a real value, with what would resolve it.
5. Nothing in the repository claims a result that a run does not produce.

---

## 19. Pitfalls that cost the most time

1. **Units.** SI everywhere, unit in every field name. Most "impossible" results are a litres/cubic-metres mix-up.
2. **Demand-driven instead of pressure-driven.** A DDA model never loses service; it only produces negative pressures. Set PDD explicitly.
3. **Coordinates in degrees.** Areas and lengths in EPSG:4326 are meaningless. Project to EPSG:32636 first.
4. **The 92 OSM polygons are not the 50 districts.** OSM has duplicated names and no water network. Geometry from OSM, register from the project.
5. **Live network calls inside a run.** Cache the street graph and the DEM; a run must not depend on the internet.
6. **Unseeded randomness.** One generator, passed explicitly, seeded from config.
7. **Defaults that hide assumptions.** No `cfg.get(key, default)` for a physical parameter.
8. **Re-solving hydraulics on every event.** Correct but slow; profile before the sensitivity stage.
9. **Feedback loops without damping.** Agents and hydraulics can oscillate; cap and test.
10. **Calibrating to a number nobody published.** It produces a model that agrees with its author, not with the city.
11. **Reporting one best parameter set when the objective is flat.** Report the range.
12. **Comparing variants with different seeds.** Pair the seeds or the comparison means nothing.
13. **Figures drawn by hand.** Every figure comes from a run folder or it does not go in the report.
14. **Pinning versions from memory.** Check `pip show` and `pip check`; a stale numpy pin silently breaks the hydraulics engine.

---

## 20. Timeline

Fourteen days, in stages, with the parallel tracks marked. This is a build order, not a staffing plan.

| Day | Track A | Track B |
|---|---|---|
| 1 | Stage 0: nodes, districts, network, DEM, validation | Environment lock, `requirements.lock.txt`, config skeletons |
| 2 | Stage 0b: street graph and distance matrix | Stage 3: arrival process and repair queue, M/M/c self-test with four crews |
| 3–4 | Stage 1: hydraulic skeleton, nominal solve, network figure | Stage 2: PDD module, profile wiring, boundary unit tests |
| 5–6 | Stage 5: household agents, then crew and tanker agents on the distance matrix | Stage 3: dispatch priority rules, tanker queue, event-log schema |
| 7 | Stage 4: the event engine, written once, coupling hydraulics, queue and agents | Two-event hand-checked integration scenario |
| 8 | Stage 5b: the four verification checks, `verification.md` | Reproducibility check from a clean clone |
| 9–10 | Stage 6: joint calibration plus the leave-one-out check | Fit report, parameter ranges, open items updated |
| 11 | Stage 7: Morris screening, then Sobol on the top parameters | Tornado figure from the calibrated baseline |
| 12 | Stage 8b: the full scenario sweep and ablation, 240 runs | Stage 8: option space, cost table, screening at 10 replications |
| 13 | Stage 8: confirm the top three options at 30 replications | Stage 9: paired comparison, confidence intervals, ablation table |
| 14 | Buffer: only fixes the review found | — |

Rules for the timeline:

- A stage that slips moves the stages after it, not the acceptance criteria.
- Day 14 is buffer. Do not schedule new work into it.
- If Stage 6 (calibration) is not converging by the end of day 10, reduce the parameter count rather than extending the timeline.

---

## 21. Terminology and notation

| Symbol | Meaning | Where it is set |
|---|---|---|
| `lambda` | break arrival rate | `config/failures.yaml` |
| `mu` | repair service rate (1 / mean repair time) | `config/failures.yaml` |
| `c` | number of crews | `config/failures.yaml` |
| `rho` | `lambda / (c * mu)`, queue utilisation | computed, logged |
| `p_min` | pressure below which delivered demand is zero | `config/demand.yaml` |
| `p_ref` | pressure above which demand is fully met | `config/demand.yaml` |
| `n` | PDD exponent | `config/demand.yaml` |
| `dt_hydraulic` | hydraulic solve interval | `config/scenarios.yaml` |
| `R` | replications per scenario | `config/scenarios.yaml` |

---

## 22. Open items (declared assumptions awaiting a real value)

Each item below is a value the model needs and the published record does not contain. They are entered as declared assumptions, flagged in `config/assumptions.yaml`, and listed in `docs/open_items.md`. What would resolve each one is stated so the team knows what to ask for.

| # | Item | Used in | What would resolve it |
|---|---|---|---|
| 1 | Street-level routes of the trunk mains | stages 1, 0b | The authority's GIS unit drawing (the design/as-built sheet) |
| 2 | What feeds the ring-road tank | stage 1 | Authority network diagram; design v18 assumes the plant, through M500 and P-02, which is an inference and not a published fact |
| 3 | Storage capacity of each district tank | stages 1, 5 | Authority asset register |
| 4 | Cost per crew-hour, tanker-hour, m³ of added storage | stage 8 | Utility or contractor cost data |
| 5 | Duration of the 24 November plant outage | stages 4, 6 | Utility outage log or announcement |
| 6 | Cause of the 13 December break | stage 6 (context only) | Utility incident report |
| 7 | Post-outage household refill behaviour | stage 5 | Metered district inflow data around an incident |
| 8 | Pipe roughness and minor losses | stage 1 | Asset register, or calibration against measured pressure |

Design v18 carries two open items of its own, and they are the only ones left on the design side:

1. **The 24-hour EPANET run with fire flow.** What the design has is a hand balance of hourly tank levels (lowest: ring-road 2,718 of 3,000 m³, Al-Rehab 2,614 of 3,000, zone 1 1,791 of 2,000, no deficit), not an EPANET run. Stage 1 and stage 4 produce the run.
2. **The internal network inside each DMA**, including the 36 metered sub-zones and the 1.0 bar internal allowance that every pressure figure rests on. This is stage 5 and stage 6 work.

The simulation layer in 7b is being built now and has not been run yet, so the validation table in 7b.5 stays a template with empty simulated cells until the first 30-replication runs exist.

Anything in this table that is later filled in must be moved from `assumptions.yaml` to `network.yaml`/`failures.yaml` with a source line, and the affected stages re-run.

---

## 23. Change control

- Any change to a parameter, a scenario, or a stage's code changes the model's outputs. Record it in `docs/decisions.md` with the date, what changed, why, and which runs were re-executed.
- Figures and tables in the report carry the run id they came from. A figure without a run id is deleted, not trusted.
- When a stage's acceptance criteria change, the change is a decision like any other, and it is recorded.
