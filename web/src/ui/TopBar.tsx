import React, { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { LoadedDataset } from '../data/types';
import { useView, type LayerVisibility, type MainTab } from '../store/useView';

const LiveCoordsReadout: React.FC = React.memo(() => {
  const spanRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const formatCoords = (lat: number, lon: number) => `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`;
    let prev = useView.getState().liveCoords;
    if (spanRef.current) {
      spanRef.current.textContent = formatCoords(prev.lat, prev.lon);
    }
    return useView.subscribe((state) => {
      if (state.liveCoords === prev) return;
      prev = state.liveCoords;
      if (spanRef.current) {
        spanRef.current.textContent = formatCoords(prev.lat, prev.lon);
      }
    });
  }, []);
  return (
    <div ref={spanRef} dir="ltr" className="font-mono-num text-right text-[0.76rem] text-[#8B949E]">
      27.2606°N, 31.2949°E
    </div>
  );
});

interface TopBarProps {
  data: LoadedDataset;
}

const TAB_LABELS: { key: MainTab; label: string }[] = [
  { key: 'overview', label: 'نظرة عامة' },
  { key: 'operations', label: 'التشغيل' },
  { key: 'analytics', label: 'التحليلات' },
];

const LAYER_ITEMS: { key: keyof LayerVisibility; label: string }[] = [
  { key: 'labels', label: 'أسماء المناطق والمعالم (Labels)' },
  { key: 'areas', label: 'حدود الأحياء والمناطق (المخطط)' },
  { key: 'tanks', label: 'الخزانات والأبراج (Tanks)' },
  { key: 'pumps', label: 'محطات الطلمبات (Pumps)' },
  { key: 'prvs', label: 'محابس تخفيض الضغط (PRV)' },
  { key: 'trunks', label: 'الخطوط الرئيسية (Trunks)' },
  { key: 'feeders', label: 'فروع الشبكة الهيدروليكية' },
  { key: 'districts', label: 'غرف دخول الشبكة (50 نقطة)' },
  { key: 'rawMains', label: 'خطوط العكرة (Raw Mains)' },
  { key: 'shortageOverlay', label: 'تدرج العجز الحراري' },
  { key: 'generation', label: 'التوليد الاحتياطي' },
];

