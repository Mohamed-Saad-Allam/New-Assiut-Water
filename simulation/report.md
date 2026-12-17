# New Assiut water network - stochastic simulation of one year of operation

Model and results for the **v27** design (`design_v27-final.json`). Every number below is produced by a run of `model.py`; the results are in `results/results.json` and the figures in `figures/`.

## 1. What was built

* **SimPy discrete-event model, one simulated year, 1-hour integration steps, 720 h warm-up.** 30 replications for the headline results, 30 years for the paired attribution.
* **Tanks** are `simpy.Container` objects at the design volumes (T-G1+T-G2 6,000 m3, T-RN 3,000, T-RH 3,000, T-Z1 2,000, T-RE 750, T-E1 1,000 - the last two are not in the daily balance, see section 6). **Pump groups and repair crews** are `simpy.Resource`.
* **Demand** is per-capita 200 L/day on the design's 85,344 people, a diurnal profile whose peak is the design peak-hour factor 1.8, a day-to-day factor with mean 1.0 (max 1.35), and an independent hourly lognormal noise per DMA (sigma 0.10). Average demand is 221.3 L/s and the design peak hour is 517.7 L/s, matching the design's own q_avg and q_ph totals.
* **Stochastic events**: pipe breaks as a Poisson process on each of 16 segments (mean 3.5 breaks/yr, 24.4 h/yr of repair time), exponential repairs served by 2 crews; independent per-unit pump failures (MTTF 4,000 h, MTTR 8 h); treatment-plant outages (MTBF 1,500 h, MTTR 5 h).
* **Hydraulics** are reduced to capacities and head: trunk and feeder capacity at v = 1.5 m/s, Hazen-Williams headloss on each feeder scaled from the design headloss at the design peak flow, and a pump-group curve H(Q) = H0 - aQ^2 calibrated on the design duty point. At the design peak flow and nominal HGL this reproduces the design's own p_high and p_worst for all 11 DMAs exactly (section 5). There is no EPANET pressure solve; that remains an open item in the design file.
* **Failure of service** is scored per DMA per hour: unmet demand above 1% of the hour's demand counts as a shortage hour, and the worst customer is `HGL - headloss - highest ground - 1.0 bar` against the 1.5 bar floor. When a reservoir reaches dead storage (fire volume + 2%) the pumps can no longer draw, so the zone loses pressure; a broken feeder isolates its DMA.

### Tank control

The inlet of each zone reservoir follows a (Q,R) rule: it opens when the level falls to the reorder point R and closes at 98% of capacity, so the refill quantity is Q = capacity - R. R = dead storage + mean demand x (lead time + one hour of review) + 1.645 sd sqrt(lead time + 1). The lead time is the mean repair time of whatever replenishes the tank: 6 h for the M500 and H900 trunk mains, 8 h for the P-05 fill of T-Z1.

| Reservoir | mean demand (L/s) | lead time (h) | R analytic (m3) | R used (m3) | Q (m3) |
|---|---|---|---|---|---|
| T-RN | 69.4 | 6 | 2047 | 2047 | 953 |
| T-RH | 99.2 | 6 | 2854 | 2700 | 300 |
| T-Z1 | 52.7 | 8 | 1968 | 1588 | 412 |

R for T-RH is capped at capacity - 300 m3 because the reliability requirement (2854 m3) does not fit in a 3,000 m3 tank with a usable refill volume. That is reported as a finding, not tuned away (section 6).

## 2. Headline results - 30 simulated years

| metric | mean | sd | median | min | max |
|---|---|---|---|---|---|
| hours of shortage per year | 17.5 | 20.4 | 8.5 | 0.0 | 81.0 |
| unserved volume per year (m3) | 4073.2 | 5830.3 | 1043.0 | 0.0 | 22494.4 |
| pipe breaks per year | 3.5 | 1.8 | 3.0 | 1.0 | 7.0 |
| hours with a break under repair | 24.4 | 18.6 | 19.6 | 2.3 | 80.8 |
| plant outage hours per year | 29.4 | 19.9 | 27.0 | 0.7 | 76.3 |

A shortage hour is an hour in which at least one DMA gets less than 99% of its demand. 0.20% of the 262,800 simulated hours are shortage hours.

### Per DMA

