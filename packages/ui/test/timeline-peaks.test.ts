import { describe, expect, it } from 'vitest';
import { waveBars } from '../src/timeline/usePeaks.js';

describe('waveBars', () => {
  it('draws one mirrored stroke per column', () => {
    const { path, columns } = waveBars([0, 0.5, 1], 240);
    expect(columns).toBe(3);
    expect(path).toBe('M0.50,49.20V50.80 M1.50,28.00V72.00 M2.50,6.00V94.00');
  });

  it('thins the columns out as the clip narrows', () => {
    const peaks = Array.from({ length: 480 }, () => 1);
    expect(waveBars(peaks, 600).columns).toBe(250);
    expect(waveBars(peaks, 120).columns).toBe(50);
  });

  it('normalises quiet audio so its shape still reads', () => {
    expect(waveBars([0, 9, 0], 240).path).toContain('M1.50,6.00V94.00');
  });

  it('has nothing to draw for an empty file', () => {
    expect(waveBars([], 240)).toEqual({ path: '', columns: 0 });
  });
});
