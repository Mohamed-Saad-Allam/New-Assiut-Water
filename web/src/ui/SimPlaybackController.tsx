import React, { useEffect, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { LoadedDataset } from '../data/types';
import {
  extractSimIncidents,
  findActiveIncidentAtHour,
  findFirstIncidentHour,
  resolveAssetCoords,
} from '../lib/incidents';
import { useView } from '../store/useView';

interface SimPlaybackControllerProps {
  data: LoadedDataset;
}

/**
 * Global simulation playback clock & automatic incident camera tracker.
 * Runs across all workspace tabs (Operations, Overview, Analytics) and all map styles (Satellite, Dark, X-Ray)
 * so the camera reliably tracks breaks, outages, pump failures, and shortages as live simulation advances.
 */
export const SimPlaybackController: React.FC<SimPlaybackControllerProps> = ({ data }) => {
  const {
    simActivated,
    customRun,
    replayHour,
    replayPlaying,
    simSpeed,
    followSimCamera,
    flyToPoint,
    selectAsset,
  } = useView(
    useShallow((s) => ({
      simActivated: s.simActivated,
      customRun: s.customRun,
      replayHour: s.replayHour,
      replayPlaying: s.replayPlaying,
      simSpeed: s.simSpeed,
      followSimCamera: s.followSimCamera,
      flyToPoint: s.flyToPoint,
      selectAsset: s.selectAsset,
    })),
  );

  const hasSimResults = simActivated || customRun !== null;
  const ts = hasSimResults ? (customRun?.timeseries ?? data.timeseries) : null;
  const incidents = useMemo(() => (hasSimResults ? extractSimIncidents(ts) : []), [hasSimResults, ts]);

  const lastTrackedIncIdRef = useRef<string | null>(null);
  const lastFlyAtRef = useRef<number>(0);
  const lastRunKeyRef = useRef<string | null>(null);

  // Immediately jump & fly camera when a new SimPy run or baseline activation starts
  useEffect(() => {
    if (!hasSimResults || !ts) {
      lastRunKeyRef.current = null;
      lastTrackedIncIdRef.current = null;
      return;
    }
    const runKey = customRun ? customRun.run_id : 'baseline-activated';
    if (runKey === lastRunKeyRef.current) return;
    lastRunKeyRef.current = runKey;
    lastTrackedIncIdRef.current = null;

    if (followSimCamera && incidents.length > 0) {
      const startH = findFirstIncidentHour(ts);
      const firstInc = findActiveIncidentAtHour(incidents, startH) ?? incidents[0];
      const coords = resolveAssetCoords(data, firstInc.asset, firstInc.dma);
      if (coords) {
        lastTrackedIncIdRef.current = firstInc.id;
        lastFlyAtRef.current = Date.now();
        flyToPoint(coords[0], coords[1], 1100);
      }
    }
  }, [customRun, data, flyToPoint, followSimCamera, hasSimResults, incidents, ts]);

  // Global hourly playback timer (with optional smart quiet-hour hop across empty stretches)
  useEffect(() => {
    if (!hasSimResults || !ts || !replayPlaying) return;
    const maxH = ts.hourly.t.length - 1;
    const intervalMs = simSpeed === 15 ? 70 : simSpeed === 5 ? 140 : 300;
    const stepH = simSpeed === 15 ? 3 : 1;

    const id = window.setInterval(() => {
      const state = useView.getState();
      let nextH = state.replayHour + stepH;
      if (nextH > maxH) nextH = 0;

      if (state.skipQuietHours && incidents.length > 0) {
        // Keep normal step while inside or within +-2h of any incident; otherwise hop smoothly to next incident lead-in
        const nearIncident = incidents.some(
          (inc) => nextH >= Math.floor(inc.t) - 2 && nextH <= Math.ceil(inc.t + Math.max(1, inc.duration_h)) + 2,
        );
        if (!nearIncident) {
          const nextInc = incidents.find((inc) => inc.t > nextH) ?? incidents[0];
          nextH = Math.max(0, Math.floor(nextInc.t) - 1);
        }
      }

      useView.setState({ replayHour: nextH });
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [hasSimResults, incidents, replayPlaying, simSpeed, ts]);

  // Automatic camera tracking whenever replayHour enters a new active incident
  useEffect(() => {
    if (!hasSimResults || !ts || !followSimCamera || incidents.length === 0) return;

    const activeInc = findActiveIncidentAtHour(incidents, replayHour);
    if (!activeInc || activeInc.id === lastTrackedIncIdRef.current) return;

    const now = Date.now();
    // Avoid fighting user's manual drag for 2.5s and avoid whip-sawing faster than 1.2s at high speeds
    const { lastUserDragAt } = useView.getState();
    if (now - lastUserDragAt < 2500) return;
    if (replayPlaying && now - lastFlyAtRef.current < 1200) return;

    const coords = resolveAssetCoords(data, activeInc.asset, activeInc.dma);
    if (!coords) return;

    lastTrackedIncIdRef.current = activeInc.id;
    lastFlyAtRef.current = now;
    flyToPoint(coords[0], coords[1], 1100);

    // Highlight affected asset cleanly in info card if it corresponds to a specific pump, plant, or area
    if (activeInc.kind === 'plant_out') {
      selectAsset('PLANT', 'plant');
    } else if (activeInc.kind === 'pump_fail') {
      selectAsset(activeInc.asset, 'pump');
    }
  }, [data, flyToPoint, followSimCamera, hasSimResults, incidents, replayHour, replayPlaying, selectAsset, ts]);

  return null;
};
