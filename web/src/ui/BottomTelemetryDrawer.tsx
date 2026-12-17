import React from 'react';
import { fmtInt, fmtNum } from '../lib/format';
import { sectorLabelAr } from '../lib/incidents';
import type { TimeseriesData } from '../data/types';
import type { CustomSimulationRun } from '../store/useView';

interface TankReserveEntry {
  id: 'PLANT' | 'T-RN' | 'T-RH' | 'T-Z1';
  label: string;
  barCls: string;
  cap: number;
  rOp?: number;
  val: number;
  pct: number;
}

interface BottomTelemetryDrawerProps {
  customRun: CustomSimulationRun | null;
  shortDmasAtHour: Set<string>;
  ts: TimeseriesData | null;
  hIdx: number;
  replayHour: number;
  pMinBar?: number;
  storageInBalance: number;
  tankReserves: TankReserveEntry[];
  demandWindowPath: { line: string; area: string; cursorX: number; cursorY: number } | null;
  onClose: () => void;
}

export const BottomTelemetryDrawer: React.FC<BottomTelemetryDrawerProps> = ({
  customRun,
  shortDmasAtHour,
  ts,
  hIdx,
  replayHour,
  pMinBar,
  storageInBalance,
  tankReserves,
  demandWindowPath,
  onClose,
}) => (
  <div className="studio-card rounded-md p-3">
    <div className="mb-2 flex items-center justify-between border-b border-[#262D3B] pb-1.5">
      <div className="flex items-center gap-3 text-[0.84rem]">
        <span className="font-semibold text-[#E6EDF3]">
          حالة التشغيل الحي — {customRun ? `${customRun.run_id} (${customRun.elapsed_s}s)` : 'المرجع الأساسي'}
        </span>
        {shortDmasAtHour.size > 0 && (
          <span className="rounded border border-rose-500/40 bg-rose-950/80 px-2 py-0.5 text-[0.76rem] font-semibold text-rose-300">
            عجز حالي في: {Array.from(shortDmasAtHour).map(sectorLabelAr).join('، ')}
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onClose}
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

      <div data-src="results.monte_carlo.tanks.{cap,dead,min_mean} & qr_setpoints.R_op" className="px-1">
        <div className="mb-1 flex items-center justify-between">
          <div className="text-xs font-semibold text-[#E6EDF3]">
            مناسيب الخزانات عند الساعة {fmtInt(replayHour)}
          </div>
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
                <div className={`h-full transition-all ${tk.barCls}`} style={{ width: `${tk.pct}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  </div>
);
