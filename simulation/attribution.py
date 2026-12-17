"""Paired attribution: which failure type produces the shortage hours.

Each scenario re-uses the same 30 seeds as the Monte Carlo, so the difference
against the baseline is a paired difference (common random numbers).
"""
import json, os, statistics as st
import model

SEEDS = list(range(1, 31))
base = [model.run_rep(s) for s in SEEDS]
base_h = [r["shortage_hours"] for r in base]
out = []
for label, dis in (("plant outages switched off", ("plant",)),
                   ("pipe breaks switched off", ("breaks",)),
                   ("pump unit failures switched off", ("pumps",))):
    reps = [model.run_rep(s, disable=dis) for s in SEEDS]
    h = [r["shortage_hours"] for r in reps]
    d = [b - x for b, x in zip(base_h, h)]
    out.append(dict(label=label, n=len(SEEDS),
                    base_mean=st.mean(base_h), scenario_mean=st.mean(h),
                    diff_mean=st.mean(d), diff_sd=st.pstdev(d),
                    diff_se=st.pstdev(d) / len(d) ** 0.5,
                    reduced_years=sum(1 for x in d if x > 0),
                    same_years=sum(1 for x in d if x == 0),
                    increased_years=sum(1 for x in d if x < 0)))
    print("%-34s base %.1f -> %.1f  paired diff %.1f +/- %.1f  (%d/%d years lower)"
          % (label, st.mean(base_h), st.mean(h), st.mean(d),
             st.pstdev(d) / len(d) ** 0.5, sum(1 for x in d if x > 0), len(d)))

p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results", "results.json")
with open(p, "r", encoding="utf-8") as f:
    res = json.load(f)
res["attribution_paired"] = out
with open(p, "w", encoding="utf-8") as f:
    json.dump(res, f, indent=1, default=float)
print("updated", p)
