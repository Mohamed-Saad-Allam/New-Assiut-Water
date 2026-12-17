import type { LoadedDataset, TimeseriesData } from '../data/types';

export type IncidentKind = 'break' | 'plant_out' | 'pump_fail' | 'shortage';

export interface SimIncident {
  id: string;
  t: number;
  duration_h: number;
  kind: IncidentKind;
  asset: string;
  dma?: string;
  label: string;
}

const SECTOR_AR: Record<string, string> = {
  'DMA-01': 'إسكان اجتماعي 4 و5 (المرحلة الثانية)',
  'DMA-02': 'حي الزهور وإسكان الشباب والمستقبل (الحي الأول)',
  'DMA-03': 'منطقة رجال الأعمال والمجاورة 1 (الحي الثاني)',
  'DMA-04': 'الحي الأول (ابني بيتك 5 والإسكان العائلي)',
  'DMA-05': 'منطقة الفيلات وشمال الحي الثاني',
  'DMA-06': 'شمال الجامعة وابني بيتك 4 (الحي الثالث)',
  'DMA-07': 'الإسكان المتميز وبيت الوطن',
  'DMA-08': 'الرحاب',
  'DMA-09': 'التوسعات الجنوبية الشرقية',
  'DMA-10': 'إسكان اجتماعي 2 (المرحلة الثانية)',
  'DMA-11': 'ابني بيتك 2 (الحي الثالث)',
};

export function sectorLabelAr(code: string): string {
  if (code.startsWith('F-DMA-')) {
    return `فرع ${SECTOR_AR[code.slice(2)] ?? code.slice(2).replace(/^DMA-/, 'قطاع ')}`;
  }
  return SECTOR_AR[code] ?? code.replace(/^DMA-/, 'قطاع ');
}

const KIND_AR: Record<IncidentKind, string> = {
  break: 'كسر خط',
  plant_out: 'توقف المحطة',
  pump_fail: 'عطل طلمبة',
  shortage: 'عجز إمداد',
};

const incidentCache = new WeakMap<TimeseriesData, SimIncident[]>();

/**
 * Extract actionable network incidents (pipe breaks, plant outages, pump failures,
 * and unmet-demand episodes) from a SimPy timeseries trace, ignoring routine (Q,R) valve toggles.
 * Results are cached per TimeseriesData object so selector/frame loops stay O(1).
 */
export function extractSimIncidents(ts: TimeseriesData | null | undefined): SimIncident[] {
  if (!ts) return [];
  const cached = incidentCache.get(ts);
  if (cached) return cached;

  const out: SimIncident[] = [];
  const coveredHours = new Set<number>();

  for (let i = 0; i < ts.events.length; i++) {
    const ev = ts.events[i];
    if (ev.kind !== 'break' && ev.kind !== 'plant_out' && ev.kind !== 'pump_fail') continue;
    const tInt = Math.max(0, Math.floor(ev.t));
    const endH = Math.ceil(ev.t + Math.max(1, ev.duration_h));
    const dur = Math.max(1, endH - tInt);
    for (let h = tInt; h <= endH; h++) coveredHours.add(h);
    const assetLabel = ev.asset.startsWith('F-DMA-')
      ? `فرع ${sectorLabelAr(ev.asset.slice(2))}`
      : ev.asset.startsWith('DMA-')
        ? sectorLabelAr(ev.asset)
        : ev.asset;
    out.push({
      id: `${ev.kind}-${ev.t}-${i}`,
      t: tInt,
      duration_h: dur,
      kind: ev.kind,
      asset: ev.asset,
      dma: ev.dma ?? undefined,
      label: `${KIND_AR[ev.kind]}: ${assetLabel}`,
    });
  }

  // Add shortage episodes not directly inside a break/plant_out window
  const shortArr = ts.hourly.short_dmas;
  let epStart = -1;
  let epDmas: string[] = [];
  for (let h = 0; h < shortArr.length; h++) {
    const dmas = shortArr[h] ?? [];
    if (dmas.length > 0 && !coveredHours.has(h)) {
      if (epStart === -1) {
        epStart = h;
        epDmas = dmas;
      }
    } else if (epStart !== -1) {
      const names = epDmas.map(sectorLabelAr);
      out.push({
        id: `shortage-${epStart}`,
        t: epStart,
        duration_h: Math.max(1, h - epStart),
        kind: 'shortage',
        asset: epDmas[0] ?? 'PLANT',
        dma: epDmas[0],
        label: `عجز إمداد: ${names.join('، ')}`,
      });
      epStart = -1;
      epDmas = [];
    }
  }
  if (epStart !== -1) {
    const names = epDmas.map(sectorLabelAr);
    out.push({
      id: `shortage-${epStart}`,
      t: epStart,
      duration_h: Math.max(1, shortArr.length - epStart),
      kind: 'shortage',
      asset: epDmas[0] ?? 'PLANT',
      dma: epDmas[0],
      label: `عجز إمداد: ${names.join('، ')}`,
    });
  }

  out.sort((a, b) => a.t - b.t);
  incidentCache.set(ts, out);
  return out;
}

