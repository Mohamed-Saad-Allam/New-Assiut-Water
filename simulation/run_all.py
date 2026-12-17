#!/usr/bin/env python3
"""Monte Carlo, sensitivity, validation and figures for the New Assiut model.

Run:  python3 run_all.py
Writes results/*.json and figures/*.png.  Every number in the report comes from
these files.
"""
import json
import math
import os
import statistics as st
import time

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

import model

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "results")
FIG = os.path.join(HERE, "figures")
os.makedirs(RES, exist_ok=True)
os.makedirs(FIG, exist_ok=True)

NREP = 30
NREP_SENS = 10


def summarise(reps):
    keys_int = ["shortage_hours", "hours_counted", "breaks"]
    out = {}
    for k in keys_int:
        vals = [r[k] for r in reps]
        out[k] = dict(mean=st.mean(vals), sd=st.pstdev(vals), min=min(vals),
                      max=max(vals), median=st.median(vals))
    for k in ["shortage_m3", "plant_out_hours", "break_hours"]:
        vals = [r[k] for r in reps]
        out[k] = dict(mean=st.mean(vals), sd=st.pstdev(vals), min=min(vals),
                      max=max(vals), median=st.median(vals))
    # per DMA
    dma = {}
    for d in model.DMAS:
        sh = [r["dma_short_hours"][d] for r in reps]
        ph = [r["dma_pressure_hours"][d] for r in reps]
        sm3 = [r["dma_short_m3"][d] for r in reps]
        ev = [r["dma_short_events"][d] for r in reps]
        mp = [r["dma_min_pressure"][d] for r in reps]
        dma[d] = dict(short_hours_mean=st.mean(sh), short_hours_sd=st.pstdev(sh),
                      short_hours_max=max(sh), short_m3_mean=st.mean(sm3),
                      pressure_hours_mean=st.mean(ph), pressure_hours_sd=st.pstdev(ph),
                      pressure_hours_max=max(ph), events_mean=st.mean(ev),
                      min_pressure_mean=st.mean(mp), min_pressure_worst=min(mp))
    out["dma"] = dma
    # tanks
    tanks = {}
    for t in model.TANKS:
        mn = [r["tank_min"][t] for r in reps]
        dead = [r["tank_hours_below_dead"][t] for r in reps]
        tanks[t] = dict(cap=model.TANKS[t]["cap"], dead=model.TANKS[t]["dead"],
                        min_mean=st.mean(mn), min_worst=min(mn),
                        hours_at_dead_mean=st.mean(dead),
                        pct_empty_years=sum(1 for x in dead if x > 0) / len(reps))
    out["tanks"] = tanks
    # zone
    zs = {k: [r["zone_empty_hours"][k] for r in reps] for k in ("Z1", "RN", "RH")}
    out["zone_empty_hours"] = {k: dict(mean=st.mean(v), max=max(v)) for k, v in zs.items()}
    # (Q,R)
    qr = {}
    for k in ("RN", "RH", "Z1"):
        cyc = [x for r in reps for x in r["cycle_times"][k]]
        dd = [x for r in reps for x in r["drawdown_times"][k]]
        lvl = [x for r in reps for x in r["pump_start_levels"][k]]
        ncyc = sum(r["cycles"][k] for r in reps)
        nso = sum(r["stockout_cycles"][k] for r in reps)
        qr[k] = dict(cycles_total=ncyc, stockout_cycles=nso,
                     stockout_frac=(nso / ncyc if ncyc else None),
                     cycle_mean=(st.mean(cyc) if cyc else None),
                     drawdown_mean=(st.mean(dd) if dd else None),
                     start_level_mean=(st.mean(lvl) if lvl else None),
                     start_level_sd=(st.pstdev(lvl) if len(lvl) > 1 else None),
                     cycles_per_year=(ncyc / len(reps)) if ncyc else 0.0)
    out["qr_sim"] = qr
    # availability
    hrs = sum(r["hours_counted"] for r in reps)
    av = {}
    for g in model.PUMP_GROUPS:
        unh = sum(r["group_unavail_hours"][g] for r in reps)
        av[g] = 1.0 - unh / hrs
    for seg in model.ALL_SEGS:
        av[seg["id"]] = 1.0 - sum(r["main_unavail_hours"][seg["id"]] for r in reps) / hrs
    out["availability_sim"] = av
    out["hours_total"] = hrs
    out["cap_bound_hours"] = {k: st.mean([r["cap_bound_hours"][k] for r in reps])
                              for k in ("RN", "RH", "Z1")}
    # histogram of DMAs in shortage
    hist = [0] * (len(model.DMAS) + 1)
    for r in reps:
        for i, v in enumerate(r["dmas_in_shortage_hist"]):
            hist[i] += v
    out["hist_dmas_short"] = hist
    # block statistics for the warm-up figure
    nb = 13
    blocks = []
    for b in range(nb):
        vals = [r["block_short"][b] for r in reps]
        lev = [r["block_level"][b] / max(1, r["block_hours"][b]) for r in reps]
        blocks.append(dict(block=b, mean_short=st.mean(vals), mean_level=st.mean(lev)))
    out["blocks"] = blocks
    return out


