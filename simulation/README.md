# New Assiut water network - stochastic simulation (M&S layer)

A SimPy model of the v27 design of the New Assiut water network: one simulated
year at hourly steps, stochastic pipe breaks, pump failures and plant outages,
Monte Carlo over 30 years, an analytic validation table, sensitivity runs, five
figures and a written report.

Every network number (11 DMAs, 7 tanks, 5 pump groups, 5 PRVs, feeder diameters
and lengths, zone HGLs 124/136/148, storage 15,750 m3, fire flow 15 L/s) comes
from `design_v27-final.json`. Everything the design file does not fix (break
rates, repair times, tank depths, reorder points) is an assumption listed in
`ASSUMPTIONS` at the top of `model.py` and in section 9 of `report.md`.

## What you need

Python 3.8 or newer, and two packages:

    pip install simpy matplotlib numpy

- simpy 4.1 (the model)
- matplotlib 3.10 and numpy 2.2 (only for the figures)

Nothing else. No data downloads, no network access.

## Files

| file | what it is |
|---|---|
| `design_v27-final.json` | the design file the model reads (input) |
| `model.py` | the SimPy model; run it directly for one year and a printed summary |
| `run_all.py` | Monte Carlo (30 years), sensitivities, validation table, figures |
| `attribution.py` | paired failure-mode attribution (same 30 seeds, one failure type off) |
| `make_report.py` | writes `report.md` from `results/results.json` |
| `results/results.json` | every number quoted in the report |
| `results/_v22.json` | the previous design's results, kept only so report section 12 can print the v22-to-v27 comparison |
| `figures/*.png` | the five figures |
| `report.md` | the written report: method, assumptions, results, validation, sensitivity |

## How to rerun everything

    pip install simpy matplotlib numpy
    python3 model.py          # one year, ~1 s, prints a summary
    python3 run_all.py        # ~110 s, rewrites results/results.json and figures/
    python3 attribution.py    # ~60 s, adds the paired attribution to results/results.json
    python3 make_report.py    # ~1 s, rewrites report.md from results.json

`run_all.py` writes `results/results.json`; `attribution.py` then adds its block
to the same file, so run it before `make_report.py`. Order matters only for that.

## Runtime

About three minutes in total on one core:

- `model.py`: 1 s for one simulated year (9,480 hourly steps including warm-up)
- `run_all.py`: ~110 s (30 Monte Carlo years + 12 sensitivity scenarios x 10 years + figures)
- `attribution.py`: ~60 s (3 scenarios x 30 years)
- `make_report.py`: ~1 s

## Changing the model

- Pump groups, tanks, DMAs, feeders and the zone-1 reorder point are read from the
  design file, so a new design version only needs the JSON swapped in.
- Parameters that the design file does not fix live in `ASSUMPTIONS` in `model.py`.
  Swap in the water authority's real break rates and repair times and rerun; the
  structure of the results does not change, only the absolute numbers.
- Population, break rate and a lost pump unit are already wired as arguments:
  `model.run_rep(seed, pop_scale=..., break_scale=..., lost_pump_group="P-02")`.
- Random seeds are fixed, so a rerun reproduces the same numbers exactly.