| DMA | zone | population | shortage h/yr | unserved m3/yr | h/yr below 1.5 bar | events/yr |
|---|---|---|---|---|---|---|
| DMA-01 | 1 | 5,641 | 6.5 | 274 | 6.6 | 1.20 |
| DMA-02 | 1 | 3,055 | 2.9 | 52 | 2.6 | 0.80 |
| DMA-03 | 1 | 11,654 | 3.1 | 208 | 3.2 | 0.83 |
| DMA-04 | 2 | 7,736 | 7.5 | 533 | 6.5 | 1.20 |
| DMA-05 | 2 | 8,863 | 5.9 | 425 | 4.2 | 0.77 |
| DMA-06 | 2 | 10,846 | 6.6 | 607 | 8.1 | 0.90 |
| DMA-07 | 3 | 13,134 | 5.9 | 709 | 5.0 | 0.90 |
| DMA-08 | 3 | 6,830 | 5.8 | 355 | 4.8 | 0.87 |
| DMA-09 | 3 | 7,779 | 5.8 | 408 | 4.8 | 0.87 |
| DMA-10 | 3 | 2,740 | 6.6 | 162 | 5.6 | 0.97 |
| DMA-11 | 3 | 7,066 | 5.9 | 341 | 4.1 | 0.77 |

### Storage

| tank | capacity m3 | dead m3 | lowest level seen (mean of years) | worst year | h/yr at dead | years with the tank empty |
|---|---|---|---|---|---|---|
| PLANT | 6000 | 228 | 669 | 228 | 8.9 | 80% |
| T-RN | 3000 | 168 | 697 | 168 | 5.9 | 50% |
| T-RH | 3000 | 168 | 1023 | 168 | 5.8 | 43% |
| T-Z1 | 2000 | 148 | 1230 | 148 | 1.6 | 23% |
| T-RE | 750 | 123 | 600 | 600 | 0.0 | 0% |

## 3. Figures

| file | what it shows |
|---|---|
| `fig1_tanks_7days.png` | seven days of reservoir storage with the reorder and safety lines, the demand and the number of DMAs in shortage, around the worst event of the year |
| `fig2_warmup.png` | cold start at 25% of capacity: total storage recovering and the shortage hours per 720 h block |
| `fig3_hist_dmas_short.png` | distribution of the number of DMAs in shortage in an hour |
| `fig4_sensitivity.png` | break rate 1x-4x, population 85,344 to 175,000, one pump unit lost |
| `fig5_pressure_hours.png` | hours per year below the 1.5 bar service floor, per DMA |

## 4. Validation: analytic against simulated

The analytic column is computed here from the design file and the labelled assumptions - no figure is taken from any other reviewer or from earlier conversation. Availability is shown as hours per year unavailable, which is more readable than six decimal places.

| quantity | analytic (h/yr unavailable) | simulated | error |
|---|---|---|---|
| Availability, M500 (single main, no redundancy) | 4.75 | 6.33 | +33% |
| Availability, H900 (single main, no redundancy) | 3.54 | 5.93 | +68% |
| Availability, T1-A (single main, no redundancy) | 1.18 | 1.27 | +8% |
| Availability, T1 (2x600 in parallel, 1 required) | 0.00 | 0.37 | +231576% |
| Availability, P-01 (4 units, 3 required) | 0.21 | 0.37 | +76% |
| Availability, P-02 (3 units, 2 required) | 0.10 | 0.10 | -4% |
| Availability, P-03 (3 units, 2 required) | 0.10 | 0.00 | -100% |
| Availability, P-04 (2 units, 1 required) | 0.03 | 0.00 | -100% |
| Availability, P-05 (2 units, 1 required) | 0.03 | 0.00 | -100% |
| Availability, treatment plant | 29.10 | 29.42 | +1% |

| quantity | analytic | simulated | error |
|---|---|---|---|
| Drawdown time, T-RN (top to reorder) | 3.81 | 5.83 | +52.9% |
| Cycle length, T-RN (drawdown + refill) | 4.99 | 5.83 | +16.8% |
| Reorder point R, T-RN | 2047.36 | 1893.99 | -7.5% |
| Drawdown time, T-RH (top to reorder) | 0.8401 | 1.5891 | +89.2% |
| Cycle length, T-RH (drawdown + refill) | 0.9375 | 1.5891 | +69.5% |
| Reorder point R, T-RH | 2854.35 | 2564.93 | -10.1% |
| Stock-out risk per inlet cycle, nominal (z=1.645) | 0.0500 | 0.0006 | -98.8% |

What the table says:

