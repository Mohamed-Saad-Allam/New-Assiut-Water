/**
 * MapLibre GL-compatible Web Mercator local meter projection around `origin`.
 * Matches `maplibregl.MercatorCoordinate.fromLngLat` (`EARTH_RADIUS_M = 6371008.8`)
 * so Three.js meshes lock pixel-for-pixel onto live MapLibre map tiles.
 */
export const EARTH_RADIUS_M = 6371008.8;
export const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;

export interface EnuOrigin {
  lat: number;
  lon: number;
}

export type GeoOrigin = EnuOrigin;

export function clampDpr(dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1): number {
  if (!Number.isFinite(dpr)) return 1;
  return Math.max(1, Math.min(2, dpr));
}

export interface EnuPoint {
  x: number;
  z: number;
}

function mercatorX(lon: number): number {
  return (180 + lon) / 360;
}

function mercatorY(lat: number): number {
  const latRad = (lat * Math.PI) / 180;
  return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + latRad / 2))) / 360;
}

export function meterInMercatorUnits(lat: number): number {
  return 1 / (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180));
}

export function latLonToEnu(lat: number, lon: number, origin: EnuOrigin): EnuPoint {
  const unit = meterInMercatorUnits(origin.lat);
  return {
    x: (mercatorX(lon) - mercatorX(origin.lon)) / unit,
    z: (mercatorY(lat) - mercatorY(origin.lat)) / unit,
  };
}

export function enuToLatLon(x: number, z: number, origin: EnuOrigin): { lat: number; lon: number } {
  const unit = meterInMercatorUnits(origin.lat);
  const mx = mercatorX(origin.lon) + x * unit;
  const my = mercatorY(origin.lat) + z * unit;
  const lon = mx * 360 - 180;
  const latRad = 2 * (Math.atan(Math.exp(((180 - my * 360) * Math.PI) / 180)) - Math.PI / 4);
  const lat = (latRad * 180) / Math.PI;
  return { lat, lon };
}

export function distance2D(a: EnuPoint, b: EnuPoint): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}
