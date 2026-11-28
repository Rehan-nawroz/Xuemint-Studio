import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type Bounds = { x: number; y: number; width: number; height: number };
export type DisplayLike = { workArea: Bounds };

function overlap(bounds: Bounds, work: Bounds): number {
  const width = Math.max(0, Math.min(bounds.x + bounds.width, work.x + work.width) - Math.max(bounds.x, work.x));
  const height = Math.max(0, Math.min(bounds.y + bounds.height, work.y + work.height) - Math.max(bounds.y, work.y));
  return width * height;
}

function distance(bounds: Bounds, work: Bounds): number {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const nearestX = Math.max(work.x, Math.min(centerX, work.x + work.width));
  const nearestY = Math.max(work.y, Math.min(centerY, work.y + work.height));
  return Math.hypot(centerX - nearestX, centerY - nearestY);
}

function chooseDisplay(bounds: Bounds, displays: DisplayLike[]): Bounds {
  let best = displays[0]!.workArea;
  let bestOverlap = -1;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const { workArea } of displays) {
    const shared = overlap(bounds, workArea);
    const gap = distance(bounds, workArea);
    if (shared > bestOverlap || (shared === bestOverlap && gap < bestDistance)) {
      best = workArea;
      bestOverlap = shared;
      bestDistance = gap;
    }
  }
  return best;
}

/** Keeps a saved window visible after a display is unplugged or its work area changes. */
export function clampBounds(bounds: Bounds, displays: DisplayLike[]): Bounds {
  const usable = displays.filter((display) => display.workArea.width > 0 && display.workArea.height > 0);
  if (usable.length === 0) return { ...bounds };
  const work = chooseDisplay(bounds, usable);
  const width = Math.min(Math.max(1, Math.round(bounds.width)), work.width);
  const height = Math.min(Math.max(1, Math.round(bounds.height)), work.height);
  return {
    x: Math.max(work.x, Math.min(Math.round(bounds.x), work.x + work.width - width)),
    y: Math.max(work.y, Math.min(Math.round(bounds.y), work.y + work.height - height)),
    width,
    height,
  };
}

function isBounds(value: unknown): value is Bounds {
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    Number.isFinite(candidate.x) &&
    Number.isFinite(candidate.y) &&
    Number.isFinite(candidate.width) &&
    Number.isFinite(candidate.height) &&
    (candidate.width as number) > 0 &&
    (candidate.height as number) > 0
  );
}

export function readBounds(file: string): Bounds | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isBounds(parsed)) return null;
    return {
      x: Math.round(parsed.x),
      y: Math.round(parsed.y),
      width: Math.round(parsed.width),
      height: Math.round(parsed.height),
    };
  } catch {
    return null;
  }
}

export function writeBounds(file: string, bounds: Bounds): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(bounds)}\n`, 'utf8');
}
