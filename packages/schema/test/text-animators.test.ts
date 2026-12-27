import { describe, expect, it } from 'vitest';
import {
  TEXT_ANIMATORS_MAX,
  TEXT_ANIMATOR_IDENTITY,
  TEXT_ANIMATOR_PROPERTIES,
  TEXT_ANIMATOR_RANGES,
  TEXT_SELECTOR_TYPES,
  TextAnimatorSchema,
  TextAnimatorsSchema,
  TextSelectorSchema,
  hasTextAnimatorOffsets,
  parseProject,
  resolveTextStyle,
  textAnimatorStateAt,
  textChars,
  textSelectorWeight,
  type TextAnimator,
  type TextSelector,
} from '../src/index.js';

const selector = (patch: Partial<TextSelector> = {}): TextSelector => ({
  type: 'range',
  start: 0,
  end: 100,
  offset: 0,
  advanced: false,
  ...patch,
});

const animator = (patch: Partial<TextAnimator>): TextAnimator => ({
  property: 'opacity',
  from: 0,
  to: 1,
  selector: selector(),
  ...patch,
});

describe('text animator schema', () => {
  it('lists the seven animatable properties and four selector units', () => {
    expect(TEXT_ANIMATOR_PROPERTIES).toEqual(['opacity', 'scale', 'rotation', 'x', 'y', 'blur', 'tracking']);
    expect(TEXT_SELECTOR_TYPES).toEqual(['range', 'chars', 'words', 'lines']);
    expect(TEXT_ANIMATORS_MAX).toBe(16);
    expect(TEXT_ANIMATOR_IDENTITY).toEqual({ opacity: 1, scale: 1, rotation: 0, x: 0, y: 0, blur: 0, tracking: 0 });
  });

  it('defaults the selector to the whole text and validates its window', () => {
    expect(TextSelectorSchema.parse({})).toEqual({ type: 'range', start: 0, end: 100, offset: 0, advanced: false });
    expect(TextSelectorSchema.safeParse({ start: 60, end: 40 }).success).toBe(false);
    expect(TextSelectorSchema.safeParse({ start: -1 }).success).toBe(false);
    expect(TextSelectorSchema.safeParse({ end: 101 }).success).toBe(false);
    expect(TextSelectorSchema.safeParse({ offset: 120 }).success).toBe(false);
    expect(TextSelectorSchema.safeParse({ type: 'glyphs' }).success).toBe(false);
    expect(TextSelectorSchema.safeParse({ extra: true }).success).toBe(false);
  });

  it('fills the default selector on an animator and refuses out-of-range values', () => {
    const parsed = TextAnimatorSchema.parse({ property: 'opacity', from: 0, to: 1 });
    expect(parsed.selector).toEqual({ type: 'range', start: 0, end: 100, offset: 0, advanced: false });
    for (const property of TEXT_ANIMATOR_PROPERTIES) {
      const range = TEXT_ANIMATOR_RANGES[property];
      expect(TextAnimatorSchema.safeParse({ property, from: range.min, to: range.max }).success).toBe(true);
      expect(TextAnimatorSchema.safeParse({ property, from: range.min - 1, to: range.max }).success).toBe(false);
      expect(TextAnimatorSchema.safeParse({ property, from: range.min, to: range.max + 1 }).success).toBe(false);
    }
    expect(TextAnimatorSchema.safeParse({ property: 'opacity', from: 0, to: 1.5 }).success).toBe(false);
    expect(TextAnimatorSchema.safeParse({ property: 'blur', from: -1, to: 4 }).success).toBe(false);
    expect(TextAnimatorSchema.safeParse({ property: 'wobble', from: 0, to: 1 }).success).toBe(false);
    expect(TextAnimatorSchema.safeParse({ property: 'x', from: 0, to: 10, extra: 1 }).success).toBe(false);
  });

  it('caps the list at sixteen animators', () => {
    const many = Array.from({ length: TEXT_ANIMATORS_MAX }, () => animator({}));
    expect(TextAnimatorsSchema.safeParse(many).success).toBe(true);
    expect(TextAnimatorsSchema.safeParse([...many, animator({})]).success).toBe(false);
  });
});

describe('textChars', () => {
  it('splits a value into characters with their run and reveal token', () => {
    const chars = textChars('AB CD', [{ start: 1, end: 3, bold: true }], 'words');
    expect(chars.map((entry) => entry.text).join('')).toBe('AB CD');
    expect(chars.map((entry) => entry.index)).toEqual([0, 1, 2, 3, 4]);
    expect(chars.map((entry) => entry.run?.bold ?? null)).toEqual([null, true, true, null, null]);
    expect(chars.map((entry) => entry.token)).toEqual([0, 0, 0, 1, 1]);
  });

  it('gives every character token zero when no reveal is set', () => {
    const chars = textChars('Hi', [], 'none');
    expect(chars.map((entry) => entry.token)).toEqual([0, 0]);
    expect(chars.every((entry) => entry.run === null)).toBe(true);
  });
});

