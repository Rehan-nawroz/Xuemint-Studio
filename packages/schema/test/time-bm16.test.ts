import { describe, expect, it } from 'vitest';
import {
  formatTimecode,
  frameClock,
  frameClockSeconds,
  frameRateValue,
  framesToTimecode,
  isDropFrameRate,
  nominalFrameRate,
  parseTimecode,
  rationalFrameRate,
  timecodeToFrames,
} from '../src/index.js';

describe('BM16 rational time and drop-frame timecode', () => {
  it('maps NTSC rates to exact n/1001 fractions and other rates to reduced fractions', () => {
    expect(rationalFrameRate(29.97)).toEqual({ num: 30000, den: 1001 });
    expect(rationalFrameRate(23.976)).toEqual({ num: 24000, den: 1001 });
    expect(rationalFrameRate(59.94)).toEqual({ num: 60000, den: 1001 });
    expect(rationalFrameRate(30)).toEqual({ num: 30, den: 1 });
    expect(rationalFrameRate(25)).toEqual({ num: 25, den: 1 });
    expect(rationalFrameRate(12.5)).toEqual({ num: 25, den: 2 });
    expect(frameRateValue({ num: 30000, den: 1001 })).toBeCloseTo(29.97002997, 8);
    expect(nominalFrameRate(29.97)).toBe(30);
    expect(nominalFrameRate(59.94)).toBe(60);
    expect(nominalFrameRate(23.976)).toBe(24);
    expect(isDropFrameRate(29.97)).toBe(true);
    expect(isDropFrameRate(59.94)).toBe(true);
    expect(isDropFrameRate(23.976)).toBe(false);
    expect(isDropFrameRate(30)).toBe(false);
  });

  it('formats and parses drop-frame timecode at 29.97 and 59.94', () => {
    expect(framesToTimecode(1800, 29.97, { dropFrame: true })).toBe('00;01;00;02');
    expect(framesToTimecode(17982, 29.97, { dropFrame: true })).toBe('00;10;00;00');
    expect(timecodeToFrames('00;01;00;02', 29.97)).toBe(1800);
    expect(timecodeToFrames('00;10;00;00', 29.97)).toBe(17982);
    expect(framesToTimecode(3600, 59.94, { dropFrame: true })).toBe('00;01;00;04');
    expect(timecodeToFrames('00;01;00;04', 59.94)).toBe(3600);
    for (const frames of [0, 1, 29, 30, 1797, 1798, 1800, 17981, 17982, 18000, 107892]) {
      expect(timecodeToFrames(framesToTimecode(frames, 29.97, { dropFrame: true }), 29.97)).toBe(frames);
    }
  });

  it('formats non-drop timecode and defaults drop-frame on for NTSC rates', () => {
    expect(formatTimecode(2, 30)).toBe('00:00:02:00');
    expect(formatTimecode(1.5, 25)).toBe('00:00:01:12');
    expect(formatTimecode(60, 29.97)).toBe(framesToTimecode(frameClock(60, 29.97), 29.97, { dropFrame: true }));
    expect(framesToTimecode(1800, 29.97, { dropFrame: false })).toBe('00:01:00:00');
    expect(formatTimecode(60, 29.97, { dropFrame: false })).toBe('00:00:59:28');
    expect(formatTimecode(60, 30)).toBe('00:01:00:00');
    expect(parseTimecode('00:00:02:00', 30)).toBeCloseTo(2, 9);
    expect(parseTimecode('00:01:00:00', 29.97)).toBeCloseTo(1800 / 29.97, 9);
  });

  it('rejects malformed and out-of-range timecodes', () => {
    expect(() => timecodeToFrames('nope', 30)).toThrow(/not a timecode/);
    expect(() => timecodeToFrames('00:00:00:30', 30)).toThrow(/out of range/);
    expect(() => timecodeToFrames('00:61:00:00', 30)).toThrow(/out of range/);
  });

  it('gives an integer frame clock that does not slip on exact boundaries', () => {
    expect(frameClock(1, 30)).toBe(30);
    expect(frameClock(0.1, 30)).toBe(3);
    expect(frameClock(1 / 30, 30)).toBe(1);
    expect(frameClock(2 / 30, 30)).toBe(2);
    expect(frameClock(1 - 1e-9, 30)).toBe(30);
    expect(frameClockSeconds(1.01, 30)).toBeCloseTo(30 / 30, 9);
    expect(frameClock(-1, 30)).toBe(0);
  });
});
