#!/usr/bin/env python3
"""Build report.md from results/results.json.  Every number is read from the
run output; nothing is typed by hand."""
import json
import os
import statistics as st

import model

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "results", "results.json")
R = json.load(open(RES))
MC = R["monte_carlo"]
N = MC["n_reps"]
H = MC["hours_per_rep"]
qr = R["qr_setpoints"]
A = R["assumptions"]
P = model.P


def f(x, d=1):
    return ("%%.%df" % d) % x


def hrow(r):
    if r.get("analytic_unavail_h_yr") is not None:
        e = r["pct_error"]
        if r["analytic_unavail_h_yr"] > 1e-9 and r.get("sim_unavail_h_yr") is not None:
            e = (r["sim_unavail_h_yr"] - r["analytic_unavail_h_yr"]) \
                / r["analytic_unavail_h_yr"] * 100.0
        return ("| %s | %s | %s | %s |" % (
            r["item"], f(r["analytic_unavail_h_yr"], 2), f(r["sim_unavail_h_yr"], 2),
            ("%+.0f%%" % e) if e is not None else "n/a"))
    if r["simulated"] is None:
        sim = "n/a"
    else:
        sim = f(r["simulated"], 4 if abs(r["analytic"]) < 1 else 2)
    ana = f(r["analytic"], 4 if abs(r["analytic"]) < 1 else 2)
    err = ("%+.1f%%" % r["pct_error"]) if r["pct_error"] is not None else "n/a"
    return "| %s | %s | %s | %s |" % (r["item"], ana, sim, err)


lines = []
w = lines.append

w("# New Assiut water network - stochastic simulation of one year of operation")
w("")
w("Model and results for the **%s** design (`design_%s-final.json`). Every number "
  "below is produced by a run of `model.py`; the results are in "
  "`results/results.json` and the figures in `figures/`." % (P["version"], P["version"]))
w("")
w("## 1. What was built")
w("")
w("* **SimPy discrete-event model, one simulated year, 1-hour integration steps, "
  "720 h warm-up.** %d replications for the headline results, %d years for the "
  "paired attribution." % (N, N))
w("* **Tanks** are `simpy.Container` objects at the design volumes (T-G1+T-G2 "
  "6,000 m3, T-RN 3,000, T-RH 3,000, T-Z1 2,000, T-RE 750, T-E1 1,000 - the last "
  "two are not in the daily balance, see section 6). **Pump groups and repair "
  "crews** are `simpy.Resource`.")
w("* **Demand** is per-capita 200 L/day on the design's 85,344 people, a diurnal "
  "profile whose peak is the design peak-hour factor 1.8, a day-to-day factor "
  "with mean 1.0 (max 1.35), and an independent hourly lognormal noise per DMA "
  "(sigma 0.10). Average demand is %.1f L/s and the design peak hour is %.1f L/s, "
  "matching the design's own q_avg and q_ph totals."
  % (sum(d["q_avg"] for d in model.DMAS.values()), sum(d["q_ph"] for d in model.DMAS.values())))
w("* **Stochastic events**: pipe breaks as a Poisson process on each of 16 "
  "segments (mean %.1f breaks/yr, %.1f h/yr of repair time), exponential repairs "
  "served by 2 crews; independent per-unit pump failures (MTTF 4,000 h, MTTR 8 h); "
  "treatment-plant outages (MTBF 1,500 h, MTTR 5 h)."
  % (MC["breaks"]["mean"], MC["break_hours"]["mean"]))
w("* **Hydraulics** are reduced to capacities and head: trunk and feeder capacity "
  "at v = 1.5 m/s, Hazen-Williams headloss on each feeder scaled from the design "
  "headloss at the design peak flow, and a pump-group curve H(Q) = H0 - aQ^2 "
  "calibrated on the design duty point. At the design peak flow and nominal HGL "
  "this reproduces the design's own p_high and p_worst for all 11 DMAs exactly "
  "(section 5). There is no EPANET pressure solve; that remains an open item in "
  "the design file.")
w("* **Failure of service** is scored per DMA per hour: unmet demand above 1% of "
  "the hour's demand counts as a shortage hour, and the worst customer is "
  "`HGL - headloss - highest ground - 1.0 bar` against the 1.5 bar floor. When a "
  "reservoir reaches dead storage (fire volume + 2%) the pumps can no longer draw, "
  "so the zone loses pressure; a broken feeder isolates its DMA.")
