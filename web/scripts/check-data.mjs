import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webRoot, '..');

const designPath = path.join(repoRoot, 'design', 'design_v27-final.json');
const resultsPath = path.join(repoRoot, 'simulation', 'results', 'results.json');
const timeseriesPath = path.join(repoRoot, 'simulation', 'results', 'timeseries.json');

const requiredDesignKeys = [
  'plant',
  'intake',
  'tanks',
  'pumps',
  'prvs',
  'districts',
  'pipes',
  'pipe_schedule',
  'params',
  'dmas',
  'feeders',
  'open_items',
  'subzones',
  'generation',
];

const requiredResultsKeys = [
  'monte_carlo',
  'sensitivity_pop',
  'sensitivity_break',
  'sensitivity_pump',
  'attribution',
  'attribution_paired',
  'variant',
  'design_p',
  'qr_setpoints',
  'validation',
  'assumptions',
  'runtime_s',
];

let failed = false;

function checkJson(label, filePath, requiredKeys) {
  if (!fs.existsSync(filePath)) {
    console.error(`[FAIL] ${label}: missing at ${filePath}`);
    failed = true;
    return null;
  }
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const missing = requiredKeys.filter((k) => !(k in data));
    if (missing.length > 0) {
      console.error(`[FAIL] ${label}: missing keys: ${missing.join(', ')}`);
      failed = true;
      return null;
    }
    console.log(`[OK]   ${label}: parsed (${requiredKeys.length} required keys present)`);
    return data;
  } catch (err) {
    console.error(`[FAIL] ${label}: JSON parse error: ${err instanceof Error ? err.message : String(err)}`);
    failed = true;
    return null;
  }
}

const design = checkJson('design_v27-final.json', designPath, requiredDesignKeys);
const results = checkJson('results.json', resultsPath, requiredResultsKeys);

if (design && results) {
  console.log(
    `[INFO] Design version: ${design.params?.version ?? 'unknown'}, districts: ${design.districts.length}, DMAs: ${design.dmas.length}`,
  );
  if (!results.design_version) {
    console.log('[WARN] results.json has no top-level design_version (expected until export_series.py adds run identity)');
  }
}

const optionalFiles = [
  { label: 'timeseries.json', p: timeseriesPath },
  { label: 'public/geo/basemap.webp', p: path.join(webRoot, 'public', 'geo', 'basemap.webp') },
  { label: 'public/geo/basemap.bounds.json', p: path.join(webRoot, 'public', 'geo', 'basemap.bounds.json') },
  { label: 'public/geo/basemap_2026.webp', p: path.join(webRoot, 'public', 'geo', 'basemap_2026.webp') },
  { label: 'public/geo/basemap_2026.bounds.json', p: path.join(webRoot, 'public', 'geo', 'basemap_2026.bounds.json') },
  { label: 'public/geo/buildings.geojson', p: path.join(webRoot, 'public', 'geo', 'buildings.geojson') },
  { label: 'public/geo/roads.geojson', p: path.join(webRoot, 'public', 'geo', 'roads.geojson') },
];

for (const item of optionalFiles) {
  const exists = fs.existsSync(item.p);
  console.log(`[${exists ? 'OK' : 'MISS'}] Optional: ${item.label}`);
}

if (failed) {
  process.exit(1);
}
