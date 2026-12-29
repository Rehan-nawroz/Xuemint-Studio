import { describe, expect, it } from 'vitest';
import {
  evaluateKeyframeSpeed,
  evaluateKeyframeVelocity,
  evaluateKeyframes,
  evaluateOrientation,
  flipKeyEaseSpeeds,
  keyframeIndexAt,
  mirrorBezier,
  mirrorEase,
  mirrorKeySides,
  orientationArcDeg,
  orientationSlerp,
  reverseKeyframesTime,
  secondsToTicks,
  setKeyframe,
  swapKeySides,
  TICKS_PER_SECOND,
  ticksToSeconds,
  velocityBezier,
  velocityEaseProgress,
  velocitySegmentProgress,
  type Keyframe,
  type OrientationKey,
} from '../src/index.js';

describe('rank 11 tick conversion helpers', () => {
  it('converts seconds to EffectCraft/AEP ticks and back', () => {
    expect(TICKS_PER_SECOND).toBe(254_016_000_000);
    expect(secondsToTicks(1)).toBe(254_016_000_000);
    expect(secondsToTicks(0.5)).toBe(127_008_000_000);
    expect(ticksToSeconds(254_016_000_000)).toBe(1);
    expect(ticksToSeconds(secondsToTicks(2.345))).toBeCloseTo(2.345, 9);
    expect(secondsToTicks(1 / 30)).toBe(Math.round(TICKS_PER_SECOND / 30));
    expect(() => secondsToTicks(Number.NaN)).toThrow(/finite/);
    expect(() => ticksToSeconds(Number.POSITIVE_INFINITY)).toThrow(/finite/);
  });
});

