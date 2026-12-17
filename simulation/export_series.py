#!/usr/bin/env python3
"""Export hourly series and event log from one SimPy replication of model.py.

Usage:
    python simulation/export_series.py --rep 0 --out simulation/results/timeseries.json
"""
import argparse
import datetime as dt
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import model  # noqa: E402


class InstrumentedReplication(model.Replication):
    """Subclasses model.Replication without modifying model.py to record hourly series and events."""

    def __init__(self, **kw):
        self.hourly_t = []
        self.hourly_demand_ls = []
        self.hourly_tanks = {k: [] for k in ("PLANT", "T-RN", "T-RH", "T-Z1")}
        self.hourly_short_dmas = []
        self.events = []
        self._prev_inlet = {}
        self._free_crews = list(range(1, model.ASSUMPTIONS["n_repair_crews"] + 1))
        super().__init__(**kw)
        self._prev_inlet = {k: False for k in self.qr}

    def _acquire_crew_id(self):
        return self._free_crews.pop(0) if self._free_crews else 1

    def _release_crew_id(self, crew_id):
        if crew_id not in self._free_crews:
            self._free_crews.append(crew_id)
            self._free_crews.sort()

    def _unit_failures(self, g, i):
        env = self.env
        while True:
            yield env.timeout(self.rng.expovariate(1.0 / model.ASSUMPTIONS["pump_mttf_h"]))
            if not self.units[g][i]:
                continue
            self.units[g][i] = False
            t0 = env.now
            with self.crews.request() as req:
                yield req
                queued_h = max(0.0, env.now - t0)
                crew_id = self._acquire_crew_id()
                try:
                    yield env.timeout(self.rng.expovariate(1.0 / model.ASSUMPTIONS["pump_mttr_h"]))
                finally:
                    self._release_crew_id(crew_id)
            self.units[g][i] = True
            dur = env.now - t0
            self.m["pump_out_hours"] += dur
            if t0 >= self.warmup:
                self.events.append(
                    dict(
                        t=round(t0 - self.warmup, 2),
                        kind="pump_fail",
                        asset=g,
                        dma=None,
                        crew=crew_id,
                        duration_h=round(dur, 2),
                        queued_h=round(queued_h, 2),
                    )
                )

    def plant_outages(self):
        env = self.env
        while True:
            yield env.timeout(self.rng.expovariate(1.0 / model.ASSUMPTIONS["plant_mtbf_h"]))
            self.plant_up = False
            t0 = env.now
            if self.plant_outage_hours:
                lo, hi = self.plant_outage_hours
                yield env.timeout(self.rng.uniform(lo, hi))
            else:
                yield env.timeout(self.rng.expovariate(1.0 / model.ASSUMPTIONS["plant_mttr_h"]))
            self.plant_up = True
            dur = env.now - t0
            self.m["plant_out_hours"] += dur
            if t0 >= self.warmup:
                self.events.append(
                    dict(
                        t=round(t0 - self.warmup, 2),
                        kind="plant_out",
                        asset="PLANT",
                        dma=None,
                        crew=None,
                        duration_h=round(dur, 2),
                        queued_h=0.0,
                    )
                )

    def pipe_breaks(self, seg):
        env = self.env
        lam = model.seg_break_rate(seg, self.break_scale)
        if lam <= 0:
            return
        while True:
            yield env.timeout(self.rng.expovariate(lam))
            if not self.pipe_ok[seg["id"]]:
                continue
            self.pipe_ok[seg["id"]] = False
            t0 = env.now
            self.m["breaks"] += 1
            with self.crews.request() as req:
                yield req
                queued_h = max(0.0, env.now - t0)
                crew_id = self._acquire_crew_id()
                try:
                    yield env.timeout(
                        self.rng.expovariate(1.0 / model.ASSUMPTIONS["break_repair_mean_h"])
                    )
                finally:
                    self._release_crew_id(crew_id)
            self.pipe_ok[seg["id"]] = True
            dur = env.now - t0
            self.m["break_hours"] += dur
            if t0 >= self.warmup:
                self.events.append(
                    dict(
                        t=round(t0 - self.warmup, 2),
                        kind="break",
                        asset=seg["id"],
                        dma=seg.get("dma"),
                        crew=crew_id,
                        duration_h=round(dur, 2),
                        queued_h=round(queued_h, 2),
                    )
                )

    def step(self, h):
        super().step(h)
        if h < self.warmup:
            for k in self.qr:
                self._prev_inlet[k] = self.state[k]["inlet_open"]
            return

        rel_h = h - self.warmup
        self.hourly_t.append(rel_h)
        tot_d = sum(v[h] for v in self.demand.values())
        self.hourly_demand_ls.append(round(tot_d, 2))
        for k in ("PLANT", "T-RN", "T-RH", "T-Z1"):
            self.hourly_tanks[k].append(round(self.tanks[k].level, 1))
        self.hourly_short_dmas.append(
            [dma_id for dma_id, is_short in self._prev_short.items() if is_short]
        )

        for k, q in self.qr.items():
            now_open = self.state[k]["inlet_open"]
            if now_open != self._prev_inlet.get(k, False):
                self.events.append(
                    dict(
                        t=float(rel_h),
                        kind="inlet_open" if now_open else "inlet_close",
                        asset=q["tank"],
                        dma=None,
                        crew=None,
                        duration_h=0.0,
                        queued_h=0.0,
                    )
                )
                self._prev_inlet[k] = now_open


def main():
    parser = argparse.ArgumentParser(description="Export one replication hourly series + events.")
    parser.add_argument("--rep", type=int, default=0, help="0-based replication index (seed = rep + 1)")
    parser.add_argument(
        "--out",
        default=os.path.join(HERE, "results", "timeseries.json"),
        help="Output JSON path",
    )
    parser.add_argument(
        "--stamp-results",
        action="store_true",
        help="Optionally stamp run-identity metadata into simulation/results/results.json",
    )
    args = parser.parse_args()

    seed = args.rep + 1
    rep = InstrumentedReplication(seed=seed)
    rep.run()
    rep.events.sort(key=lambda e: e["t"])

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    design_ver = str(model.P.get("version", "v27"))

    payload = {
        "meta": {
            "design_version": design_ver,
            "generated_at": now_iso,
            "seed": seed,
            "hours": rep.hours,
            "rep": args.rep,
        },
        "hourly": {
            "t": rep.hourly_t,
            "demand_ls": rep.hourly_demand_ls,
            "tanks": rep.hourly_tanks,
            "short_dmas": rep.hourly_short_dmas,
        },
        "events": rep.events,
    }

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    print(
        f"[export_series] Wrote {args.out} (rep={args.rep}, seed={seed}, hours={len(rep.hourly_t)}, events={len(rep.events)})"
    )

    if args.stamp_results:
        res_path = os.path.join(HERE, "results", "results.json")
        if os.path.exists(res_path):
            with open(res_path, "r", encoding="utf-8") as f:
                res_data = json.load(f)
            res_data["design_version"] = design_ver
            res_data["generated_at"] = now_iso
            res_data["simulation_seed_count"] = res_data.get("monte_carlo", {}).get("n_reps", 30)
            res_data["horizon_hours"] = rep.hours
            res_data["schema_version"] = "1.0"
            with open(res_path, "w", encoding="utf-8") as f:
                json.dump(res_data, f, indent=1)
            print(f"[export_series] Stamped run identity into {res_path}")


if __name__ == "__main__":
    main()
