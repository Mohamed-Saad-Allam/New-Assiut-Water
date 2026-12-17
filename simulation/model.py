#!/usr/bin/env python3
"""
New Assiut water network - stochastic capacity simulation (SimPy).

Every network number (tank volumes, pump group capacities, feeder diameters and
lengths, zone HGLs, populations, peak factors, fire flow) is read from
design_v27-final.json.  Everything that is NOT in that file is listed in
ASSUMPTIONS below and labelled in the report.

Model shape
-----------
* SimPy discrete-event model, 1-hour integration steps, 720 h warm-up.
* Tanks are simpy.Container.  Pump groups and repair crews are simpy.Resource.
* Trunk inlets to the zone reservoirs obey a (Q,R) policy: the inlet opens when
  the tank level falls to the reorder level R and closes at the top level; the
  refill quantity is Q = capacity - R.
* Zone supply pumps (P-02, P-03) and the plant pumps (P-01) run while the
  suction reservoir holds water, with a dry-run cut-out at dead storage.
* Hydraulics are reduced to (a) trunk/feeder capacity at v = 1.5 m/s,
  (b) Hazen-Williams headloss on each feeder, scaled from the design headloss,
  (c) a pump-group curve H(Q) = H0 - a Q^2 calibrated on the design duty point.
  There is no EPANET pressure solve.
"""

import json
import math
import os
import random

import simpy

# design file: $DESIGN_PATH, else the copy that ships in this folder
_HERE = os.path.dirname(os.path.abspath(__file__))
DESIGN_PATH = os.environ.get("DESIGN_PATH") or os.path.join(_HERE, "design_v27-final.json")
if not os.path.exists(DESIGN_PATH):
    DESIGN_PATH = "/downloads/design_v27-final-4c44d3f6.json"
with open(DESIGN_PATH, "r", encoding="utf-8") as _design_file:
    D = json.load(_design_file)
DMAS = {x["id"]: x for x in D["dmas"]}
DISTRICTS = D["districts"]
DIST_DMA = {did: dma_id for dma_id, dma in DMAS.items() for did in dma["districts"]}
P = D["params"]
MODEL_VERSION = "simpy-v27.1"

M_PER_BAR = 10.197

# --------------------------------------------------------------------------
# ASSUMPTIONS - everything here is an assumption, not a published figure.
# --------------------------------------------------------------------------
ASSUMPTIONS = {
    "tank_depth_m": {"PLANT": 4.0, "T-RN": 4.0, "T-RH": 4.0, "T-Z1": 4.0,
                     "T-RE": 3.0, "T-E1": 4.0},
    # pipe break rates, breaks/km/yr: ductile iron 9.5/100 km/yr, PVC
    # 0.7/100 km/yr (used for PE100) - 1992-93 Canadian municipal survey
    # (NRC Canada, "Water mains break data on different pipe materials").
    "break_rate_ductile_per_km_yr": 0.095,
    "break_rate_pe_per_km_yr": 0.007,
    "break_repair_mean_h": 6.0,        # exponential
    "n_repair_crews": 2,
    "pump_mttf_h": 4000.0,             # per unit, calendar time
    "pump_mttr_h": 8.0,                # exponential
    "plant_mtbf_h": 1500.0,
    "plant_mttr_h": 5.0,          # equipment failures; power outages are covered by
                                  # the v27 standby generation package (24 h fuel)
    "plant_power_outage_h": None, # set to (4.0, 16.0) for the no-generation scenario
    "day_factor_sd": 0.12,             # normal, clipped
    "day_factor_clip": (0.80, 1.35),
    "hour_noise_sigma": 0.10,          # lognormal, mean 1
    "pump_shutoff_factor": 1.30,
    "dead_storage_frac": 0.02,         # + fire volume
    "tz1_outlet_ls": 68.0,             # = 2 x DMA-01 peak, assumed
    "plant_outlet_hgl": 131.4,         # T1 head at the plant, design file
}


def _capacity_ls(dn_mm, v=1.5):
    return math.pi / 4.0 * (dn_mm / 1000.0) ** 2 * v * 1000.0


