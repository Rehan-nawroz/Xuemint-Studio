import { describe, expect, it } from 'vitest';
import {
  BEZIER_STEPS,
  SCHEMA_VERSION,
  bezierIntegral,
  bezierProgress,
  bezierSamples,
  cubicBezierProgress,
  easeIntegral,
  easeProgress,
  evaluateKeyframes,
  parseProject,
  sliceKeyframes,
  speedSourceSpan,
  type Keyframe,
} from '../src/index.js';

const clipDoc = (clip: Record<string, unknown>) => ({
  schemaVersion: SCHEMA_VERSION,
  id: 'prj_abc12345',
  name: 'Demo',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#0F1F1B',
  revision: 0,
  updatedAt: '2026-01-01T00:00:00.000Z',
  assets: [],
  tracks: [{ id: 'trk_v1', kind: 'video', clips: [{ id: 'clp_a', assetId: 'ast_1', start: 0, duration: 4, in: 0, ...clip }] }],
});

describe('keyframe helpers', () => {
  it('falls back to the base value when a track is empty', () => {
    expect(evaluateKeyframes(undefined, 0.5, 1)).toBe(0.5);
    expect(evaluateKeyframes([], 0.5, 1)).toBe(0.5);
  });

  it('holds a single key and clamps outside the keyed range', () => {
    const keys: Keyframe[] = [{ at: 1, value: 2, ease: 'linear' }];
    expect(evaluateKeyframes(keys, 1, 0)).toBe(2);
    expect(evaluateKeyframes(keys, 1, 1)).toBe(2);
    expect(evaluateKeyframes(keys, 1, 9)).toBe(2);
  });

  it('interpolates each ease and holds a hold segment still', () => {
    const keys: Keyframe[] = [
      { at: 0, value: 0, ease: 'linear' },
      { at: 1, value: 1, ease: 'linear' },
      { at: 2, value: 3, ease: 'ease-in' },
      { at: 3, value: 5, ease: 'ease-out' },
      { at: 4, value: 9, ease: 'ease-in-out' },
      { at: 5, value: 20, ease: 'hold' },
      { at: 6, value: 30, ease: 'linear' },
    ];
    expect(evaluateKeyframes(keys, 0, 0.5)).toBeCloseTo(0.5);
    expect(evaluateKeyframes(keys, 0, 1.5)).toBeCloseTo(1 + 2 * 0.25);
    expect(evaluateKeyframes(keys, 0, 2.5)).toBeCloseTo(3 + 2 * 0.75);
    expect(evaluateKeyframes(keys, 0, 3.5)).toBeCloseTo(5 + 4 * 0.5);
    /* The hold belongs to the key at 5, so 4..5 stays at 9; 5..6 is a linear run to 30. */
    expect(evaluateKeyframes(keys, 0, 4.5)).toBe(9);
    expect(evaluateKeyframes(keys, 0, 5.7)).toBeCloseTo(27);
    expect(evaluateKeyframes(keys, 0, 6)).toBe(30);
  });

  it('evaluates a custom cubic-bezier curve shared with the renderer table', () => {
    /* CSS ease = cubic-bezier(0.25, 0.1, 0.25, 1): progress at the midpoint is ~0.8024. */
    expect(cubicBezierProgress([0.25, 0.1, 0.25, 1], 0.5)).toBeCloseTo(0.8024, 3);
    expect(cubicBezierProgress([0.25, 0.1, 0.25, 1], 0)).toBe(0);
    expect(cubicBezierProgress([0.25, 0.1, 0.25, 1], 1)).toBe(1);
    /* X handles clamp into 0..1 so the curve stays a function of time; Y overshoot is allowed. */
    expect(cubicBezierProgress([2, 0.1, -1, 0.9], 0.5)).toBeCloseTo(cubicBezierProgress([1, 0.1, 0, 0.9], 0.5), 12);
    const over = [0.25, 0.1, 0.4, 1.7] as [number, number, number, number];
    const samples = bezierSamples(over);
    expect(samples).toHaveLength(BEZIER_STEPS + 1);
    expect(Math.max(...samples)).toBeGreaterThan(1.1);
    expect(samples[0]).toBe(0);
    expect(samples[BEZIER_STEPS]).toBe(1);
    expect(bezierProgress(over, 0.5)).toBeCloseTo(easeProgress('linear', 0.5, over), 12);
    expect(bezierProgress(over, 0.3)).not.toBeCloseTo(0.3, 2);
    /* Absent bezier keeps the named ease; hold still wins over a stored curve. */
    expect(easeProgress('ease-in', 0.5)).toBeCloseTo(0.25);
    expect(easeProgress('hold', 0.5, over)).toBe(0);
    const keys: Keyframe[] = [
      { at: 0, value: 0, ease: 'linear' },
      { at: 2, value: 10, ease: 'ease-in-out', bezier: over },
      { at: 4, value: 20, ease: 'hold', bezier: over },
    ];
    expect(evaluateKeyframes(keys, 0, 1)).toBeCloseTo(10 * bezierProgress(over, 0.5), 10);
    expect(evaluateKeyframes(keys, 0, 1)).not.toBeCloseTo(5, 1);
    expect(evaluateKeyframes(keys, 0, 3)).toBe(10);
  });

  it('integrates eased and bezier speed curves into source seconds', () => {
    /* easeIntegral is the area under the eased progress curve. */
    expect(easeIntegral('linear', 1)).toBeCloseTo(0.5, 12);
    expect(easeIntegral('linear', 0.5)).toBeCloseTo(0.125, 12);
    expect(easeIntegral('ease-in', 1)).toBeCloseTo(1 / 3, 12);
    expect(easeIntegral('ease-out', 1)).toBeCloseTo(2 / 3, 12);
    expect(easeIntegral('ease-in-out', 0.5)).toBeCloseTo(1 / 12, 12);
    expect(easeIntegral('ease-in-out', 1)).toBeCloseTo(0.5, 12);
    expect(easeIntegral('hold', 1)).toBe(0);
    /* The bezier integral matches the trapezoid area of the shared sample table. */
    const curve = [0.42, 0, 0.58, 1] as [number, number, number, number];
    const samples = bezierSamples(curve);
    let area = 0;
    for (let i = 0; i < BEZIER_STEPS; i += 1) area += (samples[i]! + samples[i + 1]!) / 2 / BEZIER_STEPS;
    expect(bezierIntegral(curve, 1)).toBeCloseTo(area, 12);
    expect(bezierIntegral(curve, 0)).toBe(0);
    /* A bezier speed ramp: 1 -> 3 over 2 s with an ease-in-out curve integrates to 2 + 4 * area. */
    const bezierKeys: Keyframe[] = [
      { at: 0, value: 1, ease: 'linear' },
      { at: 2, value: 3, ease: 'linear', bezier: curve },
    ];
    expect(speedSourceSpan(1, bezierKeys, 0, 2)).toBeCloseTo(2 + 4 * area, 10);
    /* A symmetric ease-in-out bezier spends half the ramp below the midpoint: 0..1 s is slower. */
    expect(speedSourceSpan(1, bezierKeys, 0, 1)).toBeLessThan(2);
    expect(speedSourceSpan(1, bezierKeys, 0, 1) + speedSourceSpan(1, bezierKeys, 1, 2)).toBeCloseTo(speedSourceSpan(1, bezierKeys, 0, 2), 10);
    /* An overshooting bezier (y > 1) can consume more source than the linear ramp. */
    const over: Keyframe[] = [
      { at: 0, value: 1, ease: 'linear' },
      { at: 2, value: 2, ease: 'linear', bezier: [0.3, 1.8, 0.6, 1.4] },
    ];
    expect(speedSourceSpan(1, over, 0, 2)).toBeGreaterThan(3);
  });

  it('integrates a speed curve into source seconds', () => {
    expect(speedSourceSpan(2, undefined, 0, 3)).toBe(6);
    const keys: Keyframe[] = [
      { at: 1, value: 1, ease: 'linear' },
      { at: 3, value: 3, ease: 'linear' },
      { at: 4, value: 5, ease: 'hold' },
      { at: 6, value: 0.5, ease: 'linear' },
    ];
    /* Before the first key the first value applies (0..1); 1..3 ramps 1 -> 3 (area 4);
       the hold key at 4 keeps the previous value 3 from 3..4; 4..6 ramps 5 -> 0.5 (area 5.5);
       6..7 holds the last value 0.5. */
    expect(speedSourceSpan(1, keys, 0, 3)).toBeCloseTo(1 + 4);
    expect(speedSourceSpan(1, keys, 3, 4)).toBeCloseTo(3);
    expect(speedSourceSpan(1, keys, 3, 6)).toBeCloseTo(3 + 5.5);
    expect(speedSourceSpan(1, keys, 0, 7)).toBeCloseTo(1 + 4 + 3 + 5.5 + 0.5);
    /* Partial ramp: ∫0..1 of 1 + t over the first second = 1.5. */
    expect(speedSourceSpan(1, [{ at: 0, value: 1, ease: 'linear' }, { at: 2, value: 3, ease: 'linear' }], 0, 1)).toBeCloseTo(1.5);
    /* Signed: before the first key the first value applies (2 s at speed 1 + ∫1..2 of 1 + (t - 1)). */
    expect(speedSourceSpan(1, keys, -1, 2)).toBeCloseTo(2 + 1.5);
    expect(speedSourceSpan(1, keys, 2, -1)).toBeCloseTo(-(2 + 1.5));
  });

  it('keeps a custom bezier on inner keys and the arriving key when slicing', () => {
    const curve = [0.7, 0, 0.3, 1] as [number, number, number, number];
    const sliced = sliceKeyframes(
      {
        scale: [
          { at: 0, value: 1, ease: 'linear' },
          { at: 4, value: 3, ease: 'ease-in', bezier: curve },
        ],
      },
      1,
      3,
    );
    const keys: Keyframe[] = [
      { at: 0, value: 1, ease: 'linear' },
      { at: 4, value: 3, ease: 'ease-in', bezier: curve },
    ];
    const [start, end] = sliced.scale!;
    expect(start).toEqual({ at: 0, value: evaluateKeyframes(keys, 1, 1), ease: 'linear' });
    expect(end).toEqual({ at: 2, value: evaluateKeyframes(keys, 1, 3), ease: 'ease-in', bezier: curve });
    expect(start!.value).not.toBeCloseTo(1.5, 1);
  });

  it('slices keyframes to a kept window and rebases to zero', () => {
    const sliced = sliceKeyframes(
      {
        scale: [
          { at: 0, value: 1, ease: 'linear' },
          { at: 2, value: 3, ease: 'ease-in' },
          { at: 4, value: 5, ease: 'linear' },
        ],
        x: [{ at: 1, value: 0.2, ease: 'linear' }, { at: 3, value: 0.8, ease: 'linear' }],
        y: [],
      },
      1,
      3,
    );
    expect(sliced.y).toBeUndefined();
    /* scale: both boundaries sit mid-segment, so boundary keys are inserted at 0 and 2, keeping
       the ease of the key they were heading to. At 1 the arriving key at 2 is ease-in, so
       1 + (3 - 1) * 0.5² = 1.5; at 3 the arriving key at 4 is linear, 3 + (5 - 3) * 0.5 = 4. */
    expect(sliced.scale).toEqual([
      { at: 0, value: 1.5, ease: 'linear' },
      { at: 1, value: 3, ease: 'ease-in' },
      { at: 2, value: 4, ease: 'linear' },
    ]);
    /* x: keys sit exactly on both boundaries. */
    expect(sliced.x).toEqual([
      { at: 0, value: 0.2, ease: 'linear' },
      { at: 2, value: 0.8, ease: 'linear' },
    ]);
  });
});

