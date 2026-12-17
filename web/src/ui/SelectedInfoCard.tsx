import React from 'react';
import type { LoadedDataset } from '../data/types';
import { fmtInt, fmtNum } from '../lib/format';
import { useView } from '../store/useView';

export const HAYY_COLOR_HEX: Record<string, string> = {
  'الحي الأول': '#0EA5E9',
  'الحي الثاني': '#A855F7',
  'الحي الثالث': '#F59E0B',
  'الحي الخامس': '#EC4899',
  'المرحلة الثانية': '#10B981',
  'مركز المدينة': '#F43F5E',
  'المنطقة الإقليمية': '#6366F1',
};

const TANK_TYPE_AR: Record<string, string> = {
  ground: 'خزان أرضي',
  elevated: 'خزان علوي',
  tower: 'خزان عالي على برج',
};

interface SelectedInfoCardProps {
  data: LoadedDataset;
  onClose?: () => void;
  compact?: boolean;
}

export const SelectedInfoCard: React.FC<SelectedInfoCardProps> = ({ data, onClose, compact }) => {
  const selectedId = useView((s) => s.selectedId);
  const selectedKind = useView((s) => s.selectedKind);
  const selectAsset = useView((s) => s.selectAsset);
  const setFocusAreaId = useView((s) => s.setFocusAreaId);
  const setFocusHayy = useView((s) => s.setFocusHayy);
  const simActivated = useView((s) => s.simActivated);
  const customRun = useView((s) => s.customRun);

  if (!selectedId) return null;

  const hasSimResults = simActivated || customRun !== null;
  const mc = customRun?.monte_carlo ?? data.results.monte_carlo;

  // Resolve real area directly OR via linked design_district_id (when user clicks DIST-# / BR-#)
  const resolvedDistId = selectedId.startsWith('DIST-')
    ? Number(selectedId.replace('DIST-', ''))
    : selectedId.startsWith('BR-')
      ? Number(selectedId.replace('BR-', ''))
      : null;

  const selectedArea =
    data.areas.find((a) => a.id === selectedId) ??
    (resolvedDistId !== null
      ? data.areas.find((a) => a.design_district_id === resolvedDistId) ?? null
      : null);

  const areaDistId = selectedArea?.design_district_id ?? resolvedDistId;
  const selectedDist =
    areaDistId !== null ? data.design.districts.find((d) => d.id === areaDistId) ?? null : null;
  const selectedDistSim =
    selectedDist && hasSimResults && mc.districts
      ? mc.districts[String(selectedDist.id)]
      : undefined;

  const selectedTank = data.design.tanks.find((t) => t.id === selectedId) ?? null;
  const selectedTankKey = selectedTank
    ? selectedTank.id === 'T-G1' || selectedTank.id === 'T-G2'
      ? 'PLANT'
      : selectedTank.id
    : null;
  const selectedTankSim = selectedTankKey && hasSimResults ? mc.tanks[selectedTankKey] : undefined;
  const selectedSeg = data.derived.segments.find((s) => s.id === selectedId) ?? null;
  const selectedPipe = data.design.pipe_schedule.find((p) => p.id === selectedId) ?? null;
  const selectedPump = data.design.pumps.find((p) => p.id === selectedId) ?? null;
  const selectedPrv = data.design.prvs.find((p) => p.id === selectedId) ?? null;
  const selectedBranchSeg =
    areaDistId !== null ? data.derived.segments.find((s) => s.id === `BR-${areaDistId}`) ?? null : null;

  const isPlant = selectedId === 'PLANT';
  const isIntake = selectedId === 'INTAKE';
  const isAreaOrDist = Boolean(selectedArea || selectedDist || selectedKind === 'area');
  const displayTitle = selectedArea
    ? selectedArea.name_ar
    : selectedDist
      ? selectedDist.name
      : isPlant
        ? 'محطة تنقية المياه الرئيسية (PLANT)'
        : isIntake
          ? 'مأخذ المياه العكرة على النيل (INTAKE)'
          : selectedId;

  const handleClear = () => {
    selectAsset(null, null);
    setFocusAreaId(null);
    onClose?.();
  };

  return (
    <div className={`studio-card-solid rounded-md ${compact ? 'p-2.5' : 'p-3'} text-xs`}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[0.76rem] font-semibold text-[#8B949E]">
          {isAreaOrDist ? 'بطاقة المنطقة' : 'البيانات الفنية للعنصر'}
        </span>
        <div className="flex items-center gap-1">
          {selectedArea && (
            <button
              type="button"
              onClick={() => setFocusHayy(selectedArea.hayy)}
              style={{
                borderColor: `${HAYY_COLOR_HEX[selectedArea.hayy] ?? '#38BDF8'}66`,
                color: HAYY_COLOR_HEX[selectedArea.hayy] ?? '#38BDF8',
              }}
              className="cursor-pointer rounded border bg-[#0E1117] px-1.5 py-0.5 text-[0.68rem] font-semibold hover:brightness-110"
            >
              {selectedArea.hayy}
            </button>
          )}
          {selectedTank?.loc_source && (
            <span dir="ltr" className="rounded bg-[#1E232D] px-1.5 py-0.5 text-[0.68rem] text-[#8B949E]">
              {selectedTank.loc_source}
            </span>
          )}
          {onClose && (
            <button
              type="button"
              aria-label="إغلاق البطاقة"
              onClick={handleClear}
              className="cursor-pointer rounded px-1 text-[0.84rem] text-[#8B949E] hover:bg-[#1E232D] hover:text-white"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="text-sm font-bold text-[#E6EDF3]">{displayTitle}</div>
        {selectedArea?.trunk && (
          <span
            dir="ltr"
            className="font-mono-num shrink-0 rounded bg-[#1E232D] px-1.5 py-0.5 text-[0.76rem] text-[#38BDF8]"
          >
            {selectedArea.trunk}
          </span>
        )}
      </div>

      {selectedArea && (
        <div className="space-y-1.5 text-[0.84rem] text-[#C9D1D9]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded border px-1.5 py-0.5 text-[0.76rem] font-semibold ${
                selectedArea.boundary_status === 'no_published_boundary'
                  ? 'border-amber-500/45 bg-amber-950/50 text-amber-300'
                  : 'border-sky-500/40 bg-sky-950/40 text-sky-300'
              }`}
            >
              {selectedArea.boundary_status === 'no_published_boundary'
                ? 'لا توجد حدود منشورة (No published boundary)'
                : 'حدود متتبعة من مخطط PDF (Traced)'}
            </span>
          </div>

          <p className="text-[0.76rem] leading-relaxed text-[#94A3B8]">{selectedArea.source_note}</p>

          <div className="grid grid-cols-2 gap-1 rounded border border-[#262D3B] bg-[#0E1117] p-1.5 text-[0.76rem]">
            <span>
              الحي: <strong className="text-[#E6EDF3]">{selectedArea.hayy}</strong>
            </span>
            <span>
              الإحداثي:{' '}
              <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
                {selectedArea.lat.toFixed(4)}, {selectedArea.lon.toFixed(4)}
              </strong>
            </span>
            {selectedDist && (
              <>
                <span>
                  السكان: <strong className="font-mono-num text-[#E6EDF3]">{fmtInt(selectedDist.pop)}</strong>
                </span>
                <span>
                  الطلب (ذروة):{' '}
                  <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
                    {selectedDist.q_ph} L/s
                  </strong>
                </span>
                <span>
                  منسوب الأرض:{' '}
                  <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
                    {selectedDist.elev} m
                  </strong>
                </span>
                <span>
                  نطاق الضغط:{' '}
                  <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
                    Zone {selectedDist.zone}
                  </strong>
                </span>
              </>
            )}
            {selectedBranchSeg && (
              <>
                <span>
                  المغذي:{' '}
                  <strong dir="ltr" className="font-mono-num text-[#38BDF8]">
                    DN{selectedBranchSeg.dn_mm}
                  </strong>
                </span>
                <span>
                  طول الفرع:{' '}
                  <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
                    {selectedBranchSeg.length_m ? `${fmtInt(selectedBranchSeg.length_m)} m` : '—'}
                  </strong>
                </span>
              </>
            )}
          </div>

          {selectedDistSim && (
            <div className="rounded border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 p-2 text-[0.76rem] text-[#E6EDF3]">
              <div>
                العجز السنوي:{' '}
                <strong dir="ltr" className="font-mono-num">
                  {fmtNum(selectedDistSim.short_hours_mean, 2)} h/yr
                </strong>{' '}
                · <span dir="ltr" className="font-mono-num">{fmtInt(selectedDistSim.short_m3_mean)} m³</span>
              </div>
              <div>
                انخفاض الضغط:{' '}
                <span dir="ltr" className="font-mono-num">{fmtNum(selectedDistSim.pressure_hours_mean, 1)} h</span> · أدنى{' '}
                <span dir="ltr" className="font-mono-num">{fmtNum(selectedDistSim.min_pressure_mean, 2)} bar</span>
              </div>
            </div>
          )}
        </div>
      )}

      {selectedTank && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-1 text-[0.84rem] text-[#C9D1D9]">
            <span>السعة: <strong dir="ltr" className="font-mono-num">{fmtInt(selectedTank.m3)} m³</strong></span>
            <span>الأرض: <strong dir="ltr" className="font-mono-num">{selectedTank.elev} m</strong></span>
            <span>النوع: <strong>{TANK_TYPE_AR[selectedTank.type] ?? selectedTank.type}</strong></span>
            <span>البرج: <strong dir="ltr" className="font-mono-num">{selectedTank.tower_h ?? 0} m</strong></span>
            <span>TWL: <strong dir="ltr" className="font-mono-num">{selectedTank.twl} m</strong></span>
            <span>HGL: <strong dir="ltr" className="font-mono-num">{selectedTank.hgl} m</strong></span>
          </div>
          {selectedTankSim && (
            <div
              data-src="مناسيب الخزان من نتائج المحاكاة"
              className="rounded border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 p-2 text-[0.76rem] text-[#E6EDF3]"
            >
              <div>
                متوسط الحد الأدنى:{' '}
                <strong dir="ltr" className="font-mono-num">{fmtInt(selectedTankSim.min_mean)} m³</strong>
              </div>
              <div>
                المخزون الميت: <span dir="ltr" className="font-mono-num">{fmtInt(selectedTankSim.dead)} m³</span> · فراغ:{' '}
                <span dir="ltr" className="font-mono-num">{fmtNum(selectedTankSim.pct_empty_years, 1)}%</span>
              </div>
            </div>
          )}
        </div>
      )}

      {(selectedPipe || (selectedSeg && !selectedId.startsWith('BR-'))) && (
        <div className="grid grid-cols-2 gap-1.5 text-[0.84rem] text-[#C9D1D9]">
          <span>القطر: <strong dir="ltr" className="font-mono-num">DN{selectedPipe?.dn_mm ?? selectedSeg?.dn_mm}</strong></span>
          <span>
            الطول:{' '}
            <strong dir="ltr" className="font-mono-num">
              {(selectedPipe?.length_m ?? selectedSeg?.length_m) !== null
                ? `${fmtInt((selectedPipe?.length_m ?? selectedSeg?.length_m) as number)} m`
                : '—'}
            </strong>
          </span>
          <span>من: <strong dir="ltr" className="font-mono-num">{selectedPipe?.from ?? selectedSeg?.from}</strong></span>
          <span>إلى: <strong dir="ltr" className="font-mono-num">{selectedPipe?.to ?? selectedSeg?.to}</strong></span>
        </div>
      )}

      {selectedPump && (
        <div className="space-y-1 text-[0.84rem] text-[#C9D1D9]">
          <div className="grid grid-cols-2 gap-1">
            <span>الوحدات: <strong className="font-mono-num">{selectedPump.units}</strong></span>
            <span>نظام التشغيل: <strong dir="ltr" className="font-mono-num">{selectedPump.units - 1}+1</strong></span>
            <span>التصرف: <strong dir="ltr" className="font-mono-num">{selectedPump.q_ls} L/s</strong></span>
            <span>الرفع: <strong dir="ltr" className="font-mono-num">{selectedPump.head_m} m</strong></span>
          </div>
          {selectedPump.note && <div className="text-[0.76rem] text-[#8B949E]">{selectedPump.note}</div>}
        </div>
      )}

      {isPlant && (
        <div className="grid grid-cols-2 gap-1.5 text-[0.84rem] text-[#C9D1D9]">
          <span>
            الطاقة التصميمية:{' '}
            <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
              {fmtInt(data.design.params.plant_m3d)} m³/d
            </strong>
          </span>
          <span>
            التصرف الاسمى:{' '}
            <strong dir="ltr" className="font-mono-num text-[#38BDF8]">
              {fmtNum(data.design.params.plant_ls, 1)} L/s
            </strong>
          </span>
          <span>
            منسوب الأرض:{' '}
            <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
              {data.design.plant.elev} m
            </strong>
          </span>
          <span>
            الإحداثي:{' '}
            <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
              {data.design.plant.lat.toFixed(4)}, {data.design.plant.lon.toFixed(4)}
            </strong>
          </span>
        </div>
      )}

      {isIntake && data.design.intake && (
        <div className="grid grid-cols-2 gap-1.5 text-[0.84rem] text-[#C9D1D9]">
          <span>
            منسوب المأخذ:{' '}
            <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
              {data.design.intake.elev} m
            </strong>
          </span>
          <span>
            الإحداثي:{' '}
            <strong dir="ltr" className="font-mono-num text-[#E6EDF3]">
              {data.design.intake.lat.toFixed(4)}, {data.design.intake.lon.toFixed(4)}
            </strong>
          </span>
        </div>
      )}

      {selectedPrv && (
        <div className="space-y-1 text-[0.84rem] text-[#C9D1D9]">
          <div className="grid grid-cols-2 gap-1">
            <span>الضبط: <strong dir="ltr" className="font-mono-num">{selectedPrv.set_bar} bar</strong></span>
            <span>HGL out: <strong dir="ltr" className="font-mono-num">{selectedPrv.hgl_out} m</strong></span>
            <span>المنسوب: <strong dir="ltr" className="font-mono-num">{selectedPrv.elev_valve} m</strong></span>
            <span>من: <strong dir="ltr" className="font-mono-num">{selectedPrv.from_}</strong></span>
          </div>
        </div>
      )}
    </div>
  );
};
