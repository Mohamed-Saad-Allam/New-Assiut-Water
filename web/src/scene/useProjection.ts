import { useView } from '../store/useView';

export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function computeMorphMetrics(morphT: number) {
  const e = easeInOutCubic(morphT);
  // Flat MapLibre raster tiles sit at y = 0; ground-lock structures cleanly with 0 terrain float
  const terrainScale = 0;
  const structureScale = 1 + (0.02 - 1) * e;
  const hullOpacity = 0.08 + (0.18 - 0.08) * e;

  // Timeline windows normalized to 900 ms:
  // 380-470 ms => [0.4222, 0.5222]
  // 430-520 ms => [0.4778, 0.5778]
  // 520-900 ms => [0.5778, 1.0]
  const t3dStart = 380 / 900;
  const t3dEnd = 470 / 900;
  const t2dStart = 430 / 900;
  const t2dEnd = 520 / 900;
  const tPlanStart = 520 / 900;

  let label3dOpacity = 1;
  if (morphT >= t3dEnd) label3dOpacity = 0;
  else if (morphT > t3dStart) label3dOpacity = 1 - (morphT - t3dStart) / (t3dEnd - t3dStart);

  let label2dOpacity = 0;
  if (morphT >= t2dEnd) label2dOpacity = 1;
  else if (morphT > t2dStart) label2dOpacity = (morphT - t2dStart) / (t2dEnd - t2dStart);

  // Outgoing labels become non-interactive at 380 ms
  const label3dInteractive = morphT < t3dStart;
  const label2dInteractive = morphT >= t2dEnd;

  const planOverlayOpacity =
    morphT <= tPlanStart ? 0 : Math.min(1, (morphT - tPlanStart) / (1 - tPlanStart));

  const mode: '3D' | '2D' = morphT >= 0.5 ? '2D' : '3D';

  return {
    morphT,
    eased: e,
    mode,
    terrainScale,
    structureScale,
    hullOpacity,
    label3dOpacity,
    label2dOpacity,
    label3dInteractive,
    label2dInteractive,
    planOverlayOpacity,
  };
}

export type MorphMetrics = ReturnType<typeof computeMorphMetrics>;

/**
 * Imperative 60 fps morph state read inside Three.js `useFrame` loops and DOM overlay
 * subscribers without triggering React re-renders during the 900 ms projection flight.
 */
class LiveMorphController {
  private _metrics: MorphMetrics = computeMorphMetrics(0);
  private _listeners = new Set<(m: MorphMetrics) => void>();

  get metrics(): MorphMetrics {
    return this._metrics;
  }

  get morphT(): number {
    return this._metrics.morphT;
  }

  update(morphT: number): MorphMetrics {
    this._metrics = computeMorphMetrics(morphT);
    for (const fn of this._listeners) {
      fn(this._metrics);
    }
    return this._metrics;
  }

  subscribe(fn: (m: MorphMetrics) => void): () => void {
    this._listeners.add(fn);
    fn(this._metrics);
    return () => {
      this._listeners.delete(fn);
    };
  }
}

export const liveMorph = new LiveMorphController();

export function useProjection() {
  const morphT = useView((s) => s.morphT);
  return computeMorphMetrics(morphT);
}

/** Discrete mode selector (`3D` vs `2D`) that only re-renders when crossing morphT = 0.5. */
export function useMorphMode(): '3D' | '2D' {
  return useView((s) => (s.morphT >= 0.5 ? '2D' : '3D'));
}