* **Availability of a single main against an N+1 pump group.** The two single trunk mains are the least available assets in the network: M500 6.33 h/yr and H900 5.93 h/yr unavailable against 0.10 and 0.00 h/yr for the N+1 pump groups. Redundancy is doing exactly what it should - a pump unit failure costs no capacity at all, so group unavailability is ~0.1 h/yr and is barely observable in 30 years, while a single main is unavailable whenever it breaks.
* **Drawdown and cycle times** are predicted within +17% and +70% but the drawdown alone is off by +53% and +89%. The analytic assumes the tank drains at the mean demand; in the simulation the tanks fill in the low-demand night hours when the plant has spare capacity and drain at roughly 40% of the mean, so the cycle is longer than the mean-demand formula says. The formula is a planning approximation, not a predictor of the operating cycle.
* **Reorder point** lands 7.5 and 10.1 below the analytic R for T-RN and T-RH, which is the hourly review granularity: the valve is checked once an hour and the tank drains up to one hour of demand past R before it opens. The (Q,R) formula carries one extra hour of cover to absorb exactly that.
* **Stock-out risk** is 0.06% of inlet cycles against the 5% that z = 1.645 implies. The (Q,R) formula prices only demand variability during a fixed lead time; here the tank carries 7.5 h of mean demand above dead storage against a 6 h mean repair, so most breaks are ridden through. The real risk is not demand noise, it is a repair that runs long (section 6).

## 5. Design check reproduced by the model

At the design peak flow and nominal HGL the model reproduces the design's own inlet pressure and worst-customer pressure for all 11 DMAs to two decimals (2.70-3.81 bar at the inlet, 1.70-2.81 bar at the worst customer). The thinnest margins above the 1.5 bar floor are DMA-06 (1.70), DMA-07 (1.71), DMA-01 (1.74), DMA-03 (1.75) and DMA-11 (2.03). Those five DMAs are the ones that show pressure hours in `fig5`.

## 6. Where the simulation contradicts the design

**(a) The growth claim does not survive the peaking factors.** The design's production note says the 35,000 m3/day plant has capacity for growth to 175,000 people. At 175,000 people the average demand is 454 L/s and the peak hour is 1062 L/s against a plant of 405 L/s. The simulation gives **4058 hours of shortage per year** at 175,000, and already **615 h/yr at 135,000** (+58% population). The design compares average demand with plant capacity; the network has to meet the peak hour, and above roughly 110,000 people it cannot.

**(b) "No deficit" holds for a 24-hour balance, not for a year of operation.** The design's EPANET note reports no shortfall in a 24-hour balanced day. Over 30 simulated years the network has 17.5 shortage hours per year (median 8.5, worst year 81) and 4073 m3/yr unserved. A one-day snapshot cannot see a 6-12 h trunk repair draining a 3,000 m3 tank.

**(c) Zone 3 storage cannot hold its own reorder point.** To ride through a 6 h trunk repair with the design's own demand, T-RH needs a reorder level of 2854 m3. The tank holds 3,000 m3 and its usable volume above dead storage is 2832 m3, which is 7.9 h of mean demand. With a 300 m3 minimum refill volume the reorder point has to be cut to 2700 m3, so the tank enters every trunk repair with less than the lead-time cover the (Q,R) rule asks for. T-RN is the same story with more room: 2832 m3 of usable storage, 11.3 h.

**(d) Two of the seven tanks do nothing in normal operation.** T-Z1 (2,000 m3, 13% of the stated 15,750 m3) never discharges in a normal year: T1 can carry 848 L/s against a zone-1 peak of 123.4 L/s, so the elevated tank only matters when the plant or T1 is lost. T-RE (750 m3) is excluded from the balance by the design itself because it needs a booster that is not in the design, and the simulation keeps it out. The usable storage in daily operation is therefore 13000 m3, not 15,750 m3, and 0.68 days of average demand, not 0.82.

**(e) The plant, not the trunk mains, is the binding constraint.** M500 (294 L/s) and H900 (954 L/s) together can carry 1,248 L/s into the reservoirs; the plant delivers 405 L/s. At the design peak hour the network needs 517.7 L/s, so 112.7 L/s has to come out of storage every peak hour. The tank refill cycle is therefore set by the plant's spare output, not by the pipe sizes, and the reservoir inlets sit open far longer than the (Q,R) design intends.

**(f) T-RH cycles about 2603 times a year.** With R capped at 2700 m3 the refill volume is only 300 m3, so the inlet opens and closes about 7.1 times a day. That is a valve-duty problem, not a supply problem, but it is a consequence of the tank being too small for the reliability target.

## 7. Which failure mode costs the water

Paired runs, same 30 seeds, one failure type switched off at a time:

| scenario | mean shortage h/yr | paired reduction vs base (h/yr) | s.e. | years lower |
|---|---|---|---|---|
| plant outages switched off | 8.4 | +9.1 | 4.1 | 17/30 |
| pipe breaks switched off | 4.6 | +13.0 | 3.7 | 19/30 |
| pump unit failures switched off | 17.8 | -0.2 | 4.2 | 12/30 |

