// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { TimelineDock } from '../src/timeline/TimelineDock.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@mintdit/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function renderDock(project: Project = makeProject()) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 0 });
  render(<TimelineDock store={store} />);
  return { ops, store };
}

describe('TimelineDock', () => {
  it('adds a track from the timeline options menu', async () => {
    const user = userEvent.setup();
    const { ops } = renderDock();
    await user.click(screen.getByRole('button', { name: 'Timeline options' }));
    expect(screen.getByRole('menu', { name: 'Timeline options' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Add Audio Track' }));
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'track.add', args: { kind: 'audio' } });
    expect(screen.queryByRole('menu', { name: 'Timeline options' })).not.toBeInTheDocument();
  });

  it('opens the same menu from a track header', async () => {
    const { ops } = renderDock();
    fireEvent.contextMenu(screen.getByText('Video 1'), { clientX: 320, clientY: 240 });
    expect(screen.getByRole('menu', { name: 'Timeline options' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Lock All Tracks' }));
    expect(ops[0]).toEqual({ op: 'track.update', args: { trackId: 'trk_v', locked: true } });
  });

  it('renames and deletes tracks from the track manager', async () => {
    const user = userEvent.setup();
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip()] })] });
    const { ops } = renderDock(project);
    await user.click(screen.getByRole('button', { name: 'Timeline options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Open Track Manager' }));
    const dialog = screen.getByRole('dialog', { name: 'Track manager' });
    const name = within(dialog).getByLabelText('Track name');
    await user.clear(name);
    await user.type(name, 'Intro{Enter}');
    expect(ops[0]).toEqual({ op: 'track.update', args: { trackId: 'trk_v', name: 'Intro' } });
    await user.click(within(dialog).getByRole('button', { name: 'Add caption track' }));
    expect(ops[1]).toMatchObject({ op: 'track.add', args: { kind: 'caption' } });
  });
});
