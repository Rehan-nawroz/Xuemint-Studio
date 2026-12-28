import { describe, expect, it } from 'vitest';
import {
  KeyframeSchema,
  LINEAR_SIDE_INFLUENCE,
  bezierVelocity,
  evaluateKeyframes,
  evaluateMotionPath,
  evaluateSpatialPath,
  motionPathKeys,
  retimeRovingKeys,
  retimeRovingPath,
  setSideVelocity,
  sideEase,
  spatialSegmentLength,
  spatialTangents,
  velocityBezier,
  type Keyframe,
  type SpatialKey,
} from '../src/index.js';

const key = (at: number, value: number, extra: Partial<Keyframe> = {}): Keyframe => ({ at, value, ease: 'linear', ...extra });

describe('BM16 roving keys', () => {
  it('re-times roving keys by value distance between fixed neighbours', () => {
    const keys = [key(0, 0), key(1, 1, { roving: true }), key(2, 3)];
    const retimed = retimeRovingKeys(keys);
    expect(retimed[0]!.at).toBe(0);
    expect(retimed[2]!.at).toBe(2);
    expect(retimed[1]!.at).toBeCloseTo(2 / 3, 9);
    expect(retimed[1]!.roving).toBe(true);
    expect(keys[1]!.at).toBe(1);
    expect(evaluateKeyframes(keys, 0, 2 / 3)).toBeCloseTo(1, 6);
  });

  it('never roves the first or last key and returns the same array when nothing roves', () => {
    const plain = [key(0, 0), key(1, 1), key(2, 2)];
    expect(retimeRovingKeys(plain)).toBe(plain);
    const ends = [key(0, 0, { roving: true }), key(1, 1, { roving: true }), key(2, 2, { roving: true })];
    const retimed = retimeRovingKeys(ends);
    expect(retimed[0]!.roving).toBe(false);
    expect(retimed[2]!.roving).toBe(false);
    expect(retimed[1]!.at).toBeCloseTo(1, 9);
  });

  it('keeps roving keys strictly between their neighbours when values repeat', () => {
    const keys = [key(0, 0), key(0.5, 0, { roving: true }), key(1, 0)];
    const retimed = retimeRovingKeys(keys);
    expect(retimed[1]!.at).toBeGreaterThan(0);
    expect(retimed[1]!.at).toBeLessThan(1);
  });

  it('re-times a spatial path by arc length', () => {
    const path: SpatialKey[] = [
      { at: 0, x: 0, y: 0, spatialOut: { x: 0.5, y: 0.5 } },
      { at: 1, x: 0.5, y: 0.5, roving: true, spatialIn: { x: -0.25, y: 0 }, spatialOut: { x: 0.25, y: 0 } },
      { at: 2, x: 1, y: 0, spatialIn: { x: -0.5, y: 0.5 } },
    ];
    const retimed = retimeRovingPath(path);
    expect(retimed[1]!.at).toBeGreaterThan(0);
    expect(retimed[1]!.at).toBeLessThan(2);
    expect(retimed[1]!.at).not.toBe(1);
  });
});

describe('BM16 spatial Bezier motion paths', () => {
  const curved: SpatialKey[] = [
    { at: 0, x: 0, y: 0, spatialOut: { x: 0.5, y: 0.5 } },
    { at: 1, x: 1, y: 0, spatialIn: { x: -0.5, y: 0.5 } },
  ];

  it('evaluates a curved segment along its arc length', () => {
    expect(evaluateSpatialPath(curved, 0)).toEqual({ x: 0, y: 0 });
    expect(evaluateSpatialPath(curved, 1)).toEqual({ x: 1, y: 0 });
    const mid = evaluateSpatialPath(curved, 0.5);
    expect(mid.x).toBeCloseTo(0.5, 3);
    expect(mid.y).toBeCloseTo(0.375, 3);
    expect(spatialSegmentLength(curved, 0)).toBeGreaterThan(1);
    expect(evaluateSpatialPath(curved, -1)).toEqual({ x: 0, y: 0 });
    expect(evaluateSpatialPath(curved, 5)).toEqual({ x: 1, y: 0 });
  });

  it('computes Catmull-Rom auto tangents from the neighbouring keys', () => {
    const auto: SpatialKey[] = [
      { at: 0, x: 0, y: 0, spatialAuto: true },
      { at: 1, x: 1, y: 1, spatialAuto: true },
      { at: 2, x: 2, y: 0, spatialAuto: true },
    ];
    const middle = spatialTangents(auto, 1);
    expect(middle.out.x).toBeCloseTo(1 / 3, 9);
    expect(middle.out.y).toBeCloseTo(0, 9);
    expect(middle.in.x).toBeCloseTo(-1 / 3, 9);
    const first = spatialTangents(auto, 0);
    expect(first.out.x).toBeCloseTo(1 / 6, 9);
    expect(first.out.y).toBeCloseTo(1 / 6, 9);
  });

  it('builds a motion path from x and y tracks only when spatial handles are present', () => {
    const xKeys = [key(0, 0, { spatialOut: { x: 0.5, y: 0.5 } }), key(1, 1, { spatialIn: { x: -0.5, y: 0.5 } })];
    const yKeys = [key(0, 0), key(1, 0)];
    const path = motionPathKeys(xKeys, yKeys);
    expect(path).not.toBeNull();
    expect(evaluateMotionPath(xKeys, yKeys, 0.5).y).toBeCloseTo(0.375, 3);

    const plainX = [key(0, 0), key(1, 1)];
    expect(motionPathKeys(plainX, yKeys)).toBeNull();
    expect(evaluateMotionPath(plainX, yKeys, 0.5)).toEqual({ x: 0.5, y: 0 });
    expect(motionPathKeys([key(0, 0), key(2, 1)], yKeys)).toBeNull();
  });
});

