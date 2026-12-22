import { describe, expect, it } from 'vitest';
import { CUT_TOLERANCE, touchingAfter, touchingBefore } from '../src/cuts.js';

type Slot = { id: string; start: number; duration: number };

function slot(id: string, start: number, duration: number): Slot {
  return { id, start, duration };
}

describe('cut helpers', () => {
  it('finds the clip that ends where the next one starts, within the cut tolerance', () => {
    const a = slot('a', 0, 2);
    const b = slot('b', 2, 1);
    expect(touchingBefore([a, b], b)).toBe(a);
    expect(touchingAfter([a, b], a)).toBe(b);
    /* 5.4 + 0.82 lands one ulp past 6.22; the millisecond tolerance still calls it a cut. */
    const left = slot('l', 5.4, 0.82);
    const right = slot('r', 6.22, 1);
    expect(touchingBefore([left, right], right)).toBe(left);
    expect(touchingBefore([left, right], right)?.id).toBe('l');
    expect(CUT_TOLERANCE).toBe(0.001);
  });

  it('does not match a clip across a gap or past the tolerance', () => {
    const a = slot('a', 0, 2);
    const b = slot('b', 2.01, 1);
    expect(touchingBefore([a, b], b)).toBeNull();
    expect(touchingAfter([a, b], a)).toBeNull();
  });

  it('picks the latest-starting predecessor when several clips end at the same cut', () => {
    const under = slot('under', 0, 4);
    const over = slot('over', 1, 3);
    const next = slot('next', 4, 1);
    expect(touchingBefore([under, over, next], next)).toBe(over);
    /* Tie on start: the later list entry wins, matching the draw order. */
    const first = slot('first', 1, 3);
    const second = slot('second', 1, 3);
    expect(touchingBefore([first, second, next], next)).toBe(second);
  });

  it('ignores the clip itself and never matches a clip with no id', () => {
    const a: { id?: string; start: number; duration: number } = { start: 0, duration: 2 };
    const b: { id?: string; start: number; duration: number } = { start: 2, duration: 1 };
    expect(touchingBefore([a, b], b)).toBe(a);
    expect(touchingAfter([a, b], a)).toBe(b);
    expect(touchingBefore([b], b)).toBeNull();
    expect(touchingAfter([a], a)).toBeNull();
  });
});