def build_trunks():
    """Derive trunk and manifold segment capacities from design pipe_schedule."""
    sched = {row["id"]: row for row in D["pipe_schedule"]}
    m5_len = float(sched["M5-01"]["length_m"]) + float(sched["M5-02"]["length_m"])
    return [
        dict(id="MAN-01", dn=int(sched["MAN-01"]["dn_mm"]),
             length=float(sched["MAN-01"]["length_m"]), material="ductile", role="manifold"),
        dict(id="T1-A", dn=int(sched["T1-01"]["dn_mm"]),
             length=float(sched["T1-01"]["length_m"]), material="ductile", role="t1"),
        dict(id="T1-B", dn=int(sched["T1-02"]["dn_mm"]),
             length=float(sched["T1-02"]["length_m"]), material="ductile", role="t1"),
        dict(id="M500", dn=int(sched["M5-01"]["dn_mm"]),
             length=m5_len, material="ductile", role="m500"),
        dict(id="H900", dn=int(sched["H9-01"]["dn_mm"]),
             length=float(sched["H9-01"]["length_m"]), material="ductile", role="h900"),
    ]


def build_feeders():
    out = []
    for f in D["feeders"]:
        mat = "ductile" if f["d_mm"] >= 300 else "pe"
        out.append(dict(id="F-" + f["dma"], dn=f["d_mm"],
                        length=float(f["length_m"]), material=mat,
                        role="feeder", dma=f["dma"]))
    return out


TRUNKS = build_trunks()
FEEDERS = build_feeders()
ALL_SEGS = TRUNKS + FEEDERS


def seg_break_rate(seg, rate_scale=1.0):
    key = ("break_rate_ductile_per_km_yr" if seg["material"] == "ductile"
           else "break_rate_pe_per_km_yr")
    # per simulated hour (environment clock is in hours)
    return ASSUMPTIONS[key] * seg["length"] / 1000.0 * rate_scale / 8760.0


def design_reorder_m3():
    """The v27 design states the zone-1 reorder point in params.tank_z1_role:
    the text reads "the reorder point at 1,588 m3 (79.4%)".  Read it if present."""
    import re
    role = P.get("tank_z1_role")
    if not isinstance(role, dict):
        return None
    txt = role.get("operating_band", "")
    m = re.search(r"\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0637\u0644\u0628[^0-9]{0,40}([0-9][0-9,\.]*)", txt)
    if not m:
        return None
    try:
        return float(m.group(1).replace(",", ""))
    except ValueError:
        return None


def diurnal_profile():
    """Hourly factors, mean 1.0, peak = kph (1.8) from the design file."""
    shape = [0.45, 0.34, 0.29, 0.27, 0.31, 0.48, 0.82, 1.52, 1.75, 1.42,
             1.06, 0.92, 0.86, 0.82, 0.83, 0.88, 0.98, 1.18, 1.46, 1.60,
             1.31, 1.02, 0.72, 0.55]
    m = sum(shape) / 24.0
    prof = [x / m for x in shape]
    k = P["kph"] / max(prof)
    prof = [x * k for x in prof]
    m2 = sum(prof) / 24.0
    return [x / m2 for x in prof]


PROFILE = diurnal_profile()


def pump_curve(q_duty, head_design):
    h0 = head_design * ASSUMPTIONS["pump_shutoff_factor"]
    a = (h0 - head_design) / q_duty ** 2
    q_max = math.sqrt(h0 / a) * 0.999
    return h0, a, q_max


# read from the design file: every group is N+1 in its own note ("n working + 1 standby")
PUMP_GROUPS = {}
for _p in D["pumps"]:
    PUMP_GROUPS[_p["id"]] = dict(units=int(_p["units"]), duty=int(_p["units"]) - 1,
                                q=float(_p["q_ls"]), head=float(_p["head_m"]))
for g in PUMP_GROUPS.values():
    g["q_duty"] = g["q"] * g["duty"]
    g["h0"], g["a"], g["q_max"] = pump_curve(g["q_duty"], g["head"])

FIRE_M3 = P["criteria"]["fire_volume_m3"]