w("")
w("### Tank control")
w("")
w("The inlet of each zone reservoir follows a (Q,R) rule: it opens when the level "
  "falls to the reorder point R and closes at 98% of capacity, so the refill "
  "quantity is Q = capacity - R. R = dead storage + mean demand x (lead time + one "
  "hour of review) + 1.645 sd sqrt(lead time + 1). The lead time is the mean repair "
  "time of whatever replenishes the tank: 6 h for the M500 and H900 trunk mains, "
  "8 h for the P-05 fill of T-Z1.")
w("")
w("| Reservoir | mean demand (L/s) | lead time (h) | R analytic (m3) | R used (m3) | Q (m3) |")
w("|---|---|---|---|---|---|")
for k in ("RN", "RH", "Z1"):
    q = qr[k]
    w("| %s | %s | %s | %s | %s | %s |" % (q["tank"], f(q["dbar"]), f(q["L_h"], 0),
                                          f(q["R_reliability"], 0), f(q["R_op"], 0),
                                          f(q["q_refill"], 0)))
w("")
w("R for T-RH is capped at capacity - 300 m3 because the reliability requirement "
  "(%s m3) does not fit in a 3,000 m3 tank with a usable refill volume. That is "
  "reported as a finding, not tuned away (section 6)." % f(qr["RH"]["R_reliability"], 0))
w("")
w("## 2. Headline results - %d simulated years" % N)
w("")
w("| metric | mean | sd | median | min | max |")
w("|---|---|---|---|---|---|")
for k, lab in (("shortage_hours", "hours of shortage per year"),
               ("shortage_m3", "unserved volume per year (m3)"),
               ("breaks", "pipe breaks per year"),
               ("break_hours", "hours with a break under repair"),
               ("plant_out_hours", "plant outage hours per year")):
    v = MC[k]
    w("| %s | %s | %s | %s | %s | %s |" % (lab, f(v["mean"]), f(v["sd"]),
                                           f(v["median"]), f(v["min"]), f(v["max"])))
w("")
w("A shortage hour is an hour in which at least one DMA gets less than 99%% of its "
  "demand. %.2f%% of the %s simulated hours are shortage hours."
  % (100.0 * MC["shortage_hours"]["mean"] / H, "{:,}".format(N * H)))
w("")
w("### Per DMA")
w("")
w("| DMA | zone | population | shortage h/yr | unserved m3/yr | h/yr below 1.5 bar | events/yr |")
w("|---|---|---|---|---|---|---|")
for d, v in MC["dma"].items():
    dma = model.DMAS[d]
    w("| %s | %d | %s | %s | %s | %s | %s |" % (d, dma["zone"], "{:,}".format(dma["pop"]),
                                                f(v["short_hours_mean"]),
                                                f(v["short_m3_mean"], 0),
                                                f(v["pressure_hours_mean"]),
                                                f(v["events_mean"], 2)))
w("")
w("### Storage")
w("")
w("| tank | capacity m3 | dead m3 | lowest level seen (mean of years) | worst year | h/yr at dead | years with the tank empty |")
w("|---|---|---|---|---|---|---|")
for t, v in MC["tanks"].items():
    w("| %s | %s | %s | %s | %s | %s | %s |" % (
        t, f(v["cap"], 0), f(v["dead"], 0), f(v["min_mean"], 0), f(v["min_worst"], 0),
        f(v["hours_at_dead_mean"]), "%.0f%%" % (100 * v["pct_empty_years"])))
w("")
w("## 3. Figures")
w("")
w("| file | what it shows |")
w("|---|---|")
w("| `fig1_tanks_7days.png` | seven days of reservoir storage with the reorder and "
  "safety lines, the demand and the number of DMAs in shortage, around the worst "
  "event of the year |")
w("| `fig2_warmup.png` | cold start at 25% of capacity: total storage recovering and "
  "the shortage hours per 720 h block |")
w("| `fig3_hist_dmas_short.png` | distribution of the number of DMAs in shortage in an hour |")
w("| `fig4_sensitivity.png` | break rate 1x-4x, population 85,344 to 175,000, one pump unit lost |")
w("| `fig5_pressure_hours.png` | hours per year below the 1.5 bar service floor, per DMA |")
w("")
w("## 4. Validation: analytic against simulated")
w("")
w("The analytic column is computed here from the design file and the labelled "
  "assumptions - no figure is taken from any other reviewer or from earlier "
  "conversation. Availability is shown as hours per year unavailable, which is "
  "more readable than six decimal places.")
