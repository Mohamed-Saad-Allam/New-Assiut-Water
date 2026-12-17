#!/usr/bin/env python3
"""Run custom parameterized SimPy Monte Carlo + hourly export from JSON input.

Reads JSON parameters on stdin (or --input <file>) and emits JSON result on stdout.
Uses simulation/model.py and simulation/export_series.py without modifying baseline outputs.
"""
import argparse
import datetime as dt
import json
import os
import statistics as st
import sys
import time
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import export_series  # noqa: E402
import model  # noqa: E402


def _stat_summary(vals):
    return {
        "mean": float(st.mean(vals)),
        "sd": float(st.pstdev(vals)) if len(vals) > 1 else 0.0,
        "min": float(min(vals)),
        "max": float(max(vals)),
        "median": float(st.median(vals)),
    }


def _summarise_custom(reps):
    out = {}
    for k in ("shortage_hours", "hours_counted", "breaks", "shortage_m3", "plant_out_hours", "break_hours"):
        out[k] = _stat_summary([r[k] for r in reps])

    dma = {}
    for d in model.DMAS:
        sh = [r["dma_short_hours"][d] for r in reps]
        ph = [r["dma_pressure_hours"][d] for r in reps]
        sm3 = [r["dma_short_m3"][d] for r in reps]
        ev = [r["dma_short_events"][d] for r in reps]
        mp = [r["dma_min_pressure"][d] for r in reps]
        dma[d] = dict(
            short_hours_mean=float(st.mean(sh)),
            short_hours_sd=float(st.pstdev(sh)) if len(sh) > 1 else 0.0,
            short_hours_max=float(max(sh)),
            short_m3_mean=float(st.mean(sm3)),
            pressure_hours_mean=float(st.mean(ph)),
            pressure_hours_sd=float(st.pstdev(ph)) if len(ph) > 1 else 0.0,
            pressure_hours_max=float(max(ph)),
            events_mean=float(st.mean(ev)),
            min_pressure_mean=float(st.mean(mp)),
            min_pressure_worst=float(min(mp)),
        )
    out["dma"] = dma

    districts = {}
    for dist in model.DISTRICTS:
        sid = str(dist["id"])
        sh = [r["district_short_hours"][sid] for r in reps]
        ph = [r["district_pressure_hours"][sid] for r in reps]
        sm3 = [r["district_short_m3"][sid] for r in reps]
        mp = [r["district_min_pressure"][sid] for r in reps]
        districts[sid] = dict(
            id=int(dist["id"]),
            name=dist["name"],
            trunk=dist.get("trunk", "T1"),
            zone=int(dist["zone"]),
            dma=model.DIST_DMA.get(dist["id"], "DMA-03"),
            short_hours_mean=float(st.mean(sh)),
            short_m3_mean=float(st.mean(sm3)),
            pressure_hours_mean=float(st.mean(ph)),
            min_pressure_mean=float(st.mean(mp)),
        )
    out["districts"] = districts

    tanks = {}
    for k, spec in model.TANKS.items():
        mins = [r["tank_min"][k] for r in reps]
        bd = [r["tank_hours_below_dead"][k] for r in reps]
        tanks[k] = dict(
            cap=float(spec["cap"]),
            dead=float(spec["dead"]),
            min_mean=float(st.mean(mins)),
            min_worst=float(min(mins)),
            hours_at_dead_mean=float(st.mean(bd)),
            pct_empty_years=100.0 * sum(1 for x in bd if x > 0) / len(reps),
        )
    out["tanks"] = tanks

    hrs = sum(r["hours_counted"] for r in reps)
    av = {}
    for g in model.PUMP_GROUPS:
        av[g] = 1.0 - sum(r["group_unavail_hours"][g] for r in reps) / max(1, hrs)
    for seg in model.ALL_SEGS:
        av[seg["id"]] = 1.0 - sum(r["main_unavail_hours"][seg["id"]] for r in reps) / max(1, hrs)
    out["availability_sim"] = av
    out["hours_total"] = hrs
    out["n_reps"] = len(reps)
    out["hours_per_rep"] = reps[0]["hours_counted"]
    out["warmup_h"] = reps[0]["run_metadata"]["warmup"]
    return out