export const TopBar: React.FC<TopBarProps> = ({ data }) => {
  const {
    activeTab,
    setActiveTab,
    targetMorphT,
    setTargetMorph,
    mapStyle,
    setMapStyle,
    layers,
    toggleLayer,
    customRun,
    setCustomRun,
    setSimModalOpen,
    simRunning,
    resetAll,
    selectAsset,
    setFocusAreaId,
    flyToLatLon,
  } = useView(
    useShallow((s) => ({
      activeTab: s.activeTab,
      setActiveTab: s.setActiveTab,
      targetMorphT: s.targetMorphT,
      setTargetMorph: s.setTargetMorph,
      mapStyle: s.mapStyle,
      setMapStyle: s.setMapStyle,
      layers: s.layers,
      toggleLayer: s.toggleLayer,
      customRun: s.customRun,
      setCustomRun: s.setCustomRun,
      setSimModalOpen: s.setSimModalOpen,
      simRunning: s.simRunning,
      resetAll: s.resetAll,
      selectAsset: s.selectAsset,
      setFocusAreaId: s.setFocusAreaId,
      flyToLatLon: s.flyToLatLon,
    })),
  );

  const [layersOpen, setLayersOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const searchMatches = trimmedQuery
    ? data.areas
        .filter(
          (a) =>
            a.name_ar.toLowerCase().includes(trimmedQuery) ||
            a.hayy.toLowerCase().includes(trimmedQuery) ||
            a.aliases.some((al) => al.toLowerCase().includes(trimmedQuery)),
        )
        .slice(0, 10)
    : [];

  const handleSelectSearchArea = (area: LoadedDataset['areas'][number]) => {
    selectAsset(area.id, 'area');
    setFocusAreaId(area.id);
    flyToLatLon(area.lat, area.lon, area.boundary_status === 'no_published_boundary' ? 14.8 : 15.6);
    setSearchQuery(area.name_ar);
    setSearchOpen(false);
  };

  const handleTabSwitch = (tab: MainTab) => {
    setActiveTab(tab);
    if (tab === 'overview') {
      setTargetMorph(1);
    } else if (tab === 'operations') {
      setTargetMorph(0);
    }
  };

  return (
    <header className="fixed inset-x-0 top-0 z-40 flex h-[3.25rem] items-center justify-between border-b border-[#262D3B] bg-[#0E1117] px-4 text-[#E6EDF3]">
      {/* Project Name + Live GIS Coords */}
      <div className="flex items-center gap-2.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#2E3748] bg-[#161B24] text-[#0EA5E9]">
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
            <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
          </svg>
        </div>
        <div className="leading-tight">
          <div dir="ltr" className="text-right text-[13px] font-bold tracking-tight text-[#E6EDF3]">
            New Assiut Water Twin
          </div>
          <LiveCoordsReadout />
        </div>
      </div>

      {/* Workspace Tabs */}
      <nav
        aria-label="أقسام النظام"
        className="flex items-center rounded border border-[#262D3B] bg-[#151A23] p-0.5"
      >
        {TAB_LABELS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => handleTabSwitch(tab.key)}
              className={`cursor-pointer rounded-sm px-3.5 py-1 text-xs transition ${
                active
                  ? 'bg-[#262D3B] font-semibold text-white'
                  : 'font-medium text-[#8B949E] hover:text-[#E6EDF3]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Area Search Box (works across all tabs at 1366px & 1920px) */}
      <div className="relative mx-2 hidden max-w-[205px] flex-1 sm:block">
        <input
          id="area-search-input"
          name="areaSearch"
          type="search"
          value={searchQuery}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => window.setTimeout(() => setSearchOpen(false), 160)}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setSearchOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && searchMatches.length > 0) {
              e.preventDefault();
              handleSelectSearchArea(searchMatches[0]);
            } else if (e.key === 'Escape') {
              setSearchOpen(false);
            }
          }}
          placeholder="ابحث عن منطقة أو حي..."
          aria-label="بحث عن منطقة"
          className="h-7 w-full rounded border border-[#262D3B] bg-[#151A23] px-2.5 text-[0.84rem] text-[#E6EDF3] placeholder-[#6B7686] focus:border-[#0EA5E9] focus:outline-none"
        />
        {searchOpen && trimmedQuery.length > 0 && (
          <div className="studio-card-solid absolute inset-x-0 top-8 z-50 max-h-72 overflow-y-auto rounded-md p-1 shadow-xl">
            {searchMatches.length === 0 ? (
              <div className="px-2.5 py-2 text-[0.84rem] text-[#8B949E]">لا توجد منطقة مطابقة</div>
            ) : (
              searchMatches.map((area) => (
                <button
                  key={area.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectSearchArea(area);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-right text-[0.84rem] hover:bg-[#1B212D]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#E6EDF3]">{area.name_ar}</div>
                    <div className="truncate text-[0.68rem] text-[#8B949E]">{area.hayy}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[0.68rem] font-medium ${
                      area.boundary_status === 'no_published_boundary'
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-sky-500/15 text-sky-300'
                    }`}
                  >
                    {area.boundary_status === 'no_published_boundary' ? 'نقطة فقط' : 'PDF'}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Controls & Run SimPy */}
      <div className="flex items-center gap-1.5">
        {customRun && (
          <div className="hidden items-center gap-1 rounded border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 px-2 py-1 text-[0.76rem] font-semibold text-[#38BDF8] xl:flex">
            <span dir="ltr" className="font-mono-num">{customRun.run_id}</span>
            <button
              type="button"
              onClick={() => setCustomRun(null)}
              title="العودة للوضع الافتراضي"
              className="cursor-pointer rounded px-1 text-[#8B949E] hover:text-rose-400"
            >
              ✕
            </button>
          </div>
        )}

        {/* 3D | 2D */}
        <div dir="ltr" className="flex items-center rounded border border-[#262D3B] bg-[#151A23] p-0.5 text-[0.84rem]">
          <button
            type="button"
            onClick={() => setTargetMorph(0)}
            className={`cursor-pointer rounded-sm px-2 py-0.5 font-mono-num transition ${
              targetMorphT === 0
                ? 'bg-[#262D3B] font-bold text-white'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            3D
          </button>
          <button
            type="button"
            onClick={() => setTargetMorph(1)}
            className={`cursor-pointer rounded-sm px-2 py-0.5 font-mono-num transition ${
              targetMorphT === 1
                ? 'bg-[#262D3B] font-bold text-white'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            2D
          </button>
        </div>

        {/* Satellite | Dark | X-Ray */}
        <div dir="ltr" className="flex items-center rounded border border-[#262D3B] bg-[#151A23] p-0.5 text-[0.84rem]">
          <button
            type="button"
            onClick={() => setMapStyle('satellite')}
            className={`cursor-pointer rounded-sm px-2 py-0.5 transition ${
              mapStyle === 'satellite'
                ? 'bg-[#262D3B] font-semibold text-white'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            Satellite
          </button>
          <button
            type="button"
            onClick={() => setMapStyle('dark')}
            className={`cursor-pointer rounded-sm px-2 py-0.5 transition ${
              mapStyle === 'dark'
                ? 'bg-[#262D3B] font-semibold text-white'
                : 'text-[#8B949E] hover:text-[#E6EDF3]'
            }`}
          >
            Dark
          </button>
          <button
            type="button"
            onClick={() => setMapStyle('xray')}
            className={`cursor-pointer rounded-sm px-2 py-0.5 font-mono-num transition ${
              mapStyle === 'xray'
                ? 'border border-[#38BDF8]/60 bg-[#0369A1]/80 font-bold text-[#E0F2FE] shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                : 'text-[#38BDF8]/80 hover:text-[#7DD3FC]'
            }`}
          >
            X-Ray
          </button>
        </div>

        {/* Layers Toggle */}
        <div className="relative">
          <button
            type="button"
            aria-expanded={layersOpen}
            aria-label="طبقات الخريطة"
            title="طبقات الشبكة"
            onClick={() => setLayersOpen((v) => !v)}
            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded border transition ${
              layersOpen
                ? 'border-[#0EA5E9] bg-[#0EA5E9]/15 text-[#38BDF8]'
                : 'border-[#262D3B] bg-[#151A23] text-[#8B949E] hover:text-white'
            }`}
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
              <path d="M12 2L2 7l10 5 10-5-10-5z" />
              <path d="M2 12l10 5 10-5" />
              <path d="M2 17l10 5 10-5" />
            </svg>
          </button>
          {layersOpen && (
            <div className="studio-card-solid absolute left-0 top-9 z-50 flex w-60 flex-col gap-0.5 rounded-md p-2">
              {LAYER_ITEMS.map((item) => {
                const disabled = item.key === 'rawMains' && !data.design.intake;
                return (
                  <label
                    key={item.key}
                    className={`flex cursor-pointer items-center justify-between rounded px-2 py-1 text-[0.84rem] hover:bg-[#1B212D] ${
                      disabled ? 'cursor-not-allowed opacity-45' : ''
                    }`}
                  >
                    <span className="font-medium text-[#E6EDF3]">{item.label}</span>
                    <input
                      type="checkbox"
                      checked={layers[item.key] && !disabled}
                      disabled={disabled}
                      onChange={() => toggleLayer(item.key)}
                      className="h-3.5 w-3.5 accent-[#0EA5E9]"
                    />
                  </label>
                );
              })}
              {data.basemap2026Available && (
                <label className="mt-1 flex cursor-pointer items-center justify-between border-t border-[#262D3B] px-2 pt-1.5 text-[0.84rem] hover:bg-[#1B212D]">
                  <span className="font-medium text-[#E6EDF3]">Sentinel-2 (2026)</span>
                  <input
                    type="checkbox"
                    checked={layers.imagery2026}
                    onChange={() => toggleLayer('imagery2026')}
                    className="h-3.5 w-3.5 accent-[#0EA5E9]"
                  />
                </label>
              )}
            </div>
          )}
        </div>

        {/* Reset View */}
        <button
          type="button"
          aria-label="إعادة ضبط العرض"
          title="إعادة ضبط الكاميرا"
          onClick={resetAll}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border border-[#262D3B] bg-[#151A23] text-[#8B949E] transition hover:text-white"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>

        {/* Primary Action */}
        <button
          type="button"
          onClick={() => setSimModalOpen(true)}
          className="grad-purple-magenta mr-1 cursor-pointer rounded px-3 py-1 text-xs font-semibold transition active:scale-[0.98]"
        >
          {simRunning ? 'جارٍ التشغيل...' : 'تشغيل SimPy'}
        </button>
      </div>
    </header>
  );
};
