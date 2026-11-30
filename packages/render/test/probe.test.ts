import { describe, expect, it } from 'vitest';
import { parseFrameRate } from '../src/ffmpeg.js';

describe('parseFrameRate', () => {
  it('turns ffprobe fractions into stable decimals', () => {
    expect(parseFrameRate('60/1')).toBe(60);
    expect(parseFrameRate('30000/1001')).toBe(29.97);
    expect(parseFrameRate('24000/1001')).toBe(23.976);
  });

  it('rejects unknown or empty rates', () => {
    expect(parseFrameRate('0/0')).toBeNull();
    expect(parseFrameRate('N/A')).toBeNull();
    expect(parseFrameRate(undefined)).toBeNull();
  });
});
