import { expect, it } from 'vitest';
import { frameIndex, rangeDuration, snapRange, snapToFrame } from '../src/time.js';

it('snaps a time to the nearest frame', () => {
  expect(snapToFrame(1.017, 30)).toBeCloseTo(1.033333, 5);
  expect(snapToFrame(0.004, 30)).toBe(0);
  expect(snapToFrame(-3, 30)).toBe(0);
});

it('snaps both edges of a range and keeps them ordered', () => {
  expect(snapRange({ start: 0.51, end: 2.49 }, 10)).toEqual({ start: 0.5, end: 2.5 });
  expect(snapRange({ start: 3, end: 2 }, 10)).toEqual({ start: 3, end: 3 });
  expect(rangeDuration({ start: 1, end: 4 })).toBe(3);
  expect(frameIndex(0.05, 10)).toBe(1);
});