describe('textSelectorWeight', () => {
  it('switches whole units on inside the window and off outside it', () => {
    const half = selector({ end: 50 });
    expect([0, 1, 2, 3].map((unit) => textSelectorWeight(half, unit, 4))).toEqual([1, 1, 0, 0]);
    expect(textSelectorWeight(selector(), 0, 4)).toBe(1);
    expect(textSelectorWeight(selector(), 3, 4)).toBe(1);
  });

  it('ramps the weight across the window when advanced', () => {
    const ramp = selector({ end: 50, advanced: true });
    expect([0, 1, 2, 3].map((unit) => textSelectorWeight(ramp, unit, 4))).toEqual([0.25, 0.75, 0, 0]);
    const full = selector({ advanced: true });
    expect([0, 1, 2, 3].map((unit) => textSelectorWeight(full, unit, 4))).toEqual([0.125, 0.375, 0.625, 0.875]);
  });

  it('shifts the window with offset and wraps around the text', () => {
    const shifted = selector({ end: 50, offset: 50 });
    expect([0, 1, 2, 3].map((unit) => textSelectorWeight(shifted, unit, 4))).toEqual([0, 0, 1, 1]);
    const back = selector({ end: 50, offset: -50 });
    expect([0, 1, 2, 3].map((unit) => textSelectorWeight(back, unit, 4))).toEqual([0, 0, 1, 1]);
  });

  it('returns zero for an empty unit count', () => {
    expect(textSelectorWeight(selector(), 0, 0)).toBe(0);
  });
});

describe('textAnimatorStateAt', () => {
  it('applies opacity to the selected characters only', () => {
    const animators = [animator({ property: 'opacity', from: 0, to: 1, selector: selector({ type: 'chars', end: 50 }) })];
    /* 'AB CD' has four non-space characters: A and B are inside the first half, C and D outside. */
    expect(textAnimatorStateAt(animators, 'AB CD', 0).opacity).toBe(1);
    expect(textAnimatorStateAt(animators, 'AB CD', 1).opacity).toBe(1);
    expect(textAnimatorStateAt(animators, 'AB CD', 2).opacity).toBe(1);
    expect(textAnimatorStateAt(animators, 'AB CD', 3).opacity).toBe(0);
    expect(textAnimatorStateAt(animators, 'AB CD', 4).opacity).toBe(0);
  });

  it('selects whole words and whole lines', () => {
    const words = [animator({ property: 'rotation', from: 0, to: 90, selector: selector({ type: 'words', end: 50 }) })];
    expect(textAnimatorStateAt(words, 'ONE TWO', 0).rotation).toBe(90);
    expect(textAnimatorStateAt(words, 'ONE TWO', 2).rotation).toBe(90);
    expect(textAnimatorStateAt(words, 'ONE TWO', 3).rotation).toBe(90);
    expect(textAnimatorStateAt(words, 'ONE TWO', 4).rotation).toBe(0);
    expect(textAnimatorStateAt(words, 'ONE TWO', 6).rotation).toBe(0);

    const lines = [animator({ property: 'x', from: 0, to: 40, selector: selector({ type: 'lines', start: 50 }) })];
    expect(textAnimatorStateAt(lines, 'A\nBC', 0).x).toBe(0);
    expect(textAnimatorStateAt(lines, 'A\nBC', 1).x).toBe(0);
    expect(textAnimatorStateAt(lines, 'A\nBC', 2).x).toBe(40);
    expect(textAnimatorStateAt(lines, 'A\nBC', 3).x).toBe(40);
  });

  it('ramps a value across the text when advanced', () => {
    const ramp = [animator({ property: 'opacity', from: 0, to: 1, selector: selector({ type: 'words', advanced: true }) })];
    expect(textAnimatorStateAt(ramp, 'A B C D', 0).opacity).toBeCloseTo(0.125);
    expect(textAnimatorStateAt(ramp, 'A B C D', 2).opacity).toBeCloseTo(0.375);
    expect(textAnimatorStateAt(ramp, 'A B C D', 4).opacity).toBeCloseTo(0.625);
    expect(textAnimatorStateAt(ramp, 'A B C D', 6).opacity).toBeCloseTo(0.875);
  });

  it('multiplies opacity and scale, adds the rest and clamps the result', () => {
    const animators = [
      animator({ property: 'opacity', from: 0.5, to: 0.5 }),
      animator({ property: 'opacity', from: 0.5, to: 0.5 }),
      animator({ property: 'scale', from: 2, to: 2 }),
      animator({ property: 'scale', from: 0.5, to: 0.5 }),
      animator({ property: 'rotation', from: 10, to: 10 }),
      animator({ property: 'rotation', from: 5, to: 5 }),
      animator({ property: 'x', from: 12, to: 12 }),
      animator({ property: 'y', from: -8, to: -8 }),
      animator({ property: 'blur', from: 3, to: 3 }),
      animator({ property: 'tracking', from: 4, to: 4 }),
    ];
    expect(textAnimatorStateAt(animators, 'AB', 0)).toEqual({
      opacity: 0.25,
      scale: 1,
      rotation: 15,
      x: 12,
      y: -8,
      blur: 3,
      tracking: 4,
    });
    const clamped = [
      animator({ property: 'opacity', from: 2, to: 2 }),
      animator({ property: 'scale', from: -3, to: -3 }),
      animator({ property: 'blur', from: -5, to: -5 }),
    ];
    expect(textAnimatorStateAt(clamped, 'AB', 0)).toMatchObject({ opacity: 1, scale: 0, blur: 0 });
  });

  it('returns the identity for no animators or an empty value', () => {
    expect(textAnimatorStateAt([], 'AB', 0)).toEqual(TEXT_ANIMATOR_IDENTITY);
    expect(textAnimatorStateAt([animator({})], '', 0)).toEqual(TEXT_ANIMATOR_IDENTITY);
  });

  it('skips whitespace for the chars selector', () => {
    const animators = [animator({ property: 'opacity', from: 0, to: 1, selector: selector({ type: 'chars', end: 50 }) })];
    expect(textAnimatorStateAt(animators, 'AB CD', 2).opacity).toBe(1);
  });
});

