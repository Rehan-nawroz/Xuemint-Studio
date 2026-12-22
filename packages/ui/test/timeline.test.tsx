// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { Timeline } from '../src/timeline/Timeline.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function fakeClient() {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({}),
    post: async (_path: string, body?: unknown) => {
      const batch = (body as { ops: typeof ops }).ops;
      ops.push(...batch);
      return { project: project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  let project = makeProject();
  return {
    client,
    ops,
    setProject(next: Project) {
      project = next;
      client.post = async (_path: string, body?: unknown) => {
        ops.push(...(body as { ops: typeof ops }).ops);
        return { project, history: [] };
      };
    },
  };
}

function renderTimeline(project = makeProject(), options: { playhead?: number } = {}) {
  const fake = fakeClient();
  fake.setProject(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, playhead: options.playhead ?? 0 });
  render(<Timeline store={store} />);
  return { client: fake, store };
}

function drag(element: Element, dx: number, clientY = 20): void {
  fireEvent.pointerDown(element, { clientX: 200, clientY: 20, pointerId: 1 });
  fireEvent.pointerMove(element, { clientX: 200 + dx, clientY, pointerId: 1 });
  fireEvent.pointerUp(element, { clientX: 200 + dx, clientY, pointerId: 1 });
}

describe('Timeline', () => {
  it('moves a clip with a drag and one operation', async () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 1 })] })] });
    const { client } = renderTimeline(project);
    drag(screen.getByTestId('clip-clp_a'), 100);
    expect(client.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 2 } }]);
  });

  it('snaps a trim to the project frame rate', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 1, duration: 2 })] })] });
    const { client } = renderTimeline(project);
    const handle = screen.getByRole('button', { name: 'Trim end of ast_v.mp4' });
    fireEvent.pointerDown(handle, { clientX: 300, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 333, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 333, clientY: 20, pointerId: 1 });
    expect(client.ops).toHaveLength(1);
    expect(client.ops[0]).toMatchObject({ op: 'clip.trim', args: { clipId: 'clp_a' } });
    expect(client.ops[0]?.args.duration).toBeCloseTo(7 / 3, 6);
  });
  it('moves a clip to another compatible track with a straight vertical drag', () => {
    const project = makeProject({
      tracks: [
        makeTrack({ id: 'trk_a1', kind: 'audio', clips: [makeClip({ assetId: 'ast_a', start: 1 })] }),
        makeTrack({ id: 'trk_a2', kind: 'audio', clips: [] }),
      ],
      assets: [{ id: 'ast_a', kind: 'audio', path: 'assets/ast_a.m4a', duration: 10, width: null, height: null, hasAudio: false }],
    });
    const { client } = renderTimeline(project);
    const clip = screen.getByTestId('clip-clp_a');
    const rows = document.querySelectorAll('.timeline__row');
    fireEvent.pointerDown(clip, { clientX: 200, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(clip, { clientX: 200, clientY: 80, pointerId: 1 });
    expect(clip).toHaveClass('clip--lifted');
    expect(clip.style.transform).toBe('translate3d(0px, 60px, 0px)');
    expect(rows[1]).toHaveClass('timeline__row--drag-target');
    fireEvent.pointerUp(clip, { clientX: 200, clientY: 80, pointerId: 1 });
    expect(client.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 1, toTrackId: 'trk_a2' } }]);
  });

  it('follows the pointer continuously in both directions while dragging', () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 1 })] })] });
    renderTimeline(project);
    const clip = screen.getByTestId('clip-clp_a');
    fireEvent.pointerDown(clip, { clientX: 200, clientY: 20, pointerId: 1 });
    fireEvent.pointerMove(clip, { clientX: 236, clientY: 38, pointerId: 1 });
    expect(clip).toHaveClass('clip--dragging');
    expect(clip.style.transform).toBe('translate3d(36px, 18px, 0px)');
    fireEvent.pointerMove(clip, { clientX: 210, clientY: 26, pointerId: 1 });
    expect(clip.style.transform).toBe('translate3d(10px, 6px, 0px)');
  });

  it('moves a video clip to another video track with a straight vertical drag', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ start: 1 })] }), makeTrack({ id: 'trk_v2', kind: 'video', clips: [] })],
    });
    const { client } = renderTimeline(project);
    drag(screen.getByTestId('clip-clp_a'), 0, 80);
    expect(client.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 1, toTrackId: 'trk_v2' } }]);
  });

  it('keeps a clip on its track when the row below is not compatible', () => {
    const project = makeProject({
      tracks: [makeTrack({ clips: [makeClip({ start: 1 })] }), makeTrack({ id: 'trk_a1', kind: 'audio', clips: [] })],
    });
    const { client } = renderTimeline(project);
    drag(screen.getByTestId('clip-clp_a'), 100, 80);
    expect(client.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 2 } }]);
  });

  it('does not drop a clip on a locked track', () => {
    const project = makeProject({
      tracks: [
        makeTrack({ id: 'trk_a1', kind: 'audio', clips: [makeClip({ start: 1 })] }),
        makeTrack({ id: 'trk_a2', kind: 'audio', locked: true, clips: [] }),
      ],
    });
    const { client } = renderTimeline(project);
    drag(screen.getByTestId('clip-clp_a'), 100, 80);
    expect(client.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 2 } }]);
  });

  it('locks and hides a track from its header', async () => {
    const user = userEvent.setup();
    const { client } = renderTimeline();
    await user.click(screen.getByRole('button', { name: /lock/i }));
    expect(client.ops[0]).toEqual({ op: 'track.update', args: { trackId: 'trk_v', locked: true } });
  });

  it('labels the ruler wherever the ticks leave room', () => {
    renderTimeline(makeProject());
    const labels = [...document.querySelectorAll('.ruler__tick[data-label]')].map((tick) => tick.getAttribute('data-label'));
    expect(labels.slice(0, 3)).toEqual(['0s', '1s', '2s']);
    expect(document.querySelectorAll('.ruler__tick').length).toBeGreaterThanOrEqual(labels.length);
  });

  it('seeks to the clicked time at the current zoom', async () => {
    const { store } = renderTimeline(makeProject());
    await act(async () => {
      store.getState().setZoom(0.1);
    });
    fireEvent.click(document.querySelector('.ruler')!, { clientX: 250 });
    expect(store.getState().playhead).toBeCloseTo(25);
  });

  it('shows the playhead in the header clock', async () => {
    const { store } = renderTimeline(makeProject());
    await act(async () => {
      store.getState().seek(3);
    });
    expect(document.querySelector('.timeline__clock-value')).toHaveTextContent('00:00:03:00');
  });

  it('stacks overlapping clips into separate lanes within one row', () => {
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
    renderTimeline(project);
    const a = screen.getByTestId('clip-clp_a');
    const b = screen.getByTestId('clip-clp_b');
    const c = screen.getByTestId('clip-clp_c');
    expect(a).toHaveAttribute('data-lane', '0');
    expect(b).toHaveAttribute('data-lane', '0');
    expect(c).toHaveAttribute('data-lane', '1');
    expect(a.style.top).toBe(b.style.top);
    expect(parseFloat(c.style.top)).toBeGreaterThan(parseFloat(a.style.top));
    expect(parseFloat(a.style.height)).toBeLessThan(56 - 12);
  });

  it('marks a clip that carries a transition', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          clips: [
            makeClip({ id: 'clp_a', start: 0, duration: 2 }),
            makeClip({ id: 'clp_b', start: 2, duration: 2, transition: { kind: 'slide', duration: 1 } }),
          ],
        }),
      ],
    });
    renderTimeline(project);
    const clip = screen.getByTestId('clip-clp_b');
    expect(clip).toHaveClass('clip--transition');
    expect(clip).toHaveAccessibleName(/slide transition in/i);
    expect(clip.querySelector('.clip__transition')).toHaveTextContent('S');
  });
});
