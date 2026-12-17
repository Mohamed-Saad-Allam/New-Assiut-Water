# New Assiut Water Network - project bundle (v27)

Everything needed to continue this project in an IDE. Unzip, then read this file.

## What is inside

| Path | What it is |
|---|---|
| `design/design_v27-final.json` | The design of record. Every number in the documents comes from this file. |
| `docs/New_Assiut_Water_Implementation_Plan.md` | The full implementation plan: design basis, feeder and pipe schedules, PRVs, pumps, storage, simulation layer, queueing, inventory, generation, staged build plan. |
| `maps/network_with_nile.png` | Overview drawing: Nile intake, raw main, trunks, all 11 DMAs. |
| `maps/network_city_detail.png` | City detail of the same network. |
| `simulation/` | The SimPy model, the Monte Carlo driver, the attribution run, the report generator, results and figures. See `simulation/README.md`. A copy of the design file sits inside it so the scripts run as unpacked. |
| `Antigravity_Master_Prompt.md` | The prompt to give the coding agent. Read it first, then hand the repository to the agent. |
| `New_Assiut_Web_Twin_Spec.md` | The full web specification the prompt implements: data contracts, scene, the 3D-to-2D morph, theme tokens, panels, acceptance criteria, data gaps. |
| `web/` | The web application. `web/public/geo/` is already populated with the base map and the city vectors; everything else is built from the prompt. |

## Building the web app

The folders exist and `web/public/geo/` is already filled, so nothing needs moving. In the repository root, give the coding agent one instruction:

```
Read Antigravity_Master_Prompt.md and New_Assiut_Web_Twin_Spec.md in the repo root. Build the app in web/ exactly as the prompt specifies, following the eight build steps in order. At the end, report which acceptance criteria pass and anything you could not verify. Do not modify design/, simulation/, maps/ or docs/.
```

Then `cd web && npm install && npm run dev`.

The app must build and run with none of the geo assets present (it falls back to a schematic ground and elevation columns), so a missing file never leaves a blank canvas.

## The base map and the city vectors

`web/public/geo/README.md` carries the detail. In short:

- **Imagery**: Esri World Imagery, sub-metre, a mosaic of two acquisitions split by a clean north-south seam at longitude 31.2885: west of it 2025-09-29 GeoEye-1 at 0.46 m, east of it 2024-01-13 WorldView-2 at 0.50 m. Dates were read from Esri's own metadata at 256 sample points. The sidecar carries both and the app shows the range.
- **Newest option**: Copernicus Sentinel-2C of 2026-12-13 at 10 m, an optional layer. It is about 2.5 years newer than the eastern Esri tiles but shows built-up extent only, not streets.
- **Buildings**: Microsoft Global ML Building Footprints, 9,174 polygons covering all 50 districts. OSM buildings are unusable here (861 in the whole box, 23 districts with none). None of the 9,174 carries a height tag, so every building is drawn at an assumed 6 m and the app says so.
- **Roads**: OpenStreetMap, 3,288 ways, 671 km.
- **Licences**: the Esri imagery is not open data and needs its attribution; it is fine for this university project, and for any public or commercial use the Sentinel-2 layer replaces it. Sentinel-2, the footprints and the roads are all open (Copernicus, ODbL).

Google Earth Engine is not used. It would need a Google Cloud project with billing, the Earth Engine API enabled and a one-time registration, and it hosts Sentinel-2 and Landsat, not sub-metre imagery, so it would not have produced a sharper picture.

## Running the simulation

```
cd simulation
pip install simpy matplotlib numpy
python model.py        # one simulated year, ~1 s
python run_all.py      # 30 replications + sensitivities, ~110 s
python attribution.py  # paired attribution, ~60 s
python make_report.py  # regenerates report.md from results/results.json
```

Seeds are fixed, so a rerun reproduces the same numbers.

## The design in one paragraph

85,344 people across 50 districts in three pressure zones (HGL 124 / 136 / 148 m), served by a 405 L/s plant fed from a Nile intake through a 2x800 mm raw main of 18-20 km. Eleven metered DMAs, each inside a single pressure zone, fed from the nearest tank or trunk through 11 feeders of DN200 to DN400. Five PRVs with setpoints tied to valve elevation, five pump groups with N+1, 15,750 m3 of storage, fire flow 15 L/s for two hours, and full N+1 standby generation at all four pumping sites.

## What is settled

- Zone cut on highest ground; pressures 2.70-3.81 bar at DMA inlets, 1.70-2.81 bar at the worst customer, fire case 1.53-2.36 bar.
- Feeder sizing for 1.5 m/s and 5 m head loss at C=130.
- 24-hour balance with no deficit; storage 0.82 day of average demand.
- Standby generation sized on duty load with N+1 (2x625 / 2x150 / 2x250 / 2x50 kVA, 24-hour fuel).

## What is NOT settled — read before building on it

1. **The growth claim is wrong.** "Capacity for 175,000 people" compares average demand with plant capacity. At 175,000 the peak hour is 1,062 L/s against a 405 L/s plant, and the simulation gives 4,058 shortage hours a year. The cliff starts between 110,000 and 135,000.
2. **"No deficit" was a one-day artefact.** Over 30 simulated years: 17.5 hours of shortage a year on average, 4,073 m3 unserved.
3. **The Rehab tank cannot hold its own reorder point** for a 6-hour trunk repair (needs 2,854 m3, usable 2,832), so its inlet cycles about 7 times a day. Valve duty was never specified.
4. **Two tanks do nothing in normal operation**: the zone 1 tank is bypassed by the T1 main, and the east rotary tank needs a booster that does not exist. Usable storage is 13,000 m3, not 15,750.
5. **The plant is the binding constraint**, not the mains: 405 L/s against a 517.7 L/s peak hour, so 112.7 L/s comes out of storage every peak hour.
6. **Pressure margins are thin**: four DMAs sit at 1.70-1.75 bar at the worst customer against a 1.5 bar floor.
7. Not done: a real EPANET run, the internal distribution network inside each DMA and its 36 metered sub-zones, and fire flow simulated as an event rather than held as dead storage.

## What the simulation says the standby generation is worth

Running the recorded power outage (4-16 h, mean 10) with no generation gives 26.0 shortage hours a year and 7,199 m3 unserved, against 17.5 hours and 4,073 m3 with it. The package is therefore worth about 8.5 hours and 3,100 m3 a year, which the independent attribution run confirms (switching plant outages off moves the total by -9.1 h/yr).

## Assumptions that are not measurements

Break rate, repair time, pump and plant MTBF/MTTR, per-capita demand, and the 10-hour outage duration are declared assumptions, labelled as such in the simulation report and the plan. The recorded outage itself is real; its duration was never measured.
