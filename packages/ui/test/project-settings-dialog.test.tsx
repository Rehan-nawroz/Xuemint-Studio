// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Project } from '@xuemint/schema';
import { ProjectSettingsDialog } from '../src/pages/ProjectSettingsDialog.js';
import { createEditorStore } from '../src/store/editor.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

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

describe('ProjectSettingsDialog', () => {
  it('saves the transparent background toggle as a project.update op', async () => {
    const project = makeProject();
    const fake = fakeClient(project);
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project });
    render(<ProjectSettingsDialog project={project} store={store} onClose={() => {}} />);
    const toggle = screen.getByLabelText('Transparent background');
    expect(toggle).not.toBeChecked();
    await userEvent.setup().click(toggle);
    expect(toggle).toBeChecked();
    await userEvent.setup().click(screen.getByRole('button', { name: /save settings/i }));
    expect(fake.ops).toEqual([{ op: 'project.update', args: { transparentBackground: true } }]);
  });

  it('leaves the transparent background alone when it did not change', async () => {
    const project = makeProject({ transparentBackground: true });
    const fake = fakeClient(project);
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project });
    render(<ProjectSettingsDialog project={project} store={store} onClose={() => {}} />);
    expect(screen.getByLabelText('Transparent background')).toBeChecked();
    await userEvent.setup().click(screen.getByRole('button', { name: /save settings/i }));
    expect(fake.ops).toEqual([]);
  });
});