def run_set(label, n=NREP_SENS, seed0=1, **kw):
    reps = [model.run_rep(seed0 + i, **kw) for i in range(n)]
    return dict(label=label, kw={k: v for k, v in kw.items()}, n=n,
                shortage_hours_mean=st.mean([r["shortage_hours"] for r in reps]),
                shortage_hours_sd=st.pstdev([r["shortage_hours"] for r in reps]),
                shortage_m3_mean=st.mean([r["shortage_m3"] for r in reps]),
                pressure_hours_mean=st.mean([sum(r["dma_pressure_hours"].values())
                                             for r in reps]),
                shortage_dmas_mean=st.mean([sum(1 for d in model.DMAS
                                                if r["dma_short_hours"][d] > 0)
                                            for r in reps]),
                plant_out_mean=st.mean([r["plant_out_hours"] for r in reps]),
                breaks_mean=st.mean([r["breaks"] for r in reps]))


def analytic_validation(base_qr):
    """Analytic side, computed from the design file + the labelled assumptions."""
    rows = []
    A = model.ASSUMPTIONS

    # --- single main availability ---------------------------------------
    def main_A(seg):
        lam = model.seg_break_rate(seg) * 8760.0     # per year
        mttf = 8760.0 / lam if lam > 0 else 1e18
        return mttf / (mttf + A["break_repair_mean_h"]), mttf, lam

    for sid in ("M500", "H900", "T1-A"):
        seg = [s for s in model.ALL_SEGS if s["id"] == sid][0]
        a, mttf, lam = main_A(seg)
        rows.append(dict(item="Availability, %s (single main, no redundancy)" % sid,
                         analytic=a, unit="-", sim_key=sid,
                         note="MTTF %.0f h (%.2f breaks/yr), MTTR %.0f h"
                              % (mttf, lam, A["break_repair_mean_h"])))
    # T1 as a pair, one line required
    seg = [s for s in model.ALL_SEGS if s["id"] == "T1-A"][0]
    a1, mttf1, _ = main_A(seg)
    a_pair = a1 ** 2 + 2 * a1 * (1 - a1)
    rows.append(dict(item="Availability, T1 (2x600 in parallel, 1 required)",
                     analytic=a_pair, unit="-", sim_key="T1-PAIR",
                     note="2 identical lines, each A=%.6f" % a1))

    # --- N+1 pump groups -------------------------------------------------
    au = A["pump_mttf_h"] / (A["pump_mttf_h"] + A["pump_mttr_h"])
    for g in ("P-01", "P-02", "P-03", "P-04", "P-05"):
        spec = model.PUMP_GROUPS[g]
        n, k = spec["units"], spec["duty"]
        p = sum(math.comb(n, i) * au ** i * (1 - au) ** (n - i)
                for i in range(k, n + 1))
        rows.append(dict(item="Availability, %s (%d units, %d required)" % (g, n, k),
                         analytic=p, unit="-", sim_key=g,
                         note="unit A = %.6f (MTTF %.0f h, MTTR %.0f h)"
                              % (au, A["pump_mttf_h"], A["pump_mttr_h"])))
    ap = A["plant_mtbf_h"] / (A["plant_mtbf_h"] + A["plant_mttr_h"])
    rows.append(dict(item="Availability, treatment plant", analytic=ap, unit="-", sim_key="PLANT",
                     note="MTBF %.0f h, MTTR %.0f h" % (A["plant_mtbf_h"], A["plant_mttr_h"])))

    # --- tank drawdown / cycle / reorder ---------------------------------
    for key, tank, inflow_cap in (("RN", "T-RN", model._capacity_ls(500)),
                                  ("RH", "T-RH", model._capacity_ls(900))):
        q = base_qr[key]
        d_m3h = q["dbar"] * 3.6
        draw = q["q_refill"] / d_m3h
        fill = q["q_refill"] / max(1e-9, inflow_cap * 3.6 - d_m3h)
        rows.append(dict(item="Drawdown time, %s (top to reorder)" % tank,
                         analytic=draw, unit="h", sim_key="DRAW-" + key,
                         note="Q=%.0f m3 / %.0f m3/h" % (q["q_refill"], d_m3h)))
        rows.append(dict(item="Cycle length, %s (drawdown + refill)" % tank,
                         analytic=draw + fill, unit="h", sim_key="CYC-" + key,
                         note="refill at design trunk capacity %.0f L/s less mean demand"
                              % inflow_cap))
        rows.append(dict(item="Reorder point R, %s" % tank,
                         analytic=q["R_reliability"], unit="m3", sim_key="R-" + key,
                         note="dead %.0f + d*L + 1.645*sd*sqrt(L), L=%.0f h"
                              % (model.TANKS[tank]["dead"], q["L_h"])))
    # service level of the (Q,R) rule
    rows.append(dict(item="Stock-out risk per inlet cycle, nominal (z=1.645)",
                     analytic=0.05, unit="-", sim_key="STOCKOUT",
                     note="normal demand during lead time only"))
    return rows


