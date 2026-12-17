import type { DerivedNode, RealArea } from '../data/types.ts';
import { enuToLatLon, latLonToEnu, type GeoOrigin } from './geo.ts';

export const HAYY_COLOR_HEX: Record<string, string> = {
  'الحي الأول': '#0EA5E9',
  'الحي الثاني': '#A855F7',
  'الحي الثالث': '#F59E0B',
  'الحي الخامس': '#EC4899',
  'المرحلة الثانية': '#10B981',
  'مركز المدينة': '#F43F5E',
  'المنطقة الإقليمية': '#6366F1',
};

export const AREA_ANCHOR_STRIDE = 5; // [dLonDeg, dLatDeg, bw, bh, needsLeader]

export interface AreaAnchor {
  labelLon: number;
  labelLat: number;
  needsLeader: boolean;
  bw: number;
  bh: number;
}

export interface PackedAreaGeoResult {
  areaIds: string[];
  anchorsF32: Float32Array;
  hullsF32: Float32Array;
  polyFC: {
    type: 'FeatureCollection';
    features: {
      type: 'Feature';
      properties: {
        id: string;
        name_ar: string;
        hayy: string;
        color: string;
        xray_color: string;
        xray_height: number;
        boundary_status: RealArea['boundary_status'];
      };
      geometry: { type: 'Polygon'; coordinates: number[][][] };
    }[];
  };
  ptFC: {
    type: 'FeatureCollection';
    features: {
      type: 'Feature';
      properties: {
        id: string;
        name_ar: string;
        hayy: string;
        color: string;
      };
      geometry: { type: 'Point'; coordinates: [number, number] };
    }[];
  };
}

interface Rect2D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectsOverlap(a: Rect2D, b: Rect2D, pad = 2): boolean {
  return !(
    a.x2 + pad <= b.x1 ||
    a.x1 >= b.x2 + pad ||
    a.y2 + pad <= b.y1 ||
    a.y1 >= b.y2 + pad
  );
}

export function estimateAreaBoxSize(area: RealArea): [number, number] {
  const chars = area.name_ar.length;
  const bw = Math.max(66, Math.min(200, Math.round(chars * 7.2 + 22)));
  const bh = area.boundary_status === 'no_published_boundary' ? 34 : 23;
  return [bw, bh];
}

