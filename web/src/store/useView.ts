import { create } from 'zustand';
import type { DerivedNode, ResultsData, TimeseriesData } from '../data/types';
import { findFirstIncidentHour } from '../lib/incidents';

export type MainTab = 'overview' | 'operations' | 'analytics';
export type ZoneViewKey = 'full' | 'zone1' | 'zone2' | 'zone3' | 'nile_sector';
export type MapStyleMode = 'satellite' | 'dark' | 'xray';

export interface XrayOptions {
  wireframeBuildings: boolean;
  extrudeAreas: boolean;
  depthGlow: boolean;
}

export type CameraPreset =
  | 'Overview'
  | 'Plant'
  | 'Zone 1'
  | 'T-Z1'
  | 'Raw mains'
  | 'Fit all';

export interface LayerVisibility {
  labels: boolean;
  areas: boolean;
  districts: boolean;
  trunks: boolean;
  feeders: boolean;
  rawMains: boolean;
  tanks: boolean;
  pumps: boolean;
  prvs: boolean;
  generation: boolean;
  shortageOverlay: boolean;
  imagery2026: boolean;
}

export interface FlyGeoTarget {
  lat: number;
  lon: number;
  zoom?: number;
  id: number;
}

export interface SensitivitySelection {
  group: 'base' | 'pop' | 'break' | 'pump' | 'power';
  index: number;
}

export interface FlyTarget {
  x: number;
  z: number;
  distance?: number;
  id: number;
}

export interface SimulationInputParams {
  population: number;
  break_scale: number;
  n_repair_crews: number;
  break_repair_mean_h: number;
  n_reps: number;
  seed: number;
  hours: number;
  warmup: number;
  lost_pump_group: string | null;
  dma01_on_rh: boolean;
  power_outage: boolean;
  disable: string[];
}

export interface CustomSimulationRun {
  run_id: string;
  generated_at: string;
  elapsed_s: number;
  model_version: string;
  design_version: string;
  inputs: SimulationInputParams & { pop_scale: number };
  monte_carlo: ResultsData['monte_carlo'];
  timeseries: TimeseriesData;
}

export interface ViewState {
  activeTab: MainTab;
  morphT: number;
  targetMorphT: 0 | 1;
  isMorphing: boolean;
  mapStyle: MapStyleMode;
  lang: 'en' | 'ar';
  zoneView: ZoneViewKey;
  zoneNonce: number;
  isolateZone: boolean;
  selectedId: string | null;
  selectedKind: DerivedNode['kind'] | 'pipe' | 'area' | null;
  focusAreaId: string | null;
  focusHayy: string | null;
  focusZone: number | null;
  layers: LayerVisibility;
  cameraPreset: CameraPreset;
  presetNonce: number;
  flyTarget: FlyTarget | null;
  flyGeoTarget: FlyGeoTarget | null;
  sensitivity: SensitivitySelection;
  crews: number;
  replayHour: number;
  replayPlaying: boolean;
  simSpeed: 1 | 5 | 15;
  followSimCamera: boolean;
  skipQuietHours: boolean;
  lastUserDragAt: number;
  bottomDrawerOpen: boolean;
  scenariosDrawerOpen: boolean;
  simActivated: boolean;
  simModalOpen: boolean;
  simRunning: boolean;
  simError: string | null;
  customRun: CustomSimulationRun | null;
  lastSimParams: SimulationInputParams;
  liveCoords: { lat: number; lon: number };
  intakeInFrustum: boolean;
  intakeEdgePos: { x: number; y: number; distKm: number } | null;
  xrayOptions: XrayOptions;

