// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { sideEase, type Project } from '@xuemint/schema';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function renderLiveInspector(project: Project) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  let current = project;
  const client = {
    get: async () => ({ project: current, history: [] }),
    post: async (_path: string, body?: unknown) => {
      const incoming = (body as { ops: typeof ops }).ops;
      ops.push(...incoming);
      for (const op of incoming) {
        if (op.op !== 'clip.update' || op.args.keyframes === undefined) continue;
        const keyframes = op.args.keyframes as Record<string, unknown>;
        current = {
          ...current,
          revision: current.revision + 1,
          tracks: current.tracks.map((track) => ({
            ...track,
            clips: track.clips.map((clip) =>
              clip.id === op.args.clipId
                ? { ...clip, keyframes: keyframes as unknown as Project['tracks'][number]['clips'][number]['keyframes'] }
                : clip,
            ),
          })),
        };
      }
      return { project: current, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: current, selection: { trackId: 'trk_v', clipId: 'clp_a' }, playhead: 0 });
  render(<Inspector store={store} />);
  return { ops, project: () => current };
}

function projectWithKeys() {
  return makeProject({
    tracks: [
      makeTrack({
        id: 'trk_v',
        clips: [
          makeClip({
            id: 'clp_a',
            start: 0,
            duration: 2,
            keyframes: {
              scale: [
                { at: 0, value: 0.5, ease: 'linear' },
                { at: 2, value: 1.5, ease: 'linear' },
              ],
            },
          }),
        ],
      }),
    ],
  });
}

describe('rank 11 Keyframe Velocity dialog', () => {
  it('opens from a key, shows its incoming side and applies speed and influence', async () => {
    const user = userEvent.setup();
    const { ops, project } = renderLiveInspector(projectWithKeys());
    await user.click(screen.getByRole('button', { name: 'Velocity: Scale 2' }));
    const dialog = screen.getByRole('dialog', { name: 'Keyframe Velocity' });
    expect(dialog.getAttribute('data-key-index')).toBe('1');
    expect(dialog.querySelector('[data-side="in"]')).not.toBeNull();
    expect(dialog.querySelector('[data-side="out"]')).toBeNull();
    const inputs = dialog.querySelectorAll('input[type="number"]');
    expect(inputs).toHaveLength(2);
    expect((inputs[0] as HTMLInputElement).value).toBe('0.5');
    expect((inputs[1] as HTMLInputElement).value).toBe('0.167');
    fireEvent.change(inputs[0]!, { target: { value: '2' } });
    fireEvent.change(inputs[1]!, { target: { value: '0.5' } });
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.queryByTestId('velocity-dialog')).toBeNull();
    expect(ops).toHaveLength(1);
    expect(ops[0]!.op).toBe('clip.update');
    const keys = project().tracks[0]!.clips[0]!.keyframes.scale!;
    expect(keys[1]!.bezier).toBeDefined();
    const incoming = sideEase(keys, 1, false);
    expect(incoming).not.toBeNull();
    expect(incoming!.speed).toBeCloseTo(2, 3);
    expect(incoming!.influence).toBeCloseTo(0.5, 3);
  });

  it('shows only the outgoing side on the first key and closes with Close or the toggle', async () => {
    const user = userEvent.setup();
    renderLiveInspector(projectWithKeys());
    await user.click(screen.getByRole('button', { name: 'Velocity: Scale 1' }));
    const dialog = screen.getByTestId('velocity-dialog');
    expect(dialog.querySelector('[data-side="in"]')).toBeNull();
    expect(dialog.querySelector('[data-side="out"]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('velocity-dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Velocity: Scale 1' }));
    await user.click(screen.getByRole('button', { name: 'Velocity: Scale 1' }));
    expect(screen.queryByTestId('velocity-dialog')).toBeNull();
  });

  it('shows Hold for a hold side and disables Velocity on a single-key track', async () => {
    const user = userEvent.setup();
    const holdProject = makeProject({
      tracks: [
        makeTrack({
          id: 'trk_v',
          clips: [
            makeClip({
              id: 'clp_a',
              start: 0,
              duration: 2,
              keyframes: {
                scale: [
                  { at: 0, value: 0.5, ease: 'linear' },
                  { at: 2, value: 1.5, ease: 'hold' },
                ],
              },
            }),
          ],
        }),
      ],
    });
    renderLiveInspector(holdProject);
    await user.click(screen.getByRole('button', { name: 'Velocity: Scale 2' }));
    const dialog = screen.getByTestId('velocity-dialog');
    expect(dialog.querySelector('[data-side="in"] .velocity__hold')?.textContent).toBe('Hold');
    expect(dialog.querySelectorAll('input[type="number"]')).toHaveLength(0);
  });
});
