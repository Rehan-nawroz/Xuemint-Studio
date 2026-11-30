const pad = (value: number): string => String(Math.max(0, Math.floor(value))).padStart(2, '0');

/** Frame-accurate timecode in the hours:minutes:seconds:frames shape editors use. */
export function formatTimecode(seconds: number, fps: number): string {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 25;
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const whole = Math.floor(safe);
  const frames = Math.min(Math.floor(safeFps) - 1, Math.floor((safe - whole) * safeFps + 1e-6));
  return `${pad(whole / 3600)}:${pad((whole % 3600) / 60)}:${pad(whole % 60)}:${pad(frames)}`;
}

/** A shorter clock for tight transport rows. */
export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return `${Math.floor(safe / 60)}:${(safe % 60).toFixed(1).padStart(4, '0')}`;
}
