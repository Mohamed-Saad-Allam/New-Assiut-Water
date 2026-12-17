/**
 * Monotone chain 2D convex hull helper.
 * Note: DMA hulls are computed once at build time in scripts/derive.mjs;
 * this module provides read-only geometry helpers (centroid, bounding box) over precomputed hulls.
 */

export type Point2D = [number, number];

export function polygonCentroid(points: Point2D[]): Point2D {
  if (points.length === 0) return [0, 0];
  let sx = 0;
  let sz = 0;
  for (const [x, z] of points) {
    sx += x;
    sz += z;
  }
  return [sx / points.length, sz / points.length];
}

export function boundsOfPoints(points: Point2D[]): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}
