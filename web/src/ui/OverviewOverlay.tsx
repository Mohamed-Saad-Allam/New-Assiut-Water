import React, { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { LoadedDataset } from '../data/types';
import { METRICS } from '../data/metrics';
import { fmtInt, fmtNum, fmtPct } from '../lib/format';
import { useView } from '../store/useView';
import { HAYY_COLOR_HEX, SelectedInfoCard } from './SelectedInfoCard';

interface OverviewOverlayProps {
  data: LoadedDataset;
}

const HAYY_ORDER = [
  'الكل',
  'الحي الأول',
  'الحي الثاني',
  'الحي الثالث',
  'الحي الخامس',
  'المرحلة الثانية',
  'مركز المدينة',
  'المنطقة الإقليمية',
] as const;

export const OverviewOverlay: React.FC<OverviewOverlayProps> = ({ data }) => {
  const {
    selectedId,
    selectAsset,
    focusHayy,
    setFocusHayy,
    setFocusAreaId,
    flyToPoint,
    flyToLatLon,
    simActivated,
    customRun,
  } = useView(
    useShallow((s) => ({
      selectedId: s.selectedId,
      selectAsset: s.selectAsset,
      focusHayy: s.focusHayy,
      setFocusHayy: s.setFocusHayy,
      setFocusAreaId: s.setFocusAreaId,
      flyToPoint: s.flyToPoint,
      flyToLatLon: s.flyToLatLon,
      simActivated: s.simActivated,
      customRun: s.customRun,
    })),
  );
  const [rightListTab, setRightListTab] = useState<'areas' | 'nodes'>('areas');

  const hasSimResults = simActivated || customRun !== null;
  const mc = customRun?.monte_carlo ?? data.results.monte_carlo;
  const dp = data.results.design_p;

  const activeHayy = focusHayy ?? 'الكل';

  const filteredAreas = useMemo(() => {
    const list =
      activeHayy === 'الكل' ? data.areas : data.areas.filter((a) => a.hayy === activeHayy);
    return [...list].sort((a, b) => {
      if (a.boundary_status !== b.boundary_status) {
        return a.boundary_status === 'pdf_traced' ? -1 : 1;
      }
      return b.pop - a.pop || a.name_ar.localeCompare(b.name_ar, 'ar');
    });
  }, [data.areas, activeHayy]);

  const tracedCount = useMemo(
    () => data.areas.filter((a) => a.boundary_status === 'pdf_traced').length,
    [data.areas],
  );
  const pointCount = data.areas.length - tracedCount;

  const storageInstalled = useMemo(() => METRICS.storage_installed.compute(data), [data]);
  const storageInBalance = useMemo(() => METRICS.storage_in_balance.compute(data), [data]);
  const peakHourTotal = useMemo(() => METRICS.peak_hour_total.compute(data), [data]);

  const mainAssets = ['MAN-01', 'H900', 'T1-A', 'M500'] as const;

  return (
    <div className="pointer-events-none fixed inset-0 top-[3.25rem] z-20 flex justify-between gap-4 p-3 text-[#E6EDF3]">
      {/* العمود الأيمن: ملخص التصميم + إتاحة الخطوط + مفتاح الأحياء */}
      <div className="pointer-events-auto flex w-[288px] flex-col gap-2 2xl:w-[336px]">
        <div
          data-src="design.params, design.tanks, results.design_p"
          className="studio-card rounded-md p-3"
        >
          <div className="mb-1 text-[0.76rem] font-semibold text-[#8B949E]">
            ملخص المدينة والشبكة (<span dir="ltr" className="font-mono-num">{data.design.params.version}</span>)
          </div>
          <p className="mb-2.5 text-xs leading-relaxed text-[#C9D1D9]">
            {data.areas.length} منطقة ({tracedCount} بحدود متتبعة من المخطط · {pointCount} نقطة بدون حدود منشورة) ·{' '}
            طاقة المحطة {dp.plant_ls} L/s مقابل ذروة {fmtNum(peakHourTotal, 1)} L/s ·{' '}
            خزانات التوازن {fmtInt(storageInBalance)} m³ من إجمالي {fmtInt(storageInstalled)} m³.
          </p>
          <div className="grid grid-cols-2 gap-2 rounded border border-[#262D3B] bg-[#0B0E14] p-2 text-center">
            <div data-src="design.params.pop">
              <div className="font-mono-num text-base font-bold text-[#E6EDF3]">
                {fmtInt(customRun?.inputs.population ?? dp.pop)}
              </div>
              <div className="text-[0.76rem] text-[#8B949E]">السكان (التصميمي)</div>
            </div>
            <div data-src="design.params.plant_m3d">
              <div className="font-mono-num text-base font-bold text-[#38BDF8]">
                {fmtInt(dp.plant_m3d)}
              </div>
              <div className="text-[0.76rem] text-[#8B949E]">طاقة المحطة (m³/day)</div>
            </div>
          </div>
        </div>

        {/* مفتاح ألوان الأحياء والمصادر */}
        <div className="studio-card rounded-md p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[0.76rem] font-semibold text-[#8B949E]">
            <span>توزيع الأحياء والقطاعات</span>
            {activeHayy !== 'الكل' && (
              <button
                type="button"
                onClick={() => setFocusHayy(null)}
                className="cursor-pointer text-[#38BDF8] hover:underline"
              >
                عرض الكل
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {HAYY_ORDER.map((h) => {
              const active = activeHayy === h;
              const col = HAYY_COLOR_HEX[h];
              return (
                <button
                  key={h}
                  type="button"
                  onClick={() => setFocusHayy(h === 'الكل' ? null : h)}
                  className={`flex cursor-pointer items-center gap-1 rounded border px-1.5 py-0.5 text-[0.76rem] transition ${
                    active
                      ? 'border-[#0EA5E9] bg-[#0EA5E9]/15 font-semibold text-white'
                      : 'border-[#262D3B] bg-[#151A23] text-[#C9D1D9] hover:border-[#3A4559]'
                  }`}
                >
                  {col && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: col }} />}
                  <span>{h}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-[#262D3B] pt-1.5 text-[0.68rem] text-[#8B949E]">
            <span>المضلعات: متتبعة من PDF (Traced)</span>
            <span>النقاط: بدون حدود منشورة</span>
          </div>
        </div>

        <div
          data-src="results.monte_carlo.availability_sim"
          className="studio-card rounded-md p-2.5"
        >
          <div className="mb-1.5 flex items-center justify-between text-xs font-semibold text-[#E6EDF3]">
            <span>إتاحة الخطوط الرئيسية</span>
            {!hasSimResults && <span className="text-[0.76rem] font-normal text-[#6B7686]">بعد التشغيل</span>}
          </div>
          <div className="space-y-1.5 text-xs">
            {mainAssets.map((aid) => {
              const av = hasSimResults ? (mc.availability_sim[aid] ?? 1) : 1;
              const pct = av * 100;
              const barColor =
                aid === 'M500'
                  ? 'bg-amber-400'
                  : aid === 'H900'
                    ? 'bg-emerald-400'
                    : aid === 'T1-A'
                      ? 'bg-sky-400'
                      : 'bg-cyan-400';
              return (
                <div key={aid}>
                  <div className="font-mono-num mb-0.5 flex justify-between text-[0.76rem]">
                    <span dir="ltr" className="font-semibold text-[#E6EDF3]">{aid}</span>
                    <span dir="ltr" className="text-[#8B949E]">
                      {hasSimResults ? fmtPct(av, 3) : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-sm bg-[#1E232D]">
                    <div
                      className={`h-full rounded-sm ${hasSimResults ? barColor : 'bg-[#2E3748]'}`}
                      style={{ width: `${hasSimResults ? Math.max(4, pct) : 0}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* العمود الأيسر: قائمة المناطق الحقيقية + بطاقة تفاصيل المنطقة */}
      <div className="pointer-events-auto flex w-[308px] 2xl:w-[356px] flex-col gap-2">
        <div className="studio-card rounded-md p-2.5">
          <div className="mb-2 grid grid-cols-2 gap-1 rounded border border-[#262D3B] bg-[#0E1117] p-0.5 text-[0.84rem] font-medium">
            <button
              type="button"
              onClick={() => setRightListTab('areas')}
              className={`cursor-pointer rounded-sm py-1 transition ${
                rightListTab === 'areas'
                  ? 'bg-[#262D3B] font-semibold text-white'
                  : 'text-[#8B949E] hover:text-white'
              }`}
            >
              الأحياء والمناطق ({filteredAreas.length})
            </button>
            <button
              type="button"
              onClick={() => setRightListTab('nodes')}
              className={`cursor-pointer rounded-sm py-1 transition ${
                rightListTab === 'nodes'
                  ? 'bg-[#262D3B] font-semibold text-white'
                  : 'text-[#8B949E] hover:text-white'
              }`}
            >
              نقاط الطلب ({data.derived.districts.length})
            </button>
          </div>

          {rightListTab === 'areas' ? (
            <div className="panel-scroll max-h-52 space-y-1 overflow-y-auto pl-1 text-[0.84rem]">
              {filteredAreas.map((area) => {
                const active = selectedId === area.id;
                const col = HAYY_COLOR_HEX[area.hayy] ?? '#38BDF8';
                return (
                  <button
                    key={area.id}
                    type="button"
                    onClick={() => {
                      selectAsset(area.id, 'area');
                      setFocusAreaId(area.id);
                      flyToLatLon(
                        area.lat,
                        area.lon,
                        area.boundary_status === 'no_published_boundary' ? 14.8 : 15.6,
                      );
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded border px-2 py-1.5 text-right transition ${
                      active
                        ? 'border-[#0EA5E9] bg-[#0EA5E9]/10'
                        : 'border-[#262D3B] bg-[#151A23] hover:border-[#3A4559]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: col }}
                      />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[#E6EDF3]">{area.name_ar}</div>
                        <div className="truncate text-[0.68rem] text-[#8B949E]">{area.hayy}</div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[0.68rem] font-medium ${
                        area.boundary_status === 'no_published_boundary'
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-sky-500/15 text-sky-300'
                      }`}
                    >
                      {area.boundary_status === 'no_published_boundary' ? 'بدون حدود' : 'PDF'}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div
              data-src="نقاط الطلب الهيدروليكية في الشبكة"
              className="panel-scroll max-h-52 space-y-1 overflow-y-auto pl-1 text-[0.84rem]"
            >
              {data.derived.districts.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    selectAsset(`DIST-${d.id}`, 'district');
                    flyToPoint(d.x, d.z, 900);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between rounded border px-2 py-1 text-right transition ${
                    selectedId === `DIST-${d.id}`
                      ? 'border-[#0EA5E9] bg-[#0EA5E9]/10'
                      : 'border-[#262D3B] bg-[#151A23] hover:border-[#3A4559]'
                  }`}
                >
                  <span className="truncate font-medium text-[#E6EDF3]">
                    <span dir="ltr" className="font-mono-num ml-1 text-[#38BDF8]">#{d.id}</span>
                    <span>{d.name_ar}</span>
                  </span>
                  <span dir="ltr" className="font-mono-num shrink-0 text-[0.76rem] text-[#8B949E]">
                    {d.trunk ?? 'T1'} · {fmtInt(d.pop)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <SelectedInfoCard data={data} />
      </div>
    </div>
  );
};
