import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRUE_PEAK,
  MASTER_GAIN_RANGE,
  LOUDNESS_RANGE,
  TRUE_PEAK_RANGE,
  masteringActive,
  masteringProblem,
  resolveMastering,
} from '../src/index.js';

describe('mastering ranges and defaults', () => {
  it('accepts any loudness target up to 0 LUFS, including above the old -5 limit', () => {
    expect(masteringProblem({ loudness: -14 })).toBeNull();
    expect(masteringProblem({ loudness: -5 })).toBeNull();
    expect(masteringProblem({ loudness: -3.7 })).toBeNull();
    expect(masteringProblem({ loudness: 0 })).toBeNull();
    expect(masteringProblem({ loudness: LOUDNESS_RANGE.min })).toBeNull();
    expect(masteringProblem({ loudness: -71 })).toBe('Loudness must be between -70 and 0 LUFS.');
    expect(masteringProblem({ loudness: 0.5 })).toBe('Loudness must be between -70 and 0 LUFS.');
    expect(masteringProblem({ loudness: Number.NaN })).toBe('Loudness must be between -70 and 0 LUFS.');
  });

  it('bounds the true-peak ceiling and the master gain', () => {
    expect(masteringProblem({ truePeak: TRUE_PEAK_RANGE.min })).toBeNull();
    expect(masteringProblem({ truePeak: 0 })).toBeNull();
    expect(masteringProblem({ truePeak: -10 })).toBe('True peak must be between -9 and 0 dBTP.');
    expect(masteringProblem({ truePeak: 0.1 })).toBe('True peak must be between -9 and 0 dBTP.');
    expect(masteringProblem({ masterGain: MASTER_GAIN_RANGE.min })).toBeNull();
    expect(masteringProblem({ masterGain: 12 })).toBeNull();
    expect(masteringProblem({ masterGain: MASTER_GAIN_RANGE.max })).toBeNull();
    expect(masteringProblem({ masterGain: 25 })).toBe('Master gain must be between -40 and 24 dB.');
    expect(masteringProblem({ masterGain: -41 })).toBe('Master gain must be between -40 and 24 dB.');
  });

  it('does nothing when the request is empty', () => {
    const resolved = resolveMastering({});
    expect(resolved).toEqual({ loudness: null, truePeak: null, masterGain: 0 });
    expect(masteringActive(resolved)).toBe(false);
  });

  it('gives a loudness target or gain trim a protective -1.5 dBTP ceiling unless told otherwise', () => {
    expect(resolveMastering({ loudness: -3.7 })).toEqual({ loudness: -3.7, truePeak: DEFAULT_TRUE_PEAK, masterGain: 0 });
    expect(resolveMastering({ loudness: -3.7, truePeak: 0 })).toEqual({ loudness: -3.7, truePeak: 0, masterGain: 0 });
    expect(resolveMastering({ masterGain: 6 })).toEqual({ loudness: null, truePeak: DEFAULT_TRUE_PEAK, masterGain: 6 });
    expect(resolveMastering({ masterGain: 6, truePeak: -0.5 })).toEqual({ loudness: null, truePeak: -0.5, masterGain: 6 });
    expect(resolveMastering({ truePeak: -2 })).toEqual({ loudness: null, truePeak: -2, masterGain: 0 });
    expect(masteringActive(resolveMastering({ loudness: -14 }))).toBe(true);
    expect(masteringActive(resolveMastering({ masterGain: 3 }))).toBe(true);
    expect(masteringActive(resolveMastering({ truePeak: -1 }))).toBe(true);
  });
});