describe('hasTextAnimatorOffsets', () => {
  it('is true only when an animator moves characters', () => {
    expect(hasTextAnimatorOffsets([])).toBe(false);
    expect(hasTextAnimatorOffsets([animator({ property: 'opacity' })])).toBe(false);
    expect(hasTextAnimatorOffsets([animator({ property: 'x' })])).toBe(true);
    expect(hasTextAnimatorOffsets([animator({ property: 'opacity' }), animator({ property: 'y' })])).toBe(true);
  });
});

describe('animators on projects', () => {
  const base = {
    schemaVersion: 4,
    id: 'prj_a29',
    name: 'A29',
    width: 1920,
    height: 1080,
    fps: 30,
    background: '#000000',
    revision: 0,
    updatedAt: '2026-01-01T00:00:00.000Z',
    assets: [],
  };

  it('leaves clip animators unset by default and round-trips through parseProject', () => {
    const plain = parseProject({ ...base, tracks: [{ id: 'trk_1', kind: 'caption', clips: [{ id: 'clp_1', start: 0, duration: 1, text: { value: 'Hi' } }] }] });
    expect(plain.tracks[0]!.clips[0]!.text!.animators).toBeUndefined();
    expect(resolveTextStyle(plain.tracks[0]!, plain.tracks[0]!.clips[0]!).animators).toEqual([]);

    const animated = parseProject({
      ...base,
      tracks: [
        {
          id: 'trk_1',
          kind: 'caption',
          caption: { animators: [animator({ property: 'tracking', from: 0, to: 10 })] },
          clips: [
            {
              id: 'clp_1',
              start: 0,
              duration: 1,
              text: {
                value: 'Hi',
                animators: [animator({ property: 'opacity', from: 0, to: 1, selector: selector({ type: 'chars', advanced: true }) })],
              },
            },
          ],
        },
      ],
    });
    const track = animated.tracks[0]!;
    expect(track.caption!.animators).toHaveLength(1);
    expect(track.clips[0]!.text!.animators[0]!.selector).toEqual({ type: 'chars', start: 0, end: 100, offset: 0, advanced: true });
  });

  it('folds track animators under clip animators in resolveTextStyle', () => {
    const project = parseProject({
      ...base,
      tracks: [
        {
          id: 'trk_1',
          kind: 'caption',
          caption: { animators: [animator({ property: 'tracking', from: 0, to: 10 })] },
          clips: [
            { id: 'clp_1', start: 0, duration: 1, text: { value: 'Inherit' } },
            { id: 'clp_2', start: 1, duration: 1, text: { value: 'Own', animators: [animator({ property: 'blur', from: 0, to: 6 })] } },
          ],
        },
      ],
    });
    const track = project.tracks[0]!;
    expect(resolveTextStyle(track, track.clips[0]!).animators).toEqual([animator({ property: 'tracking', from: 0, to: 10 })]);
    expect(resolveTextStyle(track, track.clips[1]!).animators).toEqual([animator({ property: 'blur', from: 0, to: 6 })]);
  });

  it('refuses a project with an invalid animator', () => {
    expect(() =>
      parseProject({
        ...base,
        tracks: [{ id: 'trk_1', kind: 'caption', clips: [{ id: 'clp_1', start: 0, duration: 1, text: { value: 'Hi', animators: [{ property: 'opacity', from: 0, to: 9 }] } }] }],
      }),
    ).toThrow();
  });
});
