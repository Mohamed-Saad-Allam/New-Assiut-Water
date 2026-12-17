#!/usr/bin/env python3
"""Consistency, determinism, and physical bounds tests for simulation/model.py and export_series.py."""

import json
import os
import unittest

import model
import export_series
import run_custom


HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)


class TestSimulationModel(unittest.TestCase):
    def test_design_files_in_sync(self):
        repo_design = os.path.join(REPO_ROOT, "design", "design_v27-final.json")
        sim_design = os.path.join(HERE, "design_v27-final.json")
        with open(repo_design, "r", encoding="utf-8") as f1:
            d1 = json.load(f1)
        with open(sim_design, "r", encoding="utf-8") as f2:
            d2 = json.load(f2)
        self.assertEqual(d1, d2)

    def test_determinism_and_run_metadata(self):
        r1 = model.run_rep(1, hours=720, warmup=240)
        r2 = model.run_rep(1, hours=720, warmup=240)
        self.assertEqual(r1["shortage_hours"], r2["shortage_hours"])
        self.assertAlmostEqual(r1["shortage_m3"], r2["shortage_m3"], places=9)
        self.assertEqual(r1["dma_short_hours"], r2["dma_short_hours"])
        self.assertEqual(r1["run_metadata"]["design_version"], "v27")
        self.assertEqual(r1["run_metadata"]["seed"], 1)
        self.assertEqual(r1["run_metadata"]["hours"], 720)
        self.assertEqual(r1["run_metadata"]["warmup"], 240)

    def test_seed1_baseline_preserved(self):
        m = model.run_rep(1)
        self.assertEqual(m["hours_counted"], 8760)
        self.assertEqual(m["shortage_hours"], 34)
        self.assertAlmostEqual(m["shortage_m3"], 11323.4, places=1)
        self.assertEqual(m["breaks"], 4)

    def test_tank_bounds_and_demand_balance(self):
        m = model.run_rep(2, hours=2000, warmup=720)
        # Demand balance: supply_m3 + shortage_m3 == demand_m3 (within floating-point tolerance)
        self.assertAlmostEqual(m["supply_m3"] + m["shortage_m3"], m["demand_m3"], delta=1e-3)
        # Tank minimums never violate dead storage bounds and stay <= capacity
        for k, spec in model.TANKS.items():
            self.assertGreaterEqual(m["tank_min"][k], spec["dead"] - 1e-6)
            self.assertLessEqual(m["tank_min"][k], spec["cap"] + 1e-6)

    def test_water_mass_balance_no_failures(self):
        # With all failures disabled, storage_start + prod_m3 - supply_m3 == storage_end (PLANT+T-RN+T-RH+T-Z1+T-RE)
        m = model.run_rep(1, hours=720, warmup=240, disable=("breaks", "pumps", "plant"))
        net_storage_change = m["storage_end"] - m["storage_start"]
        net_flow = m["prod_m3"] - m["supply_m3"]
        self.assertAlmostEqual(net_storage_change, net_flow, delta=1e-3)

    def test_pipeline_isolation_cuts_dma_supply(self):
        r = model.Replication(seed=1, hours=48, warmup=0, disable=("breaks", "pumps", "plant"))
        r.pipe_ok["F-DMA-04"] = False
        m = r.run()
        self.assertEqual(m["dma_short_hours"]["DMA-04"], 48)
        self.assertGreater(m["dma_short_m3"]["DMA-04"], 0.0)

    def test_export_series_crew_assignment_exclusive(self):
        rep = export_series.InstrumentedReplication(seed=1, hours=2000, warmup=240)
        rep.run()
        crew_events = [
            e for e in rep.events if e["crew"] is not None and e["duration_h"] > e["queued_h"]
        ]
        for i, a in enumerate(crew_events):
            a_start = a["t"] + a["queued_h"]
            a_end = a["t"] + a["duration_h"]
            for b in crew_events[i + 1 :]:
                if a["crew"] != b["crew"]:
                    continue
                b_start = b["t"] + b["queued_h"]
                b_end = b["t"] + b["duration_h"]
                overlap = min(a_end, b_end) - max(a_start, b_start)
                self.assertLessEqual(
                    overlap,
                    0.02,
                    f"Crew {a['crew']} double-booked: {a} vs {b}",
                )

    def test_run_custom_simulation_params(self):
        res = run_custom.run_custom_simulation({
            "population": 135000,
            "break_scale": 2.0,
            "n_repair_crews": 3,
            "break_repair_mean_h": 6.0,
            "n_reps": 2,
            "seed": 1,
            "hours": 720,
            "warmup": 240,
        })
        self.assertEqual(res["status"], "completed")
        self.assertEqual(res["inputs"]["n_repair_crews"], 3)
        self.assertNotIn("emergency_tankers", res["inputs"])
        self.assertNotIn("tanker_relief_m3_mean", res)
        self.assertEqual(res["monte_carlo"]["n_reps"], 2)
        self.assertEqual(len(res["timeseries"]["hourly"]["t"]), 720)
        self.assertEqual(model.ASSUMPTIONS["n_repair_crews"], 2)


if __name__ == "__main__":
    unittest.main()
