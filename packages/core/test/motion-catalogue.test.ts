import { describe, expect, it } from 'vitest';
import { MOTIONS, MotionSchema } from '@xuemint/schema';
import {
  CATEGORY_ORDER,
  EFFECT_CATEGORY_ORDER,
  EFFECT_PRESETS,
  findEffect,
} from '../src/presets.js';

describe('motion catalogue (A16)', () => {
  it('contains 104 unique effect presets across 10 categories', () => {
    expect(EFFECT_PRESETS).toHaveLength(104);
    expect(new Set(EFFECT_PRESETS.map((p) => p.id)).size).toBe(104);
    expect(new Set(EFFECT_PRESETS.map((p) => p.name)).size).toBe(104);
    expect(EFFECT_CATEGORY_ORDER).toHaveLength(10);
    expect(CATEGORY_ORDER.effects).toEqual(EFFECT_CATEGORY_ORDER);
  });

  it('preserves all 9 legacy fx-* preset IDs', () => {
    for (const id of [
      'fx-slow-zoom',
      'fx-push-in',
      'fx-pull-back',
      'fx-pulse',
      'fx-handheld',
      'fx-drift-left',
      'fx-drift-right',
      'fx-rise',
      'fx-float',
    ]) {
      expect(findEffect(id), id).toBeDefined();
    }
  });

  it('matches the expected per-category counts', () => {
    const counts = new Map<string, number>();
    for (const preset of EFFECT_PRESETS) {
      counts.set(preset.category, (counts.get(preset.category) ?? 0) + 1);
    }
    expect(Object.fromEntries(counts)).toEqual({
      motion: 10,
      cinematic: 12,
      zoom: 12,
      pan: 10,
      whip: 8,
      shake: 12,
      beat: 10,
      tilt: 10,
      drift: 10,
      social: 10,
    });
  });

  it('uses only valid motions, bounded strengths and non-empty tags, covering all 51 active primitives', () => {
    const used = new Set<string>();
    for (const preset of EFFECT_PRESETS) {
      expect(preset.id.startsWith('fx-')).toBe(true);
      expect(MotionSchema.parse(preset.motion)).toBe(preset.motion);
      expect(preset.motionStrength).toBeGreaterThan(0);
      expect(preset.motionStrength).toBeLessThanOrEqual(2);
      expect(preset.tags.length).toBeGreaterThan(0);
      used.add(preset.motion);
    }
    for (const motion of MOTIONS) {
      if (motion === 'none') continue;
      expect(used.has(motion), `primitive ${motion} should be used by at least one preset`).toBe(true);
    }
  });
});
