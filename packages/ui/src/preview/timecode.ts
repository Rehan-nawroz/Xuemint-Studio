import { formatTimecode as formatSchemaTimecode, isDropFrameRate } from '@xuemint/schema';

/** Frame-accurate SMPTE timecode; NTSC drop-frame rates (29.97, 59.94) use `;` separators and skip frame numbers. */
export function formatTimecode(seconds: number, fps: number, dropFrame?: boolean): string {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 25;
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return formatSchemaTimecode(safe, safeFps, { dropFrame: dropFrame ?? isDropFrameRate(safeFps) });
}

/** A shorter clock for tight transport rows. */
export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return `${Math.floor(safe / 60)}:${(safe % 60).toFixed(1).padStart(4, '0')}`;
}
