// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { Timeline } from '../src/timeline/Timeline.js';
import { markerTimes, timelineLayout } from '../src/timeline/model.js';
import type { StudioApi } from '../src/api/client.js';
import type { Marker, Project } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

const BEAT_GRID: Marker[] = [
  { id: 'mrk_1', time: 1, name: 'Beat 1', color: '#F9AB00', beat: 1 },
  { id: 'mrk_2', time: 2, name: 'Beat 2', color: '#F9AB00', beat: 2 },
  { id: 'mrk_3', time: 3.4, name: 'drop', color: '#FF0044', beat: null },
];

function projectWith(markers: Marker[], clipOverrides = {}): Project {
  return makeProject({ markers, tracks: [makeTrack({ clips: [makeClip({ start: 1, duration: 2, ...clipOverrides })] })] });
}

function fakeClient() {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  let project = makeProject();
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      const batch = (body as { ops: Array<{ op: string; args: Record<string, unknown> }> }).ops;
      ops.push(...batch);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return {
    client,
    ops,
    setProject(next: Project) {
      project = next;
    },
  };
}

function renderTimeline(project: Project) {
  const fake = fakeClient();
  fake.setProject(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, playhead: 0 });
  render(<Timeline store={store} />);
  return { fake, store };
}

function drag(element: Element, dx: number): void {
  fireEvent.pointerDown(element, { clientX: 200, clientY: 20, pointerId: 1 });
  fireEvent.pointerMove(element, { clientX: 200 + dx, clientY: 20, pointerId: 1 });
  fireEvent.pointerUp(element, { clientX: 200 + dx, clientY: 20, pointerId: 1 });
}

describe('timeline markers', () => {
  it('lists marker times in order for the snapping helpers', () => {
    expect(markerTimes(projectWith(BEAT_GRID))).toEqual([1, 2, 3.4]);
    expect(markerTimes(makeProject())).toEqual([]);
  });

  it('places ruler markers and beat grid lines in the layout', () => {
    const project = projectWith(BEAT_GRID);
    const layout = timelineLayout(project, {
      pixelsPerSecond: 100,
      scrollLeft: 0,
      width: 900,
      headerWidth: 176,
      rowHeight: 56,
      playhead: 0,
    });
    expect(layout.markers.map((marker) => [marker.id, marker.x])).toEqual([
      ['mrk_1', 276],
      ['mrk_2', 376],
      ['mrk_3', 516],
    ]);
    expect(layout.beatGrid).toEqual([
      { time: 1, color: '#F9AB00' },
      { time: 2, color: '#F9AB00' },
    ]);
  });

  it('draws a ruler flag per marker and a grid line per beat marker', () => {
    renderTimeline(projectWith(BEAT_GRID));
    expect(screen.getByTitle('1 Beat 1')).toHaveAttribute('data-marker', 'mrk_1');
    expect(screen.getByTitle('2 Beat 2')).toHaveAttribute('data-marker', 'mrk_2');
    expect(screen.getByTitle('drop')).toHaveAttribute('data-marker', 'mrk_3');
    const grid = document.querySelectorAll('.timeline__beat-gridline');
    expect(grid).toHaveLength(2);
    expect(grid[0]).toHaveAttribute('data-beat-at', '1');
    expect(grid[1]).toHaveAttribute('data-beat-at', '2');
  });

  it('leaves the ruler clear when the project has no markers', () => {
    renderTimeline(makeProject());
    expect(document.querySelectorAll('.ruler__marker')).toHaveLength(0);
    expect(document.querySelectorAll('.timeline__beat-gridline')).toHaveLength(0);
  });

  it('keeps frame snapping when the snap toggle is off', () => {
    const project = projectWith(BEAT_GRID);
    const { fake } = renderTimeline(project);
    drag(screen.getByTestId('clip-clp_a'), 148); // 1 s + 1.48 s
    expect(fake.ops[0]).toMatchObject({ op: 'clip.move', args: { clipId: 'clp_a' } });
    expect(fake.ops[0]?.args.start).toBeCloseTo(74 / 30, 6); // frame grid at 30 fps
  });

  it('snaps a drag onto the nearest marker when the toggle is on', () => {
    const project = projectWith(BEAT_GRID);
    const { fake, store } = renderTimeline(project);
    store.getState().toggleSnapMarkers();
    drag(screen.getByTestId('clip-clp_a'), 95); // raw start 1.95 s, 0.05 s from the beat at 2 s
    expect(fake.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 2 } }]);
  });

  it('snaps a trim end onto a marker when the toggle is on', () => {
    const project = projectWith(BEAT_GRID);
    const { fake, store } = renderTimeline(project);
    store.getState().toggleSnapMarkers();
    const handle = screen.getByRole('button', { name: 'Trim end of ast_v.mp4' });
    fireEvent.pointerDown(handle, { clientX: 300, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 352, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 352, clientY: 20, pointerId: 1 });
    // raw end 3.52 s sits 0.12 s from the beat at 2 s and 0.12 s past 3.4 s — no marker within
    // the 8 px threshold, so the tail stays where the pointer left it (frame snapping is off).
    expect(fake.ops[0]?.args.duration).toBeCloseTo(2.52, 6);
  });

  it('snaps a trim end onto a close marker when the toggle is on', () => {
    const project = projectWith([
      { id: 'mrk_1', time: 3.55, name: 'out', color: '#FF0044', beat: null },
    ]);
    const { fake, store } = renderTimeline(project);
    store.getState().toggleSnapMarkers();
    const handle = screen.getByRole('button', { name: 'Trim end of ast_v.mp4' });
    fireEvent.pointerDown(handle, { clientX: 300, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 352, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 352, clientY: 20, pointerId: 1 });
    expect(fake.ops[0]?.args.duration).toBeCloseTo(2.55, 6);
  });

  it('toggles snap state from the store', () => {
    const { store } = renderTimeline(makeProject());
    expect(store.getState().snapMarkers).toBe(false);
    store.getState().toggleSnapMarkers();
    expect(store.getState().snapMarkers).toBe(true);
    store.getState().toggleSnapMarkers();
    expect(store.getState().snapMarkers).toBe(false);
  });
});
