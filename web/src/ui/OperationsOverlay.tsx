import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LoadedDataset } from '../data/types';
import { METRICS } from '../data/metrics';
import { computeErlangC } from '../lib/erlang';
import { fmtInt, fmtNum } from '../lib/format';
import {
  extractSimIncidents,
  findActiveIncidentAtHour,
  findFirstIncidentHour,
  resolveAssetCoords,
  sectorLabelAr,
  type SimIncident,
} from '../lib/incidents';
import { runCustomSimulationJob } from '../lib/simApi';
import { SelectedInfoCard } from './SelectedInfoCard';
import {
  DEFAULT_SIM_PARAMS,
  useView,
  type SensitivitySelection,
  type SimulationInputParams,
  type ZoneViewKey,
} from '../store/useView';

interface OperationsOverlayProps {
  data: LoadedDataset;
}

const EVENT_KIND_AR: Record<string, string> = {
  break: 'كسر خط',
  plant_out: 'توقف المحطة',
  pump_fail: 'عطل طلمبة',
};

export const OperationsOverlay: React.FC<OperationsOverlayProps> = ({ data }) => {
  const zoneView = useView((s) => s.zoneView);
  const setZoneView = useView((s) => s.setZoneView);
  const isolateZone = useView((s) => s.isolateZone);
  const setIsolateZone = useView((s) => s.setIsolateZone);
  const sensitivity = useView((s) => s.sensitivity);
  const setSensitivity = useView((s) => s.setSensitivity);
  const replayHour = useView((s) => s.replayHour);
  const replayPlaying = useView((s) => s.replayPlaying);
  const simSpeed = useView((s) => s.simSpeed);
  const setReplayHour = useView((s) => s.setReplayHour);
  const setReplayPlaying = useView((s) => s.setReplayPlaying);
  const cycleSimSpeed = useView((s) => s.cycleSimSpeed);
  const followSimCamera = useView((s) => s.followSimCamera);
  const setFollowSimCamera = useView((s) => s.setFollowSimCamera);
  const skipQuietHours = useView((s) => s.skipQuietHours);
  const setSkipQuietHours = useView((s) => s.setSkipQuietHours);
  const bottomDrawerOpen = useView((s) => s.bottomDrawerOpen);
  const setBottomDrawerOpen = useView((s) => s.setBottomDrawerOpen);
  const scenariosDrawerOpen = useView((s) => s.scenariosDrawerOpen);
  const setScenariosDrawerOpen = useView((s) => s.setScenariosDrawerOpen);
  const simActivated = useView((s) => s.simActivated);
  const customRun = useView((s) => s.customRun);
  const setCustomRun = useView((s) => s.setCustomRun);
  const setSimModalOpen = useView((s) => s.setSimModalOpen);
  const flyToPoint = useView((s) => s.flyToPoint);
  const toggleLayer = useView((s) => s.toggleLayer);
  const layers = useView((s) => s.layers);
  const selectedId = useView((s) => s.selectedId);
  const selectAsset = useView((s) => s.selectAsset);
  const setFocusAreaId = useView((s) => s.setFocusAreaId);

  const [scenarioBusyId, setScenarioBusyId] = useState<string | null>(null);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const scenarioAbortRef = useRef<AbortController | null>(null);

  const mc = customRun?.monte_carlo ?? data.results.monte_carlo;
  const ts = customRun?.timeseries ?? data.timeseries;
  const hasSimResults = simActivated || customRun !== null;

  const zonePills: { key: ZoneViewKey; label: string }[] = useMemo(() => {
    const list: { key: ZoneViewKey; label: string }[] = [
      { key: 'full', label: 'الكل' },
      { key: 'zone1', label: 'Z1' },
      { key: 'zone2', label: 'Z2' },
      { key: 'zone3', label: 'Z3' },
    ];
    if (data.design.intake) {
      list.push({ key: 'nile_sector', label: 'INTAKE' });
    }
    return list;
  }, [data.design.intake]);

  const measuredSensRow = useMemo(() => {
    if (!hasSimResults || customRun || sensitivity.group === 'base') return null;
    if (sensitivity.group === 'pop') return data.results.sensitivity_pop[sensitivity.index] ?? null;
    if (sensitivity.group === 'break') return data.results.sensitivity_break[sensitivity.index] ?? null;
    if (sensitivity.group === 'pump') return data.results.sensitivity_pump[sensitivity.index] ?? null;
    if (sensitivity.group === 'power') return data.results.sensitivity_power?.[sensitivity.index] ?? null;
    return null;
  }, [hasSimResults, customRun, sensitivity, data.results]);

  const measuredScenarios = useMemo(() => {
    const basePop = data.results.design_p.pop;
    const items: {
      id: string;
      label: string;
      sel: SensitivitySelection;
      shortH: number;
      params: Partial<SimulationInputParams> | null;
    }[] = [
      {
        id: 'base',
        label: `الأساسي المحفوظ (${fmtInt(basePop)})`,
        sel: { group: 'base', index: 0 },
        shortH: data.results.monte_carlo.shortage_hours.mean,
        params: null,
      },
    ];

    const powerRow = data.results.sensitivity_power?.[0];
    if (powerRow) {
      items.push({
        id: 'power-0',
        label: 'انقطاع كهرباء (بدون مولدات)',
        sel: { group: 'power', index: 0 },
        shortH: powerRow.shortage_hours_mean,
        params: { power_outage: true, n_reps: 2 },
      });
    }

    const midPopIdx = data.results.sensitivity_pop.findIndex((r) => r.label.includes('135'));
    if (midPopIdx >= 0) {
      const r = data.results.sensitivity_pop[midPopIdx];
      items.push({
        id: `pop-${midPopIdx}`,
        label: 'زيادة السكان إلى 135,000',
        sel: { group: 'pop', index: midPopIdx },
        shortH: r.shortage_hours_mean,
        params: { population: 135000, n_reps: 2 },
      });
    }

    if (data.results.sensitivity_break[1]) {
      const r = data.results.sensitivity_break[1];
      items.push({
        id: 'break-1',
        label: 'مضاعفة الكسور (Break ×2)',
        sel: { group: 'break', index: 1 },
        shortH: r.shortage_hours_mean,
        params: { break_scale: 2.0, n_reps: 2 },
      });
    }

    return items;
  }, [data.results]);

  const incidents = useMemo(() => (hasSimResults ? extractSimIncidents(ts) : []), [hasSimResults, ts]);

  // Clean up any in-flight scenario abort controller on unmount
  useEffect(() => {
    return () => scenarioAbortRef.current?.abort();
  }, []);

  const focusIncident = (inc: SimIncident, keepPlaying = false) => {
    setReplayHour(inc.t);
    setReplayPlaying(keepPlaying);
    const coords = resolveAssetCoords(data, inc.asset, inc.dma);
    if (coords) {
      flyToPoint(coords[0], coords[1], 1100);
    }
  };

  const jumpRelativeIncident = (dir: -1 | 1) => {
    if (incidents.length === 0) return;
    let target: SimIncident | undefined;
    if (dir === 1) {
      target = incidents.find((i) => i.t > replayHour) ?? incidents[0];
    } else {
      for (let idx = incidents.length - 1; idx >= 0; idx--) {
        if (incidents[idx].t < replayHour) {
          target = incidents[idx];
          break;
        }
      }
      if (!target) target = incidents[incidents.length - 1];
    }
    if (target) focusIncident(target, false);
  };

  const handleRunScenario = async (sc: (typeof measuredScenarios)[number]) => {
    scenarioAbortRef.current?.abort();
    setScenarioError(null);
    setActiveScenarioId(sc.id);

    if (!sc.params) {
      // Saved baseline (instant load + auto-jump camera to first incident + open live chart)
      setCustomRun(null);
      setSensitivity(sc.sel);
      const startH = findFirstIncidentHour(data.timeseries);
      setReplayHour(startH);
      setReplayPlaying(true);
      setBottomDrawerOpen(true);
      if (!layers.shortageOverlay) toggleLayer('shortageOverlay');
      const baseIncidents = extractSimIncidents(data.timeseries);
      const firstInc = findActiveIncidentAtHour(baseIncidents, startH) ?? baseIncidents[0];
      if (firstInc) {
        const coords = resolveAssetCoords(data, firstInc.asset, firstInc.dma);
        if (coords) flyToPoint(coords[0], coords[1], 1100);
      }
      return;
    }

    const ac = new AbortController();
    scenarioAbortRef.current = ac;
    setScenarioBusyId(sc.id);

    const payload: SimulationInputParams = {
      ...DEFAULT_SIM_PARAMS,
      population: data.results.design_p.pop,
      ...sc.params,
    };

    try {
      const result = await runCustomSimulationJob(payload, undefined, ac.signal);
      if (ac.signal.aborted) return;
      setCustomRun(result);
    } catch (err) {
      if (ac.signal.aborted) return;
      setScenarioError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!ac.signal.aborted) setScenarioBusyId(null);
    }
  };

  const activeCrews =
    customRun?.inputs.n_repair_crews ??
    (typeof data.results.assumptions.n_repair_crews === 'number'
      ? data.results.assumptions.n_repair_crews
      : 0);
  const repairMeanH =
    customRun?.inputs.break_repair_mean_h ??
    (typeof data.results.assumptions.break_repair_mean_h === 'number'
      ? data.results.assumptions.break_repair_mean_h
      : 0);

  const lambda = mc.breaks.mean / Math.max(1, mc.hours_per_rep);
  const mu = repairMeanH > 0 ? 1 / repairMeanH : 0;
  const erlang = useMemo(
    () => (activeCrews > 0 && mu > 0 ? computeErlangC(lambda, mu, activeCrews) : null),
    [lambda, mu, activeCrews],
  );

  const affectedSectors = useMemo(() => {
    if (measuredSensRow) return Math.round(measuredSensRow.shortage_dmas_mean);
    return Object.values(mc.dma).filter((d) => d.short_hours_mean > 0.05).length;
  }, [mc.dma, measuredSensRow]);

  const storageInstalled = useMemo(() => METRICS.storage_installed.compute(data), [data]);
  const storageInBalance = useMemo(() => METRICS.storage_in_balance.compute(data), [data]);

  const tankReserves = useMemo(() => {
    const tankMeta: {
      id: 'PLANT' | 'T-RN' | 'T-RH' | 'T-Z1';
      qrKey: 'RN' | 'RH' | 'Z1' | null;
      label: string;
      barCls: string;
    }[] = [
      { id: 'PLANT', qrKey: null, label: 'PLANT (T-G1/G2)', barCls: 'bg-sky-400' },
      { id: 'T-RN', qrKey: 'RN', label: 'T-RN (الدائري)', barCls: 'bg-cyan-400' },
      { id: 'T-RH', qrKey: 'RH', label: 'T-RH (الرحاب)', barCls: 'bg-emerald-400' },
      { id: 'T-Z1', qrKey: 'Z1', label: 'T-Z1 (برج Z1)', barCls: 'bg-sky-300' },
    ];

    const hIdx = ts && ts.hourly.t.length > 0 ? Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(replayHour))) : -1;
    return tankMeta.flatMap((meta) => {
      const simTank = mc.tanks[meta.id];
      if (!simTank) return [];
      const liveLvl = hIdx >= 0 ? ts?.hourly.tanks[meta.id]?.[hIdx] : undefined;
      const val = typeof liveLvl === 'number' ? liveLvl : simTank.min_mean;
      const pct = simTank.cap > 0 ? Math.round((val / simTank.cap) * 100) : 0;
      const rOp = meta.qrKey ? data.results.qr_setpoints[meta.qrKey]?.R_op : undefined;
      return [{ ...meta, cap: simTank.cap, dead: simTank.dead, rOp, val, pct: Math.max(0, Math.min(100, pct)) }];
    });
  }, [mc.tanks, ts, replayHour, data.results.qr_setpoints]);

  const totalReserveM3 = tankReserves.reduce((a, t) => a + t.val, 0);
  const hIdx = ts && ts.hourly.t.length > 0 ? Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(replayHour))) : 0;

  const activeEmergencyEvents = useMemo(() => {
    if (!hasSimResults || !ts) return [];
    const h = Math.round(replayHour);
    return ts.events.filter((ev) => {
      if (ev.kind !== 'break' && ev.kind !== 'plant_out' && ev.kind !== 'pump_fail') return false;
      const startH = Math.floor(ev.t);
      const endH = Math.ceil(ev.t + Math.max(1, ev.duration_h));
      return h >= startH && h <= endH;
    });
  }, [hasSimResults, ts, replayHour]);

  const shortDmasAtHour = useMemo(() => {
    if (!hasSimResults || !ts || ts.hourly.short_dmas.length === 0) return new Set<string>();
    return new Set(ts.hourly.short_dmas[hIdx] ?? []);
  }, [hasSimResults, ts, hIdx]);

  const demandWindowPath = useMemo(() => {
    if (!hasSimResults || !ts || ts.hourly.demand_ls.length < 2) return null;
    const winStart = Math.max(0, Math.min(ts.hourly.demand_ls.length - 48, hIdx - 24));
    const slice = ts.hourly.demand_ls.slice(winStart, winStart + 48);
    const maxD = Math.max(1, ...slice);
    const minD = Math.min(...slice);
    const span = Math.max(1, maxD - minD);
    const pts = slice.map((v, i) => {
      const x = 8 + (i / Math.max(1, slice.length - 1)) * 284;
      const y = 38 - ((v - minD) / span) * 28;
      return [x, y] as const;
    });
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const area = `${line} L ${pts[pts.length - 1][0].toFixed(1)},43 L ${pts[0][0].toFixed(1)},43 Z`;
    const localIdx = Math.max(0, Math.min(pts.length - 1, hIdx - winStart));
    return { line, area, cursorX: pts[localIdx][0], cursorY: pts[localIdx][1] };
  }, [hasSimResults, ts, hIdx]);

  const displayShortHours = measuredSensRow
    ? measuredSensRow.shortage_hours_mean
    : mc.shortage_hours.mean;
  const displayShortM3 = measuredSensRow ? measuredSensRow.shortage_m3_mean : mc.shortage_m3.mean;
  const displayShortTag = customRun
    ? customRun.run_id
    : measuredSensRow
      ? `n=${measuredSensRow.n}`
      : `n=${mc.n_reps}`;

  const totalHours = ts ? Math.max(1, ts.meta.hours) : mc.hours_per_rep;
  const pMinBar = data.design.params.criteria?.p_worst_customer_min_bar;

  return (
    <div className="pointer-events-none fixed inset-0 top-[3.25rem] z-20 flex flex-col justify-between p-3 text-[#E6EDF3]">
      {/* الصف العلوي: مؤشرات التشغيل + المناطق (يمين) | السيناريوهات (يسار) */}
      <div className="flex items-start justify-between gap-3">
        <div className="pointer-events-auto flex w-[288px] 2xl:w-[336px] 2xl:w-[388px] shrink-0 flex-col gap-2">
          <div className="grid grid-cols-2 gap-1.5">
            {/* مؤشر 1: عجز الإمداد */}
            <div
              data-src={
                !hasSimResults
                  ? 'لم يتم تشغيل محاكاة بعد — البيانات تظهر بعد تشغيل SimPy أو اختيار سيناريو'
                  : customRun
                    ? `customRun.monte_carlo.shortage_hours (${customRun.elapsed_s}s)`
                    : `results.monte_carlo.shortage_hours`
              }
              className="studio-card flex flex-col justify-between rounded-md p-2.5"
            >
              <div className="flex items-center justify-between gap-1 text-[0.76rem] text-[#8B949E]">
                <span className="font-medium">عجز الإمداد</span>
                {hasSimResults && (
                  <span dir="ltr" className="font-mono-num text-[#38BDF8]">
                    {displayShortTag}
                  </span>
                )}
              </div>
              <div className="my-0.5 flex items-baseline gap-1">
                <span dir="ltr" className="font-mono-num text-lg font-bold tracking-tight text-[#E6EDF3]">
                  {hasSimResults ? fmtNum(displayShortHours, 1) : '—'}
                </span>
                <span dir="ltr" className="font-mono-num text-[0.76rem] text-[#6B7686]">h/yr</span>
              </div>
              <div className="text-[0.76rem] text-[#6B7686]">
                {!hasSimResults
                  ? 'بانتظار تشغيل SimPy'
                  : measuredSensRow
                    ? `±${fmtNum(measuredSensRow.shortage_hours_sd, 1)} h`
                    : `وسيط ${fmtNum(mc.shortage_hours.median, 1)} · أقصى ${fmtInt(mc.shortage_hours.max)}h`}
              </div>
            </div>

            {/* مؤشر 2: كمية العجز */}
            <div
              data-src={
                !hasSimResults
                  ? 'لم يتم تشغيل محاكاة بعد'
                  : 'results/customRun.monte_carlo.shortage_m3'
              }
              className="studio-card flex flex-col justify-between rounded-md p-2.5"
            >
              <div className="flex items-center justify-between gap-1 text-[0.76rem] text-[#8B949E]">
                <span className="font-medium">كمية العجز</span>
                {hasSimResults && (
                  <span className="font-mono-num text-[#8B949E]">
                    {affectedSectors} قطاعات متأثرة
                  </span>
                )}
              </div>
              <div className="my-0.5 flex items-baseline gap-1">
                <span dir="ltr" className="font-mono-num text-lg font-bold tracking-tight text-[#E6EDF3]">
                  {hasSimResults ? fmtInt(displayShortM3) : '—'}
                </span>
                <span dir="ltr" className="font-mono-num text-[0.76rem] text-[#6B7686]">m³</span>
              </div>
              <div className="text-[0.76rem] text-[#6B7686]">
                {hasSimResults
                  ? `كسور ${fmtNum(mc.breaks.mean, 1)} · محطة ${fmtNum(mc.plant_out_hours.mean, 1)}h`
                  : `${data.areas.length} منطقة (${data.design.districts.length} نقطة طلب)`}
              </div>
            </div>

            {/* مؤشر 3: رصيد الخزانات */}
            <div
              data-src={
                hasSimResults && ts
                  ? `timeseries.hourly.tanks[h=${replayHour}]`
                  : `design.tanks (${fmtInt(storageInBalance)} m3 balance)`
              }
              className="studio-card flex flex-col justify-between rounded-md p-2.5"
            >
              <div className="flex items-center justify-between text-[0.76rem] text-[#8B949E]">
                <span className="font-medium">رصيد الخزانات</span>
                <span dir="ltr" className="font-mono-num text-[#38BDF8]">
                  {hasSimResults && ts ? `h${fmtInt(replayHour)}` : 'سعة التوازن'}
                </span>
              </div>
              <div dir="ltr" className="my-0.5 flex items-baseline justify-end gap-1">
                <span className="font-mono-num text-base font-bold text-[#E6EDF3]">
                  {hasSimResults ? fmtInt(totalReserveM3) : fmtInt(storageInBalance)}
                </span>
                <span className="font-mono-num text-[0.76rem] text-[#6B7686]">
                  m³
                </span>
              </div>
              <div className="text-[0.76rem] text-[#6B7686]">
                المركب {fmtInt(storageInstalled)} m³
              </div>
            </div>

            {/* مؤشر 4: أعطال الشبكة */}
            <div
              data-src={
                hasSimResults
                  ? 'monte_carlo.break_hours.mean & Erlang C'
                  : 'لم يتم تشغيل محاكاة بعد'
              }
              className="studio-card flex flex-col justify-between rounded-md p-2.5"
            >
              <div className="flex items-center justify-between text-[0.76rem] text-[#8B949E]">
                <span className="font-medium">أعطال الشبكة</span>
                <span dir="ltr" className="font-mono-num text-[#8B949E]">
                  {hasSimResults ? `c=${activeCrews}` : `${data.design.pipe_schedule.length} خطوط`}
                </span>
              </div>
              <div className="my-0.5 flex items-baseline gap-1">
                <span dir="ltr" className="font-mono-num text-lg font-bold text-[#E6EDF3]">
                  {hasSimResults ? fmtNum(mc.break_hours.mean, 1) : '—'}
                </span>
                <span dir="ltr" className="font-mono-num text-[0.76rem] text-[#6B7686]">h/yr</span>
              </div>
              <div className="text-[0.76rem] text-[#6B7686]">
                {!hasSimResults
                  ? 'بانتظار تشغيل SimPy'
                  : erlang
                    ? `ρ ${fmtNum(erlang.rho * 100, 1)}% · ${(erlang.wqHours * 60).toFixed(1)}m`
                    : `وسيط ${fmtNum(mc.break_hours.median, 1)}h`}
              </div>
            </div>
          </div>

          {/* شريط المناطق */}
          <div className="studio-card flex items-center justify-between gap-1 rounded-md p-1">
            <div className="flex items-center gap-0.5">
              {zonePills.map((zp) => {
                const active = zoneView === zp.key;
                return (
                  <button
                    key={zp.key}
                    type="button"
                    onClick={() => setZoneView(zp.key)}
                    className={`cursor-pointer rounded-sm px-2 py-1 text-[0.76rem] transition ${
                      active
                        ? 'bg-[#0284C7] font-semibold text-white'
                        : 'text-[#8B949E] hover:bg-[#1C222D] hover:text-[#E6EDF3]'
                    }`}
                  >
                    {zp.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setIsolateZone(!isolateZone)}
              title="عزل النطاق المحدد على الخريطة"
              aria-pressed={isolateZone}
              className={`flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-[0.76rem] transition ${
                isolateZone
                  ? 'border border-[#0EA5E9] bg-[#0EA5E9]/15 font-semibold text-[#38BDF8]'
                  : 'text-[#8B949E] hover:bg-[#1C222D] hover:text-[#E6EDF3]'
              }`}
            >
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                {isolateZone ? (
                  <>
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </>
                ) : (
                  <>
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                  </>
                )}
              </svg>
              <span>عزل</span>
            </button>
          </div>
        </div>

        {/* قائمة السيناريوهات الحية */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5">
          <button
            type="button"
            onClick={() => setScenariosDrawerOpen(!scenariosDrawerOpen)}
            className="studio-card flex cursor-pointer items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium text-[#E6EDF3] transition hover:border-[#3A4559]"
          >
            <span>{scenarioBusyId ? 'جارٍ تشغيل السيناريو...' : 'السيناريوهات'}</span>
            <span dir="ltr" className="font-mono-num text-[0.84rem] font-semibold text-[#38BDF8]">
              {hasSimResults ? `${fmtNum(displayShortHours, 1)} h` : 'اختر'}
            </span>
            <svg
              className={`h-3 w-3 text-[#8B949E] transition-transform ${scenariosDrawerOpen ? 'rotate-180' : ''}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>

          {scenariosDrawerOpen && (
            <aside className="studio-card-solid flex w-[276px] 2xl:w-[320px] flex-col gap-2 rounded-md p-3">
              <div className="flex items-center justify-between text-[0.76rem] font-semibold text-[#8B949E]">
                <span>تشغيل سيناريو حي على SimPy</span>
                <span dir="ltr" className="font-mono-num">
                  {customRun ? customRun.run_id : data.results.design_version ?? data.design.params.version}
                </span>
              </div>

              <div data-src="run_custom.py scenarios & results.json reference" className="space-y-1">
                {measuredScenarios.map((sc) => {
                  const isBusy = scenarioBusyId === sc.id;
                  const isSelected =
                    hasSimResults &&
                    (activeScenarioId === sc.id ||
                      (!customRun &&
                        sensitivity.group === sc.sel.group &&
                        sensitivity.index === sc.sel.index));
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleRunScenario(sc)}
                      className={`flex w-full cursor-pointer items-center justify-between rounded border px-2.5 py-1.5 text-right text-[0.84rem] transition ${
                        isSelected
                          ? 'border-[#0EA5E9] bg-[#0EA5E9]/15 font-semibold text-[#38BDF8]'
                          : 'border-[#262D3B] bg-[#151A23] text-[#E6EDF3] hover:border-[#3A4559]'
                      } ${isBusy ? 'opacity-70' : ''}`}
                    >
                      <span className="truncate pl-2">
                        {isBusy ? 'جارٍ التشغيل...' : sc.label}
                      </span>
                      <span dir="ltr" className="font-mono-num shrink-0 font-semibold">
                        {fmtNum(sc.shortH, 1)} h
                      </span>
                    </button>
                  );
                })}
              </div>

              {scenarioError && (
                <div className="rounded border border-rose-500/40 bg-rose-950/50 px-2 py-1 text-[0.76rem] text-rose-300">
                  {scenarioError}
                </div>
              )}

              {customRun && (
                <div className="rounded border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 p-2 text-[0.76rem] text-[#E6EDF3]">
                  <div className="flex items-center justify-between font-semibold text-[#38BDF8]">
                    <span>تشغيل حي ({customRun.inputs.n_reps} reps · {customRun.elapsed_s}s)</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomRun(null);
                        setActiveScenarioId(null);
                      }}
                      className="cursor-pointer underline"
                    >
                      مسح
                    </button>
                  </div>
                  <div className="font-mono-num mt-0.5 text-[#8B949E]">
                    Pop {fmtInt(customRun.inputs.population)} · Break {customRun.inputs.break_scale}× · {incidents.length} أحداث
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setSimModalOpen(true)}
                className="w-full cursor-pointer rounded border border-[#0EA5E9]/50 bg-[#151A23] py-1.5 text-[0.84rem] font-semibold text-[#38BDF8] transition hover:bg-[#0EA5E9]/10"
              >
                إعداد تشغيل مخصص (SimPy)
              </button>
            </aside>
          )}

          {selectedId && (
            <div className="w-[292px] 2xl:w-[340px]">
              <SelectedInfoCard
                data={data}
                compact
                onClose={() => {
                  selectAsset(null, null);
                  setFocusAreaId(null);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {/* الشريط السفلي */}
      <div className="pointer-events-auto flex flex-col gap-1.5">
        {bottomDrawerOpen && hasSimResults && (
          <div className="studio-card rounded-md p-3">
            <div className="mb-2 flex items-center justify-between border-b border-[#262D3B] pb-1.5">
              <div className="flex items-center gap-3 text-[0.84rem]">
                <span className="font-semibold text-[#E6EDF3]">
                  حالة التشغيل الحي — {customRun ? `${customRun.run_id} (${customRun.elapsed_s}s)` : 'المرجع الأساسي'}
                </span>
                {shortDmasAtHour.size > 0 && (
                  <span className="rounded bg-rose-950/80 px-2 py-0.5 text-[0.76rem] font-semibold text-rose-300 border border-rose-500/40">
                    عجز حالي في: {Array.from(shortDmasAtHour).map(sectorLabelAr).join('، ')}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBottomDrawerOpen(false)}
                className="cursor-pointer rounded px-2 py-0.5 text-[0.76rem] text-[#8B949E] hover:bg-[#1C222D] hover:text-white"
              >
                إخفاء
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div data-src="timeseries.hourly.demand_ls[h]" className="px-1">
                <div className="mb-1 flex items-center justify-between">
                  <div className="text-xs font-semibold text-[#E6EDF3]">منحنى الطلب (48h)</div>
                  <div className="flex items-center gap-2 text-[0.76rem] text-[#8B949E]">
                    {ts && (
                      <span dir="ltr" className="font-mono-num">
                        {fmtNum(ts.hourly.demand_ls[hIdx] ?? 0, 1)} L/s · {shortDmasAtHour.size} short
                      </span>
                    )}
                    {pMinBar !== undefined && (
                      <span dir="ltr" className="font-mono-num text-[#38BDF8]">
                        P &lt; {pMinBar} bar
                      </span>
                    )}
                  </div>
                </div>
                {demandWindowPath ? (
                  <svg viewBox="0 0 300 50" className="h-11 w-full overflow-visible" aria-hidden="true">
                    <line x1="0" y1="43" x2="300" y2="43" stroke="#262D3B" strokeWidth="1" />
                    <path d={demandWindowPath.area} fill="rgba(14, 165, 233, 0.14)" />
                    <path d={demandWindowPath.line} fill="none" stroke="#38BDF8" strokeWidth="1.6" />
                    <line
                      x1={demandWindowPath.cursorX}
                      y1="3"
                      x2={demandWindowPath.cursorX}
                      y2="45"
                      stroke="#E6EDF3"
                      strokeWidth="1"
                      strokeDasharray="2,2"
                    />
                    <circle
                      cx={demandWindowPath.cursorX}
                      cy={demandWindowPath.cursorY}
                      r="2.8"
                      fill="#38BDF8"
                      stroke="#0E1117"
                      strokeWidth="1.2"
                    />
                  </svg>
                ) : (
                  <div className="flex h-11 items-center justify-center text-[0.76rem] text-[#6B7686]">
                    لا توجد بيانات زمنية
                  </div>
                )}
              </div>

              <div
                data-src="results.monte_carlo.tanks.{cap,dead,min_mean} & qr_setpoints.R_op"
                className="px-1"
              >
                <div className="mb-1 flex items-center justify-between">
                  <div className="text-xs font-semibold text-[#E6EDF3]">مناسيب الخزانات عند الساعة {fmtInt(replayHour)}</div>
                  <span dir="ltr" className="font-mono-num text-[0.76rem] text-[#8B949E]">
                    {fmtInt(storageInBalance)} m³ Bal
                  </span>
                </div>
                <div className="space-y-1 text-[0.76rem]">
                  {tankReserves.slice(1).map((tk) => (
                    <div key={tk.id}>
                      <div className="mb-0.5 flex justify-between">
                        <span className="font-medium text-[#E6EDF3]">
                          {tk.label}
                          {tk.rOp !== undefined && (
                            <span dir="ltr" className="font-mono-num mr-1 text-[0.68rem] text-[#6B7686]">
                              (R={fmtInt(tk.rOp)})
                            </span>
                          )}
                        </span>
                        <span dir="ltr" className="font-mono-num text-[#8B949E]">
                          {tk.pct}% ({fmtInt(tk.val)} / {fmtInt(tk.cap)} m³)
                        </span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-sm bg-[#1E232D]">
                        <div
                          className={`h-full transition-all ${tk.barCls}`}
                          style={{ width: `${tk.pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* شريط العرض الزمني + التنقل السريع للأعطال */}
        <div className="studio-card flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-1.5">
          {!hasSimResults ? (
            <>
              <div className="flex items-center gap-2 text-xs text-[#8B949E]">
                <span>لم يتم تشغيل محاكاة بعد — شغّل <strong className="text-[#E6EDF3]">SimPy</strong> أو اختر سيناريو لمشاهدة الأحداث على الخريطة</span>
              </div>
              <button
                type="button"
                onClick={() => setSimModalOpen(true)}
                className="cursor-pointer rounded border border-[#0EA5E9]/50 bg-[#151A23] px-2.5 py-1 text-[0.84rem] font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/10"
              >
                تشغيل SimPy
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5">
                <span dir="ltr" className="font-mono-num text-xs font-bold text-[#E6EDF3]">
                  h {fmtInt(replayHour)}
                </span>
                {ts ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setReplayPlaying(!replayPlaying)}
                      className="cursor-pointer rounded bg-[#0284C7] px-2.5 py-1 text-[0.84rem] font-semibold text-white transition hover:bg-[#0369A1]"
                    >
                      {replayPlaying ? 'إيقاف' : 'تشغيل'}
                    </button>
                    <button
                      type="button"
                      onClick={cycleSimSpeed}
                      className="font-mono-num cursor-pointer rounded border border-[#262D3B] bg-[#151A23] px-2 py-1 text-[0.84rem] font-semibold text-[#E6EDF3] hover:bg-[#1C222D]"
                    >
                      {simSpeed}x
                    </button>

                      <button
                        type="button"
                        onClick={() => setFollowSimCamera(!followSimCamera)}
                        aria-pressed={followSimCamera}
                        title="تحريك الكاميرا تلقائياً إلى موقع الكسر أو العطل أثناء المحاكاة الحية"
                        className={`cursor-pointer rounded border px-2 py-1 text-[0.76rem] font-semibold transition ${
                          followSimCamera
                            ? 'border-[#0EA5E9] bg-[#0EA5E9]/20 text-[#38BDF8]'
                            : 'border-[#262D3B] bg-[#151A23] text-[#8B949E] hover:text-white'
                        }`}
                      >
                        تتبع الكاميرا
                      </button>
                      <button
                        type="button"
                        onClick={() => setSkipQuietHours(!skipQuietHours)}
                        aria-pressed={skipQuietHours}
                        title="تخطي الساعات المستقرة للوصول سريعاً لكل كسر وعطل"
                        className={`hidden cursor-pointer rounded border px-2 py-1 text-[0.76rem] font-medium transition sm:inline-block ${
                          skipQuietHours
                            ? 'border-emerald-500/50 bg-emerald-950/50 text-emerald-300'
                            : 'border-[#262D3B] bg-[#151A23] text-[#8B949E] hover:text-white'
                        }`}
                      >
                        تخطي الهدوء
                      </button>

                      {incidents.length > 0 && (
                      <div className="flex items-center gap-1 border-r border-[#262D3B] pr-1.5">
                        <button
                          type="button"
                          onClick={() => jumpRelativeIncident(-1)}
                          title="الانتقال للعطل أو العجز السابق"
                          className="cursor-pointer rounded border border-[#262D3B] bg-[#151A23] px-2 py-1 text-[0.76rem] text-[#C9D1D9] hover:border-[#0EA5E9] hover:text-white"
                        >
                          السابق
                        </button>
                        <button
                          type="button"
                          onClick={() => jumpRelativeIncident(1)}
                          title="الانتقال للعطل أو العجز التالي والتركيز عليه بالخريطة"
                          className="cursor-pointer rounded border border-[#0EA5E9]/50 bg-[#0EA5E9]/15 px-2 py-1 text-[0.76rem] font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25"
                        >
                          العطل التالي ({incidents.length})
                        </button>
                      </div>
                    )}

                    <span
                      className={`rounded-sm border px-2 py-0.5 text-[0.76rem] font-medium ${
                        activeEmergencyEvents.length > 0 || shortDmasAtHour.size > 0
                          ? 'border-rose-500/45 bg-rose-950/70 text-rose-300'
                          : 'border-[#262D3B] bg-[#151A23] text-[#8B949E]'
                      }`}
                    >
                      {activeEmergencyEvents.length > 0
                        ? `${EVENT_KIND_AR[activeEmergencyEvents[0].kind] ?? activeEmergencyEvents[0].kind}: ${sectorLabelAr(activeEmergencyEvents[0].asset)}`
                        : shortDmasAtHour.size > 0
                          ? `عجز إمداد: ${Array.from(shortDmasAtHour).map(sectorLabelAr).join('، ')}`
                          : 'تشغيل مستقر'}
                    </span>
                  </>
                ) : (
                  <span className="font-mono-num text-[0.76rem] text-amber-300">
                    timeseries.json غير متاح
                  </span>
                )}
              </div>

              {/* Slider + Incident Tick Markers */}
              <div dir="ltr" className="relative flex min-w-[140px] max-w-md flex-1 items-center gap-2">
                <span className="font-mono-num text-[0.76rem] text-[#6B7686]">0h</span>
                <div className="relative flex flex-1 items-center">
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2">
                    {incidents.slice(0, 60).map((inc) => (
                      <span
                        key={inc.id}
                        style={{ left: `${(inc.t / totalHours) * 100}%` }}
                        className={`absolute top-0 h-2.5 w-0.5 -translate-y-0.5 ${
                          inc.kind === 'break' || inc.kind === 'plant_out'
                            ? 'bg-rose-500'
                            : 'bg-amber-400'
                        }`}
                      />
                    ))}
                  </div>
                  <input
                    id="replay-hour-slider"
                    name="replayHour"
                    type="range"
                    min={0}
                    max={ts ? Math.max(0, ts.hourly.t.length - 1) : mc.hours_per_rep - 1}
                    step={1}
                    value={replayHour}
                    disabled={!ts}
                    onChange={(e) => setReplayHour(Number(e.target.value))}
                    aria-label="ساعة العرض الزمني"
                    className="decision-slider relative z-10 bg-transparent"
                  />
                </div>
                <span className="font-mono-num text-[0.76rem] text-[#6B7686]">
                  {fmtInt(totalHours)}h
                </span>
              </div>

              <button
                type="button"
                onClick={() => setBottomDrawerOpen(!bottomDrawerOpen)}
                className="cursor-pointer whitespace-nowrap rounded border border-[#262D3B] bg-[#151A23] px-2.5 py-1 text-[0.76rem] font-medium text-[#E6EDF3] hover:bg-[#1C222D]"
              >
                {bottomDrawerOpen ? 'إخفاء المخطط' : 'تفاصيل الطلب والخزانات'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