describe('rank 11 keyframe velocity, mirroring and reversal', () => {
  it('matches velocity/influence probes including overlapping influences', () => {
    const probes: Array<{ outN: number; outInf: number; inN: number; inInf: number; from: number; to: number; samples: Array<[number, number]> }> = [
      {
        outN: 0,
        outInf: 0.8,
        inN: 0,
        inInf: 0.8,
        from: 0,
        to: 100,
        samples: [
          [0.1, 0.59243939036327],
          [0.25, 4.76438030608764],
          [0.4, 18.4284394271562],
          [0.75, 95.2356196939123],
        ],
      },
      {
        outN: 0.2,
        outInf: 0.8,
        inN: 0.8,
        inInf: 0.6,
        from: 0,
        to: 100,
        samples: [
          [0.1, 2.25754942621577],
          [0.25, 6.99841889412931],
          [0.4, 14.9334636959052],
          [0.75, 73.8196785378389],
        ],
      },
      {
        outN: 0.2,
        outInf: 0.6,
        inN: 0.8,
        inInf: 0.8,
        from: 100,
        to: 0,
        samples: [
          [0.1, 97.6395466334594],
          [0.25, 91.597048571292],
          [0.4, 74.5367957474338],
          [0.75, 22.3789127753126],
        ],
      },
    ];
    for (const probe of probes) {
      for (const [time, expected] of probe.samples) {
        const progress = velocityEaseProgress(probe.outN, probe.outInf, probe.inN, probe.inInf, time);
        const value = probe.from + progress * (probe.to - probe.from);
        expect(value).toBeCloseTo(expected, 7);
        const segment = velocitySegmentProgress(
          probe.outN * (probe.to - probe.from),
          probe.outInf,
          probe.inN * (probe.to - probe.from),
          probe.inInf,
          probe.to - probe.from,
          1,
          time,
        );
        expect(probe.from + segment * (probe.to - probe.from)).toBeCloseTo(expected, 7);
      }
    }
    const bezier = velocityBezier(20, 0.8, 80, 0.6, 100, 1);
    expect(velocitySegmentProgress(20, 0.8, 80, 0.6, 100, 1, 0.25)).toBeCloseTo(
      velocityEaseProgress(0.2, 0.8, 0.8, 0.6, 0.25),
      10,
    );
    expect(bezier).toHaveLength(4);
  });

  it('mirrors and swaps key sides and flips ease speed signs', () => {
    expect(mirrorEase('ease-in')).toBe('ease-out');
    expect(mirrorEase('ease-out')).toBe('ease-in');
    expect(mirrorEase('ease-in-out')).toBe('ease-in-out');
    expect(mirrorEase('hold')).toBe('hold');
    const mirroredOnce = mirrorBezier([0.42, 0, 1, 1]);
    [0, 0, 0.58, 1].forEach((expected, index) => expect(mirroredOnce[index]).toBeCloseTo(expected, 12));
    const mirroredTwice = mirrorBezier(mirrorBezier([0.2, 0.4, 0.8, 0.6]));
    [0.2, 0.4, 0.8, 0.6].forEach((expected, index) => expect(mirroredTwice[index]).toBeCloseTo(expected, 12));

    const key: Keyframe = {
      at: 1,
      value: 5,
      ease: 'ease-in',
      bezier: [0.42, 0, 1, 1],
      speedIn: 2,
      speedOut: -4,
      influenceIn: 0.2,
      influenceOut: 0.4,
      spatialIn: { x: 0.1, y: 0.2 },
      spatialOut: { x: 0.3, y: 0.4 },
    };
    const swapped = swapKeySides(key);
    expect(swapped).toMatchObject({
      speedIn: -4,
      speedOut: 2,
      influenceIn: 0.4,
      influenceOut: 0.2,
      spatialIn: { x: 0.3, y: 0.4 },
      spatialOut: { x: 0.1, y: 0.2 },
    });
    expect(swapped.ease).toBe('ease-in');
    const mirrored = mirrorKeySides(key);
    expect(mirrored).toMatchObject({
      ease: 'ease-out',
      speedIn: 4,
      speedOut: -2,
      influenceIn: 0.4,
      influenceOut: 0.2,
    });
    [0, 0, 0.58, 1].forEach((expected, index) => expect(mirrored.bezier![index]).toBeCloseTo(expected, 12));
    const arc = mirrorKeySides(key, true);
    expect(arc.speedIn).toBe(-4);
    expect(arc.speedOut).toBe(2);
    const zero = mirrorKeySides({ at: 0, value: 1, ease: 'linear', speedIn: 0, speedOut: 0 });
    expect(Object.is(zero.speedIn, 0)).toBe(true);
    expect(Object.is(zero.speedOut, 0)).toBe(true);

    const flipped = flipKeyEaseSpeeds([key, { at: 2, value: 6, ease: 'linear', speedIn: 1 }]);
    expect(flipped[0]).toMatchObject({ speedIn: -2, speedOut: 4 });
    expect(flipped[1]).toMatchObject({ speedIn: -1 });
    expect(flipKeyEaseSpeeds([key], true)[0]).toMatchObject({ speedIn: 2, speedOut: -4 });
  });

  it('time-reverses keys, mirrors the eased curve shape and round-trips twice', () => {
    const bezier = velocityBezier(160, 1 / 3, 0, 1 / 3, 100, 1);
    const keys: Keyframe[] = [
      { at: 0, value: 0, ease: 'linear', speedOut: 160, influenceOut: 1 / 3 },
      { at: 1, value: 100, ease: 'linear', bezier, speedIn: 0, influenceIn: 1 / 3 },
      { at: 3, value: 10, ease: 'ease-in-out', speedIn: 0, speedOut: 0 },
    ];
    const reversed = reverseKeyframesTime(keys);
    expect(reversed.map((key) => key.at)).toEqual([0, 2, 3]);
    expect(reversed.map((key) => key.value)).toEqual([10, 100, 0]);
    expect(reversed[2]!.bezier).toEqual(mirrorBezier(bezier));
    expect(reversed[2]!.speedIn).toBe(-160);
    expect(reversed[0]!.speedOut).toBe(0);
    for (let i = 1; i < 40; i += 1) {
      const t = (3 / 40) * i;
      expect(evaluateKeyframes(reversed, 0, 3 - t)).toBeCloseTo(evaluateKeyframes(keys, 0, t), 3);
    }
    const twice = reverseKeyframesTime(reversed);
    expect(twice.map((key) => key.at)).toEqual(keys.map((key) => key.at));
    expect(twice.map((key) => key.value)).toEqual(keys.map((key) => key.value));
    expect(twice.map((key) => key.ease)).toEqual(keys.map((key) => key.ease));
    expect(twice[1]!.bezier![0]).toBeCloseTo(keys[1]!.bezier![0], 12);
    expect(twice[1]!.bezier![1]).toBeCloseTo(keys[1]!.bezier![1], 12);
    expect(twice[1]!.bezier![2]).toBeCloseTo(keys[1]!.bezier![2], 12);
    expect(twice[1]!.bezier![3]).toBeCloseTo(keys[1]!.bezier![3], 12);
    expect(twice[0]!.speedOut).toBe(keys[0]!.speedOut);
    expect(twice[2]!.speedIn).toBe(keys[2]!.speedIn);

    const held: Keyframe[] = [
      { at: 1, value: 0, ease: 'linear' },
      { at: 2, value: 5, ease: 'hold' },
      { at: 4, value: 10, ease: 'linear' },
    ];
    const heldReversed = reverseKeyframesTime(held);
    expect(heldReversed.map((key) => key.at)).toEqual([1, 3, 4]);
    expect(heldReversed[0]!.value).toBe(10);
    expect(heldReversed[2]!.ease).toBe('hold');
    const heldTwice = reverseKeyframesTime(heldReversed);
    expect(heldTwice.map((key) => key.at)).toEqual(held.map((key) => key.at));
    expect(heldTwice.map((key) => key.value)).toEqual(held.map((key) => key.value));
    expect(heldTwice[1]!.ease).toBe('hold');
  });

  it('evaluates numeric velocity/speed and inserts or replaces keys', () => {
    const keys: Keyframe[] = [
      { at: 0, value: 0, ease: 'linear' },
      { at: 2, value: 10, ease: 'linear' },
    ];
    expect(evaluateKeyframeVelocity(keys, 1)).toBeCloseTo(5, 5);
    expect(evaluateKeyframeSpeed(keys, 1)).toBeCloseTo(5, 5);
    expect(evaluateKeyframeVelocity(undefined, 1)).toBe(0);
    expect(evaluateKeyframeSpeed(undefined, 1)).toBe(0);
    const eased: Keyframe[] = [
      { at: 0, value: 0, ease: 'linear' },
      { at: 1, value: 1, ease: 'ease-in-out' },
    ];
    expect(evaluateKeyframeVelocity(eased, 0)).toBeLessThan(0.01);
    expect(evaluateKeyframeSpeed(eased, 0.5)).toBeGreaterThan(1.5);

    expect(keyframeIndexAt(keys, 2)).toBe(1);
    expect(keyframeIndexAt(keys, 1)).toBeNull();
    const inserted = setKeyframe(keys, { at: 1, value: 5, ease: 'linear' });
    expect(inserted.index).toBe(1);
    expect(inserted.keys.map((key) => key.at)).toEqual([0, 1, 2]);
    const replaced = setKeyframe(eased, { at: 1, value: 9, ease: 'linear' });
    expect(replaced.index).toBe(1);
    expect(replaced.keys[1]).toMatchObject({ at: 1, value: 9, ease: 'ease-in-out' });
  });
});

