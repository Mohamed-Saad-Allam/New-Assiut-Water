import type { z } from 'zod';
import derivedRaw from './derived.json';
import realAreasRaw from './real_areas.json';
import {
  BasemapBoundsSchema,
  DerivedSchema,
  DesignSchema,
  RealAreasSchema,
  ResultsSchema,
  TimeseriesSchema,
} from './schemas';
import type { BasemapBounds, DataLoadError, LoadedDataset, TimeseriesData } from './types';

function formatZodError(err: z.ZodError): { field: string; message: string } {
  const first = err.issues[0];
  if (!first) return { field: '(root)', message: err.message };
  return {
    field: first.path.length > 0 ? first.path.join('.') : '(root)',
    message: first.message,
  };
}

async function fetchAndValidateRequired<T>(
  url: string,
  fileName: string,
  expectedPath: string,
  schema: z.ZodType<T>,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: 'default' });
  } catch (err) {
    throw {
      file: fileName,
      expectedPath,
      message: `Network/fetch failure: ${err instanceof Error ? err.message : String(err)}`,
    } satisfies DataLoadError;
  }

  if (!res.ok) {
    throw {
      file: fileName,
      expectedPath,
      message: `HTTP ${res.status} (${res.statusText || 'Not Found'})`,
    } satisfies DataLoadError;
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch (err) {
    throw {
      file: fileName,
      expectedPath,
      message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    } satisfies DataLoadError;
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const info = formatZodError(parsed.error);
    throw {
      file: fileName,
      expectedPath,
      field: info.field,
      message: `Schema validation failed at "${info.field}": ${info.message}`,
    } satisfies DataLoadError;
  }
  return parsed.data;
}

async function fetchOptionalJson<T>(
  url: string,
  fileName: string,
  schema: z.ZodType<T>,
): Promise<{ data: T | null; error: DataLoadError | null }> {
  try {
    const res = await fetch(url, { cache: 'default' });
    if (!res.ok) return { data: null, error: null };
    const json: unknown = await res.json();
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      const info = formatZodError(parsed.error);
      return {
        data: null,
        error: {
          file: fileName,
          expectedPath: url,
          field: info.field,
          message: `Schema validation failed at "${info.field}": ${info.message}`,
        },
      };
    }
    return { data: parsed.data, error: null };
  } catch {
    return { data: null, error: null };
  }
}

export async function loadAllData(): Promise<LoadedDataset> {
  const derivedParsed = DerivedSchema.safeParse(derivedRaw);
  if (!derivedParsed.success) {
    const info = formatZodError(derivedParsed.error);
    throw {
      file: 'derived.json',
      expectedPath: 'web/src/data/derived.json',
      field: info.field,
      message: `Schema validation failed at "${info.field}": ${info.message}`,
    } satisfies DataLoadError;
  }

  const areasParsed = RealAreasSchema.safeParse(realAreasRaw);
  if (!areasParsed.success) {
    const info = formatZodError(areasParsed.error);
    throw {
      file: 'real_areas.json',
      expectedPath: 'web/src/data/real_areas.json',
      field: info.field,
      message: `Schema validation failed at "${info.field}": ${info.message}`,
    } satisfies DataLoadError;
  }

  const [design, results, mtimesRes, baseBoundsRes, s2BoundsRes, tsRes] =
    await Promise.all([
      fetchAndValidateRequired(
        '/data/design_v27-final.json',
        'design_v27-final.json',
        'design/design_v27-final.json',
        DesignSchema,
      ),
      fetchAndValidateRequired(
        '/data/results.json',
        'results.json',
        'simulation/results/results.json',
        ResultsSchema,
      ),
      fetch('/data/mtimes.json', { cache: 'no-store' })
        .then((r) => (r.ok ? (r.json() as Promise<Record<string, string | null>>) : {}))
        .catch(() => ({})),
      fetchOptionalJson<BasemapBounds>(
        '/geo/basemap.bounds.json',
        'basemap.bounds.json',
        BasemapBoundsSchema,
      ),
      fetchOptionalJson<BasemapBounds>(
        '/geo/basemap_2026.bounds.json',
        'basemap_2026.bounds.json',
        BasemapBoundsSchema,
      ),
      fetchOptionalJson<TimeseriesData>(
        '/data/timeseries.json',
        'timeseries.json',
        TimeseriesSchema,
      ),
    ]);

  if (baseBoundsRes.error) {
    throw baseBoundsRes.error;
  }
  if (s2BoundsRes.error) {
    throw s2BoundsRes.error;
  }

  return {
    design,
    results,
    derived: derivedParsed.data,
    areas: areasParsed.data,
    basemapBounds: baseBoundsRes.data,
    basemap2026Bounds: s2BoundsRes.data,
    basemapAvailable: baseBoundsRes.data !== null,
    basemap2026Available: s2BoundsRes.data !== null,
    timeseries: tsRes.data,
    mtimes: mtimesRes,
  };
}