describe('BM16 keyframe velocity and influence', () => {
  it('round-trips velocity/influence through cubic-bezier handles', () => {
    const bezier = velocityBezier(0, 1 / 3, 0, 1 / 3, 1, 1);
    expect(bezier[0]).toBeCloseTo(1 / 3, 9);
    expect(bezier[1]).toBeCloseTo(0, 9);
    expect(bezier[2]).toBeCloseTo(2 / 3, 9);
    expect(bezier[3]).toBeCloseTo(1, 9);
    const velocity = bezierVelocity(bezier, 1, 1);
    expect(velocity.outSpeed).toBeCloseTo(0, 9);
    expect(velocity.outInfluence).toBeCloseTo(1 / 3, 9);
    expect(velocity.inSpeed).toBeCloseTo(0, 9);
    expect(velocity.inInfluence).toBeCloseTo(1 / 3, 9);

    const fast = velocityBezier(4, 0.25, -2, 0.5, 2, 1);
    const back = bezierVelocity(fast, 2, 1);
    expect(back.outSpeed).toBeCloseTo(4, 9);
    expect(back.outInfluence).toBeCloseTo(0.25, 9);
    expect(back.inSpeed).toBeCloseTo(-2, 9);
    expect(back.inInfluence).toBeCloseTo(0.5, 9);
  });

  it('reports linear sides with influence 1/6 and preset eases through their equivalent curve', () => {
    const keys = [key(0, 0), key(2, 4)];
    expect(sideEase(keys, 0, true)).toEqual({ speed: 2, influence: LINEAR_SIDE_INFLUENCE });
    expect(sideEase(keys, 1, false)).toEqual({ speed: 2, influence: LINEAR_SIDE_INFLUENCE });
    expect(sideEase(keys, 0, false)).toBeNull();
    expect(sideEase(keys, 1, true)).toBeNull();

    const eased = [key(0, 0), key(1, 1, { ease: 'ease-in-out' })];
    const out = sideEase(eased, 0, true);
    expect(out?.speed).toBeCloseTo(0, 9);
    expect(out?.influence).toBeCloseTo(0.42, 9);
    const hold = [key(0, 0), key(1, 1, { ease: 'hold' })];
    expect(sideEase(hold, 0, true)).toBeNull();
  });

  it('sets one side of a key velocity and keeps the other side', () => {
    const keys = [key(0, 0), key(2, 4)];
    const updated = setSideVelocity(keys, 0, true, 0, 1 / 3);
    expect(updated[1]!.bezier).toBeDefined();
    expect(updated[1]!.bezier![0]).toBeCloseTo(1 / 3, 9);
    expect(updated[1]!.bezier![1]).toBeCloseTo(0, 9);
    expect(sideEase(updated, 0, true)?.speed).toBeCloseTo(0, 9);
    expect(sideEase(updated, 0, true)?.influence).toBeCloseTo(1 / 3, 9);
    expect(sideEase(updated, 1, false)?.speed).toBeCloseTo(2, 9);
    expect(sideEase(updated, 1, false)?.influence).toBeCloseTo(LINEAR_SIDE_INFLUENCE, 9);
    expect(keys[1]!.bezier).toBeUndefined();
  });

  it('accepts the new keyframe fields and rejects unknown ones', () => {
    const parsed = KeyframeSchema.parse({
      at: 1,
      value: 0.5,
      roving: true,
      spatialIn: { x: 0.1, y: -0.1 },
      spatialOut: { x: 0.2, y: 0.2 },
      spatialAuto: false,
      speedIn: 1.5,
      speedOut: 2,
      influenceIn: 0.25,
      influenceOut: 0.5,
    });
    expect(parsed.roving).toBe(true);
    expect(parsed.spatialOut).toEqual({ x: 0.2, y: 0.2 });
    expect(() => KeyframeSchema.parse({ at: 1, value: 0.5, bogus: true })).toThrow();
  });
});
