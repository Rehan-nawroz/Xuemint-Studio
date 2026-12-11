import { useEffect, useState } from 'react';

const BUCKETS = 480;
const cache = new Map<string, number[] | null>();
const pending = new Map<string, Promise<number[] | null>>();

function keyOf(dir: string, assetId: string): string {
  return `${dir}\u0000${assetId}\u0000${BUCKETS}`;
}

function request(dir: string, assetId: string): Promise<number[] | null> {
  const key = keyOf(dir, assetId);
  const existing = pending.get(key);
  if (existing !== undefined) return existing;
  const next = fetch(`api/projects/${encodeURIComponent(dir)}/assets/${encodeURIComponent(assetId)}/peaks?buckets=${BUCKETS}`)
    .then(async (response) => {
      if (!response.ok) return null;
      const body = (await response.json()) as { peaks?: unknown };
      if (!Array.isArray(body.peaks)) return null;
      return body.peaks.filter((peak): peak is number => typeof peak === 'number' && Number.isFinite(peak));
    })
    .catch(() => null)
    .then((peaks) => {
      cache.set(key, peaks);
      pending.delete(key);
      return peaks;
    });
  pending.set(key, next);
  return next;
}

/**
 * The loudest sample per bucket for an audio asset, fetched once per project
 * and cached for the life of the window. A missing or silent file simply
 * yields no waveform; the clip keeps its flat colour.
 */
export function usePeaks(dir: string | undefined, assetId: string | undefined): number[] | null {
  const usable = dir !== undefined && assetId !== undefined;
  const key = usable ? keyOf(dir, assetId) : '';
  const [peaks, setPeaks] = useState<number[] | null>(() => (key === '' ? null : cache.get(key) ?? null));

  useEffect(() => {
    if (key === '' || dir === undefined || assetId === undefined) {
      setPeaks(null);
      return;
    }
    const cached = cache.get(key);
    if (cached !== undefined) {
      setPeaks(cached);
      return;
    }
    let alive = true;
    void request(dir, assetId).then((next) => {
      if (alive) setPeaks(next);
    });
    return () => {
      alive = false;
    };
  }, [key, dir, assetId]);

  return peaks;
}

/** Bar spacing that keeps a waveform legible at any clip width. */
const BAR_PITCH = 2.4;

export type WaveBars = { path: string; columns: number };

/**
 * Peak data as one vertical stroke per column, mirrored around the middle so a
 * clip reads like a loudness profile rather than a smooth blob. The clip width
 * decides how many columns survive, which keeps bars thin however long the file.
 */
export function waveBars(peaks: number[], width: number): WaveBars {
  if (peaks.length === 0 || width <= 0) return { path: '', columns: 0 };
  const columns = Math.max(1, Math.min(peaks.length, Math.max(6, Math.round(width / BAR_PITCH))));
  const perColumn = peaks.length / columns;
  const heights: number[] = [];
  let loudest = 0;
  for (let column = 0; column < columns; column += 1) {
    const from = Math.floor(column * perColumn);
    const to = Math.max(from + 1, Math.floor((column + 1) * perColumn));
    let maximum = 0;
    for (let index = from; index < Math.min(to, peaks.length); index += 1) {
      maximum = Math.max(maximum, peaks[index] ?? 0);
    }
    loudest = Math.max(loudest, maximum);
    heights.push(maximum);
  }
  const scale = loudest > 0 ? 1 / loudest : 0;
  const path = heights
    .map((peak, column) => {
      const height = Math.max(0.8, Math.min(1, peak * scale) * 44);
      return `M${(column + 0.5).toFixed(2)},${(50 - height).toFixed(2)}V${(50 + height).toFixed(2)}`;
    })
    .join(' ');
  return { path, columns };
}
