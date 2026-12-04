import { describe, expect, it } from 'vitest';
import { createClock } from '../src/preview/clock.js';

describe('createClock', () => {
  it('advances one frame after two 16 ms ticks at 30 fps', () => {
    let now = 0;
    let pending: (() => void) | null = null;
    const frames: number[] = [];
    const clock = createClock({
      duration: 2,
      fps: 30,
      onFrame: (_at, frame) => frames.push(frame),
      now: () => now,
      schedule: (callback) => {
        pending = callback;
        return () => { pending = null; };
      },
    });
    clock.start();
    now = 17;
    pending!();
    now = 34;
    pending!();
    expect(frames).toEqual([0, 1]);
  });

  it('clamps a seek to the film', () => {
    const clock = createClock({ duration: 2, fps: 30, onFrame: () => {}, now: () => 0, schedule: () => () => {} });
    clock.seek(9);
    expect(clock.at).toBe(2);
    clock.seek(-4);
    expect(clock.at).toBe(0);
  });

  it('reports the end once when the film runs out', () => {
    let now = 0;
    let pending: (() => void) | null = null;
    const ends: number[] = [];
    const clock = createClock({
      duration: 0.05,
      fps: 30,
      onFrame: () => {},
      onEnd: () => ends.push(now),
      now: () => now,
      schedule: (callback) => {
        pending = callback;
        return () => {
          pending = null;
        };
      },
    });
    clock.start();
    now = 100;
    pending!();
    expect(ends).toEqual([100]);
    /* The clock is done, so nothing ticks afterwards and the end is reported exactly once. */
    expect(pending).toBeNull();
  });
});
