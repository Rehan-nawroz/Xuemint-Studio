// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Inspector } from '../src/inspector/Inspector.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import type { Project } from '@xuemint/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function fakeClient(initial: Project) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    get: async () => ({ project: initial, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project: initial, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops };
}

function renderInspector(project: Project, selection = { trackId: 'trk_v', clipId: 'clp_a' }) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, selection });
  render(<Inspector store={store} />);
  return fake;
}

function pair(transition: { kind: 'dissolve' | 'fade' | 'slide'; duration: number } | null = null): Project {
  return makeProject({
    tracks: [
      makeTrack({
        clips: [
          makeClip({ id: 'clp_a', start: 0, duration: 2 }),
          makeClip({ id: 'clp_b', start: 2, duration: 2, transition }),
        ],
      }),
    ],
  });
}

describe('finishing inspector', () => {
  it('sends the chosen look and manual grade', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    await user.selectOptions(screen.getByLabelText('Look'), 'warm');
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', look: 'warm' } }]);

    const brightness = screen.getByLabelText(/brightness/i);
    await user.clear(brightness);
    await user.type(brightness, '0.2{Enter}');
    expect(fake.ops.at(-1)).toEqual({ op: 'clip.update', args: { clipId: 'clp_a', brightness: 0.2 } });
  });

  it('disables look strength until a look is chosen', () => {
    renderInspector(makeProject());
    expect(screen.getByLabelText(/look strength/i)).toBeDisabled();
  });

  it('sends one crop edge while keeping the other three', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    const left = screen.getByLabelText(/crop left/i);
    await user.clear(left);
    await user.type(left, '0.2{Enter}');
    expect(fake.ops).toEqual([
      { op: 'clip.update', args: { clipId: 'clp_a', crop: { left: 0.2, top: 0, right: 0, bottom: 0 } } },
    ]);
  });

  it('sends a horizontal flip from its checkbox', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject());
    await user.click(screen.getByLabelText(/flip horizontal/i));
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', flipH: true } }]);
  });

  it('resets colour and crop separately', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(makeProject({ tracks: [makeTrack({ clips: [makeClip({ look: 'mono', brightness: 0.3, crop: { left: 0.2, top: 0, right: 0, bottom: 0 }, flipH: true })] })] }));
    const colour = screen.getByRole('region', { name: 'Colour' });
    await user.click(within(colour).getByRole('button', { name: 'Reset' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', look: 'none', lookStrength: 1, brightness: 0, contrast: 0, saturation: 0, temperature: 0 },
    });
    const crop = screen.getByRole('region', { name: 'Crop and flip' });
    await user.click(within(crop).getByRole('button', { name: 'Reset' }));
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_a', crop: { left: 0, top: 0, right: 0, bottom: 0 }, flipH: false, flipV: false },
    });
  });

  it('offers a transition only after a touching picture clip', () => {
    renderInspector(pair());
    expect(screen.queryByLabelText('Transition')).not.toBeInTheDocument();

    renderInspector(pair(), { trackId: 'trk_v', clipId: 'clp_b' });
    expect(screen.getByLabelText('Transition')).toHaveValue('none');
    expect(screen.getByText(/pick a transition/i)).toBeInTheDocument();
  });

  it('adds a transition and clamps its length to the cut', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(pair(), { trackId: 'trk_v', clipId: 'clp_b' });
    await user.selectOptions(screen.getByLabelText('Transition'), 'slide');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_b', transition: { kind: 'slide', duration: 0.5 } },
    });
  });

  it('shortens an existing transition without changing its kind', async () => {
    const user = userEvent.setup();
    const fake = renderInspector(pair({ kind: 'fade', duration: 0.5 }), { trackId: 'trk_v', clipId: 'clp_b' });
    const length = screen.getByLabelText(/transition length/i);
    await user.clear(length);
    await user.type(length, '1.5{Enter}');
    expect(fake.ops.at(-1)).toEqual({
      op: 'clip.update',
      args: { clipId: 'clp_b', transition: { kind: 'fade', duration: 1.5 } },
    });
  });

  it('hides finishing controls for an audio clip', () => {
    const project = makeProject({
      tracks: [
        makeTrack({
          id: 'trk_a',
          kind: 'audio',
          clips: [makeClip({ id: 'clp_a', assetId: 'ast_v' })],
        }),
      ],
    });
    renderInspector(project, { trackId: 'trk_a', clipId: 'clp_a' });
    expect(screen.queryByRole('region', { name: 'Colour' })).not.toBeInTheDocument();
  });
});
