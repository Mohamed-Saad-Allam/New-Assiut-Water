import type { z } from 'zod';
import type {
  BasemapBoundsSchema,
  DerivedSchema,
  DesignSchema,
  RealAreaSchema,
  ResultsSchema,
  TimeseriesSchema,
} from './schemas';

export type DerivedData = z.infer<typeof DerivedSchema>;
export type DesignData = z.infer<typeof DesignSchema>;
export type ResultsData = z.infer<typeof ResultsSchema>;
export type RealArea = z.infer<typeof RealAreaSchema>;
export type BasemapBounds = z.infer<typeof BasemapBoundsSchema>;
export type TimeseriesData = z.infer<typeof TimeseriesSchema>;

export type DerivedNode = DerivedData['nodes'][number];
export type DerivedSegment = DerivedData['segments'][number];
export type DerivedHull = DerivedData['hulls'][number];
export type DerivedDistrict = DerivedData['districts'][number];

export interface LoadedDataset {
  design: DesignData;
  results: ResultsData;
  derived: DerivedData;
  areas: RealArea[];
  basemapBounds: BasemapBounds | null;
  basemap2026Bounds: BasemapBounds | null;
  basemapAvailable: boolean;
  basemap2026Available: boolean;
  timeseries: TimeseriesData | null;
  mtimes: Record<string, string | null>;
}

export interface DataLoadError {
  file: string;
  expectedPath: string;
  field?: string;
  message: string;
}

export interface GeoWorkerChunk {
  key: string;
  positions: Float32Array;
  baseYs: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  featureCount: number;
}

export interface GeoRoadData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  linePositions: Float32Array;
  wayCount: number;
  totalLengthKm: number;
}

export interface GeoWorkerResult {
  buildingsAvailable: boolean;
  roadsAvailable: boolean;
  buildingChunks: GeoWorkerChunk[];
  totalFootprints: number;
  failedTriangulations: number;
  districtsCovered: number;
  perDistrictCounts: Record<number, number>;
  roads: GeoRoadData | null;
  workerMode: 'worker' | 'main-thread';
}
