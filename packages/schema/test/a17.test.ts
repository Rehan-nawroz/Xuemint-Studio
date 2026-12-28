import { describe, expect, it } from 'vitest';
import {
  BLEND_MODES,
  BlendSchema,
  ClipSchema,
  MAX_CLIP_EFFECTS,
  MIN_TRANSITION_DURATION,
  TRANSITIONS,
  TransitionKindSchema,
  TransitionSchema,
  VFX_IDS,
  blendIdentityColor,
  blendToCss,
  glitchCutOffset,
  strobeFlashAmount,
  transitionCategory,
  transitionHoldsPrevious,
  vfxCategory,
  xfadeNameFor,
} from '../src/index.js';

describe('A17 schemas: transitions, VFX & blend modes', () => {
  it('keeps the 4 legacy transitions and ships 53 distinct kinds', () => {
    expect(TRANSITIONS.length).toBe(53);
    expect(new Set(TRANSITIONS).size).toBe(53);
    for (const legacy of ['dissolve', 'fade', 'slide', 'flash'] as const) {
      expect(TransitionKindSchema.parse(legacy)).toBe(legacy);
    }
    for (const kind of TRANSITIONS) {
      expect(transitionCategory(kind)).toBeTruthy();
      expect(typeof transitionHoldsPrevious(kind)).toBe('boolean');
      const xf = xfadeNameFor(kind);
      if (xf === null) {
        expect(['fade', 'slide', 'flash', 'flash-black', 'strobe', 'glitch-cut', 'subject-reveal']).toContain(kind);
      } else {
        expect(xf.length).toBeGreaterThan(0);
      }
    }
  });

  it('allows fast beat-cut transitions down to 0.03s (B9) and rejects shorter', () => {
    expect(MIN_TRANSITION_DURATION).toBe(0.03);
    expect(TransitionSchema.parse({ kind: 'flash', duration: 0.03 })).toEqual({ kind: 'flash', duration: 0.03 });
    expect(TransitionSchema.safeParse({ kind: 'flash', duration: 0.02 }).success).toBe(false);
    expect(TransitionSchema.safeParse({ kind: 'wipe-left', duration: 5.1 }).success).toBe(false);
  });

  it('exposes deterministic strobe and glitch-cut curves', () => {
    expect(strobeFlashAmount(0)).toBeGreaterThan(0.5);
    expect(strobeFlashAmount(1)).toBe(0);
    expect(Math.abs(glitchCutOffset(0))).toBeGreaterThan(0);
    expect(glitchCutOffset(1)).toBe(0);
  });

  it('ships 62 unique VFX primitives across 10 categories and enforces stack limit on clips', () => {
    expect(VFX_IDS.length).toBe(62);
    expect(new Set(VFX_IDS).size).toBe(62);
    const categories = new Set(VFX_IDS.map((id) => vfxCategory(id)));
    expect(categories).toEqual(
      new Set(['glitch', 'light', 'blur', 'stylize', 'distort', 'film', 'layer', 'time', 'key', 'sim']),
    );

    const validClip = ClipSchema.safeParse({
      id: 'c1',
      assetId: 'a1',
      start: 0,
      duration: 2,
      effects: [
        { id: 'rgb-split', strength: 1.2 },
        { id: 'scanlines', strength: 0.8 },
      ],
    });
    expect(validClip.success).toBe(true);

    const tooMany = ClipSchema.safeParse({
      id: 'c2',
      assetId: 'a1',
      start: 0,
      duration: 2,
      effects: Array.from({ length: MAX_CLIP_EFFECTS + 1 }, () => ({ id: 'bloom', strength: 1 })),
    });
    expect(tooMany.success).toBe(false);

    const onText = ClipSchema.safeParse({
      id: 'c3',
      assetId: null,
      start: 0,
      duration: 2,
      text: { value: 'Hi' },
      effects: [{ id: 'rgb-split', strength: 1 }],
    });
    expect(onText.success).toBe(false);
  });

  it('keeps all 7 legacy blends and expands to 21 modes with neutral colours and CSS mapping', () => {
    expect(BLEND_MODES.length).toBe(21);
    expect(new Set(BLEND_MODES).size).toBe(21);
    for (const legacy of ['normal', 'screen', 'add', 'lighten', 'multiply', 'darken', 'difference'] as const) {
      expect(BlendSchema.parse(legacy)).toBe(legacy);
    }
    expect(blendIdentityColor('overlay')).toBe('0x808080');
    expect(blendIdentityColor('hardlight')).toBe('0x808080');
    expect(blendIdentityColor('multiply')).toBe('white');
    expect(blendIdentityColor('screen')).toBe('black');
    expect(blendToCss('add')).toBe('plus-lighter');
    expect(blendToCss('dodge')).toBe('color-dodge');
  });
});