def _build_tanks():
    """Derive simulation storage reservoirs from design.tanks (T-G1 + T-G2 pooled as PLANT)."""
    by_id = {t["id"]: t for t in D["tanks"]}
    plant_cap = float(by_id["T-G1"]["m3"] + by_id["T-G2"]["m3"])
    tanks = {
        "PLANT": dict(cap=plant_cap, init=0.25 * plant_cap,
                      elev=float(by_id["T-G1"]["elev"]),
                      depth=ASSUMPTIONS["tank_depth_m"]["PLANT"]),
        "T-RN": dict(cap=float(by_id["T-RN"]["m3"]), init=0.25 * float(by_id["T-RN"]["m3"]),
                     elev=float(by_id["T-RN"]["elev"]),
                     depth=ASSUMPTIONS["tank_depth_m"]["T-RN"]),
        "T-RH": dict(cap=float(by_id["T-RH"]["m3"]), init=0.25 * float(by_id["T-RH"]["m3"]),
                     elev=float(by_id["T-RH"]["elev"]),
                     depth=ASSUMPTIONS["tank_depth_m"]["T-RH"]),
        "T-Z1": dict(cap=float(by_id["T-Z1"]["m3"]), init=0.25 * float(by_id["T-Z1"]["m3"]),
                     elev=float(by_id["T-Z1"]["elev"]),
                     depth=ASSUMPTIONS["tank_depth_m"]["T-Z1"],
                     tower=float(by_id["T-Z1"]["tower_h"])),
        "T-RE": dict(cap=float(by_id["T-RE"]["m3"]), init=0.80 * float(by_id["T-RE"]["m3"]),
                     elev=float(by_id["T-RE"]["elev"]),
                     depth=ASSUMPTIONS["tank_depth_m"]["T-RE"]),
    }
    for t in tanks.values():
        t["dead"] = FIRE_M3 + ASSUMPTIONS["dead_storage_frac"] * t["cap"]
    return tanks


TANKS = _build_tanks()

Z1_DMAS = ["DMA-01", "DMA-02", "DMA-03"]
RN_DMAS = ["DMA-05", "DMA-06", "DMA-11"]
RH_DMAS = ["DMA-04", "DMA-07", "DMA-08", "DMA-09", "DMA-10"]


