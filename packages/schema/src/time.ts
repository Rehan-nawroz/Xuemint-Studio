import { XuemintError } from './errors.js';

/* Frame math shared by the editor and the exporter; seconds stay the storage unit. */

export type FilmRange = { start: number; end: number };

export function frameIndex(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(fps) || fps <= 0) return 0;
  return Math.max(0, Math.round(seconds * fps));
}

export function snapToFrame(seconds: number, fps: number): number {
  return frameIndex(seconds, fps) / fps;
}

/** Snap both edges inward so a chosen range never grows past the handles the user set. */
export function snapRange(range: FilmRange, fps: number): FilmRange {
  const start = frameIndex(range.start, fps) / fps;
  const end = frameIndex(range.end, fps) / fps;
  return { start, end: Math.max(start, end) };
}

export function rangeDuration(range: FilmRange): number {
  return Math.max(0, range.end - range.start);
}

/* Rational time, drop-frame timecode and the integer frame clock (BM16). Seconds stay the
   storage unit; these helpers give the editor and exporters exact NTSC rates and SMPTE labels. */


export type FrameRate = { num: number; den: number };

const NTSC_RATES: ReadonlyArray<{ fps: number; num: number; den: number }> = [
  { fps: 23.976, num: 24000, den: 1001 },
  { fps: 23.98, num: 24000, den: 1001 },
  { fps: 29.97, num: 30000, den: 1001 },
  { fps: 59.94, num: 60000, den: 1001 },
];

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

/** Exact rational frame rate: NTSC rates map to n/1001, others to a reduced fraction of 1000. */
export function rationalFrameRate(fps: number): FrameRate {
  for (const rate of NTSC_RATES) {
    if (Math.abs(fps - rate.fps) < 0.005) return { num: rate.num, den: rate.den };
  }
  const num = Math.round(fps * 1000);
  const den = 1000;
  const divisor = gcd(num, den);
  return { num: num / divisor, den: den / divisor };
}

export function frameRateValue(rate: FrameRate): number {
  return rate.num / rate.den;
}

/** Nominal integer rate timecode counts in: 30 for 29.97, 60 for 59.94, else round(fps). */
export function nominalFrameRate(fps: number): number {
  const rate = rationalFrameRate(fps);
  if (rate.den === 1001) return Math.round(rate.num / 1000);
  return Math.max(1, Math.round(fps));
}

/** True for NTSC rates whose SMPTE timecode drops frame numbers (29.97 and 59.94). */
export function isDropFrameRate(fps: number): boolean {
  const rate = rationalFrameRate(fps);
  return rate.den === 1001 && (rate.num === 30000 || rate.num === 60000);
}

/** Integer frame clock: floor(seconds × fps) with a tiny epsilon so exact frame boundaries stay put. */
export function frameClock(seconds: number, fps: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(fps) || fps <= 0) return 0;
  return Math.max(0, Math.floor(seconds * fps + 1e-6));
}

/** The frame-clock time of `seconds`: the start of the frame that shows it. */
export function frameClockSeconds(seconds: number, fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return frameClock(seconds, fps) / fps;
}

const pad2 = (value: number): string => String(Math.max(0, Math.floor(value))).padStart(2, '0');

/**
 * SMPTE timecode for a frame count. Drop-frame (`;` separators) skips 2 frames a minute at 30
 * nominal (4 at 60), except every tenth minute, so the label tracks wall-clock time at 29.97/59.94.
 */
export function framesToTimecode(frames: number, fps: number, options: { dropFrame?: boolean } = {}): string {
  const nominal = nominalFrameRate(fps);
  const f = Math.max(0, Math.floor(frames));
  if (options.dropFrame === true && isDropFrameRate(fps)) {
    const drop = nominal / 15;
    const perMin = nominal * 60 - drop;
    const per10 = perMin * 10 + drop;
    const d = Math.floor(f / per10);
    const m = f % per10;
    const adj = m > drop ? f + drop * 9 * d + drop * Math.floor((m - drop) / perMin) : f + drop * 9 * d;
    return `${pad2(adj / (nominal * 3600))};${pad2((adj / (nominal * 60)) % 60)};${pad2((adj / nominal) % 60)};${pad2(adj % nominal)}`;
  }
  return `${pad2(f / (nominal * 3600))}:${pad2((f / (nominal * 60)) % 60)}:${pad2((f / nominal) % 60)}:${pad2(f % nominal)}`;
}

const TIMECODE = /^(\d{1,3})[:;.](\d{1,2})[:;.](\d{1,2})[:;.](\d{1,3})$/;

/** Parse HH:MM:SS:FF (or HH:MM:SS;FF drop-frame) into a frame count. */
export function timecodeToFrames(text: string, fps: number): number {
  const match = TIMECODE.exec(text.trim());
  if (match === null) {
    throw new XuemintError('INVALID_ARGS', `"${text}" is not a timecode (HH:MM:SS:FF or HH:MM:SS;FF).`, { timecode: text });
  }
  const nominal = nominalFrameRate(fps);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[4]);
  if (minutes > 59 || seconds > 59 || frames >= nominal) {
    throw new XuemintError('INVALID_ARGS', `Timecode "${text}" is out of range for ${nominal} fps.`, { timecode: text });
  }
  let total = ((hours * 60 + minutes) * 60 + seconds) * nominal + frames;
  if (text.includes(';') && isDropFrameRate(fps)) {
    const drop = nominal / 15;
    const totalMinutes = hours * 60 + minutes;
    total -= drop * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  return total;
}

/** Format seconds as SMPTE timecode; drop-frame defaults on for 29.97/59.94 when `dropFrame` is omitted. */
export function formatTimecode(seconds: number, fps: number, options: { dropFrame?: boolean } = {}): string {
  const dropFrame = options.dropFrame ?? isDropFrameRate(fps);
  return framesToTimecode(frameClock(seconds, fps), fps, { dropFrame });
}

/** Parse a timecode label into seconds. */
export function parseTimecode(text: string, fps: number): number {
  return timecodeToFrames(text, fps) / fps;
}


/* EffectCraft time tick (AEP-compatible): 254,016,000,000 ticks per second. Xuemint stores
   seconds; these helpers convert at import/export and interchange boundaries (rank 11). */

export const TICKS_PER_SECOND = 254_016_000_000;

/** Convert seconds to EffectCraft/AEP ticks, rounded to the nearest tick. */
export function secondsToTicks(seconds: number): number {
  if (!Number.isFinite(seconds)) throw new RangeError('seconds must be a finite number');
  return Math.round(seconds * TICKS_PER_SECOND);
}

/** Convert EffectCraft/AEP ticks to seconds. */
export function ticksToSeconds(ticks: number): number {
  if (!Number.isFinite(ticks)) throw new RangeError('ticks must be a finite number');
  return ticks / TICKS_PER_SECOND;
}
