import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  MercatorCoordinate,
  setWorkerUrl,
  type CustomLayerInterface,
  type ExpressionSpecification,
  type MapMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';

setWorkerUrl(maplibreWorkerUrl);
import type { DerivedNode, LoadedDataset, RealArea } from '../data/types';
import { clampDpr, enuToLatLon } from '../lib/geo';
import { extractSimIncidents, resolveAssetCoords, sectorLabelAr } from '../lib/incidents';
import type { AreaAnchor } from '../lib/geoWorkerMath';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { useView, type CameraPreset, type MapStyleMode, type ZoneViewKey } from '../store/useView';
import { computeAreaGeoOffThread, type ResolvedAreaGeoPayload } from '../workers/geoClient';
import { TwinThreeScene } from './mapSceneBuilder';
import { computeMorphMetrics, liveMorph } from './useProjection';

interface TwinCanvasProps {
  data: LoadedDataset;
}

const CUSTOM_LAYER_ID = 'new-assiut-3d-twin';
const LOCAL_TILES_SOURCE_ID = 'local-tiles-src';
const LOCAL_TILES_LAYER_ID = 'local-tiles-layer';
const SENTINEL_SOURCE_ID = 'sentinel-2026-src';
const SENTINEL_LAYER_ID = 'sentinel-2026-layer';
const REAL_AREAS_POLY_SRC = 'real-areas-poly-src';
const REAL_AREAS_PT_SRC = 'real-areas-pt-src';
const REAL_AREAS_FILL_LYR = 'real-areas-fill';
const REAL_AREAS_XRAY_EXTRUDE_LYR = 'real-areas-xray-extrude';
const REAL_AREAS_LINE_LYR = 'real-areas-line';
const REAL_AREAS_PT_LYR = 'real-areas-pt-circle';
const XRAY_LAYER_IDS = [
  'xray-local-buildings',
  'xray-local-roads-minor',
  'xray-local-roads-major',
  REAL_AREAS_XRAY_EXTRUDE_LYR,
] as const;

function boxBorderAnchor(cx: number, cy: number, bw: number, bh: number, ax: number, ay: number): [number, number] {
  const dx = ax - cx;
  const dy = ay - cy;
  if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) return [cx, cy];
  const hw = bw * 0.5;
  const hh = bh * 0.5;
  const tx = Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity;
  const ty = Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return [cx + dx * t, cy + dy * t];
}

interface EmergencyCallout {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lon: number;
}

const IntakeEdgePill: React.FC<{ hasIntake: boolean }> = React.memo(({ hasIntake }) => {
  const showLabels = useView((s) => s.layers.labels);
  const intakeEdgePos = useView((s) => s.intakeEdgePos);
  const setCameraPreset = useView((s) => s.setCameraPreset);
  if (!showLabels || !hasIntake || !intakeEdgePos) return null;
  return (
    <button
      type="button"
      onClick={() => setCameraPreset('Raw mains')}
      style={{
        left: `${intakeEdgePos.x * 100}%`,
        top: `${intakeEdgePos.y * 100}%`,
        transform: 'translate(-50%, -50%)',
      }}
      className="studio-card pointer-events-auto absolute z-10 cursor-pointer rounded-lg px-2 py-1 text-[0.76rem] font-semibold text-slate-200 hover:border-slate-500"
    >
      <span dir="ltr" className="font-mono-num flex items-center gap-1.5 font-medium">
        <span>INTAKE ↙ {intakeEdgePos.distKm.toFixed(1)} km</span>
      </span>
    </button>
  );
});

const EmergencyCalloutsLayer: React.FC<{
  data: LoadedDataset;
  origin: { lat: number; lon: number };
  incidentDomRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  activeCalloutsRef: React.MutableRefObject<EmergencyCallout[]>;
  onCalloutsChanged: () => void;
}> = React.memo(({ data, origin, incidentDomRefs, activeCalloutsRef, onCalloutsChanged }) => {
  const hasSimResults = useView((s) => s.simActivated || s.customRun !== null);
  const customRun = useView((s) => s.customRun);
  const ts = hasSimResults ? (customRun?.timeseries ?? data.timeseries) : null;

  // Subscribe only to discrete active emergency incident IDs string so hour ticks do not re-render DOM
  const activeIncKey = useView((s) => {
    const activeTs = s.simActivated || s.customRun !== null ? (s.customRun?.timeseries ?? data.timeseries) : null;
    if (!activeTs) return '';
    const h = Math.round(s.replayHour);
    const incs = extractSimIncidents(activeTs);
    const ids: string[] = [];
    for (const inc of incs) {
      if (
        (inc.kind === 'break' || inc.kind === 'plant_out' || inc.kind === 'pump_fail') &&
        h >= Math.floor(inc.t) &&
        h <= Math.ceil(inc.t + Math.max(1, inc.duration_h))
      ) {
        ids.push(inc.id);
      }
    }
    return ids.join('|');
  });

  const callouts = useMemo<EmergencyCallout[]>(() => {
    if (!activeIncKey || !ts) return [];
    const wanted = new Set(activeIncKey.split('|'));
    const incs = extractSimIncidents(ts).filter((inc) => wanted.has(inc.id));
    return incs
      .map((inc) => {
        const coords = resolveAssetCoords(data, inc.asset, inc.dma);
        if (!coords) return null;
        const geo = enuToLatLon(coords[0], coords[1], origin);
        return {
          id: inc.id,
          label: inc.label,
          lat: geo.lat,
          lon: geo.lon,
          subtitle:
            inc.kind === 'break'
              ? `كسر نشط — ${sectorLabelAr(inc.asset.replace(/^F-/, ''))}`
              : inc.kind === 'plant_out'
                ? 'توقف المحطة — جاري الاستعادة'
                : `عطل طلمبة ${inc.asset}`,
        };
      })
      .filter((x): x is EmergencyCallout => x !== null);
  }, [activeIncKey, data, origin, ts]);

  useEffect(() => {
    activeCalloutsRef.current = callouts;
    onCalloutsChanged();
  }, [activeCalloutsRef, callouts, onCalloutsChanged]);

  return (
    <>
      {callouts.map((inc) => (
        <div
          key={inc.id}
          ref={(el) => {
            if (el) incidentDomRefs.current.set(inc.id, el);
            else incidentDomRefs.current.delete(inc.id);
          }}
          style={{ position: 'absolute', left: 0, top: 0, display: 'none' }}
          className="pointer-events-none z-20"
        >
          <div className="callout-box alert-red" dir="rtl">
            <span className="h-2 w-2 shrink-0 animate-ping rounded-full bg-rose-400" />
            <div className="leading-tight text-right">
              <div className="text-[0.84rem] font-bold text-white">{inc.label}</div>
              <div className="text-[0.68rem] text-rose-200">{inc.subtitle}</div>
            </div>
          </div>
          <div className="callout-stem" />
        </div>
      ))}
    </>
  );
});

