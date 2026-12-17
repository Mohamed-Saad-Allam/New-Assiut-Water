import React, { Suspense, useEffect, useRef, useState } from 'react';
import { loadAllData } from './data/loaders';
import type { DataLoadError, LoadedDataset } from './data/types';
import { useView } from './store/useView';
import { TopBar } from './ui/TopBar';
import { SimPlaybackController } from './ui/SimPlaybackController';
import { MapViewportSkeleton, OverlaySideSkeleton } from './components/ui/PanelSkeleton';

const TwinCanvas = React.lazy(() =>
  import('./scene/TwinCanvas').then((m) => ({ default: m.TwinCanvas })),
);
const OperationsOverlay = React.lazy(() =>
  import('./ui/OperationsOverlay').then((m) => ({ default: m.OperationsOverlay })),
);
const OverviewOverlay = React.lazy(() =>
  import('./ui/OverviewOverlay').then((m) => ({ default: m.OverviewOverlay })),
);
const AnalyticsOverlay = React.lazy(() =>
  import('./ui/AnalyticsOverlay').then((m) => ({ default: m.AnalyticsOverlay })),
);
const SimulationModal = React.lazy(() =>
  import('./ui/SimulationModal').then((m) => ({ default: m.SimulationModal })),
);
const XrayHudOverlay = React.lazy(() =>
  import('./ui/XrayHudOverlay').then((m) => ({ default: m.XrayHudOverlay })),
);

export default function App(): React.ReactElement {
  const [data, setData] = useState<LoadedDataset | null>(null);
  const [loadError, setLoadError] = useState<DataLoadError | null>(null);

  const lang = useView((s) => s.lang);
  const activeTab = useView((s) => s.activeTab);
  const mapStyle = useView((s) => s.mapStyle);
  const simModalOpen = useView((s) => s.simModalOpen);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  // Load & validate required JSON inputs at startup
  useEffect(() => {
    let cancelled = false;
    loadAllData()
      .then((loaded) => {
        if (!cancelled) setData(loaded);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err && typeof err === 'object' && 'file' in err && 'expectedPath' in err) {
          setLoadError(err as DataLoadError);
        } else {
          setLoadError({
            file: 'غير معروف',
            expectedPath: 'design/design_v27-final.json أو simulation/results/results.json',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keyboard shortcuts: 3 -> 3D, 2 -> Top 2D, Esc -> close simulation modal
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (ev.key === '3') {
        useView.getState().setTargetMorph(0);
      } else if (ev.key === '2') {
        useView.getState().setTargetMorph(1);
      } else if (ev.key === 'Escape') {
        useView.getState().setSimModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Single delegated hover handler for [data-src] provenance tracing (zero React re-renders)
  const handlePointerOver = (ev: React.MouseEvent<HTMLDivElement>) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    const srcEl = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-src]');
    const src = srcEl?.getAttribute('data-src');
    if (src) {
      tip.textContent = `المصدر: ${src}`;
      tip.style.opacity = '1';
      tip.style.transform = `translate3d(${Math.min(window.innerWidth - 340, ev.clientX + 12)}px, ${Math.min(window.innerHeight - 40, ev.clientY + 14)}px, 0)`;
    } else {
      tip.style.opacity = '0';
    }
  };

  const handlePointerOut = (ev: React.MouseEvent<HTMLDivElement>) => {
    const tip = tooltipRef.current;
    if (!tip) return;
    const next = (ev.relatedTarget as HTMLElement | null)?.closest?.('[data-src]');
    if (!next) {
      tip.style.opacity = '0';
    }
  };

  if (loadError) {
    return (
      <div
        role="alert"
        dir="rtl"
        className="flex h-screen w-screen flex-col items-center justify-center bg-[#0B1120] p-6 text-slate-100"
      >
        <div className="studio-card-solid max-w-xl rounded-2xl border border-rose-500/40 p-6">
          <div className="text-xs font-bold text-rose-400">
            خطأ في تحميل أو التحقق من البيانات
          </div>
          <h1 className="mt-1 text-base font-bold text-slate-100">
            فشل تحميل الملف <span dir="ltr" className="font-mono-num">{loadError.file}</span>
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            المسار المتوقع:{' '}
            <code dir="ltr" className="font-mono-num text-slate-200">{loadError.expectedPath}</code>
          </p>
          {loadError.field && (
            <p className="mt-1 text-sm text-slate-400">
              الحقل غير المطابق:{' '}
              <code dir="ltr" className="font-mono-num text-rose-400">{loadError.field}</code>
            </p>
          )}
          <pre
            dir="ltr"
            className="font-mono-num mt-3 overflow-x-auto rounded-lg border border-slate-700/70 bg-slate-950/90 p-3 text-xs text-slate-300"
          >
            {loadError.message}
          </pre>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div
        dir="rtl"
        className="flex h-screen w-screen items-center justify-center bg-[#0B1120] text-sm font-medium text-slate-300"
      >
        جارٍ تحميل بيانات التصميم الهندسي ونتائج محاكاة SimPy...
      </div>
    );
  }

  return (
    <div
      lang={lang}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      data-theme={mapStyle}
      onMouseMove={handlePointerOver}
      onMouseLeave={handlePointerOut}
      className="relative h-screen w-screen overflow-hidden bg-[#0B1120] text-slate-100"
    >
      {/* Full-bleed MapLibre GL JS + Three.js Mercator Viewport (code-split for fast FCP) */}
      <Suspense fallback={<MapViewportSkeleton />}>
        <TwinCanvas data={data} />
      </Suspense>

      {/* Top Navigation Bar */}
      <TopBar data={data} />

      {/* X-Ray Sub-Surface Mode Telemetry HUD */}
      {mapStyle === 'xray' && (
        <Suspense fallback={null}>
          <XrayHudOverlay data={data} />
        </Suspense>
      )}

      {/* Floating Solid Dark Workspace Overlays */}
      <Suspense fallback={<OverlaySideSkeleton />}>
        {activeTab === 'operations' && <OperationsOverlay data={data} />}
        {activeTab === 'overview' && <OverviewOverlay data={data} />}
        {activeTab === 'analytics' && <AnalyticsOverlay data={data} />}
      </Suspense>

      {/* Global Replay Clock & Live Incident Camera Tracker */}
      <SimPlaybackController data={data} />

      {/* Interactive SimPy Simulation Input Modal */}
      {simModalOpen && (
        <Suspense fallback={null}>
          <SimulationModal data={data} />
        </Suspense>
      )}

      {/* Delegated [data-src] Hover Tooltip */}
      <div
        ref={tooltipRef}
        aria-hidden="true"
        dir="ltr"
        className="font-mono-num pointer-events-none fixed left-0 top-0 z-50 max-w-xs truncate rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[10px] font-medium text-slate-100 shadow-lg transition-opacity duration-100"
        style={{ opacity: 0 }}
      />
    </div>
  );
}