def main():
    t0 = time.time()
    print("== Monte Carlo, %d replications" % NREP)
    reps = [model.run_rep(seed) for seed in range(1, NREP + 1)]
    mc = summarise(reps)
    mc["n_reps"] = NREP
    mc["hours_per_rep"] = reps[0]["hours_counted"]
    mc["warmup_h"] = model.Replication().warmup
    print("   mean shortage hours %.1f sd %.1f" % (mc["shortage_hours"]["mean"],
                                                   mc["shortage_hours"]["sd"]))

    print("== sensitivity: break rate")
    sens_break = [run_set("break x%.1f" % s, break_scale=s) for s in (1.0, 2.0, 3.0, 4.0)]
    print("== sensitivity: population")
    pops = [85344, 110000, 135000, 155000, 175000]
    sens_pop = [run_set("pop %d" % p, pop_scale=p / 85344.0) for p in pops]
    print("== sensitivity: one pump unit lost")
    sens_pump = [run_set("unit lost %s" % g, lost_pump_group=g)
                 for g in ("P-01", "P-02", "P-03")]
    print("== attribution: one failure type switched off")
    attr = [run_set("no plant outages", disable=("plant",)),
            run_set("no pipe breaks", disable=("breaks",)),
            run_set("no pump unit failures", disable=("pumps",))]
    print("== v27: power outages without the standby generation package")
    sens_power = [run_set("power outage 4-16 h, no standby generation",
                          plant_outage_hours=(4.0, 16.0))]
    print("== design variant: DMA-01 on the T-RH pump group")
    variant = [run_set("DMA-01 on T-RH", n=NREP_SENS, dma01_on_rh=True)]

    print("== analytic validation")
    base_qr = model.Replication().qr
    rows = analytic_validation(base_qr)
    sim = mc["availability_sim"]
    qrs = mc["qr_sim"]
    both = sum(min(r["main_unavail_hours"]["T1-A"], r["main_unavail_hours"]["T1-B"])
               for r in reps)
    plant_avail = 1.0 - mc["plant_out_hours"]["mean"] / mc["hours_per_rep"]
    for r in rows:
        k = r["sim_key"]
        s_ = None
        if k in sim:
            s_ = sim[k]
        elif k == "T1-PAIR":
            s_ = 1.0 - both / mc["hours_total"]
        elif k == "PLANT":
            s_ = plant_avail
        elif k.startswith("DRAW-"):
            s_ = qrs[k[5:]]["drawdown_mean"]
        elif k.startswith("CYC-"):
            s_ = qrs[k[4:]]["cycle_mean"]
        elif k.startswith("R-"):
            s_ = qrs[k[2:]]["start_level_mean"]
        elif k == "STOCKOUT":
            fr = [qrs[z]["stockout_frac"] for z in ("RN", "RH") if qrs[z]["stockout_frac"]]
            s_ = st.mean(fr) if fr else None
        r["simulated"] = s_
        r["pct_error"] = ((s_ - r["analytic"]) / r["analytic"] * 100.0
                          if (s_ is not None and r["analytic"]) else None)
        if r["item"].startswith("Availability"):
            r["analytic_unavail_h_yr"] = (1.0 - r["analytic"]) * 8760.0
            r["sim_unavail_h_yr"] = (1.0 - s_) * 8760.0 if s_ is not None else None

    out = dict(monte_carlo=mc, sensitivity_break=sens_break, sensitivity_pop=sens_pop,
               sensitivity_pump=sens_pump, variant=variant, validation=rows,
               sensitivity_power=sens_power,
               attribution=attr,
               assumptions=model.ASSUMPTIONS, qr_setpoints=base_qr,
               design_p=model.P, runtime_s=time.time() - t0)
    with open(os.path.join(RES, "results.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, default=float)
    print("   wrote results.json  (%.1fs)" % (time.time() - t0))

    # ---------------- figures -------------------------------------------
    print("== figures")
    make_figures(mc, sens_break, sens_pop, sens_pump, reps, base_qr)
    print("   done %.1fs" % (time.time() - t0))


def make_figures(mc, sens_break, sens_pop, sens_pump, reps, base_qr):
    # 1. seven days of tank levels, from the replication with the most events
    best = None
    for seed in (1, 7, 15, 21, 28):
        r = model.run_rep(seed, record_trace=True, trace_hours=8760)
        sh = [x["short"] for x in r["trace"]]
        score = sum(1 for v in sh if v > 0)
        if best is None or score > best[0]:
            best = (score, r)
    r = best[1]
    tr = r["trace"]
    # pick the 168 h window with most shortage hours
    if len(tr) > 168:
        win = max(range(0, len(tr) - 168, 24),
                  key=lambda i: sum(1 for x in tr[i:i + 168] if x["short"] > 0))
        seg = tr[win:win + 168]
    else:
        seg = tr
    hrs = [x["h"] for x in seg]
    fig, ax = plt.subplots(2, 1, figsize=(11, 7), sharex=True,
                           gridspec_kw=dict(height_ratios=[2, 1]))
    for key, tank, col in (("RN", "T-RN", "tab:blue"), ("RH", "T-RH", "tab:red"),
                           ("Z1", "T-Z1", "tab:green")):
        ax[0].plot(hrs, [x["level"][tank] for x in seg], color=col, lw=1.6,
                   label="%s (%.0f m3)" % (tank, model.TANKS[tank]["cap"]))
        ax[0].axhline(base_qr[key]["R_op"], color=col, ls="--", lw=1.0,
                      label="%s reorder R = %.0f m3" % (key, base_qr[key]["R_op"]))
        ax[0].axhline(model.TANKS[tank]["dead"], color=col, ls=":", lw=1.0,
                      label="%s safety (fire + dead) = %.0f m3"
                            % (key, model.TANKS[tank]["dead"]))
    ax[0].set_ylabel("tank storage (m3)")
    ax[0].set_title("Reservoir storage, seven days of simulated operation (seed %d, hours %d-%d)"
                    % (r["seed"], hrs[0], hrs[-1]), fontsize=11)
    ax[0].legend(fontsize=7, ncol=3, loc="lower left")
    ax[0].grid(alpha=0.3)
    ax2 = ax[1]
    ax2.plot(hrs, [x["demand"] for x in seg], color="k", lw=1.2, label="total demand (L/s)")
    ax2.plot(hrs, [x["served"] for x in seg], color="tab:orange", lw=1.2,
             label="served (L/s)")
    ax2.set_ylabel("L/s")
    ax2.grid(alpha=0.3)
    ax2b = ax2.twinx()
    ax2b.bar(hrs, [x["short"] for x in seg], color="tab:purple", alpha=0.4, width=0.8)
    ax2b.set_ylabel("DMAs in shortage")
    ax2b.set_ylim(0, len(model.DMAS))
    ax2.legend(fontsize=8, loc="upper left")
    ax2.set_xlabel("simulated hour")
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, "fig1_tanks_7days.png"), dpi=140)
    plt.close(fig)

    # 2. warm-up curve
    rw = model.run_rep(11, record_trace=True, trace_hours=1100)
    tw = rw["trace"]
    hrs_w = [x["h"] for x in tw]
    tot = [sum(x["level"].values()) for x in tw]
    fig, ax = plt.subplots(1, 2, figsize=(11.5, 4))
    ax[0].plot(hrs_w, tot, color="tab:green", lw=1.0)
    ax[0].axvline(720, color="tab:red", ls="--", lw=1.4)
    ax[0].text(730, max(tot) * 0.6, "end of 720 h warm-up", color="tab:red", fontsize=8)
    ax[0].set_xlabel("simulated hour")
    ax[0].set_ylabel("total storage in all tanks (m3)")
    ax[0].set_title("Cold start at 25% of capacity: storage recovers, then cycles", fontsize=10)
    ax[0].grid(alpha=0.3)
    blocks = mc["blocks"]
    b = [x["block"] for x in blocks]
    ax[1].bar(b, [x["mean_short"] for x in blocks], color="tab:blue")
    ax[1].axvline(0.5, color="tab:red", ls="--", lw=1.4)
    ax[1].text(0.6, max(0.1, max(x["mean_short"] for x in blocks)) * 0.9,
               "warm-up discarded", color="tab:red", fontsize=8)
    ax[1].set_xlabel("720 h block")
    ax[1].set_ylabel("mean shortage hours per block")
    ax[1].set_title("Shortage hours per 720 h block (mean of %d years)" % NREP, fontsize=10)
    ax[1].grid(alpha=0.3, axis="y")
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, "fig2_warmup.png"), dpi=140)
    plt.close(fig)

    # 3. histogram of DMAs in shortage
    hist = mc["hist_dmas_short"]
    tot = sum(hist)
    fig, ax = plt.subplots(figsize=(8, 4))
    xs = list(range(len(hist)))
    ax.bar(xs, [100.0 * v / tot for v in hist], color="tab:purple")
    ax.set_yscale("log")
    ax.set_xlabel("number of DMAs in shortage in the hour")
    ax.set_ylabel("% of simulated hours (log)")
    ax.set_title("Distribution of simultaneous DMA shortages, %d years x 8,760 h" % NREP,
                 fontsize=10)
    for x, v in zip(xs, hist):
        if v:
            ax.text(x, 100.0 * v / tot * 1.15, "%.3g%%" % (100.0 * v / tot),
                    ha="center", fontsize=7)
    ax.grid(alpha=0.3, axis="y")
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, "fig3_hist_dmas_short.png"), dpi=140)
    plt.close(fig)

    # 4. sensitivity
    fig, ax = plt.subplots(1, 3, figsize=(14, 4.2))
    x = [1, 2, 3, 4]
    y = [s["shortage_hours_mean"] for s in sens_break]
    e = [s["shortage_hours_sd"] for s in sens_break]
    ax[0].errorbar(x, y, yerr=e, marker="o", capsize=3, color="tab:red")
    ax[0].set_xlabel("pipe break rate multiplier (base = %.2f ductile / %.2f PE breaks per km per yr)"
                     % (model.ASSUMPTIONS["break_rate_ductile_per_km_yr"],
                        model.ASSUMPTIONS["break_rate_pe_per_km_yr"]))
    ax[0].set_ylabel("hours of shortage per year")
    ax[0].set_title("Break rate 1x - 4x", fontsize=10)
    ax[0].grid(alpha=0.3)
    ax[0].set_xticks(x)

    pops = [85344, 110000, 135000, 155000, 175000]
    y2 = [s["shortage_hours_mean"] for s in sens_pop]
    e2 = [s["shortage_hours_sd"] for s in sens_pop]
    ax[1].errorbar(pops, y2, yerr=e2, marker="s", capsize=3, color="tab:blue")
    ax[1].set_xlabel("population served")
    ax[1].set_ylabel("hours of shortage per year")
    ax[1].set_title("Demand growth 85,344 -> 175,000", fontsize=10)
    ax[1].grid(alpha=0.3)

    labels = ["base"] + ["%s -1 unit" % s["kw"]["lost_pump_group"] for s in sens_pump]
    vals = [mc["shortage_hours"]["mean"]] + [s["shortage_hours_mean"] for s in sens_pump]
    errs = [mc["shortage_hours"]["sd"]] + [s["shortage_hours_sd"] for s in sens_pump]
    ax[2].bar(range(len(vals)), vals, yerr=errs, capsize=3,
              color=["tab:gray"] + ["tab:orange"] * len(sens_pump))
    ax[2].set_xticks(range(len(vals)))
    ax[2].set_xticklabels(labels, rotation=15, fontsize=8)
    ax[2].set_ylabel("hours of shortage per year")
    ax[2].set_title("One pump unit out of service all year", fontsize=10)
    ax[2].grid(alpha=0.3, axis="y")
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, "fig4_sensitivity.png"), dpi=140)
    plt.close(fig)

    # 5. pressure hours per DMA
    fig, ax = plt.subplots(figsize=(10, 4))
    ids = list(model.DMAS)
    means = [mc["dma"][d]["pressure_hours_mean"] for d in ids]
    sds = [mc["dma"][d]["pressure_hours_sd"] for d in ids]
    ax.bar(range(len(ids)), means, yerr=sds, capsize=3, color="tab:cyan")
    ax.set_xticks(range(len(ids)))
    ax.set_xticklabels(ids, rotation=45, fontsize=8)
    ax.set_ylabel("hours per year below 1.5 bar")
    ax.set_title("Hours below the 1.5 bar service floor at the worst customer "
                 "(mean +/- sd, %d years)" % NREP, fontsize=10)
    ax.grid(alpha=0.3, axis="y")
    fig.tight_layout()
    fig.savefig(os.path.join(FIG, "fig5_pressure_hours.png"), dpi=140)
    plt.close(fig)


if __name__ == "__main__":
    main()
