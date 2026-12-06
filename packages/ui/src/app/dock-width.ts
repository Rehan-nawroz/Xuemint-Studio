const STORAGE_KEY = 'xuemint.studio.dock-width';
export const DOCK_MIN = 260;
export const DOCK_MAX = 620;
export const DOCK_DEFAULT = 320;

export function clampDockWidth(value: number): number {
  if (!Number.isFinite(value)) return DOCK_DEFAULT;
  return Math.round(Math.min(DOCK_MAX, Math.max(DOCK_MIN, value)));
}

export function readDockWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    return stored > 0 ? clampDockWidth(stored) : DOCK_DEFAULT;
  } catch {
    return DOCK_DEFAULT;
  }
}

export function rememberDockWidth(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clampDockWidth(value)));
  } catch {
    // A blocked storage area should not keep the split from changing.
  }
}