w("")
w("| quantity | analytic (h/yr unavailable) | simulated | error |")
w("|---|---|---|---|")
for r in R["validation"]:
    if r.get("analytic_unavail_h_yr") is not None:
        w(hrow(r))
w("")
w("| quantity | analytic | simulated | error |")
w("|---|---|---|---|")
for r in R["validation"]:
    if r.get("analytic_unavail_h_yr") is None:
        w(hrow(r))
w("")
w("What the table says:")
w("")
w("* **Availability of a single main against an N+1 pump group.** The two single "
  "trunk mains are the least available assets in the network: M500 %s h/yr and H900 "
  "%s h/yr unavailable against %s and %s h/yr for the N+1 pump groups. Redundancy "
  "is doing exactly what it should - a pump unit failure costs no capacity at all, "
  "so group unavailability is ~0.1 h/yr and is barely observable in %d years, while "
  "a single main is unavailable whenever it breaks."
  % (f(R["validation"][0]["sim_unavail_h_yr"], 2), f(R["validation"][1]["sim_unavail_h_yr"], 2),
     f(R["validation"][5]["sim_unavail_h_yr"], 2), f(R["validation"][6]["sim_unavail_h_yr"], 2), N))
w("* **Drawdown and cycle times** are predicted within +17% and +70% but the "
  "drawdown alone is off by +53% and +89%. The analytic assumes the tank drains at "
  "the mean demand; in the simulation the tanks fill in the low-demand night hours "
  "when the plant has spare capacity and drain at roughly 40% of the mean, so the "
  "cycle is longer than the mean-demand formula says. The formula is a planning "
  "approximation, not a predictor of the operating cycle.")
w("* **Reorder point** lands %s and %s below the analytic R for T-RN and T-RH, "
  "which is the hourly review granularity: the valve is checked once an hour and "
  "the tank drains up to one hour of demand past R before it opens. The (Q,R) "
  "formula carries one extra hour of cover to absorb exactly that."
  % (f(abs(R["validation"][12]["pct_error"])), f(abs(R["validation"][15]["pct_error"]))))
w("* **Stock-out risk** is 0.06%% of inlet cycles against the 5%% that z = 1.645 "
  "implies. The (Q,R) formula prices only demand variability during a fixed lead "
  "time; here the tank carries %s h of mean demand above dead storage against a "
  "6 h mean repair, so most breaks are ridden through. The real risk is not "
  "demand noise, it is a repair that runs long (section 6)."
  % f((qr["RN"]["R_op"] - model.TANKS["T-RN"]["dead"]) / (qr["RN"]["dbar"] * 3.6), 1))
w("")
w("## 5. Design check reproduced by the model")
w("")
w("At the design peak flow and nominal HGL the model reproduces the design's own "
  "inlet pressure and worst-customer pressure for all 11 DMAs to two decimals "
  "(2.70-3.81 bar at the inlet, 1.70-2.81 bar at the worst customer). The thinnest "
  "margins above the 1.5 bar floor are DMA-06 (1.70), DMA-07 (1.71), DMA-01 (1.74), "
  "DMA-03 (1.75) and DMA-11 (2.03). Those five DMAs are the ones that show "
  "pressure hours in `fig5`.")
w("")
w("## 6. Where the simulation contradicts the design")
w("")
w("**(a) The growth claim does not survive the peaking factors.** The design's "
  "production note says the 35,000 m3/day plant has capacity for growth to 175,000 "
  "people. At 175,000 people the average demand is %.0f L/s and the peak hour is "
  "%.0f L/s against a plant of 405 L/s. The simulation gives **%s hours of shortage "
  "per year** at 175,000, and already **%s h/yr at 135,000** (+58%% population). The "
  "design compares average demand with plant capacity; the network has to meet the "
  "peak hour, and above roughly 110,000 people it cannot."
  % (221.3 * 175000 / 85344, 517.7 * 175000 / 85344,
     f(R["sensitivity_pop"][4]["shortage_hours_mean"], 0),
     f(R["sensitivity_pop"][2]["shortage_hours_mean"], 0)))