describe('Clip keyframe validation', () => {
  it('defaults an absent keyframes block to an empty object and ease to linear', () => {
    const project = parseProject(clipDoc({ keyframes: { scale: [{ at: 0, value: 1 }, { at: 2, value: 2 }] } }));
    const clip = project.tracks[0]!.clips[0]!;
    expect(clip.keyframes.scale?.[1]).toEqual({ at: 2, value: 2, ease: 'linear' });
    expect(parseProject(clipDoc({})).tracks[0]!.clips[0]!.keyframes).toEqual({});
  });

  it('rejects keys out of order, past the clip end, or outside the value range', () => {
    expect(() => parseProject(clipDoc({ keyframes: { scale: [{ at: 2, value: 1 }, { at: 1, value: 2 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { scale: [{ at: 0, value: 1 }, { at: 0, value: 2 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { scale: [{ at: 5, value: 1 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { opacity: [{ at: 0, value: 2 }] } }))).toThrow();
    expect(() => parseProject(clipDoc({ keyframes: { speed: [{ at: 0, value: 0 }] } }))).toThrow();
  });

  it('keeps speed keys linear or hold only', () => {
    expect(() =>
      parseProject(clipDoc({ keyframes: { speed: [{ at: 0, value: 1, ease: 'ease-in-out' }] } })),
    ).toThrow();
    const project = parseProject(
      clipDoc({ keyframes: { speed: [{ at: 0, value: 1, ease: 'hold' }, { at: 2, value: 2, ease: 'linear' }] } }),
    );
    expect(project.tracks[0]!.clips[0]!.keyframes.speed).toHaveLength(2);
  });

  it('stores a bezier curve on keys, clamps its x handles and allows it on speed keys', () => {
    const project = parseProject(
      clipDoc({
        keyframes: {
          scale: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 2, value: 2, ease: 'ease-in-out', bezier: [1.4, -0.3, -0.2, 1.6] },
          ],
        },
      }),
    );
    expect(project.tracks[0]!.clips[0]!.keyframes.scale![1]).toEqual({
      at: 2,
      value: 2,
      ease: 'ease-in-out',
      bezier: [1, -0.3, 0, 1.6],
    });
    expect(() =>
      parseProject(clipDoc({ keyframes: { scale: [{ at: 0, value: 1 }, { at: 2, value: 2, bezier: [0.4, 0, 0.2] }] } })),
    ).toThrow();
    expect(() =>
      parseProject(clipDoc({ keyframes: { scale: [{ at: 0, value: 1 }, { at: 2, value: 2, bezier: [0.4, Number.NaN, 0.2, 1] }] } })),
    ).toThrow();
    const ramped = parseProject(
      clipDoc({
        keyframes: {
          speed: [
            { at: 0, value: 1, ease: 'linear' },
            { at: 2, value: 2, ease: 'linear', bezier: [0.42, 0, 0.58, 1] },
          ],
        },
      }),
    );
    expect(ramped.tracks[0]!.clips[0]!.keyframes.speed![1]).toEqual({
      at: 2,
      value: 2,
      ease: 'linear',
      bezier: [0.42, 0, 0.58, 1],
    });
    /* Named eases other than linear/hold stay refused on speed keys. */
    expect(() =>
      parseProject(clipDoc({ keyframes: { speed: [{ at: 0, value: 1 }, { at: 2, value: 2, ease: 'ease-in' }] } })),
    ).toThrow(/speed ramp supports only linear and hold easing/);
  });

  it('refuses keyframes on text clips and position/opacity keys on blend layers', () => {
    expect(() =>
      parseProject(clipDoc({ assetId: null, text: { value: 'Hi', align: 'center', fontSize: 48, color: '#FFFFFF' }, keyframes: { scale: [{ at: 0, value: 1 }] } })),
    ).toThrow();
    for (const property of ['x', 'y', 'opacity']) {
      expect(() =>
        parseProject(clipDoc({ blend: 'screen', keyframes: { [property]: [{ at: 0, value: 0.5 }] } })),
      ).toThrow();
    }
    const allowed = parseProject(
      clipDoc({
        blend: 'screen',
        keyframes: {
          scale: [{ at: 0, value: 1 }, { at: 2, value: 1.4 }],
          rotation: [{ at: 0, value: 10 }],
          speed: [{ at: 0, value: 2 }],
        },
      }),
    );
    expect(allowed.tracks[0]!.clips[0]!.keyframes.scale).toHaveLength(2);
    expect(allowed.tracks[0]!.clips[0]!.keyframes.rotation).toHaveLength(1);
  });

  it('accepts back easing on clip keyframes and overshoots before settling', () => {
    const project = parseProject(
      clipDoc({ keyframes: { scale: [{ at: 0, value: 1 }, { at: 1, value: 2, ease: 'back' }] } }),
    );
    const keys = project.tracks[0]!.clips[0]!.keyframes.scale!;
    expect(keys[1]!.ease).toBe('back');
    /* The back curve reaches 1.1x the travel at 70% and settles at 1 at the key. */
    expect(evaluateKeyframes(keys, 1, 0.7)).toBeCloseTo(1 + 1.1, 6);
    expect(evaluateKeyframes(keys, 1, 1)).toBeCloseTo(2, 6);
    expect(evaluateKeyframes(keys, 1, 0.35)).toBeCloseTo(1.55, 6);
    expect(easeProgress('back', 0.35)).toBeCloseTo(0.55, 6);
    /* The curve matches the text back easing: 0.385 area by the 0.7 overshoot peak, 0.7 in all. */
    expect(easeIntegral('back', 0.7)).toBeCloseTo(0.385, 6);
    expect(easeIntegral('back', 1)).toBeCloseTo(0.7, 6);
  });
});