describe('rank 11 keyed 3D Orientation slerp', () => {
  it('moves along the shortest arc and matches orientation probes', () => {
    expect(orientationArcDeg([0, 0, 0], [0, 0, 270])).toBeCloseTo(90, 6);
    expect(orientationArcDeg([0, 0, 0], [0, 0, 0])).toBeCloseTo(0, 6);
    expect(orientationSlerp([0, 0, 0], [0, 0, 270], 0.5).map((value) => Number(value.toFixed(3)))).toEqual([0, 0, 315]);
    expect(orientationSlerp([0, 0, 0], [0, 0, 720], 0.5).map((value) => Number(value.toFixed(3)))).toEqual([0, 0, 0]);
    expect(orientationSlerp([0, 0, 0], [60, 80, 40], 0.5).map((value) => Number(value.toFixed(3)))).toEqual([30.619, 35.762, 28.432]);

    const linear: OrientationKey[] = [
      { at: 0, value: [0, 0, 0], ease: 'linear' },
      { at: 2, value: [60, 80, 40], ease: 'linear' },
    ];
    const close = (actual: [number, number, number] | null, expected: [number, number, number]): void => {
      expect(actual).not.toBeNull();
      for (let i = 0; i < 3; i += 1) expect(actual![i]).toBeCloseTo(expected[i]!, 2);
    };
    close(evaluateOrientation(linear, 0.5), [16.9201, 16.0688, 16.0629]);
    close(evaluateOrientation(linear, 1), [30.6186, 35.7617, 28.4317]);
    close(evaluateOrientation(linear, 2), [60, 80, 40]);
    close(evaluateOrientation(linear, -1), [0, 0, 0]);

    const three: OrientationKey[] = [
      { at: 0, value: [0, 0, 0], ease: 'linear' },
      { at: 1, value: [0, 120, 0], ease: 'linear' },
      { at: 2, value: [0, 0, 0], ease: 'linear' },
    ];
    expect(evaluateOrientation(three, 1)).toEqual([0, 120, 0]);

    const eased: OrientationKey[] = [
      { at: 0, value: [0, 0, 0], ease: 'linear', speedOut: 0, influenceOut: 0.33 },
      { at: 2, value: [60, 80, 40], ease: 'ease-in-out', speedIn: 0, influenceIn: 0.33 },
    ];
    close(evaluateOrientation(eased, 0.5), [11.0974, 9.575, 10.5916]);
    close(evaluateOrientation(eased, 1), [30.6186, 35.7617, 28.4317]);
    close(evaluateOrientation(eased, 1.5), [47.6915, 65.759, 40.3338]);

    const held: OrientationKey[] = [
      { at: 0, value: [1, 2, 3], ease: 'linear' },
      { at: 1, value: [0, 0, 0], ease: 'hold' },
    ];
    expect(evaluateOrientation(held, 0.5)).toEqual([1, 2, 3]);
    expect(evaluateOrientation([], 0.5)).toBeNull();
    expect(evaluateOrientation([{ at: 2, value: [10, 20, 30], ease: 'linear' }], 1)).toEqual([10, 20, 30]);
  });
});