/** Monotone-chain 2D convex hull over flattened [x0, z0, x1, z1, ...] coordinates. */
export function monotoneChainHull2D(points: readonly [number, number][]): [number, number][] {
  if (points.length <= 3) return points.slice();
  const sorted = points
    .slice()
    .sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: [number, number][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: [number, number][] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function unpackAreaAnchors(
  areaIds: readonly string[],
  anchorsF32: Float32Array,
  origin: GeoOrigin,
): Map<string, AreaAnchor> {
  const out = new Map<string, AreaAnchor>();
  for (let i = 0; i < areaIds.length; i++) {
    const off = i * AREA_ANCHOR_STRIDE;
    out.set(areaIds[i], {
      labelLon: origin.lon + anchorsF32[off],
      labelLat: origin.lat + anchorsF32[off + 1],
      bw: anchorsF32[off + 2],
      bh: anchorsF32[off + 3],
      needsLeader: anchorsF32[off + 4] > 0.5,
    });
  }
  return out;
}

/**
 * Computes ENU projections, convex-hull metrics, non-overlapping ground label anchors,
 * and GeoJSON FeatureCollections, packing numeric vectors into Float32Arrays.
 */
export function computePackedAreaGeo(
  areas: readonly RealArea[],
  nodes: readonly DerivedNode[],
  origin: GeoOrigin,
): PackedAreaGeoResult {
  const REF_M_PER_PX = 5.4;
  const cityRef = { x: 0, z: -1800 };
  const placedEnu: Rect2D[] = [];

  const landmarkReserveIds = new Set(['PLANT', 'INTAKE', 'T-RN', 'T-RH', 'T-Z1', 'T-RE']);
  for (const n of nodes) {
    if (!landmarkReserveIds.has(n.id)) continue;
    placedEnu.push({
      x1: n.x - 420,
      y1: n.z - 260,
      x2: n.x + 420,
      y2: n.z + 20,
    });
  }

  const sorted = [...areas].sort((a, b) => {
    if (a.boundary_status !== b.boundary_status) {
      return a.boundary_status === 'pdf_traced' ? -1 : 1;
    }
    return b.pop - a.pop;
  });

  const areaIds: string[] = [];
  const anchorsF32 = new Float32Array(sorted.length * AREA_ANCHOR_STRIDE);
  const allCityPoints: [number, number][] = [];

  const radiiM = [180, 290, 410, 550, 710, 890, 1090, 1310, 1550];
  const angleOffsets = [
    0, 0.38, -0.38, 0.76, -0.76, 1.14, -1.14, 1.52, -1.52, 1.9, -1.9, 2.28, -2.28, 2.66, -2.66, Math.PI,
  ];

  for (let idx = 0; idx < sorted.length; idx++) {
    const area = sorted[idx];
    const aEnu = latLonToEnu(area.lat, area.lon, origin);
    const [bw, bh] = estimateAreaBoxSize(area);
    const hwM = bw * REF_M_PER_PX * 0.5;
    const hhM = bh * REF_M_PER_PX * 0.5;
    allCityPoints.push([aEnu.x, aEnu.z]);

    let fitsInside = false;
    if (area.boundary_status === 'pdf_traced' && area.rings.length > 0 && area.rings[0].length >= 3) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [lon, lat] of area.rings[0]) {
        const vp = latLonToEnu(lat, lon, origin);
        allCityPoints.push([vp.x, vp.z]);
        if (vp.x < minX) minX = vp.x;
        if (vp.x > maxX) maxX = vp.x;
        if (vp.z < minZ) minZ = vp.z;
        if (vp.z > maxZ) maxZ = vp.z;
      }
      fitsInside = maxX - minX >= bw * 3.8 && maxZ - minZ >= bh * 3.2;
    }

    const canPlaceEnu = (cx: number, cz: number): boolean => {
      const cand: Rect2D = { x1: cx - hwM, y1: cz - hhM, x2: cx + hwM, y2: cz + hhM };
      for (const r of placedEnu) {
        if (rectsOverlap(cand, r, 24)) return false;
      }
      return true;
    };

    let lx = aEnu.x;
    let lz = aEnu.z;
    let needsLeader = false;

    if (!fitsInside || !canPlaceEnu(aEnu.x, aEnu.z)) {
      needsLeader = true;
      const baseAngle = Math.atan2(aEnu.z - cityRef.z, aEnu.x - cityRef.x);
      let found = false;
      outer: for (const rad of radiiM) {
        for (const dAng of angleOffsets) {
          const ang = baseAngle + dAng;
          const cx = aEnu.x + Math.cos(ang) * rad;
          const cz = aEnu.z + Math.sin(ang) * rad;
          if (canPlaceEnu(cx, cz)) {
            lx = cx;
            lz = cz;
            found = true;
            break outer;
          }
        }
      }
      if (!found) {
        lx = aEnu.x + Math.cos(baseAngle) * 180;
        lz = aEnu.z + Math.sin(baseAngle) * 180;
      }
    }

    placedEnu.push({ x1: lx - hwM, y1: lz - hhM, x2: lx + hwM, y2: lz + hhM });
    const geo = enuToLatLon(lx, lz, origin);
    areaIds.push(area.id);
    const off = idx * AREA_ANCHOR_STRIDE;
    anchorsF32[off] = geo.lon - origin.lon;
    anchorsF32[off + 1] = geo.lat - origin.lat;
    anchorsF32[off + 2] = bw;
    anchorsF32[off + 3] = bh;
    anchorsF32[off + 4] = needsLeader ? 1 : 0;
  }

  const hullPts = monotoneChainHull2D(allCityPoints);
  const hullsF32 = new Float32Array(hullPts.length * 2);
  for (let i = 0; i < hullPts.length; i++) {
    hullsF32[i * 2] = hullPts[i][0];
    hullsF32[i * 2 + 1] = hullPts[i][1];
  }

  const polys = areas
    .filter((a) => a.boundary_status === 'pdf_traced' && a.rings.length > 0)
    .map((a) => ({
      type: 'Feature' as const,
      properties: {
        id: a.id,
        name_ar: a.name_ar,
        hayy: a.hayy,
        color: HAYY_COLOR_HEX[a.hayy] ?? '#0EA5E9',
        xray_color:
          a.hayy === 'الحي الثالث'
            ? '#F59E0B'
            : a.hayy === 'مركز المدينة'
              ? '#EF4444'
              : a.hayy === 'الحي الثاني'
                ? '#22D3EE'
                : '#10B981',
        xray_height: a.pop > 0 ? Math.min(64, Math.max(22, 18 + Math.round(a.pop / 180))) : 24,
        boundary_status: a.boundary_status,
      },
      geometry: {
        type: 'Polygon' as const,
        coordinates: a.rings,
      },
    }));

  const pts = areas
    .filter((a) => a.boundary_status === 'no_published_boundary')
    .map((a) => ({
      type: 'Feature' as const,
      properties: {
        id: a.id,
        name_ar: a.name_ar,
        hayy: a.hayy,
        color: HAYY_COLOR_HEX[a.hayy] ?? '#F59E0B',
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [a.lon, a.lat] as [number, number],
      },
    }));

  return {
    areaIds,
    anchorsF32,
    hullsF32,
    polyFC: { type: 'FeatureCollection', features: polys },
    ptFC: { type: 'FeatureCollection', features: pts },
  };
}

