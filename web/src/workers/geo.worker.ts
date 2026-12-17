import type { DerivedNode, RealArea } from '../data/types';
import type { GeoOrigin } from '../lib/geo';
import { computePackedAreaGeo, projectGeoJsonToEnuF32 } from '../lib/geoWorkerMath';

export type GeoWorkerRequest =
  | {
      id: number;
      type: 'COMPUTE_AREA_ANCHORS';
      areas: readonly RealArea[];
      nodes: readonly DerivedNode[];
      origin: GeoOrigin;
    }
  | {
      id: number;
      type: 'PARSE_GEOJSON_URL';
      url: string;
      origin: GeoOrigin;
    };

export type GeoWorkerResponse =
  | {
      id: number;
      type: 'AREA_ANCHORS_READY';
      areaIds: string[];
      anchorsF32: Float32Array;
      hullsF32: Float32Array;
      polyFC: ReturnType<typeof computePackedAreaGeo>['polyFC'];
      ptFC: ReturnType<typeof computePackedAreaGeo>['ptFC'];
    }
  | {
      id: number;
      type: 'GEOJSON_PROJECTED';
      positionsF32: Float32Array;
      hullF32: Float32Array;
      featureCount: number;
      vertexCount: number;
      bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    }
  | {
      id: number;
      type: 'ERROR';
      message: string;
    };

self.onmessage = async (ev: MessageEvent<GeoWorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'COMPUTE_AREA_ANCHORS') {
      const res = computePackedAreaGeo(msg.areas, msg.nodes, msg.origin);
      const reply: GeoWorkerResponse = {
        id: msg.id,
        type: 'AREA_ANCHORS_READY',
        areaIds: res.areaIds,
        anchorsF32: res.anchorsF32,
        hullsF32: res.hullsF32,
        polyFC: res.polyFC,
        ptFC: res.ptFC,
      };
      self.postMessage(reply, {
        transfer: [res.anchorsF32.buffer, res.hullsF32.buffer],
      });
      return;
    }

    if (msg.type === 'PARSE_GEOJSON_URL') {
      const response = await fetch(msg.url, { cache: 'force-cache' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} loading ${msg.url}`);
      }
      const text = await response.text();
      const projected = projectGeoJsonToEnuF32(text, msg.origin);
      const reply: GeoWorkerResponse = {
        id: msg.id,
        type: 'GEOJSON_PROJECTED',
        ...projected,
      };
      self.postMessage(reply, {
        transfer: [projected.positionsF32.buffer, projected.hullF32.buffer],
      });
    }
  } catch (err) {
    const reply: GeoWorkerResponse = {
      id: msg.id,
      type: 'ERROR',
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(reply);
  }
};