Pipe breaks are the dominant cause (paired reduction 13.0 h/yr), plant outages second (9.1 h/yr), and pump unit failures have no measurable effect at all (0.2 h/yr) because every group is N+1 and one lost unit costs no capacity.

## 8. Sensitivity

| break rate | breaks/yr | shortage h/yr | unserved m3/yr |
|---|---|---|---|
| break x1.0 | 3.9 | 16.3 | 4327 |
| break x2.0 | 7.1 | 22.1 | 4903 |
| break x3.0 | 9.8 | 31.0 | 3082 |
| break x4.0 | 12.2 | 29.2 | 4136 |

| population | shortage h/yr | hours below 1.5 bar (all DMAs) |
|---|---|---|
| pop 85344 | 16.3 | 58 |
| pop 110000 | 39.2 | 489 |
| pop 135000 | 615.4 | 2987 |
| pop 155000 | 2243.2 | 5645 |
| pop 175000 | 4058.1 | 7567 |

| one unit out of service all year | shortage h/yr |
|---|---|
| base | 17.5 |
| unit lost P-01 | 15.9 |
| unit lost P-02 | 15.5 |
| unit lost P-03 | 15.5 |

Conclusions:

* **Break rate** is close to linear in the low range and flattens: 16.3 h/yr at 1x, 22.1 at 2x, 31.0 at 3x, 29.2 at 4x. Each scenario is 10 years, so the spread is wide (sd around 15 h); the direction is clear, the exact slope is not.
* **Population** is the cliff. Up to about 110,000 the network absorbs the growth with little change; between 110,000 and 135,000 the plant's 405 L/s stops being able to refill the reservoirs between peaks and shortage hours go from 39.2 to 615. The design has no headroom beyond its own population.
* **One pump unit lost** changes nothing (15.9, 15.5, 15.5 against a base of 17.5): N+1 redundancy absorbs a single unit, and the exposure is only to a second failure in the same group, which is rare.
* **The DMA-01 question does not matter.** The design file feeds DMA-01 from T-RH (its pump-group peak of 266 L/s includes DMA-01's 34.2) while T-Z1's role note says T-Z1 feeds zone 1 through PRV-06. Both readings were run: 16.1 h/yr with DMA-01 on T-RH against 17.5 h/yr in the base case. The difference is inside the noise, so the base case keeps DMA-01 on the zone-1 network (T1 + T-Z1).

## 9. Assumptions (each one is a parameter the design file does not fix)

| parameter | value | why |
|---|---|---|
| pipe break rate, ductile iron | 0.095 breaks/km/yr | 9.5 breaks/100 km/yr measured for ductile iron in the 1992-93 Canadian municipal survey (NRC Canada, *Water mains break data on different pipe materials*) |
| pipe break rate, PE100 | 0.007 breaks/km/yr | 0.7/100 km/yr for PVC in the same survey, used as a proxy for PE |
| break repair time | exponential, mean 6 h | typical 4-12 h field repair; 2 crews |
| pump unit MTTF / MTTR | 4000 h / 8 h | no maintenance data in the design file |
| plant MTBF / MTTR | 1500 h / 5 h | gives ~29 outage hours a year, the order the simulation produced |
| tank water depth | 4.0 m (3.0 m for T-RE) | the design gives volumes only; the depth sets the level-to-volume mapping |
| dead storage | fire volume 108 m3 + 2% of capacity | the design gives the fire volume but not the sediment allowance |
| day-to-day demand factor | normal, mean 1.0, sd 0.12, clipped 0.80-1.35 | the design gives kmax = 1.3 as a maximum, not a distribution |
| hourly demand noise | lognormal, sigma 0.10 per DMA | the design is deterministic |
| pump shut-off head | 1.30 x design head | standard for a single operating point on a group curve |
| T-Z1 outlet capacity | 68 L/s | 2 x DMA-01 peak; the design gives the tank but not its outlet |
| minimum refill volume Q | 300 m3 | keeps the inlet from chattering |

## 10. Limitations

* No EPANET pressure solve. Pressure comes from the zone HGL, the feeder headloss at the actual flow, and the pump curve. Fire flow is not simulated as an event; the 108 m3 fire volume is held as dead storage.
* The pump head is rated from the tank invert, as the design does (136 m = 100 + 36). The 4 m of drawdown depth is therefore not added to the pressure loss, which makes the pressure results slightly optimistic near an empty tank. The tank-empty failures themselves are modelled conservatively.
* The internal network inside each DMA and the 36 sub-zones are not modelled; a DMA is one demand point at its inlet pressure.
* Breaks are independent Poisson events on 16 segments. A real network has clustered breaks (the Aug 2021 three breaks in eight days) which this model will under-represent.
* The demand profile is one shape for the whole city; commercial and institutional DMAs (the universities, the hospital) do not have their own signature.

## 11. Standby generation (added in v27, not simulated as an asset)

v27 adds Package A - N+1 electrical supply per pump group, 24 h of fuel, ATS and VFD, 30-43 million EGP. The model does not add generators as an asset. Instead the plant-outage process is read as **equipment** failures only (MTBF 1,500 h, MTTR 5 h exponential), on the basis that the design now covers power loss for 24 h of fuel, and a separate scenario runs the recorded power outage instead:

| scenario | shortage h/yr | unserved m3/yr |
|---|---|---|
| base: standby generation covers power loss (equipment outages only) | 17.5 | 4073 |
| power outage 4-16 h (mean 10, the recorded range) with no standby generation | 26.0 | 7199 |

Both rows are 10 years on the same seeds. The difference is what the generation package is worth in water terms; the design's own `outage_matrix` puts it the same way - with generation the 24 h of fuel is the limit, without it the 6,000 m3 of plant storage (7.53 h at average demand) is the limit. If an outage outlasts the fuel, the network falls back on the zone reservoirs and the numbers in section 2 apply.

## 12. What changed from v22 to v27

The only hydraulic change between the two design files is P-05, the zone-1 tank fill pump: 2x25 L/s became 2x70 L/s, because T-Z1 serves all of zone 1 (52.7 L/s average, 123.4 L/s peak) and a 35 L/s duty pump could not refill it. Everything else that moved is text: the generation package, the zone-1 role note, the outage matrix and the plant storage note. The model now reads the pump groups straight from the design file and takes the zone-1 reorder point the design states (1,588 m3) instead of deriving one.

| metric | v22 | v27 | change |
|---|---|---|---|
| hours of shortage per year (mean) | 17.0 | 17.5 | +0.5 |
|   standard deviation | 19.6 | 20.4 | +0.7 |
|   median year | 8.5 | 8.5 | +0.0 |
|   worst year | 80.0 | 81.0 | +1.0 |
| unserved volume per year (m3) | 3988 | 4073 | +85.6 |
| DMA-01 shortage h/yr | 6.5 | 6.5 | +0.0 |
| DMA-02 shortage h/yr | 2.9 | 2.9 | +0.0 |
| DMA-03 shortage h/yr | 3.1 | 3.1 | +0.0 |
| T-Z1 hours at dead storage per year | 1.6 | 1.6 | +0.0 |
| T-Z1 lowest level, mean of years (m3) | 1230 | 1230 | +0.1 |
| T-Z1 inlet cycles per year | 1.4 | 1.2 | -0.2 |
| T-Z1 mean level at valve opening (m3) | 1606 | 1505 | -100.6 |

**Plainly: the P-05 change makes no measurable difference, and the simulation says why.** T-Z1 only draws down when the plant or T1 is out of water, and that is exactly when P-05 has nothing to pump - its source is the same T1. The faster refill therefore happens after the event is already over, so it does not shorten any shortage. Zone 1 is unchanged to one decimal (DMA-01 6.5, DMA-02 2.9, DMA-03 3.1 h/yr in both designs), T-Z1 spends the same 1.6 h/yr at dead storage in both, and the whole-network change (17.0 to 17.5 h/yr) is a fifth of one standard deviation, i.e. noise from the slightly different tank trajectory feeding back through the T1 allocation. The larger reorder-point difference - T-Z1 opening at 1505 m3 in v27 against 1606 m3 in v22 - is also invisible, because the tank never falls to either level outside an outage.

What the 70 L/s pump does buy is a faster recovery of zone-1 storage after an event, and that matters if a second event arrives before the tank refills - which 30 simulated years are too few to sample. It is the right sizing for the job the design gives it (52.7 L/s average against 70 L/s duty, 123.4 L/s peak against 140 L/s installed); it simply does not change the annual water balance.

## 13. Files and how to reproduce

| file | what |
|---|---|
| `model.py` | the SimPy model; `python3 model.py` runs one year and prints a summary |
| `run_all.py` | Monte Carlo, sensitivities, validation and figures; writes `results/results.json` |
| `attribution.py` | paired failure-mode attribution against the same 30 seeds |
| `results/results.json` | every number in this report |
| `figures/*.png` | the five figures |

Runtime: about 110 s for `run_all.py` and 60 s for `attribution.py` on one core.

