import { describe, expect, it } from 'vitest';
import { rotationFrom, scaleFrom, turnOrigin, wrapDegrees } from '../src/preview/caption-transform.js';

describe('caption transforms', () => {
  it('turns a centred box on its centre and an edge-aligned box on that edge', () => {
    expect(turnOrigin({ x: 100, y: 50 }, { width: 40, height: 20 }, 0.5, 0.5, 0)).toEqual({ x: 100, y: 50 });
    expect(turnOrigin({ x: 100, y: 50 }, { width: 40, height: 20 }, 0, 0.5, 0)).toEqual({ x: 80, y: 50 });
    /* A top-anchored line turns on y=40 (its top edge); a bottom line on y=60. */
    expect(turnOrigin({ x: 100, y: 50 }, { width: 40, height: 20 }, 0.5, 0, 0)).toEqual({ x: 100, y: 40 });
    expect(turnOrigin({ x: 100, y: 50 }, { width: 40, height: 20 }, 0.5, 1, 0)).toEqual({ x: 100, y: 60 });
  });

  it('scales uniformly from the pointer distance and stays inside the schema limits', () => {
    expect(scaleFrom(1, 100, 200)).toBe(2);
    expect(scaleFrom(1, 100, 50)).toBe(0.5);
    expect(scaleFrom(1, 100, 0)).toBe(0.05);
    expect(scaleFrom(1, 100, 100000)).toBe(10);
    expect(scaleFrom(2, 0, 50)).toBe(2);
  });

  it('adds the turned angle, snaps with Shift and wraps into one turn', () => {
    expect(rotationFrom(0, 0, Math.PI / 2, false)).toBe(90);
    expect(rotationFrom(30, 0, Math.PI, false)).toBe(-150);
    expect(rotationFrom(0, 0, Math.PI, true)).toBe(180);
    expect(rotationFrom(0, 0, 0.2, true)).toBe(15);
    expect(wrapDegrees(540)).toBe(180);
    expect(wrapDegrees(-180)).toBe(180);
  });
});