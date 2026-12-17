import React, { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { LoadedDataset } from '../data/types';
import { runCustomSimulationJob } from '../lib/simApi';
import { DEFAULT_SIM_PARAMS, useView, type SimulationInputParams } from '../store/useView';

interface SimulationModalProps {
  data: LoadedDataset;
}

const DISABLE_OPTIONS = [
  { id: 'plant', label: 'استبعاد أعطال المحطة (Plant)' },
  { id: 'breaks', label: 'استبعاد كسور المواسير (Breaks)' },
  { id: 'pumps', label: 'استبعاد أعطال الطلمبات (Pumps)' },
] as const;

const INPUT_CLS =
  'font-mono-num rounded border border-[#2E3748] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-[#E6EDF3] focus:border-[#0EA5E9] focus:outline-none text-left';

export const SimulationModal: React.FC<SimulationModalProps> = ({ data }) => {
  const {
    open,
    setSimModalOpen,
    lastSimParams,
    setLastSimParams,
    simRunning,
    setSimRunning,
    simError,
    setSimError,
    setCustomRun,
    setCrews,
  } = useView(
    useShallow((s) => ({
      open: s.simModalOpen,
      setSimModalOpen: s.setSimModalOpen,
      lastSimParams: s.lastSimParams,
      setLastSimParams: s.setLastSimParams,
      simRunning: s.simRunning,
      setSimRunning: s.setSimRunning,
      simError: s.simError,
      setSimError: s.setSimError,
      setCustomRun: s.setCustomRun,
      setCrews: s.setCrews,
    })),
  );

  const baselineDefaults = useMemo<SimulationInputParams>(() => {
    const a = data.results.assumptions;
    return {
      population: data.results.design_p.pop,
      break_scale: 1.0,
      n_repair_crews: typeof a.n_repair_crews === 'number' ? a.n_repair_crews : DEFAULT_SIM_PARAMS.n_repair_crews,
      break_repair_mean_h:
        typeof a.break_repair_mean_h === 'number'
          ? a.break_repair_mean_h
          : DEFAULT_SIM_PARAMS.break_repair_mean_h,
      n_reps: Math.min(3, data.results.monte_carlo.n_reps),
      seed: 1,
      hours: data.results.monte_carlo.hours_per_rep,
      warmup: data.results.monte_carlo.warmup_h,
      lost_pump_group: null,
      dma01_on_rh: false,
      power_outage: false,
      disable: [],
    };
  }, [data.results]);

  const [form, setForm] = useState<SimulationInputParams>(lastSimParams);
  const [statusText, setStatusText] = useState<string>('');

  useEffect(() => {
    if (open) {
      setForm(lastSimParams);
    }
  }, [open, lastSimParams]);

  if (!open) return null;

  const update = <K extends keyof SimulationInputParams>(key: K, val: SimulationInputParams[K]) => {
    setForm((prev) => ({ ...prev, [key]: val }));
  };

  const toggleDisable = (id: string) => {
    setForm((prev) => ({
      ...prev,
      disable: prev.disable.includes(id)
        ? prev.disable.filter((d) => d !== id)
        : [...prev.disable, id],
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimRunning(true);
    setSimError(null);
    setLastSimParams(form);
    setCrews(form.n_repair_crews);

    try {
      const result = await runCustomSimulationJob(form, setStatusText);
      setCustomRun(result);
      setSimModalOpen(false);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : String(err));
    } finally {
      setSimRunning(false);
      setStatusText('');
    }
  };

  const handleResetBaseline = () => {
    setForm(baselineDefaults);
    setLastSimParams(baselineDefaults);
    setCrews(baselineDefaults.n_repair_crews);
    setCustomRun(null);
    setSimModalOpen(false);
  };

  const ductileRate = data.results.assumptions.break_rate_ductile_per_km_yr;
  const peRate = data.results.assumptions.break_rate_pe_per_km_yr;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="إعداد وتشغيل SimPy"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="studio-card-solid panel-scroll max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-md p-5 text-[#E6EDF3]"
      >
        <div className="mb-3 flex items-start justify-between border-b border-[#262D3B] pb-3">
          <div>
            <h2 className="text-base font-bold text-[#E6EDF3]">
              إعداد مدخلات المحاكاة — SimPy Engine
            </h2>
            <p className="mt-0.5 text-xs text-[#8B949E]">
              يتم إرسال المدخلات إلى <code dir="ltr" className="font-mono-num text-[#E6EDF3]">simulation/run_custom.py</code> لتشغيل النموذج وإرجاع النتائج الفعلية.
            </p>
          </div>
          <button
            type="button"
            disabled={simRunning}
            onClick={() => setSimModalOpen(false)}
            className="cursor-pointer rounded border border-[#2E3748] bg-[#151A23] px-2.5 py-1 text-xs font-medium text-[#8B949E] hover:text-white"
          >
            إغلاق
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-[#C9D1D9]">
              عدد السكان (التصميمي <span className="font-mono-num">{data.results.design_p.pop.toLocaleString('en-US')}</span>)
            </span>
            <input
              id="sim-pop"
              name="population"
              type="number"
              lang="en"
              dir="ltr"
              min={10000}
              max={500000}
              step={1}
              value={form.population}
              onChange={(e) => update('population', Number(e.target.value))}
              className={INPUT_CLS}
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-[#C9D1D9]">
              مضاعف معدل الأعطال (<span dir="ltr" className="font-mono-num">break_scale</span>)
            </span>
            <input
              id="sim-break-scale"
              name="break_scale"
              type="number"
              lang="en"
              dir="ltr"
              min={0}
              max={20}
              step={0.1}
              value={form.break_scale}
              onChange={(e) => update('break_scale', Number(e.target.value))}
              className={INPUT_CLS}
            />
            {ductileRate !== undefined && peRate !== undefined && (
              <span className="text-[0.76rem] text-[#6B7686]">
                المعدل الأساسي: {String(ductileRate)} Ductile / {String(peRate)} PE /km/yr
              </span>
            )}
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-[#C9D1D9]">
              عدد فرق الصيانة (<span dir="ltr" className="font-mono-num">M/M/c</span>)
            </span>
            <input
              id="sim-crews"
              name="n_repair_crews"
              type="number"
              lang="en"
              dir="ltr"
              min={1}
              max={10}
              step={1}
              value={form.n_repair_crews}
              onChange={(e) => update('n_repair_crews', Number(e.target.value))}
              className={INPUT_CLS}
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-[#C9D1D9]">
              متوسط زمن الإصلاح (ساعة)
            </span>
            <input
              id="sim-repair-h"
              name="break_repair_mean_h"
              type="number"
              lang="en"
              dir="ltr"
              min={0.5}
              max={48}
              step={0.5}
              value={form.break_repair_mean_h}
              onChange={(e) => update('break_repair_mean_h', Number(e.target.value))}
              className={INPUT_CLS}
            />
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-[#C9D1D9]">
              فقد مجموعة طلمبات (N-1)
            </span>
            <select
              id="sim-lost-pump"
              name="lost_pump_group"
              value={form.lost_pump_group ?? ''}
              onChange={(e) => update('lost_pump_group', e.target.value || null)}
              className={INPUT_CLS}
            >
              <option value="">لا يوجد (N+1 كامل)</option>
              {data.design.pumps.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.id} (-1 unit)
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs">
            <span className="font-medium text-[#C9D1D9]">
              التكرارات (1–30) وبذرة العشوائية (Seed)
            </span>
            <div className="flex gap-2">
              <input
                id="sim-n-reps"
                name="n_reps"
                type="number"
                lang="en"
                dir="ltr"
                min={1}
                max={30}
                step={1}
                value={form.n_reps}
                onChange={(e) => update('n_reps', Number(e.target.value))}
                className={`${INPUT_CLS} w-1/2`}
                title="عدد التكرارات"
              />
              <input
                id="sim-seed"
                name="seed"
                type="number"
                lang="en"
                dir="ltr"
                min={1}
                max={9999}
                step={1}
                value={form.seed}
                onChange={(e) => update('seed', Number(e.target.value))}
                className={`${INPUT_CLS} w-1/2`}
                title="Seed"
              />
            </div>
          </label>

          <label className="flex flex-col gap-1 text-xs sm:col-span-2">
            <span className="font-medium text-[#C9D1D9]">
              ساعات الاحتساب وفترة الإحماء (Hours / Warm-up)
            </span>
            <div className="flex gap-2">
              <input
                id="sim-hours"
                name="hours"
                type="number"
                lang="en"
                dir="ltr"
                min={24}
                max={8760}
                step={24}
                value={form.hours}
                onChange={(e) => update('hours', Number(e.target.value))}
                className={`${INPUT_CLS} w-1/2`}
                title="ساعات الاحتساب"
              />
              <input
                id="sim-warmup"
                name="warmup"
                type="number"
                lang="en"
                dir="ltr"
                min={0}
                max={720}
                step={24}
                value={form.warmup}
                onChange={(e) => update('warmup', Number(e.target.value))}
                className={`${INPUT_CLS} w-1/2`}
                title="ساعات الإحماء"
              />
            </div>
          </label>
        </div>

        <div className="mt-3 space-y-2 rounded border border-[#262D3B] bg-[#151A23] p-3 text-xs">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                id="sim-power-outage"
                name="power_outage"
                type="checkbox"
                checked={form.power_outage}
                onChange={(e) => update('power_outage', e.target.checked)}
                className="h-3.5 w-3.5 accent-[#0EA5E9]"
              />
              <span className="text-[#E6EDF3]">
                انقطاع كهرباء بدون مولدات احتياطية
              </span>
            </label>

            <label className="flex cursor-pointer items-center gap-2">
              <input
                id="sim-dma01-rh"
                name="dma01_on_rh"
                type="checkbox"
                checked={form.dma01_on_rh}
                onChange={(e) => update('dma01_on_rh', e.target.checked)}
                className="h-3.5 w-3.5 accent-[#0EA5E9]"
              />
              <span className="text-[#E6EDF3]">
                تغذية القطاع الجنوبي الشرقي عبر خزان T-RH
              </span>
            </label>
          </div>

          <div className="border-t border-[#262D3B] pt-2">
            <div className="mb-1 text-[0.76rem] font-semibold text-[#8B949E]">
              استبعاد نوع العطل (عزل الأسباب)
            </div>
            <div className="flex flex-wrap gap-3">
              {DISABLE_OPTIONS.map((opt) => (
                <label key={opt.id} className="flex cursor-pointer items-center gap-1.5 text-[0.84rem]">
                  <input
                    id={`sim-disable-${opt.id}`}
                    name={`disable_${opt.id}`}
                    type="checkbox"
                    checked={form.disable.includes(opt.id)}
                    onChange={() => toggleDisable(opt.id)}
                    className="h-3.5 w-3.5 accent-[#0EA5E9]"
                  />
                  <span className="text-[#C9D1D9]">{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {statusText && (
          <div className="mt-3 rounded border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 px-3 py-2 text-xs font-medium text-[#38BDF8]">
            {statusText}
          </div>
        )}

        {simError && (
          <div
            role="alert"
            className="mt-3 rounded border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-300"
          >
            {simError}
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-[#262D3B] pt-3">
          <button
            type="button"
            disabled={simRunning}
            onClick={handleResetBaseline}
            className="cursor-pointer rounded border border-[#2E3748] bg-[#151A23] px-3 py-1.5 text-xs font-medium text-[#C9D1D9] hover:text-white"
          >
            استعادة القيم الافتراضية ({data.design.params.version})
          </button>

          <button
            type="submit"
            disabled={simRunning}
            className="grad-purple-magenta cursor-pointer rounded px-5 py-1.5 text-xs font-semibold transition disabled:opacity-60"
          >
            {simRunning ? 'جارٍ تشغيل SimPy...' : 'تشغيل المحاكاة'}
          </button>
        </div>
      </form>
    </div>
  );
};