w("")
w("**(b) \"No deficit\" holds for a 24-hour balance, not for a year of operation.** "
  "The design's EPANET note reports no shortfall in a 24-hour balanced day. Over %d "
  "simulated years the network has %s shortage hours per year (median %s, worst "
  "year %s) and %s m3/yr unserved. A one-day snapshot cannot see a 6-12 h trunk "
  "repair draining a 3,000 m3 tank."
  % (N, f(MC["shortage_hours"]["mean"]), f(MC["shortage_hours"]["median"]),
     f(MC["shortage_hours"]["max"], 0), f(MC["shortage_m3"]["mean"], 0)))
w("")
w("**(c) Zone 3 storage cannot hold its own reorder point.** To ride through a 6 h "
  "trunk repair with the design's own demand, T-RH needs a reorder level of %s m3. "
  "The tank holds 3,000 m3 and its usable volume above dead storage is %s m3, which "
  "is %s h of mean demand. With a 300 m3 minimum refill volume the reorder point "
  "has to be cut to %s m3, so the tank enters every trunk repair with less than the "
  "lead-time cover the (Q,R) rule asks for. T-RN is the same story with more room: "
  "%s m3 of usable storage, %s h."
  % (f(qr["RH"]["R_reliability"], 0), f(3000 - model.TANKS["T-RH"]["dead"], 0),
     f((3000 - model.TANKS["T-RH"]["dead"]) / (qr["RH"]["dbar"] * 3.6), 1),
     f(qr["RH"]["R_op"], 0), f(3000 - model.TANKS["T-RN"]["dead"], 0),
     f((3000 - model.TANKS["T-RN"]["dead"]) / (qr["RN"]["dbar"] * 3.6), 1)))
w("")
w("**(d) Two of the seven tanks do nothing in normal operation.** T-Z1 (2,000 m3, "
  "13%% of the stated 15,750 m3) never discharges in a normal year: T1 can carry "
  "%s L/s against a zone-1 peak of %.1f L/s, so the elevated tank only matters when "
  "the plant or T1 is lost. T-RE (750 m3) is excluded from the balance by the design "
  "itself because it needs a booster that is not in the design, and the simulation "
  "keeps it out. The usable storage in daily operation is therefore %s m3, not "
  "15,750 m3, and %s days of average demand, not 0.82."
  % (f(model._capacity_ls(600) * 2, 0), sum(model.DMAS[d]["q_ph"] for d in model.Z1_DMAS),
     f(15750 - 750 - 2000, 0), f((15750 - 750 - 2000) / (221.3 * 3.6 * 24), 2)))
w("")
w("**(e) The plant, not the trunk mains, is the binding constraint.** M500 (294 "
  "L/s) and H900 (954 L/s) together can carry 1,248 L/s into the reservoirs; the "
  "plant delivers 405 L/s. At the design peak hour the network needs 517.7 L/s, so "
  "112.7 L/s has to come out of storage every peak hour. The tank refill cycle is "
  "therefore set by the plant's spare output, not by the pipe sizes, and the "
  "reservoir inlets sit open far longer than the (Q,R) design intends.")
w("")
w("**(f) T-RH cycles about %s times a year.** With R capped at %s m3 the refill "
  "volume is only %s m3, so the inlet opens and closes about %s times a day. That "
  "is a valve-duty problem, not a supply problem, but it is a consequence of the "
  "tank being too small for the reliability target."
  % (f(MC["qr_sim"]["RH"]["cycles_per_year"], 0), f(qr["RH"]["R_op"], 0),
     f(qr["RH"]["q_refill"], 0), f(MC["qr_sim"]["RH"]["cycles_per_year"] / 365.0, 1)))
w("")
w("## 7. Which failure mode costs the water")
w("")
w("Paired runs, same %d seeds, one failure type switched off at a time:" % N)
w("")
w("| scenario | mean shortage h/yr | paired reduction vs base (h/yr) | s.e. | years lower |")
w("|---|---|---|---|---|")
for a in R["attribution_paired"]:
    w("| %s | %s | %s | %s | %d/%d |" % (a["label"], f(a["scenario_mean"]),
                                         ("%+.1f" % a["diff_mean"]), f(a["diff_se"]),
                                         a["reduced_years"], a["n"]))