def run_custom_simulation(raw_params):
    t0 = time.time()
    base_pop = float(model.P["pop"])
    population = max(10000.0, min(500000.0, float(raw_params.get("population", base_pop))))
    pop_scale = population / base_pop
    break_scale = max(0.0, min(20.0, float(raw_params.get("break_scale", 1.0))))
    n_repair_crews = max(1, min(10, int(raw_params.get("n_repair_crews", 2))))
    break_repair_mean_h = max(0.5, min(48.0, float(raw_params.get("break_repair_mean_h", 6.0))))
    n_reps = max(1, min(30, int(raw_params.get("n_reps", 5))))
    seed_start = max(1, min(10000, int(raw_params.get("seed", 1))))
    hours = max(24, min(8760, int(raw_params.get("hours", 8760))))
    warmup = max(0, min(720, int(raw_params.get("warmup", 720))))
    lost_pump_group = raw_params.get("lost_pump_group") or None
    if lost_pump_group not in model.PUMP_GROUPS:
        lost_pump_group = None
    dma01_on_rh = bool(raw_params.get("dma01_on_rh", False))
    power_outage = bool(raw_params.get("power_outage", False))
    plant_outage_hours = (4.0, 16.0) if power_outage else None
    disable = [d for d in (raw_params.get("disable") or []) if d in ("plant", "breaks", "pumps")]

    saved_assumptions = dict(model.ASSUMPTIONS)
    try:
        model.ASSUMPTIONS["n_repair_crews"] = n_repair_crews
        model.ASSUMPTIONS["break_repair_mean_h"] = break_repair_mean_h

        kw = dict(
            hours=hours,
            warmup=warmup,
            break_scale=break_scale,
            pop_scale=pop_scale,
            lost_pump_group=lost_pump_group,
            dma01_on_rh=dma01_on_rh,
            disable=tuple(disable),
            plant_outage_hours=plant_outage_hours,
        )

        reps = [model.run_rep(seed_start + i, **kw) for i in range(n_reps)]
        mc = _summarise_custom(reps)

        # Also export hourly series & events from seed_start (Rep #1 of this run) for replay
        inst = export_series.InstrumentedReplication(seed=seed_start, **kw)
        inst.run()
        inst.events.sort(key=lambda e: e["t"])

        now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
        run_id = f"run-{uuid.uuid4().hex[:8]}"

        return {
            "run_id": run_id,
            "status": "completed",
            "generated_at": now_iso,
            "elapsed_s": round(time.time() - t0, 3),
            "model_version": model.MODEL_VERSION,
            "design_version": str(model.P.get("version", "v27")),
            "inputs": {
                "population": population,
                "pop_scale": round(pop_scale, 4),
                "break_scale": break_scale,
                "n_repair_crews": n_repair_crews,
                "break_repair_mean_h": break_repair_mean_h,
                "n_reps": n_reps,
                "seed": seed_start,
                "hours": hours,
                "warmup": warmup,
                "lost_pump_group": lost_pump_group,
                "dma01_on_rh": dma01_on_rh,
                "power_outage": power_outage,
                "disable": disable,
            },
            "monte_carlo": mc,
            "timeseries": {
                "meta": {
                    "design_version": str(model.P.get("version", "v27")),
                    "generated_at": now_iso,
                    "seed": seed_start,
                    "hours": hours,
                    "rep": 0,
                },
                "hourly": {
                    "t": inst.hourly_t,
                    "demand_ls": inst.hourly_demand_ls,
                    "tanks": inst.hourly_tanks,
                    "short_dmas": inst.hourly_short_dmas,
                },
                "events": inst.events,
            },
        }
    finally:
        model.ASSUMPTIONS.clear()
        model.ASSUMPTIONS.update(saved_assumptions)


def main():
    parser = argparse.ArgumentParser(description="Execute parameterized SimPy simulation run.")
    parser.add_argument("--input", help="Optional JSON input file; defaults to stdin")
    args = parser.parse_args()

    if args.input:
        with open(args.input, "r", encoding="utf-8") as f:
            raw = f.read()
    else:
        raw = sys.stdin.read()

    params = json.loads(raw) if raw.strip() else {}
    result = run_custom_simulation(params)
    sys.stdout.write(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    main()
