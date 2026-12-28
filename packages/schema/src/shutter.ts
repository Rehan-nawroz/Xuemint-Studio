/**
 * Clip-level shutter-angle motion blur (A48). A picture clip samples its own picture at
 * `shutterSamples` sub-frame times across the shutter interval (`shutterAngle` degrees of a
 * frame, 0 = off) centred on `shutterPhase` degrees, and the renderer averages those samples
 * with ffmpeg's `tmix` after upsampling the clip chain to `fps × upsample` sub-frames.
 */
export const SHUTTER_MAX_ANGLE = 360;
export const SHUTTER_MIN_SAMPLES = 2;
export const SHUTTER_MAX_SAMPLES = 16;
export const SHUTTER_DEFAULT_SAMPLES = 8;
export const SHUTTER_DEFAULT_PHASE = -90;
export const SHUTTER_MAX_UPSAMPLE = 32;

export interface ShutterBlurPlan {
  /** Shutter angle in degrees (0..360). */
  angle: number;
  /** Sub-frame exposures across the shutter interval (2..16). */
  samples: number;
  /** Shutter phase in degrees (-360..360); -90 centres the shutter on the frame. */
  phase: number;
  /** Sub-frame upsampling factor of the clip chain (`fps × upsample`). */
  upsample: number;
  /** Sub-frames averaged per output frame (`tmix=frames`). */
  frames: number;
  /** Uniform `tmix` weights, one per averaged sub-frame. */
  weights: number[];
  /** Half the averaged window in seconds (`(frames - 1) / 2` sub-frames). */
  preSec: number;
  /** Offset of the shutter centre from the frame time in seconds (phase + angle / 2). */
  centerSec: number;
  /** How far the placed stream is shifted earlier before `tmix` (preSec + centerSec). */
  shiftSec: number;
  /** Extra seconds of picture needed after the clip's end so the shifted stream still covers it. */
  tailSec: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * The sub-frame sampling plan for a clip's shutter blur, or null when the shutter is off.
 * `upsample` grows for narrow shutters so the averaged window still spans at least one
 * sub-frame (capped at `SHUTTER_MAX_UPSAMPLE`); `frames` is the number of sub-frames whose
 * span `(frames - 1) / (fps * upsample)` matches `angle / 360` frames.
 */
export function shutterBlurPlan(angle: number, samples: number, phase: number, fps: number): ShutterBlurPlan | null {
  if (!(angle > 0) || !(fps > 0)) return null;
  const a = clamp(angle, 0, SHUTTER_MAX_ANGLE);
  const s = clamp(Math.round(samples), SHUTTER_MIN_SAMPLES, SHUTTER_MAX_SAMPLES);
  const p = clamp(phase, -360, 360);
  const upsample = clamp(Math.max(s, Math.ceil(360 / a)), SHUTTER_MIN_SAMPLES, SHUTTER_MAX_UPSAMPLE);
  const frames = clamp(Math.round((a / 360) * upsample) + 1, 2, upsample + 1);
  const delta = 1 / (fps * upsample);
  const preSec = ((frames - 1) / 2) * delta;
  const centerSec = (p + a / 2) / 360 / fps;
  const shiftSec = preSec + centerSec;
  const tailSec = Math.max(0, shiftSec);
  return {
    angle: a,
    samples: s,
    phase: p,
    upsample,
    frames,
    weights: Array.from({ length: frames }, () => 1),
    preSec,
    centerSec,
    shiftSec,
    tailSec,
  };
}

/** One-line shutter note for the timeline and the agent prompt, or '' when the shutter is off. */
export function describeShutter(clip: { shutterAngle: number; shutterSamples: number; shutterPhase: number }): string {
  if (!(clip.shutterAngle > 0)) return '';
  const extras: string[] = [];
  if (clip.shutterSamples !== SHUTTER_DEFAULT_SAMPLES) extras.push(`x${clip.shutterSamples}`);
  if (clip.shutterPhase !== SHUTTER_DEFAULT_PHASE) extras.push(`${clip.shutterPhase}°`);
  return `shutter ${clip.shutterAngle}°${extras.length === 0 ? '' : ` ${extras.join(' ')}`}`;
}
