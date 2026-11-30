import { z } from 'zod';

/** The named grades a clip can use on top of its manual colour controls. */
export const LookSchema = z.enum(['none', 'warm', 'cool', 'mono', 'vintage', 'cinematic', 'vivid']);

export type Look = z.infer<typeof LookSchema>;

export const LOOK_IDS = LookSchema.options;

export type LookTone = {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
};

/**
 * Each named look is a small, intensity-scalable tone shift. Keeping the numbers here means
 * the monitor and the encoder describe the same grade instead of maintaining two presets.
 */
export const LOOK_PRESETS: Record<Look, LookTone> = {
  none: { brightness: 0, contrast: 0, saturation: 0, temperature: 0 },
  warm: { brightness: 0.02, contrast: 0.02, saturation: 0.06, temperature: 0.35 },
  cool: { brightness: 0.01, contrast: 0.03, saturation: -0.04, temperature: -0.35 },
  mono: { brightness: 0, contrast: 0.1, saturation: -1, temperature: 0 },
  vintage: { brightness: 0.04, contrast: -0.1, saturation: -0.25, temperature: 0.2 },
  cinematic: { brightness: -0.05, contrast: 0.2, saturation: -0.12, temperature: -0.1 },
  vivid: { brightness: 0.02, contrast: 0.1, saturation: 0.35, temperature: 0.05 },
};

export type GradeSource = {
  look: Look;
  lookStrength: number;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
};

export type ColorGrade = {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Fold the named look over the clip's own controls. Both preview and render call this. */
export function resolveGrade(clip: GradeSource): ColorGrade {
  const preset = LOOK_PRESETS[clip.look];
  const strength = clamp(clip.lookStrength, 0, 1);
  return {
    brightness: clamp(clip.brightness + preset.brightness * strength, -1, 1),
    contrast: clamp(clip.contrast + preset.contrast * strength, -0.9, 2),
    saturation: clamp(clip.saturation + preset.saturation * strength, -1, 2),
    temperature: clamp(clip.temperature + preset.temperature * strength, -1, 1),
  };
}

/** A neutral grade can skip the whole colour chain in the encoder. */
export function isNeutralGrade(grade: ColorGrade): boolean {
  return grade.brightness === 0 && grade.contrast === 0 && grade.saturation === 0 && grade.temperature === 0;
}
