# New Assiut Water Network — Web Digital Twin (BAS221)

Offline-first React + Three.js (R3F) digital twin for the New Assiut water supply network. Displays the design record (`../design/design_v27-final.json`) and SimPy Monte Carlo results (`../simulation/results/results.json`) in a single 3D/2D scene with a continuous projection-matrix morph.

## Run

```bash
cd web
npm install
npm run dev
```

## Typecheck & Production Build

```bash
npm run typecheck
npm run build
npm run preview
```

## Optional Event Replay

To enable the dispatch replay transport and 3D event markers:

```bash
pip install -r simulation/requirements.txt
python simulation/export_series.py --rep 0 --out simulation/results/timeseries.json
```

Without `simulation/results/timeseries.json`, the app builds, runs, and demos normally with the replay panel in its gated empty state.

## Keyboard Shortcuts

- `3`: Switch to 3D perspective view
- `2`: Switch to 2D orthographic plan view
- `Esc`: Close the Provenance drawer or Inspector drawer

## Geometry & Honesty Notes

- Pipes are node-to-node straight chords carrying design lengths (`length_m`); DMA areas are convex hulls (or 250 m circles where fewer than 3 distinct points exist) computed at build time in `scripts/derive.mjs`.
- Building footprints (Microsoft Global ML Building Footprints, ODbL) are extruded at a stated 6 m assumed height (no height tags exist in the source).
- Roads are OpenStreetMap contributors (ODbL) ways rendered as context only.
- No street-level hydraulic solver (EPANET/WNTR) runs behind this app; design-point pressures come directly from the design file.