  setActiveTab: (tab: MainTab) => void;
  setTargetMorph: (target: 0 | 1) => void;
  setMorphProgress: (t: number, morphing: boolean) => void;
  setMapStyle: (style: MapStyleMode) => void;
  toggleLang: () => void;
  setZoneView: (view: ZoneViewKey) => void;
  setIsolateZone: (isolate: boolean) => void;
  selectAsset: (id: string | null, kind?: DerivedNode['kind'] | 'pipe' | 'area' | null) => void;
  setFocusAreaId: (areaId: string | null) => void;
  setFocusHayy: (hayy: string | null) => void;
  setFocusZone: (zone: number | null) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  flyToPoint: (x: number, z: number, distance?: number) => void;
  flyToLatLon: (lat: number, lon: number, zoom?: number) => void;
  setSensitivity: (sel: SensitivitySelection) => void;
  setCrews: (crews: number) => void;
  setReplayHour: (hour: number) => void;
  setReplayPlaying: (playing: boolean) => void;
  cycleSimSpeed: () => void;
  setFollowSimCamera: (follow: boolean) => void;
  setSkipQuietHours: (skip: boolean) => void;
  markUserMapDrag: () => void;
  setBottomDrawerOpen: (open: boolean) => void;
  setScenariosDrawerOpen: (open: boolean) => void;
  activateBaselineResults: () => void;
  setSimModalOpen: (open: boolean) => void;
  setSimRunning: (running: boolean) => void;
  setSimError: (err: string | null) => void;
  setCustomRun: (run: CustomSimulationRun | null) => void;
  setLastSimParams: (params: SimulationInputParams) => void;
  setLiveCoords: (lat: number, lon: number) => void;
  setIntakeFrustum: (inFrustum: boolean, edge: { x: number; y: number; distKm: number } | null) => void;
  toggleXrayOption: (key: keyof XrayOptions) => void;
  resetAll: () => void;
}

export const DEFAULT_SIM_PARAMS: SimulationInputParams = {
  population: 85344,
  break_scale: 1.0,
  n_repair_crews: 2,
  break_repair_mean_h: 6.0,
  n_reps: 3,
  seed: 1,
  hours: 8760,
  warmup: 720,
  lost_pump_group: null,
  dma01_on_rh: false,
  power_outage: false,
  disable: [],
};

