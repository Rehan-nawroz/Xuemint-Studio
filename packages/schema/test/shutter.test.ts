import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, parseProject } from '../src/project.js';
import {
  SHUTTER_DEFAULT_PHASE,
  SHUTTER_DEFAULT_SAMPLES,
  SHUTTER_MAX_UPSAMPLE,
  describeShutter,
  shutterBlurPlan,
} from '../src/shutter.js';

function clipOf(overrides: Record<string, unknown> = {}) {
  const project = parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_shutter',
    name: 'Shutter Film',
    width: 640,
    height: 360,
    fps: 30,
    background: '#000000',
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [{ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 2, ...overrides }],
      },
    ],
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 10, width: 640, height: 360, hasAudio: false }],
    revision: 1,
    updatedAt: '2026-12-28T00:00:00.000Z',
  });
  return project.tracks[0]!.clips[0]!;
}

describe('shutterBlurPlan', () => {
  it('is off at angle 0 and for a non-positive frame rate', () => {
    expect(shutterBlurPlan(0, 8, -90, 30)).toBeNull();
    expect(shutterBlurPlan(-10, 8, -90, 30)).toBeNull();
    expect(shutterBlurPlan(180, 8, -90, 0)).toBeNull();
  });

  it('centres a 180° shutter on the frame with 8 samples', () => {
    const plan = shutterBlurPlan(180, 8, -90, 30)!;
    expect(plan.upsample).toBe(8);
    expect(plan.frames).toBe(5);
    expect(plan.weights).toEqual([1, 1, 1, 1, 1]);
    /* 4 sub-frame steps at 240 fps = half a frame at 30 fps; preSec is half the window. */
    expect(plan.preSec * 2).toBeCloseTo(0.5 / 30, 9);
    expect(plan.preSec).toBeCloseTo(0.25 / 30, 9);
    expect(plan.centerSec).toBeCloseTo(0, 9);
    expect(plan.shiftSec).toBeCloseTo(0.25 / 30, 9);
    expect(plan.tailSec).toBeCloseTo(0.25 / 30, 9);
  });

  it('spans a full frame at 360° and a quarter frame at 90°', () => {
    const full = shutterBlurPlan(360, 8, -180, 30)!;
    expect(full.frames).toBe(9);
    expect(full.preSec * 2).toBeCloseTo(1 / 30, 9);
    expect(full.centerSec).toBeCloseTo(0, 9);
    const quarter = shutterBlurPlan(90, 8, -45, 30)!;
    expect(quarter.frames).toBe(3);
    expect(quarter.preSec * 2).toBeCloseTo(0.25 / 30, 9);
    expect(quarter.centerSec).toBeCloseTo(0, 9);
  });

  it('trails the shutter at phase 0 and leads it at phase -180', () => {
    const trailing = shutterBlurPlan(180, 8, 0, 30)!;
    expect(trailing.centerSec).toBeCloseTo(0.25 / 30, 9);
    expect(trailing.shiftSec).toBeCloseTo(0.5 / 30, 9);
    expect(trailing.tailSec).toBeCloseTo(0.5 / 30, 9);
    const leading = shutterBlurPlan(180, 8, -180, 30)!;
    expect(leading.centerSec).toBeCloseTo(-0.25 / 30, 9);
    expect(leading.shiftSec).toBeCloseTo(0, 9);
    expect(leading.tailSec).toBe(0);
  });

  it('raises the upsample factor for narrow shutters and caps it', () => {
    const narrow = shutterBlurPlan(22.5, 8, -90, 30)!;
    expect(narrow.upsample).toBe(16);
    expect(narrow.frames).toBe(2);
    expect(narrow.preSec * 2).toBeCloseTo(1 / (30 * 16), 9);
    const tiny = shutterBlurPlan(5, 8, -90, 30)!;
    expect(tiny.upsample).toBe(SHUTTER_MAX_UPSAMPLE);
    expect(tiny.frames).toBe(2);
    /* Samples are clamped to 2..16. */
    expect(shutterBlurPlan(180, 1, -90, 30)!.samples).toBe(2);
    expect(shutterBlurPlan(180, 99, -90, 30)!.samples).toBe(16);
  });
});

describe('describeShutter', () => {
  it('prints the angle and only non-default extras', () => {
    expect(describeShutter({ shutterAngle: 0, shutterSamples: 8, shutterPhase: -90 })).toBe('');
    expect(describeShutter({ shutterAngle: 180, shutterSamples: SHUTTER_DEFAULT_SAMPLES, shutterPhase: SHUTTER_DEFAULT_PHASE })).toBe('shutter 180°');
    expect(describeShutter({ shutterAngle: 180, shutterSamples: 12, shutterPhase: -45 })).toBe('shutter 180° x12 -45°');
    expect(describeShutter({ shutterAngle: 360, shutterSamples: 8, shutterPhase: 0 })).toBe('shutter 360° 0°');
  });
});

describe('ClipSchema shutter fields', () => {
  it('defaults to a closed shutter with 8 samples and a centred phase', () => {
    const clip = clipOf();
    expect(clip.shutterAngle).toBe(0);
    expect(clip.shutterSamples).toBe(8);
    expect(clip.shutterPhase).toBe(-90);
  });

  it('accepts a shutter angle, sample count and phase and refuses out-of-range values', () => {
    const clip = clipOf({ shutterAngle: 180, shutterSamples: 12, shutterPhase: 0 });
    expect(clip.shutterAngle).toBe(180);
    expect(clip.shutterSamples).toBe(12);
    expect(clip.shutterPhase).toBe(0);
    expect(() => clipOf({ shutterAngle: 400 })).toThrow();
    expect(() => clipOf({ shutterSamples: 1 })).toThrow();
    expect(() => clipOf({ shutterSamples: 17 })).toThrow();
    expect(() => clipOf({ shutterPhase: -400 })).toThrow();
  });
});
