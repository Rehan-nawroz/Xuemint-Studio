// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { TimelineDock } from '../src/timeline/TimelineDock.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function renderDock(project: Project = makeProject(), props: { onNudge?: (kind: 'slip' | 'slide' | 'roll', direction: -1 | 1) => void } = {}) {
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
  render(<TimelineDock store={store} {...props} />);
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

  it('nudges the selected clip from the toolbar menu', async () => {
    const user = userEvent.setup();
    const calls: Array<[string, number]> = [];
    const { store } = renderDock(makeProject(), { onNudge: (kind, direction) => calls.push([kind, direction]) });
    const button = screen.getByRole('button', { name: 'Nudge selected clip' });
    store.setState({ selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    await user.click(button);
    await user.click(screen.getByRole('menuitem', { name: /Slip right/ }));
    expect(calls).toEqual([['slip', 1]]);
  });
  it('toggles marker snapping from the toolbar', async () => {
    const user = userEvent.setup();
    const { store } = renderDock();
    const button = screen.getByRole('button', { name: 'Snap clip moves and trims to markers and beats' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await user.click(button);
    expect(store.getState().snapMarkers).toBe(true);
    expect(button).toHaveAttribute('aria-pressed', 'true');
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