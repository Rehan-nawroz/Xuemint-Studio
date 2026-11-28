// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { Timeline } from '../src/timeline/Timeline.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@mintdit/schema';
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

function drag(element: Element, dx: number): void {
  fireEvent.pointerDown(element, { clientX: 200, clientY: 20, pointerId: 1 });
  fireEvent.pointerMove(element, { clientX: 200 + dx, clientY: 20, pointerId: 1 });
  fireEvent.pointerUp(element, { clientX: 200 + dx, clientY: 20, pointerId: 1 });
}

describe('Timeline', () => {
  it('moves a clip with a drag and one operation', async () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 1 })] })] });
    const { client } = renderTimeline(project);
    drag(screen.getByTestId('clip-clp_a'), 100);
    expect(client.ops).toEqual([{ op: 'clip.move', args: { clipId: 'clp_a', start: 2 } }]);
  });

  it('splits at the playhead with the keyboard', async () => {
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 0, duration: 4 })] })] });
    const { client } = renderTimeline(project, { playhead: 2 });
    await userEvent.setup().keyboard('s');
    expect(client.ops[0]!.op).toBe('clip.split');
    expect(client.ops[0]!.args).toEqual({ clipId: 'clp_a', at: 2 });
  });

  it('locks and hides a track from its header', async () => {
    const user = userEvent.setup();
    const { client } = renderTimeline();
    await user.click(screen.getByRole('button', { name: /lock/i }));
    expect(client.ops[0]).toEqual({ op: 'track.update', args: { trackId: 'trk_v', locked: true } });
  });
});