const AreaLabelsLayer: React.FC<{
  areas: readonly RealArea[];
  mapStyle: MapStyleMode;
  selectedId: string | null;
  focusAreaId: string | null;
  onSelectArea: (id: string) => void;
  areaLabelDomRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  areaLeaderDomRefs: React.MutableRefObject<Map<string, SVGGElement>>;
}> = React.memo(
  ({ areas, mapStyle, selectedId, focusAreaId, onSelectArea, areaLabelDomRefs, areaLeaderDomRefs }) => (
    <>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 h-full w-full overflow-hidden"
      >
        {areas.map((area) => (
          <g
            key={area.id}
            ref={(el) => {
              if (el) areaLeaderDomRefs.current.set(area.id, el);
              else areaLeaderDomRefs.current.delete(area.id);
            }}
            style={{ opacity: 0 }}
          >
            <line x1="0" y1="0" x2="0" y2="0" stroke="#04060A" strokeWidth="3.0" strokeOpacity="0.92" />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="0"
              stroke={mapStyle === 'xray' ? '#38BDF8' : '#F8FAFC'}
              strokeWidth="1.4"
              strokeOpacity="0.95"
            />
            <circle
              cx="0"
              cy="0"
              r="3.0"
              fill={mapStyle === 'xray' ? '#38BDF8' : '#F8FAFC'}
              stroke="#04060A"
              strokeWidth="1.2"
            />
          </g>
        ))}
      </svg>

      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {areas.map((area) => {
          const isSelected = selectedId === area.id || focusAreaId === area.id;
          const noBound = area.boundary_status === 'no_published_boundary';
          return (
            <div
              key={area.id}
              ref={(el) => {
                if (el) areaLabelDomRefs.current.set(area.id, el);
                else areaLabelDomRefs.current.delete(area.id);
              }}
              style={{ position: 'absolute', left: 0, top: 0, opacity: 0 }}
              className="pointer-events-none"
            >
              <button
                type="button"
                onClick={() => onSelectArea(area.id)}
                style={{
                  boxShadow:
                    mapStyle === 'xray'
                      ? '0 0 12px rgba(14, 165, 233, 0.35), inset 0 0 6px rgba(56, 189, 248, 0.14)'
                      : '0 2px 10px rgba(0, 0, 0, 0.9), 0 0 0 1px rgba(2, 6, 23, 0.9)',
                }}
                className={`flex w-full cursor-pointer flex-col items-center justify-center rounded-[5px] px-1.5 py-0.5 text-center transition-colors ${
                  isSelected
                    ? 'border-2 border-[#7DD3FC] bg-[#0369A1] text-white'
                    : noBound
                      ? mapStyle === 'xray'
                        ? 'border-[1.5px] border-dashed border-[#38BDF8]/80 bg-[#040E1E]/88 text-[#E0F2FE] hover:border-white'
                        : 'border-[1.5px] border-dashed border-[#E2E8F0]/60 bg-[#090D15]/95 text-[#F8FAFC] hover:border-white'
                      : mapStyle === 'xray'
                        ? 'border-[1.5px] border-[#38BDF8]/75 bg-[#040E1E]/88 text-[#E0F2FE] hover:border-white'
                        : 'border-[1.5px] border-[#E2E8F0]/55 bg-[#090D15]/95 text-[#F8FAFC] hover:border-white'
                }`}
              >
                <span className="truncate text-[0.76rem] font-semibold leading-tight text-white">
                  {area.name_ar}
                </span>
                {noBound && (
                  <span className="text-[8px] font-medium leading-none text-[#CBD5E1]">
                    بدون حدود منشورة
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </>
  ),
);

const LandmarkLabelsLayer: React.FC<{
  nodes: readonly DerivedNode[];
  selectedId: string | null;
  tankCapMap: ReadonlyMap<string, number>;
  initialOpacity: number;
  labelDomRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  onSelectNode: (id: string, kind: DerivedNode['kind']) => void;
}> = React.memo(({ nodes, selectedId, tankCapMap, initialOpacity, labelDomRefs, onSelectNode }) => (
  <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
    {nodes.map((n) => {
      const isSelected = selectedId === n.id;
      const cap = tankCapMap.get(n.id);
      return (
        <div
          key={n.id}
          ref={(el) => {
            if (el) labelDomRefs.current.set(n.id, el);
            else labelDomRefs.current.delete(n.id);
          }}
          style={{ opacity: initialOpacity, position: 'absolute', left: 0, top: 0 }}
          className="pointer-events-none"
        >
          <button
            type="button"
            onClick={() => onSelectNode(n.id, n.kind)}
            className="group cursor-pointer text-right"
          >
            <div className={`callout-box ${isSelected ? 'hero-purple' : ''}`} dir="rtl">
              <div className="leading-tight text-right">
                <div dir="ltr" className="text-[0.84rem] font-semibold text-white">
                  {CALLOUT_LABELS[n.id] ?? n.label}
                  {cap ? ` · ${cap.toLocaleString('en-US')} m³` : ''}
                </div>
                <div
                  dir="ltr"
                  className={`font-mono-num text-right text-[0.68rem] ${isSelected ? 'text-white/90' : 'text-[#CBD5E1]'}`}
                >
                  {n.lat.toFixed(4)}°N, {n.lon.toFixed(4)}°E
                </div>
              </div>
            </div>
            <div className="callout-stem" />
          </button>
        </div>
      );
    })}
  </div>
));

// Padded bounding box enclosing INTAKE (SW), New Assiut City, and Al-Rehab (NE) so 3D pitched horizon stays covered
const WORKSPACE_MAX_BOUNDS: [[number, number], [number, number]] = [
  [31.135, 27.195],
  [31.365, 27.305],
];

const DARK_LAYER_IDS = [
  'dark-bg',
  'dark-local-buildings',
  'dark-local-roads-minor',
  'dark-local-roads-major',
] as const;

function buildUnifiedStyle(initialMode: 'satellite' | 'dark' | 'xray'): StyleSpecification {
  const darkVis = initialMode === 'dark' || initialMode === 'xray' ? 'visible' : 'none';
  const satVis = initialMode === 'satellite' || initialMode === 'xray' ? 'visible' : 'none';
  const satOp = initialMode === 'xray' ? 0.72 : 1;
  const satSat = initialMode === 'xray' ? -0.82 : 0;
  const satBright = initialMode === 'xray' ? 0.4 : 1;
  const satCon = initialMode === 'xray' ? 0.25 : 0;
  const sources: StyleSpecification['sources'] = {
    esriHorizon: {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      minzoom: 10,
      maxzoom: 13,
      attribution: 'Esri World Imagery',
    },
    [LOCAL_TILES_SOURCE_ID]: {
      type: 'raster',
      tiles: ['/tiles/{z}/{y}/{x}.jpg'],
      tileSize: 256,
      minzoom: 11,
      maxzoom: 15,
      bounds: [31.11, 27.18, 31.39, 27.33],
    },
    esri: {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      minzoom: 16,
      maxzoom: 17,
      bounds: [31.11, 27.18, 31.39, 27.33],
      attribution: 'Esri World Imagery',
    },
  };

  const layers: StyleSpecification['layers'] = [
    {
      id: 'dark-bg',
      type: 'background',
      paint: { 'background-color': initialMode === 'xray' ? '#030B17' : '#0E1117' },
      layout: { visibility: darkVis },
    },
    {
      id: 'esri-horizon-layer',
      type: 'raster',
      source: 'esriHorizon',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
        'raster-opacity': satOp,
        'raster-saturation': satSat,
        'raster-brightness-max': satBright,
        'raster-contrast': satCon,
      },
      layout: { visibility: satVis },
    },
    {
      id: LOCAL_TILES_LAYER_ID,
      type: 'raster',
      source: LOCAL_TILES_SOURCE_ID,
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
        'raster-opacity': satOp,
        'raster-saturation': satSat,
        'raster-brightness-max': satBright,
        'raster-contrast': satCon,
      },
      layout: { visibility: satVis },
    },
    {
      id: 'esri-sat-layer',
      type: 'raster',
      source: 'esri',
      minzoom: 16,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
        'raster-opacity': satOp,
        'raster-saturation': satSat,
        'raster-brightness-max': satBright,
        'raster-contrast': satCon,
      },
      layout: { visibility: satVis },
    },
  ];

  // Attach dark-mode GeoJSON immediately only when starting in dark mode; otherwise lazy-attach on toggle
  if (initialMode === 'dark') {
    sources.localRoads = { type: 'geojson', data: '/geo/roads.geojson' };
    sources.localBuildings = { type: 'geojson', data: '/geo/buildings.geojson' };
    layers.splice(
      1,
      0,
      {
        id: 'dark-local-buildings',
        type: 'fill',
        source: 'localBuildings',
        paint: { 'fill-color': '#18202E', 'fill-outline-color': '#273245' },
        layout: { visibility: 'visible' },
      },
      {
        id: 'dark-local-roads-minor',
        type: 'line',
        source: 'localRoads',
        filter: ['!in', 'highway', 'trunk', 'trunk_link', 'secondary', 'secondary_link'],
        paint: { 'line-color': '#273245', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 17, 1.8] },
        layout: { visibility: 'visible' },
      },
      {
        id: 'dark-local-roads-major',
        type: 'line',
        source: 'localRoads',
        filter: ['in', 'highway', 'trunk', 'trunk_link', 'secondary', 'secondary_link'],
        paint: { 'line-color': '#3E4F6B', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.4, 17, 3.2] },
        layout: { visibility: 'visible' },
      },
    );
  }

  return {
    version: 8,
    sources,
    layers,
  };
}

const CALLOUT_LABELS: Record<string, string> = {
  INTAKE: 'INTAKE — مأخذ النيل',
  PLANT: 'PLANT — محطة المياه',
  'T-RN': 'T-RN — خزان الدائري',
  'T-RH': 'T-RH — خزان الرحاب',
  'T-RE': 'T-RE — الخزان الشرقي',
  'T-Z1': 'T-Z1 — برج Zone 1',
};

export const TwinCanvas: React.FC<TwinCanvasProps> = ({ data }) => {
  const {
    activeTab,
    layers,
    mapStyle,
    xrayOptions,
    targetMorphT,
    cameraPreset,
    presetNonce,
    zoneView,
    zoneNonce,
    isolateZone,
    flyTarget,
    flyGeoTarget,
    focusAreaId,
    focusHayy,
    focusZone,
    selectedId,
    selectAsset,
    setFocusAreaId,
    markUserMapDrag,
    setMorphProgress,
    setTargetMorph,
    setLiveCoords,
    setIntakeFrustum,
  } = useView(
    useShallow((s) => ({
      activeTab: s.activeTab,
      layers: s.layers,
      mapStyle: s.mapStyle,
      xrayOptions: s.xrayOptions,
      targetMorphT: s.targetMorphT,
      cameraPreset: s.cameraPreset,
      presetNonce: s.presetNonce,
      zoneView: s.zoneView,
      zoneNonce: s.zoneNonce,
      isolateZone: s.isolateZone,
      flyTarget: s.flyTarget,
      flyGeoTarget: s.flyGeoTarget,
      focusAreaId: s.focusAreaId,
      focusHayy: s.focusHayy,
      focusZone: s.focusZone,
      selectedId: s.selectedId,
      selectAsset: s.selectAsset,
      setFocusAreaId: s.setFocusAreaId,
      markUserMapDrag: s.markUserMapDrag,
      setMorphProgress: s.setMorphProgress,
      setTargetMorph: s.setTargetMorph,
      setLiveCoords: s.setLiveCoords,
      setIntakeFrustum: s.setIntakeFrustum,
    })),
  );

  const [contextUi, setContextUi] = useState<'none' | 'recovering' | 'failed'>('none');
  const [remountNonce, setRemountNonce] = useState(0);
  const [styleLoadNonce, setStyleLoadNonce] = useState(0);
  const [areaGeo, setAreaGeo] = useState<ResolvedAreaGeoPayload | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const containerSizeRef = useRef({ w: 0, h: 0 });
  const mapRef = useRef<MapLibreMap | null>(null);
  const threeSceneRef = useRef<TwinThreeScene | null>(null);
  const threeRendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const appliedStyleRef = useRef(mapStyle);
  const areaGeoRef = useRef<ResolvedAreaGeoPayload | null>(null);
  const restoreTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const recoveryCountRef = useRef(0);
  const lastRecoveryAtRef = useRef(0);
  const labelDomRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const incidentDomRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const activeCalloutsRef = useRef<EmergencyCallout[]>([]);
  const areaLabelDomRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const areaLeaderDomRefs = useRef<Map<string, SVGGElement>>(new Map());
  const lastLabelsViewportKeyRef = useRef('');
  const shortAreaIdsRef = useRef<string[]>([]);
  const shortAreaKeyRef = useRef('');

  const origin = data.derived.meta.origin;

  const areaById = useMemo(() => new Map(data.areas.map((a) => [a.id, a])), [data.areas]);
  const areaByDistId = useMemo(() => {
    const m = new Map<number, RealArea>();
    for (const a of data.areas) {
      if (a.design_district_id !== null) m.set(a.design_district_id, a);
    }
    return m;
  }, [data.areas]);

  const areasByDmaId = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const dma of data.design.dmas) {
      const ids: string[] = [];
      for (const did of dma.districts) {
        const area = areaByDistId.get(did);
        if (area) ids.push(area.id);
      }
      m.set(dma.id, ids);
    }
    return m;
  }, [areaByDistId, data.design.dmas]);

  // Compute area ENU projections, hulls, and collision-free label anchors in geo.worker.ts
  useEffect(() => {
    let cancelled = false;
    computeAreaGeoOffThread(data.areas, data.derived.nodes, origin).then((payload) => {
      if (cancelled) return;
      areaGeoRef.current = payload;
      setAreaGeo(payload);
      lastLabelsViewportKeyRef.current = '';
      const map = mapRef.current;
      if (map) {
        syncRealAreasLayers(map);
        updateSyncedLabels();
        map.triggerRepaint();
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.areas, data.derived.nodes, origin]);

  const latestRef = useRef({
    activeTab,
    layers,
    mapStyle,
    xrayOptions,
    selectedId,
    focusAreaId,
    focusHayy,
    focusZone,
    isolateZone,
    zoneView,
    cameraPreset,
    targetMorphT,
  });
  latestRef.current = {
    activeTab,
    layers,
    mapStyle,
    xrayOptions,
    selectedId,
    focusAreaId,
    focusHayy,
    focusZone,
    isolateZone,
    zoneView,
    cameraPreset,
    targetMorphT,
  };

  const morphAnimRef = useRef({
    currentT: 0,
    startT: 0,
    targetT: 0 as 0 | 1,
    active: false,
    startTime: 0,
    durationMs: 900,
    lastPublishedMode: '3D' as '3D' | '2D',
  });

  const telemetryRef = useRef({
    lastIntakeIn: null as boolean | null,
    lastIntakeEdge: null as { x: number; y: number } | null,
    lastFrameCheck: 0,
  });

  const nodeById = useMemo(
    () => new Map(data.derived.nodes.map((n) => [n.id, n])),
    [data.derived.nodes],
  );

  // Camera presets mapped to exact GPS center + zoom/pitch/bearing
  const presets = useMemo(() => {
    const cityCenter: [number, number] = [
      (data.derived.meta.bbox_city.lon_min + data.derived.meta.bbox_city.lon_max) * 0.5,
      (data.derived.meta.bbox_city.lat_min + data.derived.meta.bbox_city.lat_max) * 0.5,
    ];
    const sceneCenter: [number, number] = [
      (data.derived.meta.bbox_scene.lon_min + data.derived.meta.bbox_scene.lon_max) * 0.5,
      (data.derived.meta.bbox_scene.lat_min + data.derived.meta.bbox_scene.lat_max) * 0.5,
    ];
    const plant = nodeById.get('PLANT');
    const tz1 = nodeById.get('T-Z1');
    const intake = nodeById.get('INTAKE');

    const zoneCenter = (z: number): [number, number] => {
      const ds = data.design.districts.filter((d) => d.zone === z);
      if (ds.length === 0) return cityCenter;
      return [
        ds.reduce((a, d) => a + d.lon, 0) / ds.length,
        ds.reduce((a, d) => a + d.lat, 0) / ds.length,
      ];
    };

    const rawCenter: [number, number] =
      plant && intake
        ? [(plant.lon + intake.lon) * 0.5, (plant.lat + intake.lat) * 0.5]
        : sceneCenter;

    // Frame Plant + central city + trunks tightly with minimal empty farmland at bottom
    const coreFocusCenter: [number, number] = plant
      ? [
          plant.lon + (cityCenter[0] - plant.lon) * 0.45,
          plant.lat + (cityCenter[1] - plant.lat) * 1.15,
        ]
      : cityCenter;

    const cameraMap: Record<CameraPreset, { center: [number, number]; zoom: number; pitch: number; bearing: number }> = {
      Overview: { center: coreFocusCenter, zoom: 14.9, pitch: 58, bearing: -14 },
      Plant: {
        center: [plant?.lon ?? origin.lon, plant?.lat ?? origin.lat],
        zoom: 16.5,
        pitch: 60,
        bearing: 12,
      },
      'Zone 1': { center: zoneCenter(1), zoom: 14.8, pitch: 58, bearing: -14 },
      'T-Z1': {
        center: [tz1?.lon ?? origin.lon, tz1?.lat ?? origin.lat],
        zoom: 16.4,
        pitch: 60,
        bearing: -20,
      },
      'Raw mains': { center: rawCenter, zoom: 12.6, pitch: 52, bearing: -24 },
      'Fit all': { center: sceneCenter, zoom: 12.0, pitch: 52, bearing: -16 },
    };

    const zoneMap: Record<ZoneViewKey, { center: [number, number]; zoom: number; pitch: number; bearing: number }> = {
      full: { center: coreFocusCenter, zoom: 14.9, pitch: 58, bearing: -14 },
      zone1: { center: zoneCenter(1), zoom: 14.8, pitch: 60, bearing: -14 },
      zone2: { center: zoneCenter(2), zoom: 14.8, pitch: 60, bearing: -12 },
      zone3: { center: zoneCenter(3), zoom: 15.0, pitch: 60, bearing: -10 },
      nile_sector: {
        center: [intake?.lon ?? rawCenter[0], intake?.lat ?? rawCenter[1]],
        zoom: 15.6,
        pitch: 56,
        bearing: -24,
      },
    };

    return { cameraMap, zoneMap };
  }, [data, nodeById, origin.lat, origin.lon]);

  // Clean, high-signal landmark callouts (Plant, Intake, Tanks, plus active selected asset when labels layer is enabled)
  const landmarkLabels = useMemo(() => {
    if (!layers.labels) return [];
    const landmarkTanks = new Set(['T-RN', 'T-RH', 'T-Z1', 'T-RE']);
    return data.derived.nodes.filter((n) => {
      if (n.kind === 'plant' || n.kind === 'intake') return true;
      if (n.kind === 'tank') return layers.tanks && landmarkTanks.has(n.id);
      if (selectedId && n.id === selectedId && (n.kind === 'district' || n.kind === 'prv' || n.kind === 'pump')) {
        return true;
      }
      return false;
    });
  }, [data.derived.nodes, layers.labels, layers.tanks, selectedId]);

  // Ground-locked area & facility labels: pure static geographic projection (zero camera drift or reflows)
  const updateSyncedLabels = useCallback((force = false) => {
    const map = mapRef.current;
    if (!map) return;

    let { w, h } = containerSizeRef.current;
    if (w <= 0 || h <= 0) {
      const c = mapContainerRef.current;
      if (!c) return;
      w = c.clientWidth;
      h = c.clientHeight;
      if (w <= 0 || h <= 0) return;
      containerSizeRef.current = { w, h };
    }

    const cur = latestRef.current;
    const m = liveMorph.metrics;
    const zoom = map.getZoom();
    const center = map.getCenter();
    const pitch = map.getPitch();
    const bearing = map.getBearing();
    const anchors = areaGeoRef.current?.anchorsById ?? null;
    const callouts = activeCalloutsRef.current;

    const vKey = `${center.lng.toFixed(6)},${center.lat.toFixed(6)},${zoom.toFixed(4)},${pitch.toFixed(2)},${bearing.toFixed(2)},${m.label3dOpacity.toFixed(3)},${cur.layers.labels ? 1 : 0},${cur.layers.areas ? 1 : 0},${cur.selectedId ?? ''},${cur.focusAreaId ?? ''},${cur.focusHayy ?? ''},${callouts.length},${anchors ? 1 : 0},${w}x${h}`;
    if (!force && vKey === lastLabelsViewportKeyRef.current) return;
    lastLabelsViewportKeyRef.current = vKey;

    if (!cur.layers.labels) {
      for (const dom of labelDomRefs.current.values()) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
      }
      for (const dom of areaLabelDomRefs.current.values()) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
      }
      for (const lg of areaLeaderDomRefs.current.values()) {
        if (lg.dataset.vis !== '0') {
          lg.dataset.vis = '0';
          lg.style.display = 'none';
        }
      }
      return;
    }

    const showSubAreaLabels = cur.layers.areas && zoom >= 14.3;
    const use2dTier = m.label2dOpacity > m.label3dOpacity;
    const effectiveOpacity = use2dTier ? m.label2dOpacity : m.label3dOpacity;
    const interactive = use2dTier ? m.label2dInteractive : m.label3dInteractive;
    const opStr = effectiveOpacity <= 0.01 ? '0' : effectiveOpacity.toFixed(3);
    const peStr = interactive && effectiveOpacity > 0.01 ? 'auto' : 'none';

    for (const n of landmarkLabels) {
      const dom = labelDomRefs.current.get(n.id);
      if (!dom) continue;

      const pt = map.project([n.lon, n.lat]);
      const sx = pt.x;
      const sy = pt.y;

      if (sx < -120 || sx > w + 120 || sy < -60 || sy > h + 80 || effectiveOpacity <= 0.01) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
      } else {
        if (dom.dataset.vis !== '1') {
          dom.dataset.vis = '1';
          dom.style.display = 'block';
        }
        dom.style.opacity = opStr;
        const xf = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        if (dom.dataset.xf !== xf) {
          dom.dataset.xf = xf;
          dom.style.transform = xf;
        }
        const btn = dom.firstElementChild as HTMLElement | null;
        if (btn && btn.style.pointerEvents !== peStr) btn.style.pointerEvents = peStr;
      }
    }

    for (const inc of callouts) {
      const dom = incidentDomRefs.current.get(inc.id);
      if (!dom) continue;
      const pt = map.project([inc.lon, inc.lat]);
      if (pt.x < -160 || pt.x > w + 160 || pt.y < -80 || pt.y > h + 80) {
        dom.style.display = 'none';
      } else {
        dom.style.display = 'block';
        dom.style.transform = `translate3d(${pt.x.toFixed(1)}px, ${(pt.y - 26).toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }

    if (!cur.layers.areas || !anchors) {
      for (const dom of areaLabelDomRefs.current.values()) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
      }
      for (const lg of areaLeaderDomRefs.current.values()) {
        if (lg.dataset.vis !== '0') {
          lg.dataset.vis = '0';
          lg.style.display = 'none';
        }
      }
      return;
    }

    for (const area of data.areas) {
      const dom = areaLabelDomRefs.current.get(area.id);
      const leaderG = areaLeaderDomRefs.current.get(area.id);
      const anchor: AreaAnchor | undefined = anchors.get(area.id);
      if (!dom || !anchor) continue;

      const isActiveSelected = area.id === cur.selectedId || area.id === cur.focusAreaId;
      if (!showSubAreaLabels && !isActiveSelected) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
        if (leaderG && leaderG.dataset.vis !== '0') {
          leaderG.dataset.vis = '0';
          leaderG.style.display = 'none';
        }
        continue;
      }

      if (cur.focusHayy && area.hayy !== cur.focusHayy && !isActiveSelected) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
        if (leaderG && leaderG.dataset.vis !== '0') {
          leaderG.dataset.vis = '0';
          leaderG.style.display = 'none';
        }
        continue;
      }

      const lpt = map.project([anchor.labelLon, anchor.labelLat]);
      const cx = lpt.x;
      const cy = lpt.y;

      if (cx < -160 || cx > w + 160 || cy < -60 || cy > h + 60) {
        if (dom.dataset.vis !== '0') {
          dom.dataset.vis = '0';
          dom.style.display = 'none';
        }
        if (leaderG && leaderG.dataset.vis !== '0') {
          leaderG.dataset.vis = '0';
          leaderG.style.display = 'none';
        }
        continue;
      }

      if (dom.dataset.vis !== '1') {
        dom.dataset.vis = '1';
        dom.style.display = 'block';
        dom.style.opacity = '1';
        dom.style.width = `${anchor.bw}px`;
        dom.style.pointerEvents = 'auto';
      }
      const xf = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      if (dom.dataset.xf !== xf) {
        dom.dataset.xf = xf;
        dom.style.transform = xf;
      }

      if (leaderG) {
        if (anchor.needsLeader) {
          const apt = map.project([area.lon, area.lat]);
          const [lx, ly] = boxBorderAnchor(cx, cy, anchor.bw, anchor.bh, apt.x, apt.y);
          const casingLine = leaderG.children[0] as SVGLineElement | undefined;
          const coreLine = leaderG.children[1] as SVGLineElement | undefined;
          const dotEl = leaderG.children[2] as SVGCircleElement | undefined;
          const x1 = apt.x.toFixed(1);
          const y1 = apt.y.toFixed(1);
          const x2 = lx.toFixed(1);
          const y2 = ly.toFixed(1);
          if (casingLine) {
            casingLine.setAttribute('x1', x1);
            casingLine.setAttribute('y1', y1);
            casingLine.setAttribute('x2', x2);
            casingLine.setAttribute('y2', y2);
          }
          if (coreLine) {
            coreLine.setAttribute('x1', x1);
            coreLine.setAttribute('y1', y1);
            coreLine.setAttribute('x2', x2);
            coreLine.setAttribute('y2', y2);
          }
          if (dotEl) {
            dotEl.setAttribute('cx', x1);
            dotEl.setAttribute('cy', y1);
          }
          if (leaderG.dataset.vis !== '1') {
            leaderG.dataset.vis = '1';
            leaderG.style.display = 'inline';
            leaderG.style.opacity = '0.95';
          }
        } else if (leaderG.dataset.vis !== '0') {
          leaderG.dataset.vis = '0';
          leaderG.style.display = 'none';
        }
      }
    }
  }, [data.areas, landmarkLabels]);

  const syncRealAreasLayers = (map: MapLibreMap) => {
    const geoPayload = areaGeoRef.current;
    if (!map.isStyleLoaded() || !geoPayload) return;
    if (!map.getSource(REAL_AREAS_POLY_SRC)) {
      map.addSource(REAL_AREAS_POLY_SRC, { type: 'geojson', data: geoPayload.polyFC });
    }
    if (!map.getSource(REAL_AREAS_PT_SRC)) {
      map.addSource(REAL_AREAS_PT_SRC, { type: 'geojson', data: geoPayload.ptFC });
    }
    const beforeId = map.getLayer(CUSTOM_LAYER_ID) ? CUSTOM_LAYER_ID : undefined;
    if (!map.getLayer(REAL_AREAS_FILL_LYR)) {
      map.addLayer(
        {
          id: REAL_AREAS_FILL_LYR,
          type: 'fill',
          source: REAL_AREAS_POLY_SRC,
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': 0.07,
          },
        },
        beforeId,
      );
    }
    if (!map.getLayer(REAL_AREAS_XRAY_EXTRUDE_LYR)) {
      map.addLayer(
        {
          id: REAL_AREAS_XRAY_EXTRUDE_LYR,
          type: 'fill-extrusion',
          source: REAL_AREAS_POLY_SRC,
          paint: {
            'fill-extrusion-color': ['get', 'xray_color'],
            'fill-extrusion-height': ['get', 'xray_height'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.28,
            'fill-extrusion-vertical-gradient': true,
          },
          layout: {
            visibility: latestRef.current.mapStyle === 'xray' && latestRef.current.xrayOptions.extrudeAreas && latestRef.current.layers.areas ? 'visible' : 'none',
          },
        },
        beforeId,
      );
    }
    if (!map.getLayer(REAL_AREAS_LINE_LYR)) {
      map.addLayer(
        {
          id: REAL_AREAS_LINE_LYR,
          type: 'line',
          source: REAL_AREAS_POLY_SRC,
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 1.4,
            'line-opacity': 0.68,
          },
        },
        beforeId,
      );
    }
    if (!map.getLayer(REAL_AREAS_PT_LYR)) {
      map.addLayer(
        {
          id: REAL_AREAS_PT_LYR,
          type: 'circle',
          source: REAL_AREAS_PT_SRC,
          paint: {
            'circle-color': ['get', 'color'],
            'circle-radius': 6,
            'circle-stroke-color': '#FFFFFF',
            'circle-stroke-width': 1.8,
            'circle-opacity': 0.95,
          },
        },
        beforeId,
      );
    }

    const vis = latestRef.current.layers.areas ? 'visible' : 'none';
    for (const lid of [REAL_AREAS_FILL_LYR, REAL_AREAS_LINE_LYR, REAL_AREAS_PT_LYR]) {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', vis);
    }

    const isXray = latestRef.current.mapStyle === 'xray';
    if (map.getLayer(REAL_AREAS_XRAY_EXTRUDE_LYR)) {
      map.setLayoutProperty(
        REAL_AREAS_XRAY_EXTRUDE_LYR,
        'visibility',
        isXray && latestRef.current.layers.areas && latestRef.current.xrayOptions.extrudeAreas ? 'visible' : 'none',
      );
    }

    const activeSel = latestRef.current.selectedId ?? latestRef.current.focusAreaId ?? '';
    const activeH = latestRef.current.focusHayy ?? '';
    const shortIds = shortAreaIdsRef.current;
    const hasShortExpr = ['in', ['get', 'id'], ['literal', shortIds]] as ExpressionSpecification;
    if (map.getLayer(REAL_AREAS_FILL_LYR)) {
      map.setPaintProperty(REAL_AREAS_FILL_LYR, 'fill-color', [
        'case',
        hasShortExpr,
        '#EF4444',
        ['get', 'color'],
      ]);
      map.setPaintProperty(REAL_AREAS_FILL_LYR, 'fill-opacity', [
        'case',
        hasShortExpr,
        0.34,
        ['==', ['get', 'id'], activeSel],
        0.22,
        activeH
          ? ['case', ['==', ['get', 'hayy'], activeH], 0.14, 0.02]
          : isXray
            ? 0.04
            : 0.07,
      ]);
    }
    if (map.getLayer(REAL_AREAS_XRAY_EXTRUDE_LYR)) {
      map.setPaintProperty(REAL_AREAS_XRAY_EXTRUDE_LYR, 'fill-extrusion-color', [
        'case',
        hasShortExpr,
        '#EF4444',
        ['get', 'xray_color'],
      ]);
      map.setPaintProperty(REAL_AREAS_XRAY_EXTRUDE_LYR, 'fill-extrusion-opacity', [
        'case',
        hasShortExpr,
        0.46,
        0.28,
      ]);
    }
    if (map.getLayer(REAL_AREAS_LINE_LYR)) {
      map.setPaintProperty(REAL_AREAS_LINE_LYR, 'line-color', [
        'case',
        hasShortExpr,
        '#FB7185',
        ['==', ['get', 'id'], activeSel],
        '#FFFFFF',
        isXray ? ['get', 'xray_color'] : ['get', 'color'],
      ]);
      map.setPaintProperty(REAL_AREAS_LINE_LYR, 'line-width', [
        'case',
        hasShortExpr,
        2.6,
        ['==', ['get', 'id'], activeSel],
        3.0,
        isXray ? 2.1 : 1.4,
      ]);
    }
    if (map.getLayer(REAL_AREAS_PT_LYR)) {
      map.setPaintProperty(REAL_AREAS_PT_LYR, 'circle-radius', [
        'case',
        ['==', ['get', 'id'], activeSel],
        8.5,
        6,
      ]);
    }
  };

  const syncSentinelOverlay = (map: MapLibreMap, enabled: boolean) => {
    const b = data.basemap2026Bounds;
    if (!data.basemap2026Available || !b) return;
    if (!map.isStyleLoaded()) return;

    const hasLayer = Boolean(map.getLayer(SENTINEL_LAYER_ID));
    if (enabled && !hasLayer) {
      if (!map.getSource(SENTINEL_SOURCE_ID)) {
        map.addSource(SENTINEL_SOURCE_ID, {
          type: 'image',
          url: '/geo/basemap_2026.webp',
          coordinates: [
            [b.west, b.north],
            [b.east, b.north],
            [b.east, b.south],
            [b.west, b.south],
          ],
        });
      }
      map.addLayer(
        {
          id: SENTINEL_LAYER_ID,
          type: 'raster',
          source: SENTINEL_SOURCE_ID,
          paint: { 'raster-opacity': 0.88 },
        },
        map.getLayer(CUSTOM_LAYER_ID) ? CUSTOM_LAYER_ID : undefined,
      );
    } else if (!enabled && hasLayer) {
      map.removeLayer(SENTINEL_LAYER_ID);
    }
  };

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    let disposed = false;
    let idleRepaintTimer: number | null = null;
    let healthyTimer: number | null = null;
    let contextIsLost = false;
    let isMapMoving = false;
    let glCanvas: HTMLCanvasElement | null = null;
    let glLostListener: ((ev: Event) => void) | null = null;
    let glRestoredListener: (() => void) | null = null;

    appliedStyleRef.current = mapStyle;
    const threeScene = new TwinThreeScene(data);
    threeSceneRef.current = threeScene;

    const originMerc = MercatorCoordinate.fromLngLat([origin.lon, origin.lat], 0);
    const meterInMercator = originMerc.meterInMercatorCoordinateUnits();
    const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const localScale = new THREE.Vector3(meterInMercator, -meterInMercator, meterInMercator);
    const localTransformMat = new THREE.Matrix4()
      .makeTranslation(originMerc.x, originMerc.y, originMerc.z)
      .scale(localScale)
      .multiply(rotX);

    const ov = presets.cameraMap.Overview;
    let initPose = ov;
    try {
      const saved = sessionStorage.getItem('nawt_cam_v1');
      if (saved) {
        const parsed = JSON.parse(saved) as { center?: [number, number]; zoom?: number; pitch?: number; bearing?: number };
        if (
          Array.isArray(parsed.center) &&
          typeof parsed.zoom === 'number' &&
          typeof parsed.pitch === 'number' &&
          typeof parsed.bearing === 'number'
        ) {
          initPose = {
            center: parsed.center,
            zoom: parsed.zoom,
            pitch: parsed.pitch,
            bearing: parsed.bearing,
          };
        }
      }
    } catch {
      // ignore storage errors
    }

    const map = new MapLibreMap({
      container,
      style: buildUnifiedStyle(mapStyle),
      center: initPose.center,
      zoom: initPose.zoom,
      pitch: initPose.pitch,
      bearing: initPose.bearing,
      minZoom: 11.2,
      maxZoom: 18.2,
      maxPitch: 75,
      maxBounds: WORKSPACE_MAX_BOUNDS,
      renderWorldCopies: false,
      maxTileCacheSize: 300,
      pixelRatio: clampDpr(),
      fadeDuration: 0,
      canvasContextAttributes: {
        antialias: true,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: false,
      },
    });
    mapRef.current = map;
    containerSizeRef.current = { w: container.clientWidth, h: container.clientHeight };

    const updateShortAreasForState = (state: ReturnType<typeof useView.getState>): boolean => {
      const hasSim = state.simActivated || state.customRun !== null;
      const ts = hasSim ? (state.customRun?.timeseries ?? data.timeseries) : null;
      let nextIds: string[] = [];
      if (hasSim && ts && ts.hourly.short_dmas.length > 0) {
        const hIdx = Math.max(0, Math.min(ts.hourly.t.length - 1, Math.round(state.replayHour)));
        const shortDmas = ts.hourly.short_dmas[hIdx] ?? [];
        if (shortDmas.length > 0) {
          const set = new Set<string>();
          for (const dmaId of shortDmas) {
            for (const aid of areasByDmaId.get(dmaId) ?? []) set.add(aid);
          }
          nextIds = Array.from(set);
        }
      }
      const nextKey = nextIds.join(',');
      if (nextKey === shortAreaKeyRef.current) return false;
      shortAreaKeyRef.current = nextKey;
      shortAreaIdsRef.current = nextIds;
      return true;
    };
    updateShortAreasForState(useView.getState());

    const tmpProjMat = new THREE.Matrix4();

    const saveCameraSnapshot = () => {
      try {
        const c = map.getCenter();
        sessionStorage.setItem(
          'nawt_cam_v1',
          JSON.stringify({
            center: [c.lng, c.lat],
            zoom: map.getZoom(),
            pitch: map.getPitch(),
            bearing: map.getBearing(),
          }),
        );
      } catch {
        // ignore storage errors
      }
    };

    const scheduleAutoRemount = () => {
      if (disposed) return;
      saveCameraSnapshot();
      const now = Date.now();
      if (now - lastRecoveryAtRef.current > 20_000) {
        recoveryCountRef.current = 0;
      }
      lastRecoveryAtRef.current = now;
      recoveryCountRef.current += 1;
      if (recoveryCountRef.current > 5) {
        setContextUi('failed');
        return;
      }
      setRemountNonce((n) => n + 1);
    };

    const intakeNode = nodeById.get('INTAKE') ?? null;
    const plantNode = nodeById.get('PLANT');
    const animClock = new THREE.Clock();
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const customThreeLayer: CustomLayerInterface = {
      id: CUSTOM_LAYER_ID,
      type: 'custom',
      renderingMode: '3d',
      onAdd(mapInstance, gl) {
        if (disposed) return;
        const bindRenderer = () => {
          threeRendererRef.current?.dispose();
          const renderer = new THREE.WebGLRenderer({
            canvas: mapInstance.getCanvas(),
            context: gl,
            antialias: true,
          });
          renderer.setPixelRatio(clampDpr());
          renderer.autoClear = false;
          threeRendererRef.current = renderer;
        };

        if (!threeRendererRef.current || threeRendererRef.current.getContext() !== gl) {
          bindRenderer();
        }

        const canvas = mapInstance.getCanvas();
        if (glCanvas !== canvas) {
          if (glCanvas && glLostListener) glCanvas.removeEventListener('webglcontextlost', glLostListener);
          if (glCanvas && glRestoredListener) glCanvas.removeEventListener('webglcontextrestored', glRestoredListener);
          glCanvas = canvas;

          glLostListener = (ev: Event) => {
            ev.preventDefault();
            if (disposed) return;
            contextIsLost = true;
            if (idleRepaintTimer) {
              window.clearTimeout(idleRepaintTimer);
              idleRepaintTimer = null;
            }
            if (healthyTimer) {
              window.clearTimeout(healthyTimer);
              healthyTimer = null;
            }
            if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
            toastTimerRef.current = window.setTimeout(() => {
              if (!disposed && contextIsLost) setContextUi('recovering');
            }, 500);

            if (restoreTimerRef.current) window.clearTimeout(restoreTimerRef.current);
            restoreTimerRef.current = window.setTimeout(scheduleAutoRemount, 1100);
          };

          glRestoredListener = () => {
            if (disposed) return;
            if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
            if (restoreTimerRef.current) window.clearTimeout(restoreTimerRef.current);
            // MapLibre drops custom 3D layers on context loss; remount cleanly to restore full 3D network
            scheduleAutoRemount();
          };

          canvas.addEventListener('webglcontextlost', glLostListener, false);
          canvas.addEventListener('webglcontextrestored', glRestoredListener, false);
        }

        if (healthyTimer) window.clearTimeout(healthyTimer);
        healthyTimer = window.setTimeout(() => {
          if (!disposed && !contextIsLost) {
            recoveryCountRef.current = 0;
            setContextUi('none');
          }
        }, 3500);
      },
      render(_gl, options) {
        if (disposed || contextIsLost || _gl.isContextLost()) return;
        const renderer = threeRendererRef.current;
        if (!renderer) return;

        const dt = Math.min(animClock.getDelta(), 0.1);
        const elapsed = animClock.getElapsedTime();

        const ma = morphAnimRef.current;
        if (ma.active) {
          const frac = Math.min(1, (performance.now() - ma.startTime) / ma.durationMs);
          const nextT = ma.startT + (ma.targetT - ma.startT) * frac;
          ma.currentT = nextT;
          const metrics = liveMorph.update(nextT);
          if (frac >= 1) {
            ma.currentT = ma.targetT;
            ma.active = false;
            const finalMetrics = liveMorph.update(ma.targetT);
            ma.lastPublishedMode = finalMetrics.mode;
            setMorphProgress(ma.targetT, false);
          } else if (metrics.mode !== ma.lastPublishedMode) {
            ma.lastPublishedMode = metrics.mode;
            setMorphProgress(nextT, true);
          }
        }

        const metrics = liveMorph.metrics;
        const cur = latestRef.current;
        const bounds = map.getBounds();
        const intakeInBounds = intakeNode ? bounds.contains([intakeNode.lon, intakeNode.lat]) : false;
        const showRawNow =
          cur.layers.rawMains &&
          Boolean(data.design.intake) &&
          (cur.cameraPreset === 'Raw mains' ||
            cur.cameraPreset === 'Fit all' ||
            cur.zoneView === 'nile_sector' ||
            cur.zoneView === 'full' ||
            intakeInBounds);

        const selArea =
          (cur.selectedId ? areaById.get(cur.selectedId) : undefined) ??
          (cur.focusAreaId ? areaById.get(cur.focusAreaId) : undefined) ??
          null;
        const viewState = useView.getState();
        const hasSimNow = viewState.simActivated || viewState.customRun !== null;
        threeScene.update({
          layers: cur.layers,
          focusAreaDistId: selArea?.design_district_id ?? null,
          focusHayy: cur.focusHayy,
          focusZone: cur.focusZone,
          isolateZone: cur.isolateZone,
          zoneView: cur.zoneView,
          terrainScale: metrics.terrainScale,
          structureScale: metrics.structureScale,
          mode: metrics.mode,
          isXray: cur.mapStyle === 'xray',
          xrayGlow: cur.xrayOptions.depthGlow,
          showRawNow: Boolean(showRawNow),
          replayHour: viewState.replayHour,
          monteCarlo: viewState.customRun?.monte_carlo ?? data.results.monte_carlo,
          timeseries: hasSimNow ? (viewState.customRun?.timeseries ?? data.timeseries) : null,
        });

        if (!prefersReducedMotion) {
          threeScene.animate(dt, elapsed);
        }

        tmpProjMat.fromArray(options.defaultProjectionData.mainMatrix as unknown as number[]);
        threeScene.camera.projectionMatrix.copy(tmpProjMat).multiply(localTransformMat);
        threeScene.camera.projectionMatrixInverse.copy(threeScene.camera.projectionMatrix).invert();

        renderer.resetState();
        renderer.render(threeScene.scene, threeScene.camera);

        updateSyncedLabels();

        // Throttled intake frustum edge check (~2 Hz)
        const now = performance.now();
        const tel = telemetryRef.current;
        if (now - tel.lastFrameCheck > 450) {
          tel.lastFrameCheck = now;
          if (intakeNode && plantNode) {
            if (intakeInBounds) {
              if (tel.lastIntakeIn !== true) {
                tel.lastIntakeIn = true;
                tel.lastIntakeEdge = null;
                setIntakeFrustum(true, null);
              }
            } else {
              const pt = map.project([intakeNode.lon, intakeNode.lat]);
              const cw = Math.max(1, containerSizeRef.current.w || 1);
              const ch = Math.max(1, containerSizeRef.current.h || 1);
              const sx = THREE.MathUtils.clamp(pt.x / cw, 0.25, 0.78);
              const sy = THREE.MathUtils.clamp(pt.y / ch, 0.22, 0.78);
              if (
                tel.lastIntakeIn !== false ||
                !tel.lastIntakeEdge ||
                Math.abs(tel.lastIntakeEdge.x - sx) > 0.01 ||
                Math.abs(tel.lastIntakeEdge.y - sy) > 0.01
              ) {
                tel.lastIntakeIn = false;
                tel.lastIntakeEdge = { x: sx, y: sy };
                const distKm =
                  Math.hypot(intakeNode.x - plantNode.x, intakeNode.z - plantNode.z) / 1000;
                setIntakeFrustum(false, { x: sx, y: sy, distKm });
              }
            }
          }
        }

        if (ma.active || isMapMoving) {
          if (!document.hidden && !contextIsLost) map.triggerRepaint();
        } else if (!prefersReducedMotion && !document.hidden && !contextIsLost && !idleRepaintTimer) {
          const isSimActive = viewState.replayPlaying || activeCalloutsRef.current.length > 0;
          idleRepaintTimer = window.setTimeout(() => {
            idleRepaintTimer = null;
            if (!disposed && !contextIsLost && !document.hidden) {
              map.triggerRepaint();
            }
          }, isSimActive ? 55 : 100);
        }
      },
    };

    const attachCustomLayer = () => {
      if (!map.getLayer(CUSTOM_LAYER_ID)) {
        map.addLayer(customThreeLayer);
      }
      syncRealAreasLayers(map);
      syncSentinelOverlay(map, latestRef.current.layers.imagery2026);
      setStyleLoadNonce((n) => n + 1);
    };

    map.on('style.load', attachCustomLayer);

    map.on('movestart', (ev) => {
      isMapMoving = true;
      if (ev && 'originalEvent' in ev && ev.originalEvent) {
        markUserMapDrag();
      }
    });

    let lastCoordLat = initPose.center[1];
    let lastCoordLon = initPose.center[0];
    map.on('move', () => {
      const c = map.getCenter();
      if (Math.abs(c.lat - lastCoordLat) > 0.00005 || Math.abs(c.lng - lastCoordLon) > 0.00005) {
        lastCoordLat = c.lat;
        lastCoordLon = c.lng;
        setLiveCoords(c.lat, c.lng);
      }
      updateSyncedLabels();
    });

    map.on('moveend', () => {
      isMapMoving = false;
      saveCameraSnapshot();
    });

    const onVisibilityChange = () => {
      if (disposed || document.hidden) return;
      const canvas = map.getCanvas();
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      if (!gl || gl.isContextLost()) {
        scheduleAutoRemount();
      } else if (!contextIsLost) {
        map.triggerRepaint();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const onMapError = (ev: { error?: { message?: string } }) => {
      const msg = ev.error?.message?.toLowerCase() ?? '';
      if (msg.includes('webgl') && msg.includes('context')) {
        scheduleAutoRemount();
      }
    };
    map.on('error', onMapError);

    map.on('pitchend', () => {
      if (morphAnimRef.current.active) return;
      const p = map.getPitch();
      const desired: 0 | 1 = p <= 10 ? 1 : 0;
      if (desired !== latestRef.current.targetMorphT) {
        setTargetMorph(desired);
      }
    });

    map.on('click', (e: MapMouseEvent) => {
      const { w, h } = containerSizeRef.current;
      if (w <= 0 || h <= 0) return;
      const ndcX = (e.point.x / w) * 2 - 1;
      const ndcY = 1 - (e.point.y / h) * 2;
      const hit = threeScene.pick(ndcX, ndcY);
      if (hit) {
        if (hit.kind === 'district' && hit.id.startsWith('DIST-')) {
          const distNum = Number(hit.id.slice(5));
          const matchedArea = areaByDistId.get(distNum);
          if (matchedArea) {
            selectAsset(matchedArea.id, 'area');
            setFocusAreaId(matchedArea.id);
            return;
          }
        }
        selectAsset(hit.id, hit.kind);
        setFocusAreaId(null);
        return;
      }

      const areaLayers = [REAL_AREAS_PT_LYR, REAL_AREAS_FILL_LYR].filter((id) => Boolean(map.getLayer(id)));
      if (areaLayers.length > 0) {
        const feats = map.queryRenderedFeatures(e.point, { layers: areaLayers });
        const areaId = feats[0]?.properties?.id as string | undefined;
        if (areaId) {
          selectAsset(areaId, 'area');
          setFocusAreaId(areaId);
          return;
        }
      }
    });

    map.on('mousemove', (e: MapMouseEvent) => {
      const areaLayers = [REAL_AREAS_PT_LYR, REAL_AREAS_FILL_LYR].filter((id) => Boolean(map.getLayer(id)));
      if (areaLayers.length === 0) return;
      const feats = map.queryRenderedFeatures(e.point, { layers: areaLayers });
      map.getCanvas().style.cursor = feats.length > 0 ? 'pointer' : '';
    });

    // Imperatively track high-frequency replayHour ticks without re-rendering React TwinCanvas
    let lastReplayHourSub = useView.getState().replayHour;
    let lastSimActSub = useView.getState().simActivated;
    let lastCustomRunSub = useView.getState().customRun;
    const unsubSim = useView.subscribe((state) => {
      if (
        state.replayHour === lastReplayHourSub &&
        state.simActivated === lastSimActSub &&
        state.customRun === lastCustomRunSub
      ) {
        return;
      }
      lastReplayHourSub = state.replayHour;
      lastSimActSub = state.simActivated;
      lastCustomRunSub = state.customRun;
      if (updateShortAreasForState(state)) {
        syncRealAreasLayers(map);
      }
      if (!disposed && !contextIsLost && !document.hidden) {
        map.triggerRepaint();
      }
    });

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        containerSizeRef.current = { w: Math.round(rect.width), h: Math.round(rect.height) };
      } else {
        containerSizeRef.current = { w: container.clientWidth, h: container.clientHeight };
      }
      map.resize();
      updateSyncedLabels(true);
    });
    ro.observe(container);

    return () => {
      disposed = true;
      unsubSim();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (idleRepaintTimer) window.clearTimeout(idleRepaintTimer);
      if (healthyTimer) window.clearTimeout(healthyTimer);
      if (restoreTimerRef.current) window.clearTimeout(restoreTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (glCanvas && glLostListener) glCanvas.removeEventListener('webglcontextlost', glLostListener);
      if (glCanvas && glRestoredListener) glCanvas.removeEventListener('webglcontextrestored', glRestoredListener);
      threeScene.dispose();
      threeSceneRef.current = null;
      threeRendererRef.current?.dispose();
      threeRendererRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, remountNonce]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    appliedStyleRef.current = mapStyle;

    const needsGeoJson = (mapStyle === 'dark' || mapStyle === 'xray') && map.isStyleLoaded();
    if (needsGeoJson) {
      const beforeId = map.getLayer(REAL_AREAS_FILL_LYR)
        ? REAL_AREAS_FILL_LYR
        : map.getLayer(CUSTOM_LAYER_ID)
          ? CUSTOM_LAYER_ID
          : undefined;
      if (!map.getSource('localBuildings')) {
        map.addSource('localBuildings', { type: 'geojson', data: '/geo/buildings.geojson' });
      }
      if (!map.getSource('localRoads')) {
        map.addSource('localRoads', { type: 'geojson', data: '/geo/roads.geojson' });
      }
      if (mapStyle === 'dark') {
        if (!map.getLayer('dark-local-buildings')) {
          map.addLayer(
            {
              id: 'dark-local-buildings',
              type: 'fill',
              source: 'localBuildings',
              paint: { 'fill-color': '#18202E', 'fill-outline-color': '#273245' },
              layout: { visibility: 'visible' },
            },
            beforeId,
          );
        }
        if (!map.getLayer('dark-local-roads-minor')) {
          map.addLayer(
            {
              id: 'dark-local-roads-minor',
              type: 'line',
              source: 'localRoads',
              filter: ['!in', 'highway', 'trunk', 'trunk_link', 'secondary', 'secondary_link'],
              paint: { 'line-color': '#273245', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 17, 1.8] },
              layout: { visibility: 'visible' },
            },
            beforeId,
          );
        }
        if (!map.getLayer('dark-local-roads-major')) {
          map.addLayer(
            {
              id: 'dark-local-roads-major',
              type: 'line',
              source: 'localRoads',
              filter: ['in', 'highway', 'trunk', 'trunk_link', 'secondary', 'secondary_link'],
              paint: { 'line-color': '#3E4F6B', 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.4, 17, 3.2] },
              layout: { visibility: 'visible' },
            },
            beforeId,
          );
        }
      } else if (mapStyle === 'xray') {
        if (!map.getLayer('xray-local-buildings')) {
          map.addLayer(
            {
              id: 'xray-local-buildings',
              type: 'fill-extrusion',
              source: 'localBuildings',
              minzoom: 13.6,
              paint: {
                'fill-extrusion-color': '#38BDF8',
                'fill-extrusion-height': 10,
                'fill-extrusion-base': 0,
                'fill-extrusion-opacity': 0.16,
              },
              layout: { visibility: xrayOptions.wireframeBuildings ? 'visible' : 'none' },
            },
            beforeId,
          );
        }
        if (!map.getLayer('xray-local-roads-minor')) {
          map.addLayer(
            {
              id: 'xray-local-roads-minor',
              type: 'line',
              source: 'localRoads',
              filter: ['!in', 'highway', 'trunk', 'trunk_link', 'secondary', 'secondary_link'],
              paint: {
                'line-color': 'rgba(56, 189, 248, 0.24)',
                'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 17, 1.3],
              },
              layout: { visibility: 'visible' },
            },
            beforeId,
          );
        }
        if (!map.getLayer('xray-local-roads-major')) {
          map.addLayer(
            {
              id: 'xray-local-roads-major',
              type: 'line',
              source: 'localRoads',
              filter: ['in', 'highway', 'trunk', 'trunk_link', 'secondary', 'secondary_link'],
              paint: {
                'line-color': 'rgba(34, 211, 238, 0.45)',
                'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.1, 17, 2.5],
              },
              layout: { visibility: 'visible' },
            },
            beforeId,
          );
        }
      }
    }

    const showSat = mapStyle === 'satellite' || mapStyle === 'xray';
    const isXray = mapStyle === 'xray';
    if (map.getLayer('dark-bg')) {
      map.setPaintProperty('dark-bg', 'background-color', isXray ? '#030B17' : '#0E1117');
      map.setLayoutProperty('dark-bg', 'visibility', mapStyle === 'dark' || isXray ? 'visible' : 'none');
    }
    for (const satLyr of ['esri-horizon-layer', LOCAL_TILES_LAYER_ID, 'esri-sat-layer']) {
      if (map.getLayer(satLyr)) {
        map.setLayoutProperty(satLyr, 'visibility', showSat ? 'visible' : 'none');
        map.setPaintProperty(satLyr, 'raster-opacity', isXray ? 0.72 : 1);
        map.setPaintProperty(satLyr, 'raster-saturation', isXray ? -0.82 : 0);
        map.setPaintProperty(satLyr, 'raster-brightness-max', isXray ? 0.4 : 1);
        map.setPaintProperty(satLyr, 'raster-contrast', isXray ? 0.25 : 0);
      }
    }
    for (const id of DARK_LAYER_IDS) {
      if (id === 'dark-bg') continue;
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', mapStyle === 'dark' ? 'visible' : 'none');
      }
    }
    for (const xid of XRAY_LAYER_IDS) {
      if (!map.getLayer(xid)) continue;
      if (xid === 'xray-local-buildings') {
        map.setLayoutProperty(xid, 'visibility', isXray && xrayOptions.wireframeBuildings ? 'visible' : 'none');
      } else if (xid === REAL_AREAS_XRAY_EXTRUDE_LYR) {
        map.setLayoutProperty(
          xid,
          'visibility',
          isXray && xrayOptions.extrudeAreas && layers.areas ? 'visible' : 'none',
        );
      } else {
        map.setLayoutProperty(xid, 'visibility', isXray ? 'visible' : 'none');
      }
    }
    if (map.isStyleLoaded()) syncRealAreasLayers(map);
    map.triggerRepaint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapStyle, xrayOptions, styleLoadNonce]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncSentinelOverlay(map, layers.imagery2026);
    map.triggerRepaint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers.imagery2026]);

  useEffect(() => {
    const map = mapRef.current;
    if (map) syncRealAreasLayers(map);
    map?.triggerRepaint();
    updateSyncedLabels(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, layers, selectedId, focusAreaId, focusHayy, focusZone, cameraPreset, areaGeo]);

  useEffect(() => {
    const ma = morphAnimRef.current;
    if (ma.targetT === targetMorphT && !ma.active && Math.abs(ma.currentT - targetMorphT) < 1e-4) {
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const fullDuration = reducedMotion ? 150 : 900;
    const remainingFrac = Math.abs(targetMorphT - ma.currentT);
    ma.startT = ma.currentT;
    ma.targetT = targetMorphT;
    ma.startTime = performance.now();
    ma.durationMs = Math.max(40, fullDuration * Math.max(0.15, remainingFrac));
    ma.active = true;

    const map = mapRef.current;
    if (map) {
      const cfg = presets.cameraMap[cameraPreset];
      if (targetMorphT === 1) {
        map.easeTo({ pitch: 0, bearing: 0, duration: ma.durationMs });
      } else {
        map.easeTo({
          pitch: cfg?.pitch ?? 56,
          bearing: cfg?.bearing ?? -16,
          duration: ma.durationMs,
        });
      }
      map.triggerRepaint();
    }
  }, [targetMorphT, cameraPreset, presets]);

  useEffect(() => {
    if (presetNonce === 0) return;
    const map = mapRef.current;
    const pose = presets.cameraMap[cameraPreset];
    if (!map || !pose) return;
    const is2D = targetMorphT === 1;
    map.flyTo({
      center: pose.center,
      zoom: pose.zoom,
      pitch: is2D ? 0 : pose.pitch,
      bearing: is2D ? 0 : pose.bearing,
      duration: 1100,
    });
  }, [cameraPreset, presetNonce, presets, targetMorphT]);

  useEffect(() => {
    if (zoneNonce === 0) return;
    const map = mapRef.current;
    const pose = presets.zoneMap[zoneView];
    if (!map || !pose) return;
    const is2D = targetMorphT === 1;
    map.flyTo({
      center: pose.center,
      zoom: pose.zoom,
      pitch: is2D ? 0 : pose.pitch,
      bearing: is2D ? 0 : pose.bearing,
      duration: 1100,
    });
  }, [zoneView, zoneNonce, presets, targetMorphT]);

  useEffect(() => {
    if (!flyTarget) return;
    const map = mapRef.current;
    if (!map) return;
    const { lat, lon } = enuToLatLon(flyTarget.x, flyTarget.z, origin);
    const is2D = targetMorphT === 1;
    map.flyTo({
      center: [lon, lat],
      zoom: 15.5,
      pitch: is2D ? 0 : 60,
      bearing: is2D ? 0 : -12,
      duration: 1100,
    });
  }, [flyTarget, origin, targetMorphT]);

  useEffect(() => {
    if (!flyGeoTarget) return;
    const map = mapRef.current;
    if (!map) return;
    const is2D = targetMorphT === 1;
    map.flyTo({
      center: [flyGeoTarget.lon, flyGeoTarget.lat],
      zoom: flyGeoTarget.zoom ?? 15.4,
      pitch: is2D ? 0 : 54,
      bearing: is2D ? 0 : -12,
      duration: 1000,
    });
  }, [flyGeoTarget, targetMorphT]);

  const hasIntake = Boolean(data.design.intake);
  const m0 = computeMorphMetrics(morphAnimRef.current.currentT);

  const tankCapMap = useMemo(
    () => new Map(data.design.tanks.map((t) => [t.id, t.m3])),
    [data.design.tanks],
  );

  const handleSelectArea = useCallback(
    (areaId: string) => {
      selectAsset(areaId, 'area');
      setFocusAreaId(areaId);
    },
    [selectAsset, setFocusAreaId],
  );

  const handleSelectNode = useCallback(
    (id: string, kind: DerivedNode['kind']) => {
      selectAsset(id, kind);
    },
    [selectAsset],
  );

  const handleCalloutsChanged = useCallback(() => {
    updateSyncedLabels(true);
    mapRef.current?.triggerRepaint();
  }, [updateSyncedLabels]);

  return (
    <div className="fixed inset-0 z-0 h-full w-full overflow-hidden">
      <ErrorBoundary name="MapLibre 3D Scene">
        <div ref={mapContainerRef} className="h-full w-full" />
      </ErrorBoundary>

      {contextUi === 'failed' && (
        <div
          role="alert"
          className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0B1120]/90 p-6"
        >
          <div className="studio-card-solid max-w-md rounded-2xl p-5" dir="rtl">
            <div className="text-xs font-bold text-rose-400">
              تعذر تشغيل سياق العرض ثلاثي الأبعاد (WebGL)
            </div>
            <p className="mt-2 text-sm text-slate-300">
              ضغط الرسوميات في المتصفح أوقف تسريع GPU مؤقتاً. اضغط لإعادة تشغيل الخريطة فوراً.
            </p>
            <button
              type="button"
              onClick={() => {
                recoveryCountRef.current = 0;
                setContextUi('none');
                setRemountNonce((n) => n + 1);
              }}
              className="mt-4 cursor-pointer rounded-lg bg-[#0EA5E9] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0284C7]"
            >
              إعادة تشغيل الخريطة
            </button>
          </div>
        </div>
      )}

      {areaGeo && (
        <AreaLabelsLayer
          areas={data.areas}
          mapStyle={mapStyle}
          selectedId={selectedId}
          focusAreaId={focusAreaId}
          onSelectArea={handleSelectArea}
          areaLabelDomRefs={areaLabelDomRefs}
          areaLeaderDomRefs={areaLeaderDomRefs}
        />
      )}

      <LandmarkLabelsLayer
        nodes={landmarkLabels}
        selectedId={selectedId}
        tankCapMap={tankCapMap}
        initialOpacity={m0.label3dOpacity}
        labelDomRefs={labelDomRefs}
        onSelectNode={handleSelectNode}
      />

      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        <EmergencyCalloutsLayer
          data={data}
          origin={origin}
          incidentDomRefs={incidentDomRefs}
          activeCalloutsRef={activeCalloutsRef}
          onCalloutsChanged={handleCalloutsChanged}
        />
      </div>

      <IntakeEdgePill hasIntake={hasIntake} />

      {contextUi === 'recovering' && (
        <div className="pointer-events-none absolute bottom-16 left-1/2 z-30 -translate-x-1/2">
          <div className="studio-card-solid rounded-full px-3.5 py-1.5 text-xs font-medium text-slate-200">
            جارٍ إعادة تنشيط العرض ثلاثي الأبعاد...
          </div>
        </div>
      )}
    </div>
  );
};
