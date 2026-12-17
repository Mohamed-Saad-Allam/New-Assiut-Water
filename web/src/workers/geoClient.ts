import type { DerivedNode, RealArea } from '../data/types';
import type { GeoOrigin } from '../lib/geo';
import {
  computePackedAreaGeo,
  unpackAreaAnchors,
  type AreaAnchor,
  type PackedAreaGeoResult,
  type ProjectedGeoJsonResult,
} from '../lib/geoWorkerMath';
import type { GeoWorkerRequest, GeoWorkerResponse } from './geo.worker';

export interface ResolvedAreaGeoPayload {
  anchorsById: Map<string, AreaAnchor>;
  hullsF32: Float32Array;
  polyFC: PackedAreaGeoResult['polyFC'];
  ptFC: PackedAreaGeoResult['ptFC'];
}

let sharedWorker: Worker | null = null;
let nextReqId = 1;
const pending = new Map<
  number,
  {
    resolve: (val: unknown) => void;
    reject: (err: unknown) => void;
  }
>();

function getGeoWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!sharedWorker) {
    sharedWorker = new Worker(new URL('./geo.worker.ts', import.meta.url), { type: 'module' });
    sharedWorker.onmessage = (ev: MessageEvent<GeoWorkerResponse>) => {
      const msg = ev.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.type === 'ERROR') {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg);
      }
    };
    sharedWorker.onerror = (ev) => {
      for (const [, entry] of pending) {
        entry.reject(new Error(ev.message || 'Geo worker error'));
      }
      pending.clear();
      sharedWorker?.terminate();
      sharedWorker = null;
    };
  }
  return sharedWorker;
}

function callWorker<T>(reqBuilder: (id: number) => GeoWorkerRequest): Promise<T> {
  const w = getGeoWorker();
  if (!w) return Promise.reject(new Error('Web Workers unavailable'));
  const id = nextReqId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: resolve as (val: unknown) => void,
      reject,
    });
    w.postMessage(reqBuilder(id));
  });
}

/**
 * Offloads area ENU projection, hull bounds, and non-overlapping label placement
 * to `geo.worker.ts`, receiving transferable Float32Arrays without blocking initial paint.
 */
export async function computeAreaGeoOffThread(
  areas: readonly RealArea[],
  nodes: readonly DerivedNode[],
  origin: GeoOrigin,
): Promise<ResolvedAreaGeoPayload> {
  if (typeof Worker !== 'undefined') {
    try {
      const res = await callWorker<Extract<GeoWorkerResponse, { type: 'AREA_ANCHORS_READY' }>>((id) => ({
        id,
        type: 'COMPUTE_AREA_ANCHORS',
        areas,
        nodes,
        origin,
      }));
      return {
        anchorsById: unpackAreaAnchors(res.areaIds, res.anchorsF32, origin),
        hullsF32: res.hullsF32,
        polyFC: res.polyFC,
        ptFC: res.ptFC,
      };
    } catch {
      // Fallback below if worker startup fails in restricted contexts
    }
  }
  const sync = computePackedAreaGeo(areas, nodes, origin);
  return {
    anchorsById: unpackAreaAnchors(sync.areaIds, sync.anchorsF32, origin),
    hullsF32: sync.hullsF32,
    polyFC: sync.polyFC,
    ptFC: sync.ptFC,
  };
}

/** Parses and projects heavy GeoJSON files to ENU Float32Arrays off-main-thread. */
export async function projectGeoJsonOffThread(
  url: string,
  origin: GeoOrigin,
): Promise<ProjectedGeoJsonResult | null> {
  if (typeof Worker === 'undefined') return null;
  try {
    const res = await callWorker<Extract<GeoWorkerResponse, { type: 'GEOJSON_PROJECTED' }>>((id) => ({
      id,
      type: 'PARSE_GEOJSON_URL',
      url,
      origin,
    }));
    return {
      positionsF32: res.positionsF32,
      hullF32: res.hullF32,
      featureCount: res.featureCount,
      vertexCount: res.vertexCount,
      bounds: res.bounds,
    };
  } catch {
    return null;
  }
}
