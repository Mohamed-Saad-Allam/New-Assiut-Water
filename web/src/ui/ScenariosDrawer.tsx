import React from 'react';
import type { LoadedDataset } from '../data/types';
import { fmtInt, fmtNum } from '../lib/format';
import type { CustomSimulationRun, SensitivitySelection, SimulationInputParams } from '../store/useView';

export interface MeasuredScenarioItem {
  id: string;
  label: string;
  sel: SensitivitySelection;
  shortH: number;
  params: Partial<SimulationInputParams> | null;
}

interface ScenariosDrawerProps {
  data: LoadedDataset;
  measuredScenarios: MeasuredScenarioItem[];
  scenarioBusyId: string | null;
  scenarioError: string | null;
  activeScenarioId: string | null;
  hasSimResults: boolean;
  customRun: CustomSimulationRun | null;
  sensitivity: SensitivitySelection;
  incidentsCount: number;
  onRunScenario: (sc: MeasuredScenarioItem) => void;
  onClearCustomRun: () => void;
  onOpenSimModal: () => void;
}

export const ScenariosDrawer: React.FC<ScenariosDrawerProps> = ({
  data,
  measuredScenarios,
  scenarioBusyId,
  scenarioError,
  activeScenarioId,
  hasSimResults,
  customRun,
  sensitivity,
  incidentsCount,
  onRunScenario,
  onClearCustomRun,
  onOpenSimModal,
}) => (
  <aside className="studio-card-solid flex w-[276px] flex-col gap-2 rounded-md p-3 2xl:w-[320px]">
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
            onClick={() => onRunScenario(sc)}
            className={`flex w-full cursor-pointer items-center justify-between rounded border px-2.5 py-1.5 text-right text-[0.84rem] transition ${
              isSelected
                ? 'border-[#0EA5E9] bg-[#0EA5E9]/15 font-semibold text-[#38BDF8]'
                : 'border-[#262D3B] bg-[#151A23] text-[#E6EDF3] hover:border-[#3A4559]'
            } ${isBusy ? 'opacity-70' : ''}`}
          >
            <span className="truncate pl-2">{isBusy ? 'جارٍ التشغيل...' : sc.label}</span>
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
          <span>
            تشغيل حي ({customRun.inputs.n_reps} reps · {customRun.elapsed_s}s)
          </span>
          <button type="button" onClick={onClearCustomRun} className="cursor-pointer underline">
            مسح
          </button>
        </div>
        <div className="font-mono-num mt-0.5 text-[#8B949E]">
          Pop {fmtInt(customRun.inputs.population)} · Break {customRun.inputs.break_scale}× · {incidentsCount} أحداث
        </div>
      </div>
    )}

    <button
      type="button"
      onClick={onOpenSimModal}
      className="w-full cursor-pointer rounded border border-[#0EA5E9]/50 bg-[#151A23] py-1.5 text-[0.84rem] font-semibold text-[#38BDF8] transition hover:bg-[#0EA5E9]/10"
    >
      إعداد تشغيل مخصص (SimPy)
    </button>
  </aside>
);