const KIND_PRIORITY: Record<IncidentKind, number> = {
  break: 0,
  plant_out: 1,
  pump_fail: 2,
  shortage: 3,
};

/** Find the highest-priority active incident overlapping `hour`. */
export function findActiveIncidentAtHour(incidents: SimIncident[], hour: number): SimIncident | null {
  const h = Math.round(hour);
  let best: SimIncident | null = null;
  for (const inc of incidents) {
    const startH = Math.floor(inc.t);
    const endH = Math.ceil(inc.t + Math.max(1, inc.duration_h));
    if (h >= startH && h <= endH) {
      if (!best || KIND_PRIORITY[inc.kind] < KIND_PRIORITY[best.kind]) {
        best = inc;
      }
    }
  }
  return best;
}

/** Resolve any simulation event asset token (`F-DMA-*`, `H900`, `M500`, `T1-A`, `P-01`, `PLANT`, `DMA-*`) to local ENU (x, z). */
export function resolveAssetCoords(data: LoadedDataset, asset: string, dma?: string): [number, number] | null {
  const segId =
    asset === 'T1-A'
      ? 'T1-01'
      : asset === 'T1-B'
        ? 'T1-02'
        : asset === 'M500'
          ? 'M5-01'
          : asset === 'H900'
            ? 'H9-01'
            : asset === 'RAW'
              ? 'R-01'
              : asset.startsWith('F-DMA-')
                ? asset.slice(2)
                : asset;

  const seg = data.derived.segments.find((s) => s.id === segId);
  if (seg && seg.polyline.length >= 2) {
    const mid = seg.polyline[Math.floor(seg.polyline.length * 0.5)];
    return [mid[0], mid[1]];
  }
  if (asset.startsWith('F-DMA-')) {
    const dmaId = asset.slice(2);
    const dmaObj = data.design.dmas.find((d) => d.id === dmaId);
    const firstDistId = dmaObj?.districts[0];
    const brSeg =
      firstDistId !== undefined ? data.derived.segments.find((s) => s.id === `BR-${firstDistId}`) : undefined;
    if (brSeg && brSeg.polyline.length >= 2) {
      const mid = brSeg.polyline[Math.floor(brSeg.polyline.length * 0.5)];
      return [mid[0], mid[1]];
    }
  }
  if (asset.startsWith('DMA-')) {
    const dmaObj = data.design.dmas.find((d) => d.id === asset);
    const firstDistId = dmaObj?.districts[0];
    const distNode =
      firstDistId !== undefined ? data.derived.nodes.find((n) => n.id === `DIST-${firstDistId}`) : undefined;
    if (distNode) return [distNode.x, distNode.z];
  }
  const node =
    data.derived.nodes.find((n) => n.id === asset) ??
    (dma ? data.derived.nodes.find((n) => n.id === dma) : undefined) ??
    (asset === 'PLANT' || asset === 'plant_out'
      ? data.derived.nodes.find((n) => n.id === 'PLANT')
      : undefined);
  return node ? [node.x, node.z] : null;
}

/** Pick the first active incident hour so replay immediately shows live disruption. */
export function findFirstIncidentHour(ts: TimeseriesData | null | undefined): number {
  const incidents = extractSimIncidents(ts);
  if (incidents.length === 0) return 0;
  const priority =
    incidents.find((i) => i.kind === 'break') ??
    incidents.find((i) => i.kind === 'plant_out') ??
    incidents.find((i) => i.kind === 'pump_fail') ??
    incidents.find((i) => i.kind === 'shortage') ??
    incidents[0];
  return Math.max(0, Math.floor(priority.t));
}