export interface ProjectedGeoJsonResult {
  positionsF32: Float32Array;
  hullF32: Float32Array;
  featureCount: number;
  vertexCount: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/**
 * Parses a GeoJSON FeatureCollection string/object, projects all vertices to local ENU meters
 * as a packed Float32Array [x0, z0, x1, z1, ...], and computes its 2D convex hull.
 */
export function projectGeoJsonToEnuF32(
  geojsonOrText: string | { features?: { geometry?: { type?: string; coordinates?: unknown } }[] },
  origin: GeoOrigin,
): ProjectedGeoJsonResult {
  const fc = typeof geojsonOrText === 'string' ? JSON.parse(geojsonOrText) : geojsonOrText;
  const features = Array.isArray(fc?.features) ? fc.features : [];
  const rawPts: [number, number][] = [];

  const pushCoord = (c: unknown) => {
    if (Array.isArray(c) && c.length >= 2 && typeof c[0] === 'number' && typeof c[1] === 'number') {
      const enu = latLonToEnu(c[1], c[0], origin);
      rawPts.push([enu.x, enu.z]);
    }
  };
  const walkCoords = (arr: unknown, depth: number) => {
    if (!Array.isArray(arr)) return;
    if (depth === 0) {
      pushCoord(arr);
    } else {
      for (const item of arr) walkCoords(item, depth - 1);
    }
  };

  for (const feat of features) {
    const geom = feat?.geometry;
    if (!geom || !geom.coordinates) continue;
    switch (geom.type) {
      case 'Point':
        walkCoords(geom.coordinates, 0);
        break;
      case 'MultiPoint':
      case 'LineString':
        walkCoords(geom.coordinates, 1);
        break;
      case 'MultiLineString':
      case 'Polygon':
        walkCoords(geom.coordinates, 2);
        break;
      case 'MultiPolygon':
        walkCoords(geom.coordinates, 3);
        break;
      default:
        break;
    }
  }

  const positionsF32 = new Float32Array(rawPts.length * 2);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < rawPts.length; i++) {
    const [x, z] = rawPts[i];
    positionsF32[i * 2] = x;
    positionsF32[i * 2 + 1] = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const hullPts = monotoneChainHull2D(rawPts);
  const hullF32 = new Float32Array(hullPts.length * 2);
  for (let i = 0; i < hullPts.length; i++) {
    hullF32[i * 2] = hullPts[i][0];
    hullF32[i * 2 + 1] = hullPts[i][1];
  }

  return {
    positionsF32,
    hullF32,
    featureCount: features.length,
    vertexCount: rawPts.length,
    bounds: {
      minX: rawPts.length > 0 ? minX : 0,
      maxX: rawPts.length > 0 ? maxX : 0,
      minZ: rawPts.length > 0 ? minZ : 0,
      maxZ: rawPts.length > 0 ? maxZ : 0,
    },
  };
}