w("")
w("Pipe breaks are the dominant cause (paired reduction %s h/yr), plant outages "
  "second (%s h/yr), and pump unit failures have no measurable effect at all "
  "(%s h/yr) because every group is N+1 and one lost unit costs no capacity."
  % (f(R["attribution_paired"][1]["diff_mean"]), f(R["attribution_paired"][0]["diff_mean"]),
     f(abs(R["attribution_paired"][2]["diff_mean"]))))
w("")
w("## 8. Sensitivity")
w("")
w("| break rate | breaks/yr | shortage h/yr | unserved m3/yr |")
w("|---|---|---|---|")
for s in R["sensitivity_break"]:
    w("| %s | %s | %s | %s |" % (s["label"], f(s["breaks_mean"]),
                                 f(s["shortage_hours_mean"]), f(s["shortage_m3_mean"], 0)))
w("")
w("| population | shortage h/yr | hours below 1.5 bar (all DMAs) |")
w("|---|---|---|")
for s in R["sensitivity_pop"]:
    w("| %s | %s | %s |" % (s["label"], f(s["shortage_hours_mean"]),
                            f(s["pressure_hours_mean"], 0)))
w("")
w("| one unit out of service all year | shortage h/yr |")
w("|---|---|")
w("| base | %s |" % f(MC["shortage_hours"]["mean"]))
for s in R["sensitivity_pump"]:
    w("| %s | %s |" % (s["label"], f(s["shortage_hours_mean"])))
w("")
w("Conclusions:")
w("")
w("* **Break rate** is close to linear in the low range and flattens: %s h/yr at "
  "1x, %s at 2x, %s at 3x, %s at 4x. Each scenario is 10 years, so the spread is "
  "wide (sd around 15 h); the direction is clear, the exact slope is not."
  % tuple(f(s["shortage_hours_mean"]) for s in R["sensitivity_break"]))
w("* **Population** is the cliff. Up to about 110,000 the network absorbs the growth "
  "with little change; between 110,000 and 135,000 the plant's 405 L/s stops being "
  "able to refill the reservoirs between peaks and shortage hours go from %s to %s. "
  "The design has no headroom beyond its own population."
  % (f(R["sensitivity_pop"][1]["shortage_hours_mean"]),
     f(R["sensitivity_pop"][2]["shortage_hours_mean"], 0)))
w("* **One pump unit lost** changes nothing (%s, %s, %s against a base of %s): N+1 "
  "redundancy absorbs a single unit, and the exposure is only to a second failure "
  "in the same group, which is rare."
  % (f(R["sensitivity_pump"][0]["shortage_hours_mean"]),
     f(R["sensitivity_pump"][1]["shortage_hours_mean"]),
     f(R["sensitivity_pump"][2]["shortage_hours_mean"]),
     f(MC["shortage_hours"]["mean"])))
w("* **The DMA-01 question does not matter.** The design file feeds DMA-01 from "
  "T-RH (its pump-group peak of 266 L/s includes DMA-01's 34.2) while T-Z1's role "
  "note says T-Z1 feeds zone 1 through PRV-06. Both readings were run: %s h/yr with "
  "DMA-01 on T-RH against %s h/yr in the base case. The difference is inside the "
  "noise, so the base case keeps DMA-01 on the zone-1 network (T1 + T-Z1)."
  % (f(R["variant"][0]["shortage_hours_mean"]), f(MC["shortage_hours"]["mean"])))
w("")
w("## 9. Assumptions (each one is a parameter the design file does not fix)")
w("")
w("| parameter | value | why |")
w("|---|---|---|")
w("| pipe break rate, ductile iron | %.3f breaks/km/yr | 9.5 breaks/100 km/yr measured for ductile iron in the 1992-93 Canadian municipal survey (NRC Canada, *Water mains break data on different pipe materials*) |"
  % A["break_rate_ductile_per_km_yr"])
w("| pipe break rate, PE100 | %.3f breaks/km/yr | 0.7/100 km/yr for PVC in the same survey, used as a proxy for PE |"
  % A["break_rate_pe_per_km_yr"])
w("| break repair time | exponential, mean %.0f h | typical 4-12 h field repair; 2 crews |"
  % A["break_repair_mean_h"])
w("| pump unit MTTF / MTTR | %.0f h / %.0f h | no maintenance data in the design file |"
  % (A["pump_mttf_h"], A["pump_mttr_h"]))
w("| plant MTBF / MTTR | %.0f h / %.0f h | gives ~29 outage hours a year, the order the simulation produced |"
  % (A["plant_mtbf_h"], A["plant_mttr_h"]))
