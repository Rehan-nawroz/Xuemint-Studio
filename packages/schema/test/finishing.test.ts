import { describe, expect, it } from 'vitest';
import {
  ClipSchema,
  CROP_NONE,
  LOOK_PRESETS,
  SCHEMA_VERSION,
  isNeutralGrade,
  parseProject,
  resolveGrade,
} from '../src/index.js';

const clip = { id: 'clp_a', assetId: 'ast_1', start: 0, duration: 2, in: 0 };

function projectWith(patch: Record<string, unknown>) {
  return parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_abc12345',
    name: 'Demo',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [{ id: 'ast_1', kind: 'video', path: 'assets/ast_1.mp4', duration: 10, width: 320, height: 180 }],
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ ...clip, ...patch }] }],
  });
}

describe('finishing fields', () => {
  it('fills neutral defaults for colour, crop, flips and transitions', () => {
    const parsed = ClipSchema.parse(clip);
    expect(parsed).toMatchObject({
      look: 'none',
      lookStrength: 1,
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      crop: CROP_NONE,
      flipH: false,
      flipV: false,
      transition: null,
    });
  });

  it('accepts a crop that keeps exactly ten percent', () => {
    expect(projectWith({ crop: { left: 0.45, top: 0.45, right: 0.45, bottom: 0.45 } }).tracks[0]!.clips[0]!.crop).toEqual({
      left: 0.45,
      top: 0.45,
      right: 0.45,
      bottom: 0.45,
    });
  });

  it('rejects an edge beyond 45 percent', () => {
    expect(() => projectWith({ crop: { left: 0.46 } })).toThrowError();
    expect(() => projectWith({ crop: { bottom: -0.01 } })).toThrowError();
  });

  it('rejects a crop that keeps less than ten percent of an axis', () => {
    expect(() => projectWith({ crop: { left: 0.45, right: 0.46 } })).toThrowError();
    expect(() => projectWith({ crop: { top: 0.45, bottom: 0.46 } })).toThrowError();
  });

  it('accepts the three transition kinds and their duration bounds', () => {
    for (const kind of ['dissolve', 'fade', 'slide'] as const) {
      expect(projectWith({ transition: { kind, duration: 0.1 } }).tracks[0]!.clips[0]!.transition).toEqual({ kind, duration: 0.1 });
      expect(projectWith({ transition: { kind, duration: 5 } }).tracks[0]!.clips[0]!.transition).toEqual({ kind, duration: 5 });
    }
    expect(() => projectWith({ transition: { kind: 'dissolve', duration: 0.09 } })).toThrowError();
    expect(() => projectWith({ transition: { kind: 'dissolve', duration: 5.01 } })).toThrowError();
    expect(() => projectWith({ transition: { kind: 'wipe', duration: 1 } })).toThrowError();
  });
});

describe('looks', () => {
  it('scales the preset by strength and adds the manual grade', () => {
    const grade = resolveGrade({
      look: 'warm',
      lookStrength: 0.5,
      brightness: 0.05,
      contrast: 0.1,
      saturation: 0,
      temperature: -0.1,
    });
    expect(grade.brightness).toBeCloseTo(0.05 + LOOK_PRESETS.warm.brightness * 0.5);
    expect(grade.contrast).toBeCloseTo(0.1 + LOOK_PRESETS.warm.contrast * 0.5);
    expect(grade.saturation).toBeCloseTo(LOOK_PRESETS.warm.saturation * 0.5);
    expect(grade.temperature).toBeCloseTo(-0.1 + LOOK_PRESETS.warm.temperature * 0.5);
  });

  it('treats no look and no manual grade as neutral', () => {
    expect(isNeutralGrade(resolveGrade({ look: 'none', lookStrength: 1, brightness: 0, contrast: 0, saturation: 0, temperature: 0 }))).toBe(true);
    expect(isNeutralGrade(resolveGrade({ look: 'none', lookStrength: 0, brightness: 0, contrast: 0, saturation: 0, temperature: 0 }))).toBe(true);
    expect(isNeutralGrade(resolveGrade({ look: 'mono', lookStrength: 1, brightness: 0, contrast: 0, saturation: 0, temperature: 0 }))).toBe(false);
  });

  it('resolves a look at zero strength to the manual grade', () => {
    expect(resolveGrade({ look: 'vivid', lookStrength: 0, brightness: 0.1, contrast: 0, saturation: 0, temperature: 0 })).toEqual({
      brightness: 0.1,
      contrast: 0,
      saturation: 0,
      temperature: 0,
    });
  });
});
