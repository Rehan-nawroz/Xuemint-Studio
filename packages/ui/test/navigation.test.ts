import { describe, expect, it } from 'vitest';
import { editPoints, stepEdit, stepFrame, stepSecond } from '../src/app/navigation.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

const project = makeProject({
  tracks: [makeTrack({ clips: [makeClip({ id: 'a', start: 0, duration: 2 }), makeClip({ id: 'b', start: 5, duration: 2 })] })],
});

describe('timeline navigation', () => {
  it('lists every unique clip boundary and the project ends', () => {
    expect(editPoints(project)).toEqual([0, 2, 5, 7]);
  });

  it('steps to the next and previous edit without sticking', () => {
    expect(stepEdit(project, 0, 1)).toBe(2);
    expect(stepEdit(project, 2, 1)).toBe(5);
    expect(stepEdit(project, 5, -1)).toBe(2);
    expect(stepEdit(project, 7, -1)).toBe(5);
  });

  it('steps one frame and one second inside the film', () => {
    expect(stepFrame(1, 1, 30, 7)).toBeCloseTo(1 + 1 / 30);
    expect(stepSecond(6.5, 1, 7)).toBe(7);
    expect(stepSecond(0.5, -1, 7)).toBe(0);
  });
});