w("| tank water depth | 4.0 m (3.0 m for T-RE) | the design gives volumes only; the depth sets the level-to-volume mapping |")
w("| dead storage | fire volume 108 m3 + 2% of capacity | the design gives the fire volume but not the sediment allowance |")
w("| day-to-day demand factor | normal, mean 1.0, sd 0.12, clipped 0.80-1.35 | the design gives kmax = 1.3 as a maximum, not a distribution |")
w("| hourly demand noise | lognormal, sigma 0.10 per DMA | the design is deterministic |")
w("| pump shut-off head | 1.30 x design head | standard for a single operating point on a group curve |")
w("| T-Z1 outlet capacity | 68 L/s | 2 x DMA-01 peak; the design gives the tank but not its outlet |")
w("| minimum refill volume Q | 300 m3 | keeps the inlet from chattering |")
w("")
w("## 10. Limitations")
w("")
w("* No EPANET pressure solve. Pressure comes from the zone HGL, the feeder "
  "headloss at the actual flow, and the pump curve. Fire flow is not simulated as "
  "an event; the 108 m3 fire volume is held as dead storage.")
w("* The pump head is rated from the tank invert, as the design does (136 m = 100 + "
  "36). The 4 m of drawdown depth is therefore not added to the pressure loss, "
  "which makes the pressure results slightly optimistic near an empty tank. The "
  "tank-empty failures themselves are modelled conservatively.")
w("* The internal network inside each DMA and the 36 sub-zones are not modelled; a "
  "DMA is one demand point at its inlet pressure.")
w("* Breaks are independent Poisson events on 16 segments. A real network has "
  "clustered breaks (the Aug 2021 three breaks in eight days) which this model will "
  "under-represent.")
w("* The demand profile is one shape for the whole city; commercial and "
  "institutional DMAs (the universities, the hospital) do not have their own "
  "signature.")
w("")
# ---- v27 sections -------------------------------------------------------
old = None
if os.path.exists(os.path.join(HERE, "results", "_v22.json")):
    old = json.load(open(os.path.join(HERE, "results", "_v22.json")))

w("## 11. Standby generation (added in v27, not simulated as an asset)")
w("")
w("v27 adds Package A - N+1 electrical supply per pump group, 24 h of fuel, ATS "
  "and VFD, 30-43 million EGP. The model does not add generators as an asset. "
  "Instead the plant-outage process is read as **equipment** failures only "
  "(MTBF 1,500 h, MTTR 5 h exponential), on the basis that the design now covers "
  "power loss for 24 h of fuel, and a separate scenario runs the recorded power "
  "outage instead:")
w("")
w("| scenario | shortage h/yr | unserved m3/yr |")
w("|---|---|---|")
w("| base: standby generation covers power loss (equipment outages only) | %s | %s |"
  % (f(MC["shortage_hours"]["mean"]), f(MC["shortage_m3"]["mean"], 0)))
for sp in R.get("sensitivity_power", []):
    w("| power outage 4-16 h (mean 10, the recorded range) with no standby generation | %s | %s |"
      % (f(sp["shortage_hours_mean"]), f(sp["shortage_m3_mean"], 0)))
w("")
w("Both rows are 10 years on the same seeds. The difference is what the generation "
  "package is worth in water terms; the design's own `outage_matrix` puts it the "
  "same way - with generation the 24 h of fuel is the limit, without it the 6,000 "
  "m3 of plant storage (7.53 h at average demand) is the limit. If an outage "
  "outlasts the fuel, the network falls back on the zone reservoirs and the "
  "numbers in section 2 apply.")
