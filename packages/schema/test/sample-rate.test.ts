import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SAMPLE_RATE,
  SAMPLE_RATES,
  isSampleRate,
  resolveSampleRate,
  sampleRateProblem,
} from '../src/sample-rate.js';

describe('sample rate', () => {
  it('accepts 44.1 kHz, 48 kHz and 96 kHz and defaults to 48 kHz', () => {
    expect(SAMPLE_RATES).toEqual([44100, 48000, 96000]);
    expect(DEFAULT_SAMPLE_RATE).toBe(48000);
    expect(resolveSampleRate(undefined)).toBe(48000);
    expect(resolveSampleRate(44100)).toBe(44100);
    expect(resolveSampleRate(96000)).toBe(96000);
  });

  it('is neutral when no rate is asked for', () => {
    expect(sampleRateProblem(undefined)).toBeNull();
    for (const rate of SAMPLE_RATES) expect(sampleRateProblem(rate)).toBeNull();
  });

  it('names the allowed rates when the value is not one of them', () => {
    expect(isSampleRate(22050)).toBe(false);
    expect(isSampleRate('48000')).toBe(false);
    expect(sampleRateProblem(22050)).toBe('Sample rate must be 44100, 48000 or 96000 Hz.');
    expect(sampleRateProblem(Number.NaN)).toBe('Sample rate must be 44100, 48000 or 96000 Hz.');
  });
});
