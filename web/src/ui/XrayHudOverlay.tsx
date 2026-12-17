import React, { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { LoadedDataset } from '../data/types';
import { fmtInt, fmtNum } from '../lib/format';
import { extractSimIncidents } from '../lib/incidents';
import { useView } from '../store/useView';

interface XrayHudOverlayProps {
  data: LoadedDataset;
}

const TANK_META: { id: string; tsKey: 'T-RN' | 'T-RH' | 'T-Z1' | null; title: string }[] = [
  { id: 'T-RN', tsKey: 'T-RN', title: 'الدائري' },
  { id: 'T-RE', tsKey: null, title: 'الشرقي' },
  { id: 'T-RH', tsKey: 'T-RH', title: 'الرحاب' },
  { id: 'T-Z1', tsKey: 'T-Z1', title: 'برج Z1' },
];

export const XrayHudOverlay: React.FC<XrayHudOverlayProps> = ({ data }) => {
  const {
    mapStyle,
    activeTab,
    bottomDrawerOpen,
    xrayOptions,
    toggleXrayOption,
    replayHour,
    crews,
    simActivated,
    customRun,
    selectAsset,
    flyToLatLon,
  } = useView(
    useShallow((s) => ({
      mapStyle: s.mapStyle,
      activeTab: s.activeTab,
      bottomDrawerOpen: s.bottomDrawerOpen,
      xrayOptions: s.xrayOptions,
      toggleXrayOption: s.toggleXrayOption,
      replayHour: s.replayHour,
      crews: s.crews,
      simActivated: s.simActivated,
      customRun: s.customRun,
      selectAsset: s.selectAsset,
      flyToLatLon: s.flyToLatLon,
    })),
  );

  const hasSimResults = simActivated || customRun !== null;
  const mc = customRun?.monte_carlo ?? data.results.monte_carlo;
  const ts = hasSimResults ? (customRun?.timeseries ?? data.timeseries) : null;
  const hIdx = ts && ts.hourly.t.length > 0 ? Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(replayHour))) : -1;

  const tankGauges = useMemo(() => {
    return TANK_META.map((tm) => {
      const designTank = data.design.tanks.find((t) => t.id === tm.id);
      const cap = designTank?.m3 ?? 1;
      const mcTank = mc.tanks[tm.id];
      const liveLvl = hIdx >= 0 && tm.tsKey ? ts?.hourly.tanks[tm.tsKey]?.[hIdx] : undefined;
      const vol = typeof liveLvl === 'number' ? liveLvl : (mcTank?.min_mean ?? cap * 0.65);
      const pct = Math.max(5, Math.min(100, (vol / Math.max(1, cap)) * 100));
      return {
        ...tm,
        cap,
        vol,
        pct,
        lat: designTank?.lat ?? 27.2606,
        lon: designTank?.lon ?? 31.2949,
      };
    });
  }, [data.design.tanks, hIdx, mc.tanks, ts]);

  const activeBreaks = useMemo(() => {
    if (!hasSimResults || !ts) return 0;
    const incidents = extractSimIncidents(ts);
    const h = Math.round(replayHour);
    return incidents.filter(
      (inc) => inc.kind === 'break' && h >= Math.floor(inc.t) && h <= Math.ceil(inc.t + Math.max(1, inc.duration_h)),
    ).length;
  }, [hasSimResults, replayHour, ts]);

  if (mapStyle !== 'xray') return null;

  return (
    <>
      {/* Top-Center Glowing Sub-Surface X-Ray Status Banner */}
      <div className="pointer-events-none fixed inset-x-0 top-[3.75rem] z-20 flex justify-center px-4">
        <div className="xray-scan-badge pointer-events-auto flex flex-wrap items-center gap-2 rounded-full px-3.5 py-1 text-[0.76rem]">
          <span className="flex items-center gap-1.5 font-mono-num font-bold tracking-wider text-[#38BDF8]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#22D3EE] shadow-[0_0_8px_#22D3EE]" />
            [ X-RAY SUB-SURFACE MODE: ACTIVE ]
          </span>
          <span className="hidden h-3 w-px bg-[#38BDF8]/30 sm:inline-block" />
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => toggleXrayOption('wireframeBuildings')}
              className={`cursor-pointer rounded px-2 py-0.5 font-medium transition ${
                xrayOptions.wireframeBuildings
                  ? 'border border-[#38BDF8]/60 bg-[#0EA5E9]/20 text-[#E0F2FE]'
                  : 'border border-transparent text-[#7DD3FC]/55 hover:text-[#E0F2FE]'
              }`}
            >
              هيكل المباني
            </button>
            <button
              type="button"
              onClick={() => toggleXrayOption('extrudeAreas')}
              className={`cursor-pointer rounded px-2 py-0.5 font-medium transition ${
                xrayOptions.extrudeAreas
                  ? 'border border-[#38BDF8]/60 bg-[#0EA5E9]/20 text-[#E0F2FE]'
                  : 'border border-transparent text-[#7DD3FC]/55 hover:text-[#E0F2FE]'
              }`}
            >
              كتل الأحياء 3D
            </button>
            <button
              type="button"
              onClick={() => toggleXrayOption('depthGlow')}
              className={`cursor-pointer rounded px-2 py-0.5 font-medium transition ${
                xrayOptions.depthGlow
                  ? 'border border-[#38BDF8]/60 bg-[#0EA5E9]/20 text-[#E0F2FE]'
                  : 'border border-transparent text-[#7DD3FC]/55 hover:text-[#E0F2FE]'
              }`}
            >
              إضاءة التدفق
            </button>
          </div>
          <span dir="ltr" className="font-mono-num hidden rounded border border-[#38BDF8]/30 bg-[#020817]/70 px-1.5 py-0.5 text-[0.68rem] text-[#7DD3FC] md:inline-block">
            DEPTH: -2.5m..-8.5m
          </span>
        </div>
      </div>

      {/* Bottom Holographic X-Ray Cutaway Tanks + Sub-Surface Pipe Legend Strip */}
      {activeTab !== 'analytics' && !(activeTab === 'operations' && bottomDrawerOpen) && (
        <div
          className={`pointer-events-none fixed inset-x-0 z-20 flex justify-center px-3 ${
            activeTab === 'operations' ? 'bottom-[4.25rem]' : 'bottom-3'
          }`}
        >
          <div className="xray-scan-badge pointer-events-auto flex max-w-[960px] items-center gap-3 rounded-xl px-3 py-1.5 text-[0.76rem] text-[#E0F2FE]">
            {/* 4 Cutaway Glowing X-Ray Water Tank Cylinders */}
            <div className="flex items-center gap-2">
              {tankGauges.map((tg) => (
                <button
                  key={tg.id}
                  type="button"
                  onClick={() => {
                    selectAsset(tg.id, 'tank');
                    flyToLatLon(tg.lat, tg.lon, 15.8);
                  }}
                  title={`${tg.id}: ${fmtInt(tg.vol)} / ${fmtInt(tg.cap)} m³`}
                  className="group flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#38BDF8]/30 bg-[#031024]/80 px-2 py-1 transition hover:border-[#38BDF8]"
                >
                  <div className="relative h-7 w-4 overflow-hidden rounded-sm border border-[#38BDF8]/70 bg-[#020916]">
                    <div
                      style={{ height: `${tg.pct}%` }}
                      className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0284C7] via-[#0EA5E9] to-[#67E8F9] shadow-[0_0_8px_#22D3EE]"
                    />
                  </div>
                  <div className="leading-tight text-right">
                    <div dir="ltr" className="font-mono-num text-[0.68rem] font-bold text-[#7DD3FC]">
                      {tg.id}
                    </div>
                    <div className="text-[0.68rem] font-semibold text-white">{tg.title}</div>
                    <div dir="ltr" className="font-mono-num text-[8px] text-[#BAE6FD]">
                      {fmtNum(tg.pct, 0)}%
                    </div>
                  </div>
                </button>
              ))}
            </div>

            <div className="hidden h-8 w-px bg-[#38BDF8]/25 lg:block" />

            {/* Sub-Surface Line Legend & Emergency Crew Telemetry */}
            <div className="hidden items-center gap-2.5 lg:flex">
              <div className="flex items-center gap-2 text-[0.68rem]">
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-3 rounded-full bg-[#00F5FF] shadow-[0_0_6px_#00F5FF]" />
                  عكرة
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-3 rounded-full bg-[#0095FF] shadow-[0_0_6px_#0095FF]" />
                  T1
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-3 rounded-full bg-[#FF4500] shadow-[0_0_6px_#FF4500]" />
                  M500
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-1.5 w-3 rounded-full bg-[#FFE600] shadow-[0_0_6px_#FFE600]" />
                  H900
                </span>
              </div>
              <div className="h-4 w-px bg-[#38BDF8]/25" />
              <div className="flex items-center gap-1.5 rounded border border-[#38BDF8]/30 bg-[#031024]/80 px-2 py-0.5 text-[0.68rem]">
                <span className="text-[#7DD3FC]">الفرق:</span>
                <strong className="font-mono-num text-white">{crews}</strong>
                {activeBreaks > 0 && (
                  <span className="mr-1 rounded bg-rose-500/25 px-1.5 py-0.5 font-semibold text-rose-300">
                    {activeBreaks} كسر نشط
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
