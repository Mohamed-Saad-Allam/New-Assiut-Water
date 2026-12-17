import type { LoadedDataset } from './types';

export interface DerivedMetricEntry<T = number> {
  id: string;
  label: string;
  unit: string;
  formula: string;
  compute: (data: LoadedDataset) => T;
}

export interface DmaRankItem {
  id: string;
  short_hours_mean: number;
  short_hours_max: number;
  short_m3_mean: number;
  zone: number;
}

export const METRICS = {
  peak_hour_total: {
    id: 'peak_hour_total',
    label: 'Peak-hour demand total',
    unit: 'L/s',
    formula: 'sum(design.dmas[].q_ph)',
    compute: (data: LoadedDataset): number =>
      data.design.dmas.reduce((acc, d) => acc + d.q_ph, 0),
  } satisfies DerivedMetricEntry<number>,

  plant_vs_peak: {
    id: 'plant_vs_peak',
    label: 'Plant share of peak-hour demand',
    unit: '%',
    formula: 'results.design_p.plant_ls / peak_hour_total',
    compute: (data: LoadedDataset): number => {
      const peak = data.design.dmas.reduce((acc, d) => acc + d.q_ph, 0);
      return peak > 0 ? data.results.design_p.plant_ls / peak : 0;
    },
  } satisfies DerivedMetricEntry<number>,

  storage_installed: {
    id: 'storage_installed',
    label: 'Installed storage (all 7 tanks)',
    unit: 'm3',
    formula: 'sum(design.tanks[].m3)',
    compute: (data: LoadedDataset): number =>
      data.design.tanks.reduce((acc, t) => acc + t.m3, 0),
  } satisfies DerivedMetricEntry<number>,

  storage_in_balance: {
    id: 'storage_in_balance',
    label: 'Storage in daily balance (PLANT + T-RN + T-RH + T-Z1)',
    unit: 'm3',
    formula: 'sum(monte_carlo.tanks[PLANT, T-RN, T-RH, T-Z1].cap)',
    compute: (data: LoadedDataset): number => {
      const t = data.results.monte_carlo.tanks;
      return (t['PLANT']?.cap ?? 0) + (t['T-RN']?.cap ?? 0) + (t['T-RH']?.cap ?? 0) + (t['T-Z1']?.cap ?? 0);
    },
  } satisfies DerivedMetricEntry<number>,

  storage_above_dead: {
    id: 'storage_above_dead',
    label: 'Usable storage above dead volume',
    unit: 'm3',
    formula: 'storage_in_balance - sum(monte_carlo.tanks[PLANT, T-RN, T-RH, T-Z1].dead)',
    compute: (data: LoadedDataset): number => {
      const t = data.results.monte_carlo.tanks;
      const keys = ['PLANT', 'T-RN', 'T-RH', 'T-Z1'] as const;
      return keys.reduce((acc, k) => acc + ((t[k]?.cap ?? 0) - (t[k]?.dead ?? 0)), 0);
    },
  } satisfies DerivedMetricEntry<number>,

  pop_by_zone: {
    id: 'pop_by_zone',
    label: 'Population grouped by pressure zone',
    unit: 'people',
    formula: 'groupBy(design.dmas[], zone).sum(pop)',
    compute: (data: LoadedDataset): Record<number, number> => {
      const out: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
      for (const d of data.design.dmas) {
        out[d.zone] = (out[d.zone] ?? 0) + d.pop;
      }
      return out;
    },
  } satisfies DerivedMetricEntry<Record<number, number>>,

  subzone_total: {
    id: 'subzone_total',
    label: 'Metered sub-zones total',
    unit: 'sub-zones',
    formula: 'sum(design.subzones[].subzones)',
    compute: (data: LoadedDataset): number =>
      data.design.subzones.reduce((acc, s) => acc + s.subzones, 0),
  } satisfies DerivedMetricEntry<number>,

  dma_rank: {
    id: 'dma_rank',
    label: 'DMAs ranked by mean shortage hours',
    unit: 'h/yr',
    formula: 'sortDesc(results.monte_carlo.dma, short_hours_mean)',
    compute: (data: LoadedDataset): DmaRankItem[] => {
      const zoneByDma = new Map(data.design.dmas.map((d) => [d.id, d.zone]));
      return Object.entries(data.results.monte_carlo.dma)
        .map(([id, block]) => ({
          id,
          short_hours_mean: block.short_hours_mean,
          short_hours_max: block.short_hours_max,
          short_m3_mean: block.short_m3_mean,
          zone: zoneByDma.get(id) ?? 1,
        }))
        .sort((a, b) => b.short_hours_mean - a.short_hours_mean);
    },
  } satisfies DerivedMetricEntry<DmaRankItem[]>,

  crew_rho: {
    id: 'crew_rho',
    label: 'Crew utilization (rho at c=2)',
    unit: '%',
    formula: 'lambda = breaks.mean / hours_per_rep; mu = 1/6; rho = lambda / (c * mu)',
    compute: (data: LoadedDataset): number => {
      const lambda =
        data.results.monte_carlo.breaks.mean / data.results.monte_carlo.hours_per_rep;
      const mu = 1 / 6;
      const c = 2;
      return lambda / (c * mu);
    },
  } satisfies DerivedMetricEntry<number>,

  repair_workload_h: {
    id: 'repair_workload_h',
    label: 'Annual crew repair workload',
    unit: 'crew-h/yr',
    formula: 'monte_carlo.breaks.mean * 6',
    compute: (data: LoadedDataset): number => data.results.monte_carlo.breaks.mean * 6,
  } satisfies DerivedMetricEntry<number>,
};

export type MetricId = keyof typeof METRICS;