class Replication(object):
    def __init__(self, seed=1, hours=8760, warmup=720, break_scale=1.0,
                 pop_scale=1.0, lost_pump_group=None, dma01_on_rh=False,
                 record_trace=False, trace_hours=200, disable=(),
                 plant_outage_hours=None):
        self.rng = random.Random(seed)
        self.seed = seed
        self.hours = hours
        self.warmup = warmup
        self.break_scale = break_scale
        self.pop_scale = pop_scale
        self.lost_pump_group = lost_pump_group
        self.dma01_on_rh = dma01_on_rh
        self.env = simpy.Environment()
        self.disable = set(disable)
        self.plant_outage_hours = plant_outage_hours
        self.record_trace = record_trace
        self.trace_hours = trace_hours
        self._build()

    def _build(self):
        env = self.env
        self.tanks = {k: simpy.Container(env, capacity=t["cap"], init=t["init"])
                      for k, t in TANKS.items()}
        self.crews = simpy.Resource(env, capacity=ASSUMPTIONS["n_repair_crews"])
        self.units = {}
        for g, spec in PUMP_GROUPS.items():
            n = spec["units"]
            if self.lost_pump_group == g:
                n -= 1
            self.units[g] = [True] * n
        self.pipe_ok = {s["id"]: True for s in ALL_SEGS}
        self.plant_up = True

        prof = PROFILE
        ndays = (self.hours + self.warmup) // 24 + 2
        lo, hi = ASSUMPTIONS["day_factor_clip"]
        sd = ASSUMPTIONS["day_factor_sd"]
        dayf = [min(hi, max(lo, self.rng.gauss(1.0, sd))) for _ in range(ndays)]
        sig = ASSUMPTIONS["hour_noise_sigma"]
        mu = -0.5 * sig * sig
        self.demand = {}
        for dma_id, dma in DMAS.items():
            base = dma["q_avg"] * self.pop_scale
            self.demand[dma_id] = [
                base * prof[h % 24] * dayf[h // 24] * math.exp(self.rng.gauss(mu, sig))
                for h in range(self.hours + self.warmup)]

        z = 1.645
        Q_MIN = 300.0   # minimum refill volume to avoid valve chatter (assumption)
        design_R = design_reorder_m3()
        self.qr = {}
        for key, dmas, tank, pump, src in (
                ("RN", RN_DMAS, "T-RN", "P-02", "M500"),
                ("RH", RH_DMAS, "T-RH", "P-03", "H900"),
                ("Z1", Z1_DMAS, "T-Z1", "P-05", "P-05")):
            # lead time = mean repair time of whatever replenishes the reservoir
            L = (ASSUMPTIONS["break_repair_mean_h"] if src != "P-05"
                 else ASSUMPTIONS["pump_mttr_h"])
            dbar = sum(DMAS[x]["q_avg"] for x in dmas) * self.pop_scale
            m3h = dbar * 3.6
            sd_d = ASSUMPTIONS["day_factor_sd"] * m3h
            Le = L + 1.0        # hourly review period adds one hour of cover
            R = TANKS[tank]["dead"] + m3h * Le + z * sd_d * math.sqrt(Le)
            cap = TANKS[tank]["cap"]
            R_op = max(min(R, cap - Q_MIN), TANKS[tank]["dead"] + 0.02 * cap)
            if key == "Z1" and design_R is not None:
                R_op = design_R      # the design states the zone-1 reorder level
            self.qr[key] = dict(dbar=dbar, L_h=L, L_eff_h=L + 1.0, R_reliability=R, R_op=R_op,
                                cap=cap, tank=tank, pump=pump, q_refill=cap - R_op,
                                source=src)

        self.m = dict(
            shortage_hours=0, shortage_m3=0.0,
            dma_short_hours={k: 0 for k in DMAS},
            dma_short_m3={k: 0.0 for k in DMAS},
            dma_pressure_hours={k: 0 for k in DMAS},
            dma_short_events={k: 0 for k in DMAS},
            dma_min_pressure={k: 99.0 for k in DMAS},
            district_short_hours={str(d["id"]): 0 for d in DISTRICTS},
            district_short_m3={str(d["id"]): 0.0 for d in DISTRICTS},
            district_pressure_hours={str(d["id"]): 0 for d in DISTRICTS},
            district_min_pressure={str(d["id"]): 99.0 for d in DISTRICTS},
            tank_min={k: TANKS[k]["cap"] for k in TANKS},
            tank_hours_below_dead={k: 0 for k in TANKS},
            dmas_in_shortage_hist=[0] * (len(DMAS) + 1),
            hours_counted=0, hours_total=0,
            breaks=0, break_hours=0.0, pump_out_hours=0.0, plant_out_hours=0.0,
            breaks_counted=0, break_hours_counted=0.0,
            pump_out_hours_counted=0.0, plant_out_hours_counted=0.0,
            zone_empty_hours={"Z1": 0, "RN": 0, "RH": 0},
            pump_start_events={"RN": 0, "RH": 0, "Z1": 0},
            pump_start_levels={"RN": [], "RH": [], "Z1": []},
            cycle_times={"RN": [], "RH": [], "Z1": []},
            drawdown_times={"RN": [], "RH": [], "Z1": []},
            group_unavail_hours={g: 0 for g in PUMP_GROUPS},
            main_unavail_hours={s["id"]: 0 for s in ALL_SEGS},
            supply_m3=0.0, demand_m3=0.0, prod_m3=0.0,
            cap_bound_hours={"RN": 0, "RH": 0, "Z1": 0},
            stockout_cycles={"RN": 0, "RH": 0, "Z1": 0},
            cycles={"RN": 0, "RH": 0, "Z1": 0},
            block_short=[0.0] * 40, block_level=[0.0] * 40,
            block_demand=[0.0] * 40, block_hours=[0] * 40,
            storage_start=None, storage_end=0.0,
        )
        self.state = {key: dict(inlet_open=False, last_start=None, last_close=None,
                                hit_dead=False) for key in self.qr}
        self.trace = []
        self._prev_short = {k: False for k in DMAS}

    # ---------------- failure processes ----------------
    def pump_failures(self, g):
        # one independent failure process per installed unit
        for i in range(len(self.units[g])):
            self.env.process(self._unit_failures(g, i))

    def _unit_failures(self, g, i):
        env = self.env
        while True:
            yield env.timeout(self.rng.expovariate(1.0 / ASSUMPTIONS["pump_mttf_h"]))
            if not self.units[g][i]:
                continue
            self.units[g][i] = False
            t0 = env.now
            with self.crews.request() as req:
                yield req
                yield env.timeout(self.rng.expovariate(1.0 / ASSUMPTIONS["pump_mttr_h"]))
            self.units[g][i] = True
            self.m["pump_out_hours"] += env.now - t0
            overlap = max(0.0, min(env.now, self.warmup + self.hours) - max(t0, self.warmup))
            if overlap > 0:
                self.m["pump_out_hours_counted"] += overlap

    def plant_outages(self):
        env = self.env
        while True:
            yield env.timeout(self.rng.expovariate(1.0 / ASSUMPTIONS["plant_mtbf_h"]))
            self.plant_up = False
            t0 = env.now
            if self.plant_outage_hours:
                lo, hi = self.plant_outage_hours
                yield env.timeout(self.rng.uniform(lo, hi))
            else:
                yield env.timeout(self.rng.expovariate(1.0 / ASSUMPTIONS["plant_mttr_h"]))
            self.plant_up = True
            self.m["plant_out_hours"] += env.now - t0
            overlap = max(0.0, min(env.now, self.warmup + self.hours) - max(t0, self.warmup))
            if overlap > 0:
                self.m["plant_out_hours_counted"] += overlap

    def pipe_breaks(self, seg):
        env = self.env
        lam = seg_break_rate(seg, self.break_scale)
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
                yield env.timeout(self.rng.expovariate(1.0 / ASSUMPTIONS["break_repair_mean_h"]))
            self.pipe_ok[seg["id"]] = True
            self.m["break_hours"] += env.now - t0
            if t0 >= self.warmup:
                self.m["breaks_counted"] += 1
            overlap = max(0.0, min(env.now, self.warmup + self.hours) - max(t0, self.warmup))
            if overlap > 0:
                self.m["break_hours_counted"] += overlap

    # ---------------- helpers ----------------
    def group_capacity(self, g):
        spec = PUMP_GROUPS[g]
        up = sum(1 for u in self.units[g] if u)
        return min(up, spec["duty"]) * spec["q"]

    def group_head(self, g, q):
        spec = PUMP_GROUPS[g]
        if q <= 0:
            return spec["head"]
        return max(0.0, spec["h0"] - spec["a"] * q * q)

    def trunk_caps(self):
        if not self.pipe_ok["MAN-01"]:
            return 0.0, 0.0, 0.0
        t1 = _capacity_ls(600) * sum(1 for s in ("T1-A", "T1-B") if self.pipe_ok[s])
        m5 = _capacity_ls(500) if self.pipe_ok["M500"] else 0.0
        h9 = _capacity_ls(900) if self.pipe_ok["H900"] else 0.0
        return t1, m5, h9

    def _adjust(self, tank, delta):
        c = self.tanks[tank]
        if delta > 1e-9:
            amt = min(delta, c.capacity - c.level)
            if amt > 1e-9:
                c.put(amt)
        elif delta < -1e-9:
            amt = min(-delta, max(0.0, c.level - TANKS[tank]["dead"]))
            if amt > 1e-9:
                c.get(amt)

    # ---------------- one hour ----------------
    def step(self, h):
        env = self.env
        t = env.now
        counted = h >= self.warmup
        dem = {k: v[h] for k, v in self.demand.items()}
        isolated = {seg["dma"]: (not self.pipe_ok[seg["id"]]) for seg in FEEDERS}

        z1 = ["DMA-02", "DMA-03"] if self.dma01_on_rh else Z1_DMAS
        rh = RH_DMAS + (["DMA-01"] if self.dma01_on_rh else [])
        d_z1 = sum(dem[x] for x in z1)
        d_rn = sum(dem[x] for x in RN_DMAS)
        d_rh = sum(dem[x] for x in rh)
        lvl = {k: self.tanks[k].level for k in TANKS}
        if counted and self.m["storage_start"] is None:
            self.m["storage_start"] = sum(lvl.values())

        # ---- trunk and plant -------------------------------------------
        t1_cap, m5_cap, h9_cap = self.trunk_caps()
        p05_open = self.state["Z1"]["inlet_open"]
        p05_req = min(PUMP_GROUPS["P-05"]["q_duty"],
                      max(0.0, TANKS["T-Z1"]["cap"] - lvl["T-Z1"]) / 3.6) if p05_open else 0.0
        zone1_need = d_z1 + p05_req

        # plant tank -> outlet: production in, P-01 out
        prod = float(P["plant_ls"]) if self.plant_up else 0.0
        p01_cap = self.group_capacity("P-01")
        avail = min(p01_cap, max(0.0, lvl["PLANT"] - TANKS["PLANT"]["dead"]) / 3.6)
        f_t1 = min(zone1_need, t1_cap, avail)
        rem = max(0.0, avail - f_t1)
        m5_req = min(m5_cap, d_rn + max(0.0, TANKS["T-RN"]["cap"] - lvl["T-RN"]) / 3.6) \
            if self.state["RN"]["inlet_open"] else 0.0
        h9_req = min(h9_cap, d_rh + max(0.0, TANKS["T-RH"]["cap"] - lvl["T-RH"]) / 3.6) \
            if self.state["RH"]["inlet_open"] else 0.0
        req_tot = m5_req + h9_req
        if req_tot > 0:
            share = min(1.0, rem / req_tot)
            f_m5, f_h9 = m5_req * share, h9_req * share
        else:
            f_m5 = f_h9 = 0.0
        outlet_q = f_t1 + f_m5 + f_h9
        drop_plant = max(0.0, PUMP_GROUPS["P-01"]["head"] -
                         self.group_head("P-01", outlet_q))
        prod_in = min(prod, max(0.0, TANKS["PLANT"]["cap"] - lvl["PLANT"]) / 3.6)
        self._adjust("PLANT", (prod_in - outlet_q) * 3.6)

        # ---- zone 1: T1 direct + T-Z1 ----------------------------------
        p05_fill = min(p05_req, f_t1)
        direct = f_t1 - p05_fill
        if p05_fill > 0:
            self._adjust("T-Z1", p05_fill * 3.6)
        tz1_avail = max(0.0, lvl["T-Z1"] - TANKS["T-Z1"]["dead"]) / 3.6
        tz1_out = max(0.0, min(d_z1 - direct, ASSUMPTIONS["tz1_outlet_ls"], tz1_avail))
        if tz1_out > 0:
            self._adjust("T-Z1", -tz1_out * 3.6)
        sup_z1 = min(d_z1, direct + tz1_out)
        surface_tz1 = TANKS["T-Z1"]["elev"] + TANKS["T-Z1"]["tower"] * (lvl["T-Z1"] / TANKS["T-Z1"]["cap"])
        hgl_t1 = min(124.0, ASSUMPTIONS["plant_outlet_hgl"] - drop_plant) if direct > 0.01 else 0.0
        hgl_tz1 = min(124.0, surface_tz1 - 1.0) if tz1_out > 0.01 else 0.0
        hgl_z1 = max(hgl_t1, hgl_tz1)

        # ---- zones 2 and 3 ---------------------------------------------
        zone_out = {}
        for key, dmas, tank, pump, nominal, inflow in (
                ("RN", RN_DMAS, "T-RN", "P-02", 136.0, f_m5),
                ("RH", rh, "T-RH", "P-03", 148.0, f_h9)):
            spec = PUMP_GROUPS[pump]
            dem_g = sum(dem[x] for x in dmas)
            cap_g = self.group_capacity(pump)
            qmax = spec["q_max"] * (cap_g / spec["q_duty"]) if cap_g > 0 else 0.0
            avail_w = max(0.0, lvl[tank] - TANKS[tank]["dead"]) / 3.6 + inflow
            delivered = max(0.0, min(dem_g, qmax, avail_w))
            if counted and dem_g > qmax + 1e-6:
                self.m["cap_bound_hours"][key] += 1
            self._adjust(tank, (inflow - delivered) * 3.6)
            if delivered <= 1e-9:
                hgl = 0.0
            else:
                hgl = min(nominal, nominal + self.group_head(pump, delivered) - spec["head"])
            zone_out[key] = (dmas, dem_g, delivered, hgl)
        rn_dmas, rn_dem, rn_del, hgl_rn = zone_out["RN"]
        rh_dmas, rh_dem, rh_del, hgl_rh = zone_out["RH"]

        p04_cap = self.group_capacity("P-04")

        # ---- serve and score -------------------------------------------
        served = {}
        for dma_id in DMAS:
            d = dem[dma_id]
            if isolated.get(dma_id):
                served[dma_id] = 0.0
                continue
            if dma_id in z1:
                frac = sup_z1 / d_z1 if d_z1 > 0 else 0.0
                served[dma_id] = d * frac
            elif dma_id in RN_DMAS:
                frac = rn_del / rn_dem if rn_dem > 0 else 0.0
                served[dma_id] = d * frac
                if dma_id == "DMA-11":
                    served[dma_id] = min(served[dma_id], p04_cap)
            else:
                frac = rh_del / rh_dem if rh_dem > 0 else 0.0
                served[dma_id] = d * frac
            served[dma_id] = min(served[dma_id], d)

        hgl_of = {}
        for dma_id in z1:
            hgl_of[dma_id] = hgl_z1
        for dma_id in RN_DMAS:
            hgl_of[dma_id] = hgl_rn
        # DMA-11 is boosted from the zone-2 HGL to 148 m by P-04
        if p04_cap > 0 and served.get("DMA-11", 0) > 0:
            hgl_of["DMA-11"] = min(148.0, 148.0 +
                                   self.group_head("P-04", served["DMA-11"]) -
                                   PUMP_GROUPS["P-04"]["head"])
        elif p04_cap <= 0:
            hgl_of["DMA-11"] = 0.0
        for dma_id in rh:
            hgl_of[dma_id] = hgl_rh
        for dma_id in DMAS:
            if isolated.get(dma_id):
                hgl_of[dma_id] = 0.0

        short_any = False
        n_short = 0
        tot_d = tot_s = 0.0
        for dma_id, dma in DMAS.items():
            d = dem[dma_id]
            s = served[dma_id]
            unmet = max(0.0, d - s)
            tot_d += d
            tot_s += s
            hgl = hgl_of[dma_id]
            q = max(s, 1e-9)
            hf = dma["hf"] * (q / dma["q_ph"]) ** 1.852 if dma["q_ph"] > 0 else 0.0
            p_worst = ((hgl - hf - dma["emax"]) / M_PER_BAR - 1.0) if hgl > 0 else -1.0
            is_short = (unmet > 0.01 * d) and d > 0.1
            if counted:
                if is_short:
                    self.m["dma_short_hours"][dma_id] += 1
                    self.m["dma_short_m3"][dma_id] += unmet * 3.6
                    if not self._prev_short[dma_id]:
                        self.m["dma_short_events"][dma_id] += 1
                if p_worst < 1.5:
                    self.m["dma_pressure_hours"][dma_id] += 1
                if p_worst < self.m["dma_min_pressure"][dma_id]:
                    self.m["dma_min_pressure"][dma_id] = p_worst
                self.m["shortage_m3"] += unmet * 3.6
            self._prev_short[dma_id] = is_short
            if is_short:
                short_any = True
                n_short += 1

        if counted:
            man_ok = self.pipe_ok["MAN-01"]
            t1_ok = man_ok and (self.pipe_ok["T1-A"] or self.pipe_ok["T1-B"])
            m5_ok = man_ok and self.pipe_ok["M500"]
            h9_ok = man_ok and self.pipe_ok["H900"]
            for dist in DISTRICTS:
                did = dist["id"]
                sid = str(did)
                dma_id = DIST_DMA.get(did, "DMA-03")
                dma_obj = DMAS[dma_id]
                w = (dist["q_avg"] / dma_obj["q_avg"]) if dma_obj["q_avg"] > 0 else (1.0 / max(1, len(dma_obj["districts"])))
                d_dist = dem[dma_id] * w
                trunk = dist.get("trunk", "T1")
                if isolated.get(dma_id) or not man_ok:
                    frac = 0.0
                    hgl_dist = 0.0
                elif trunk == "M500":
                    # Direct M500 taps (1, 14, 28) drop on M500 break; Ring-tank districts (7, 9, 11, 15) draw via T-RN
                    if not m5_ok and did in (1, 14, 28):
                        frac = 0.0
                        hgl_dist = 0.0
                    else:
                        frac = rn_del / rn_dem if rn_dem > 0 else 0.0
                        if did == 7 and p04_cap <= 0:
                            frac = 0.0
                        hgl_dist = hgl_of.get("DMA-11", hgl_rn) if did == 7 else hgl_rn
                elif trunk == "H900":
                    if dma_id == "DMA-01" and not self.dma01_on_rh:
                        frac = sup_z1 / d_z1 if d_z1 > 0 else 0.0
                        hgl_dist = hgl_z1
                    else:
                        frac = rh_del / rh_dem if rh_dem > 0 else 0.0
                        hgl_dist = hgl_rh
                else:
                    # T1 (2x600) districts
                    if not t1_ok:
                        frac = 0.0
                        hgl_dist = 0.0
                    elif dist["zone"] == 2 and dma_id in RN_DMAS:
                        frac = rn_del / rn_dem if rn_dem > 0 else 0.0
                        hgl_dist = hgl_rn
                    else:
                        frac = sup_z1 / d_z1 if d_z1 > 0 else 0.0
                        hgl_dist = hgl_z1
                s_dist = min(d_dist, d_dist * max(0.0, min(1.0, frac)))
                unmet_dist = max(0.0, d_dist - s_dist)
                p_dist = ((hgl_dist - dist["elev_max"]) / M_PER_BAR - 1.0) if (hgl_dist > 0 and s_dist > 1e-9) else -1.0
                if unmet_dist > 0.01 * d_dist and d_dist > 0.01:
                    self.m["district_short_hours"][sid] += 1
                    self.m["district_short_m3"][sid] += unmet_dist * 3.6
                if p_dist < 1.5:
                    self.m["district_pressure_hours"][sid] += 1
                if p_dist < self.m["district_min_pressure"][sid]:
                    self.m["district_min_pressure"][sid] = p_dist

        blk = h // 720
        if blk < 40:
            self.m["block_short"][blk] += (1 if short_any else 0)
            self.m["block_level"][blk] += sum(self.tanks[k].level for k in TANKS)
            self.m["block_demand"][blk] += tot_d * 3.6
            self.m["block_hours"][blk] += 1
        if counted:
            self.m["hours_counted"] += 1
            self.m["demand_m3"] += tot_d * 3.6
            self.m["supply_m3"] += tot_s * 3.6
            self.m["prod_m3"] += prod_in * 3.6
            self.m["storage_end"] = sum(self.tanks[k].level for k in TANKS)
            if short_any:
                self.m["shortage_hours"] += 1
            self.m["dmas_in_shortage_hist"][n_short] += 1
            for k in TANKS:
                lv = self.tanks[k].level
                if lv < self.m["tank_min"][k]:
                    self.m["tank_min"][k] = lv
                if lv <= TANKS[k]["dead"] + 1e-6:
                    self.m["tank_hours_below_dead"][k] += 1
            for key, tank in (("Z1", "T-Z1"), ("RN", "T-RN"), ("RH", "T-RH")):
                if self.tanks[tank].level <= TANKS[tank]["dead"] + 1e-6:
                    self.m["zone_empty_hours"][key] += 1
            for g in PUMP_GROUPS:
                if self.group_capacity(g) < PUMP_GROUPS[g]["q_duty"] - 1e-9:
                    self.m["group_unavail_hours"][g] += 1
            for seg in ALL_SEGS:
                if not self.pipe_ok[seg["id"]]:
                    self.m["main_unavail_hours"][seg["id"]] += 1
            self.m["hours_total"] += 1
            if self.record_trace and h < self.trace_hours:
                self.trace.append(dict(
                    h=h, short=n_short,
                    level={k: self.tanks[k].level for k in TANKS},
                    hgl={"z1": hgl_z1, "rn": hgl_rn, "rh": hgl_rh},
                    demand=tot_d, served=tot_s, plant_up=self.plant_up,
                    pumps={g: self.group_capacity(g) for g in PUMP_GROUPS}))

        # ---- (Q,R) inlet control ---------------------------------------
        for key, q in self.qr.items():
            st = self.state[key]
            lv = self.tanks[q["tank"]].level
            if lv <= TANKS[q["tank"]]["dead"] + 1e-6:
                st["hit_dead"] = True
            if not st["inlet_open"] and lv <= q["R_op"]:
                st["inlet_open"] = True
                st["last_start"] = t
                if st["last_close"] is not None:
                    self.m["cycle_times"][key].append(t - st["last_close"])
                    self.m["drawdown_times"][key].append(t - st["last_close"])
                    self.m["cycles"][key] += 1
                    if st["hit_dead"]:
                        self.m["stockout_cycles"][key] += 1
                st["hit_dead"] = False
                if counted:
                    self.m["pump_start_events"][key] += 1
                    self.m["pump_start_levels"][key].append(lv)
            elif st["inlet_open"] and lv >= 0.98 * q["cap"]:
                st["inlet_open"] = False
                st["last_close"] = t

    def run(self):
        env = self.env
        if "pumps" not in self.disable:
            for g in PUMP_GROUPS:
                self.pump_failures(g)
        if "plant" not in self.disable:
            env.process(self.plant_outages())
        if "breaks" not in self.disable:
            for seg in ALL_SEGS:
                env.process(self.pipe_breaks(seg))
        env.process(self._loop())
        env.run(until=self.hours + self.warmup + 1)
        return self.m

    def _loop(self):
        for h in range(self.hours + self.warmup):
            self.step(h)
            yield self.env.timeout(1)


def run_rep(seed, **kw):
    r = Replication(seed=seed, **kw)
    m = r.run()
    m["seed"] = seed
    m["qr"] = r.qr
    m["trace"] = r.trace
    m["run_metadata"] = dict(
        model_version=MODEL_VERSION,
        design_version=str(P.get("version", "v27")),
        seed=seed,
        hours=r.hours,
        warmup=r.warmup,
        pop_scale=r.pop_scale,
        break_scale=r.break_scale,
        lost_pump_group=r.lost_pump_group,
        dma01_on_rh=r.dma01_on_rh,
        disable=sorted(r.disable),
    )
    return m


if __name__ == "__main__":
    import time
    t0 = time.time()
    m = run_rep(1, record_trace=True)
    print("elapsed %.2fs" % (time.time() - t0))
    print("shortage hours", m["shortage_hours"], "of", m["hours_counted"])
    print("shortage m3", round(m["shortage_m3"], 1))
    print("breaks", m["breaks"], "plant outage h", round(m["plant_out_hours"], 1))
    print("tank min", {k: round(v) for k, v in m["tank_min"].items()})
    print("dma short hours", m["dma_short_hours"])
    print("pressure hours", m["dma_pressure_hours"])
    print("hist", m["dmas_in_shortage_hist"])
    print("qr", {k: {kk: round(vv, 1) for kk, vv in v.items() if isinstance(vv, float)}
                 for k, v in m["qr"].items()})