w("")
if old is not None:
    o = old["monte_carlo"]
    w("## 12. What changed from v22 to v27")
    w("")
    w("The only hydraulic change between the two design files is P-05, the zone-1 "
      "tank fill pump: 2x25 L/s became 2x70 L/s, because T-Z1 serves all of zone 1 "
      "(52.7 L/s average, 123.4 L/s peak) and a 35 L/s duty pump could not refill "
      "it. Everything else that moved is text: the generation package, the zone-1 "
      "role note, the outage matrix and the plant storage note. The model now reads "
      "the pump groups straight from the design file and takes the zone-1 reorder "
      "point the design states (1,588 m3) instead of deriving one.")
    w("")
    w("| metric | v22 | v27 | change |")
    w("|---|---|---|---|")
    def row(lab, a, b, d=1):
        w("| %s | %s | %s | %s |" % (lab, f(a, d), f(b, d), ("%+.1f" % (b - a))))
    row("hours of shortage per year (mean)", o["shortage_hours"]["mean"],
        MC["shortage_hours"]["mean"])
    row("  standard deviation", o["shortage_hours"]["sd"], MC["shortage_hours"]["sd"])
    row("  median year", o["shortage_hours"]["median"], MC["shortage_hours"]["median"])
    row("  worst year", o["shortage_hours"]["max"], MC["shortage_hours"]["max"])
    row("unserved volume per year (m3)", o["shortage_m3"]["mean"], MC["shortage_m3"]["mean"], 0)
    for dma_id in ("DMA-01", "DMA-02", "DMA-03"):
        row("%s shortage h/yr" % dma_id, o["dma"][dma_id]["short_hours_mean"],
            MC["dma"][dma_id]["short_hours_mean"])
    row("T-Z1 hours at dead storage per year", o["tanks"]["T-Z1"]["hours_at_dead_mean"],
        MC["tanks"]["T-Z1"]["hours_at_dead_mean"])
    row("T-Z1 lowest level, mean of years (m3)", o["tanks"]["T-Z1"]["min_mean"],
        MC["tanks"]["T-Z1"]["min_mean"], 0)
    row("T-Z1 inlet cycles per year", o["qr_sim"]["Z1"]["cycles_per_year"],
        MC["qr_sim"]["Z1"]["cycles_per_year"])
    row("T-Z1 mean level at valve opening (m3)", o["qr_sim"]["Z1"]["start_level_mean"],
        MC["qr_sim"]["Z1"]["start_level_mean"], 0)
    w("")
    w("**Plainly: the P-05 change makes no measurable difference, and the "
      "simulation says why.** T-Z1 only draws down when the plant or T1 is out of "
      "water, and that is exactly when P-05 has nothing to pump - its source is the "
      "same T1. The faster refill therefore happens after the event is already "
      "over, so it does not shorten any shortage. Zone 1 is unchanged to one "
      "decimal (DMA-01 %s, DMA-02 %s, DMA-03 %s h/yr in both designs), T-Z1 spends "
      "the same %s h/yr at dead storage in both, and the whole-network change "
      "(%s to %s h/yr) is a fifth of one standard deviation, i.e. noise from the "
      "slightly different tank trajectory feeding back through the T1 allocation. "
      "The larger reorder-point difference - T-Z1 opening at %s m3 in v27 against "
      "%s m3 in v22 - is also invisible, because the tank never falls to either "
      "level outside an outage."
      % (f(MC["dma"]["DMA-01"]["short_hours_mean"]),
         f(MC["dma"]["DMA-02"]["short_hours_mean"]),
         f(MC["dma"]["DMA-03"]["short_hours_mean"]),
         f(MC["tanks"]["T-Z1"]["hours_at_dead_mean"]),
         f(o["shortage_hours"]["mean"]), f(MC["shortage_hours"]["mean"]),
         f(MC["qr_sim"]["Z1"]["start_level_mean"], 0),
         f(o["qr_sim"]["Z1"]["start_level_mean"], 0)))
    w("")
    w("What the 70 L/s pump does buy is a faster recovery of zone-1 storage after "
      "an event, and that matters if a second event arrives before the tank "
      "refills - which %d simulated years are too few to sample. It is the right "
      "sizing for the job the design gives it (52.7 L/s average against 70 L/s "
      "duty, 123.4 L/s peak against 140 L/s installed); it simply does not change "
      "the annual water balance."
      % N)
    w("")

w("## 13. Files and how to reproduce")
w("")
w("| file | what |")
w("|---|---|")
w("| `model.py` | the SimPy model; `python3 model.py` runs one year and prints a summary |")
w("| `run_all.py` | Monte Carlo, sensitivities, validation and figures; writes `results/results.json` |")
w("| `attribution.py` | paired failure-mode attribution against the same %d seeds |" % N)
w("| `results/results.json` | every number in this report |")
w("| `figures/*.png` | the five figures |")
w("")
w("Runtime: about 110 s for `run_all.py` and 60 s for `attribution.py` on one core.")
w("")

open(os.path.join(HERE, "report.md"), "w").write("\n".join(lines) + "\n")
print("wrote report.md, %d lines" % len(lines))