export const useView = create<ViewState>((set) => ({
  activeTab: 'operations',
  morphT: 0,
  targetMorphT: 0,
  isMorphing: false,
  mapStyle: 'satellite',
  lang: 'ar',
  zoneView: 'full',
  zoneNonce: 0,
  isolateZone: false,
  selectedId: 'PLANT',
  selectedKind: 'plant',
  focusAreaId: null,
  focusHayy: null,
  focusZone: null,
  layers: {
    labels: true,
    areas: true,
    districts: true,
    trunks: true,
    feeders: true,
    rawMains: true,
    tanks: true,
    pumps: true,
    prvs: true,
    generation: true,
    shortageOverlay: false,
    imagery2026: false,
  },
  cameraPreset: 'Overview',
  presetNonce: 0,
  flyTarget: null,
  flyGeoTarget: null,
  sensitivity: { group: 'base', index: 0 },
  crews: 2,
  replayHour: 0,
  replayPlaying: false,
  simSpeed: 1,
  followSimCamera: true,
  skipQuietHours: true,
  lastUserDragAt: 0,
  bottomDrawerOpen: false,
  scenariosDrawerOpen: false,
  simActivated: false,
  simModalOpen: false,
  simRunning: false,
  simError: null,
  customRun: null,
  lastSimParams: DEFAULT_SIM_PARAMS,
  liveCoords: { lat: 27.2606, lon: 31.2949 },
  intakeInFrustum: false,
  intakeEdgePos: null,
  xrayOptions: {
    wireframeBuildings: true,
    extrudeAreas: true,
    depthGlow: true,
  },

  setActiveTab: (activeTab) => set({ activeTab }),
  setTargetMorph: (target) => set({ targetMorphT: target, isMorphing: true }),
  setMorphProgress: (t, morphing) => set({ morphT: t, isMorphing: morphing }),
  setMapStyle: (mapStyle) => set({ mapStyle }),
  toggleXrayOption: (key) =>
    set((s) => ({
      xrayOptions: { ...s.xrayOptions, [key]: !s.xrayOptions[key] },
    })),
  toggleLang: () => set((s) => ({ lang: s.lang === 'en' ? 'ar' : 'en' })),
  setZoneView: (zoneView) =>
    set((s) => ({
      zoneView,
      zoneNonce: s.zoneNonce + 1,
      focusZone:
        zoneView === 'zone1' ? 1 : zoneView === 'zone2' ? 2 : zoneView === 'zone3' ? 3 : null,
      focusAreaId: null,
      focusHayy: null,
    })),
  setIsolateZone: (isolateZone) => set({ isolateZone }),
  selectAsset: (id, kind = null) => set({ selectedId: id, selectedKind: kind }),
  setFocusAreaId: (areaId) => set({ focusAreaId: areaId, focusZone: null }),
  setFocusHayy: (hayy) => set({ focusHayy: hayy, focusAreaId: null, focusZone: null }),
  setFocusZone: (zone) => set({ focusZone: zone, focusAreaId: null, focusHayy: null }),
  toggleLayer: (key) => set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] } })),
  setCameraPreset: (preset) =>
    set((s) => ({ cameraPreset: preset, presetNonce: s.presetNonce + 1, flyTarget: null, flyGeoTarget: null })),
  flyToPoint: (x, z, distance = 1200) =>
    set({ flyTarget: { x, z, distance, id: Date.now() }, flyGeoTarget: null }),
  flyToLatLon: (lat, lon, zoom = 15.2) =>
    set({ flyGeoTarget: { lat, lon, zoom, id: Date.now() }, flyTarget: null }),
  setSensitivity: (sensitivity) => set({ sensitivity, simActivated: true }),
  setCrews: (crews) => set({ crews }),
  setReplayHour: (replayHour) => set({ replayHour: Math.max(0, Math.round(replayHour)) }),
  setReplayPlaying: (replayPlaying) => set({ replayPlaying }),
  cycleSimSpeed: () =>
    set((s) => ({
      simSpeed: s.simSpeed === 1 ? 5 : s.simSpeed === 5 ? 15 : 1,
    })),
  setFollowSimCamera: (followSimCamera) => set({ followSimCamera }),
  setSkipQuietHours: (skipQuietHours) => set({ skipQuietHours }),
  markUserMapDrag: () => set({ lastUserDragAt: Date.now() }),
  setBottomDrawerOpen: (bottomDrawerOpen) => set({ bottomDrawerOpen }),
  setScenariosDrawerOpen: (scenariosDrawerOpen) => set({ scenariosDrawerOpen }),
  activateBaselineResults: () => set({ simActivated: true }),
  setSimModalOpen: (simModalOpen) => set({ simModalOpen, simError: null }),
  setSimRunning: (simRunning) => set({ simRunning }),
  setSimError: (simError) => set({ simError }),
  setCustomRun: (customRun) =>
    set((s) => {
      if (!customRun) {
        return {
          customRun: null,
          simActivated: false,
          sensitivity: { group: 'base', index: 0 },
          replayHour: 0,
          replayPlaying: false,
        };
      }
      const startHour = findFirstIncidentHour(customRun.timeseries);
      return {
        customRun,
        simActivated: true,
        sensitivity: { group: 'base', index: 0 },
        replayHour: startHour,
        replayPlaying: true,
        simSpeed: 1,
        bottomDrawerOpen: true,
        layers: { ...s.layers, shortageOverlay: true },
      };
    }),
  setLastSimParams: (lastSimParams) => set({ lastSimParams }),
  setLiveCoords: (lat, lon) =>
    set((s) =>
      Math.abs(lat - s.liveCoords.lat) < 0.00005 && Math.abs(lon - s.liveCoords.lon) < 0.00005
        ? s
        : { liveCoords: { lat, lon } },
    ),
  setIntakeFrustum: (intakeInFrustum, intakeEdgePos) => set({ intakeInFrustum, intakeEdgePos }),
  resetAll: () =>
    set((s) => ({
      zoneView: 'full',
      zoneNonce: s.zoneNonce + 1,
      isolateZone: false,
      focusAreaId: null,
      focusHayy: null,
      focusZone: null,
      cameraPreset: 'Overview',
      presetNonce: s.presetNonce + 1,
      flyTarget: null,
      flyGeoTarget: null,
      targetMorphT: 0,
      isMorphing: true,
    })),
}));
