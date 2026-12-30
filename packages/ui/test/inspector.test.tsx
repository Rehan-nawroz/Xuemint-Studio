// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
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

function projectWithClip(overrides: { locked?: boolean; fadeIn?: number; fadeOut?: number } = {}): Project {
  return makeProject({
    tracks: [makeTrack({ locked: overrides.locked, clips: [makeClip({ fadeIn: overrides.fadeIn, fadeOut: overrides.fadeOut })] })],
  });
}

function renderInspector(project: Project, selection = { trackId: 'trk_v', clipId: 'clp_a' }) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, selection });
  render(<Inspector store={store} />);
  return fake;
}

describe('Inspector', () => {
  it('renames the project on Enter and not per keystroke', async () => {
    const fake = renderInspector(makeProject(), null);
    const name = screen.getByLabelText(/project name/i);
    await userEvent.setup().clear(name);
    await userEvent.setup().type(name, 'Kyoto');
    expect(fake.ops).toHaveLength(0);
    await userEvent.setup().keyboard('{Enter}');
    expect(fake.ops).toEqual([{ op: 'project.update', args: { name: 'Kyoto' } }]);
  });

  it('disables clip fields on a locked track and says why', () => {
    renderInspector(projectWithClip({ locked: true }));
    expect(screen.getByLabelText(/^opacity$/i)).toBeDisabled();
    expect(screen.getAllByText(/track is locked/i).length).toBeGreaterThan(0);
  });

  it('rejects fades longer than the clip without sending them', async () => {
    const fake = renderInspector(projectWithClip({ fadeIn: 1, fadeOut: 1 }));
    const fadeIn = screen.getByLabelText(/^fade in$/i);
    await userEvent.setup().clear(fadeIn);
    await userEvent.setup().type(fadeIn, '1.5{Enter}');
    expect(fake.ops).toHaveLength(0);
    expect(screen.getByText(/fades cannot overlap/i)).toBeInTheDocument();
  });

  it('puts clip controls before project and camera sections when a clip is selected', () => {
    renderInspector(projectWithClip());

    const clipHeading = screen.getByRole('heading', { name: /^clip$/i });
    const projectHeading = screen.getByRole('heading', { name: /project info/i });
    expect(clipHeading.compareDocumentPosition(projectHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByLabelText(/^start$/i)).toBeInTheDocument();
  });

  it('shows the source out-point when speed changes', async () => {
    const fake = renderInspector(projectWithClip());
    const speed = screen.getByLabelText(/^speed$/i);
    await userEvent.setup().clear(speed);
    await userEvent.setup().type(speed, '2{Enter}');
    expect(fake.ops).toEqual([{ op: 'clip.update', args: { clipId: 'clp_a', speed: 2 } }]);
    expect(screen.getByText(/source out.*4\.00s/i)).toBeInTheDocument();
  });
});
