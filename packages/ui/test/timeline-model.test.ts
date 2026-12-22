import { describe, expect, it } from 'vitest';
import { TIMELINE_HEADER_WIDTH, fitTimelineZoom, snap, timelineLayout } from '../src/timeline/model.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

const view = { pixelsPerSecond: 100, scrollLeft: 0, width: 800, headerWidth: 120, rowHeight: 56 };

describe('timelineLayout', () => {
  it('lays clips out from their start and duration', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 1, duration: 2 })] })] });
    const layout = timelineLayout(project, view);
    expect(layout.rows[0]!.clips[0]).toMatchObject({ left: 120 + 100, width: 200, lane: 0, top: 6, height: 44 });
    expect(layout.rows[0]!.lanes).toBe(1);
    expect(layout.playheadX).toBe(120);
  });

  it('keeps touching clips in one lane and stacks overlapping clips in lanes of their own', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({ id: 'clp_a', start: 0, duration: 2 }),
            makeClip({ id: 'clp_b', start: 2, duration: 2 }),
            makeClip({ id: 'clp_c', start: 1, duration: 2 }),
          ],
        }),
      ],
    });
    const row = timelineLayout(project, view).rows[0]!;
    expect(row.lanes).toBe(2);
    const box = (id: string) => row.clips.find((candidate) => candidate.clipId === id)!;
    /* A and B touch at 2 s, so they share lane 0; C overlaps both and takes lane 1. */
    expect(box('clp_a')).toMatchObject({ lane: 0, top: 6, height: 21 });
    expect(box('clp_b')).toMatchObject({ lane: 0, top: 6, height: 21 });
    expect(box('clp_c')).toMatchObject({ lane: 1, top: 29, height: 21 });
  });

  it('marks every fifth second as a major tick', () => {
    const layout = timelineLayout(makeProject(), view);
    expect(layout.ticks[0]).toMatchObject({ at: 0, x: 120, major: true });
    expect(layout.ticks[4]).toMatchObject({ at: 1, x: 220, major: false });
    expect(layout.ticks[20]).toMatchObject({ at: 5, x: 620, major: true });
  });

  it('labels ticks as often as the zoom leaves room for', () => {
    expect(timelineLayout(makeProject(), view).ticks[4]).toMatchObject({ at: 1, label: true });
    const tight = timelineLayout(makeProject(), { ...view, pixelsPerSecond: 20 });
    expect(tight.ticks[1]).toMatchObject({ at: 1, label: false });
    expect(tight.ticks[5]).toMatchObject({ at: 5, label: true });
  });

  it('moves clips under the scroll offset', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 1, duration: 2 })] })] });
    expect(timelineLayout(project, { ...view, scrollLeft: 150 }).rows[0]!.clips[0]!.left).toBe(70);
  });
});

describe('fitTimelineZoom', () => {
  it('fits the whole film in the viewport with a small margin', () => {
    expect(fitTimelineZoom(10, 920)).toBeCloseTo((920 - TIMELINE_HEADER_WIDTH - 24) / 1000, 4);
  });

  it('keeps a tiny film readable and clamps the result', () => {
    expect(fitTimelineZoom(0.1, 920)).toBe(8);
    expect(fitTimelineZoom(0, 920)).toBe(1);
  });
});

describe('snap', () => {
  it('snaps to the nearest edge inside the threshold', () => {
    expect(snap(2.03, [2, 5], 8, 100)).toBe(2);
    expect(snap(2.2, [2, 5], 8, 100)).toBe(2.2);
  });
});
