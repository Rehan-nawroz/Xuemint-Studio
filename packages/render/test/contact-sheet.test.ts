import { expect, it } from 'vitest';
import { contactSheetTimes } from '../src/contact-sheet.js';

it('spreads times across the film without reaching past the last frame', () => {
  const times = contactSheetTimes(3, 4, 30);
  expect(times).toHaveLength(4);
  expect(times[0]).toBe(0);
  expect(times[3]).toBeCloseTo(2.966667, 5);
});

it('keeps a single frame inside the film', () => {
  expect(contactSheetTimes(2, 1, 30)).toEqual([0.983333]);
});

it('falls back to the start for an empty film and caps the count', () => {
  expect(contactSheetTimes(0, 6)).toEqual([0]);
  expect(contactSheetTimes(10, 100)).toHaveLength(48);
});