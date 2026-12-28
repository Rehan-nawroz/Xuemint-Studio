import type { Project } from '@xuemint/schema';

/** The canvases a render can target; aspect ratios are compared, never assumed. */
export const PRESETS = {
  '1080p': { width: 1920, height: 1080 },
  '720p': { width: 1280, height: 720 },
  'vertical-1080': { width: 1080, height: 1920 },
  'square-1080': { width: 1080, height: 1080 },
  'portrait-1440': { width: 1440, height: 1600 },
  'landscape-4k': { width: 3840, height: 2160 },
  'portrait-4k': { width: 2160, height: 3840 },
  'square-4k': { width: 2160, height: 2160 },
} as const;

export type PresetName = keyof typeof PRESETS;

/** Within one percent the aspect is treated as the same, so a 320×180 project draws natively at 1080p. */
export function sameAspect(widthA: number, heightA: number, widthB: number, heightB: number): boolean {
  const a = widthA / heightA;
  const b = widthB / heightB;
  return Math.abs(a - b) / b <= 0.01;
}

export function presetCanvas(project: Project, preset: PresetName): { width: number; height: number; native: boolean } {
  const { width, height } = PRESETS[preset];
  return { width, height, native: sameAspect(project.width, project.height, width, height) };
}
