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

  it('saves the proxy media toggle as a project.update op', async () => {
    const project = makeProject();
    const fake = fakeClient(project);
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project });
    render(<ProjectSettingsDialog project={project} store={store} onClose={() => {}} />);
    const toggle = screen.getByLabelText('Use proxy media');
    expect(toggle).not.toBeChecked();
    await userEvent.setup().click(toggle);
    expect(toggle).toBeChecked();
    await userEvent.setup().click(screen.getByRole('button', { name: /save settings/i }));
    expect(fake.ops).toEqual([{ op: 'project.update', args: { proxies: true } }]);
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

  it('saves the managed colour settings as one project.update op and shows HDR fields only for HDR outputs', async () => {
    const project = makeProject();
    const fake = fakeClient(project);
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project });
    render(<ProjectSettingsDialog project={project} store={store} onClose={() => {}} />);
    const user = userEvent.setup();
    expect(screen.getByLabelText('Working space')).toHaveValue('srgb');
    expect(screen.getByLabelText('Output space')).toHaveValue('srgb');
    expect(screen.getByLabelText('32-bit float processing')).not.toBeChecked();
    expect(screen.queryByLabelText('MaxCLL (nits)')).toBeNull();
    await user.selectOptions(screen.getByLabelText('Working space'), 'acescg');
    await user.selectOptions(screen.getByLabelText('Output space'), 'hdr10');
    await user.click(screen.getByLabelText('32-bit float processing'));
    expect(screen.getByLabelText('MaxCLL (nits)')).toHaveValue(1000);
    expect(screen.getByLabelText('MaxFALL (nits)')).toHaveValue(400);
    expect(screen.getByLabelText('Mastering display')).toHaveValue('G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)');
    await user.clear(screen.getByLabelText('MaxCLL (nits)'));
    await user.type(screen.getByLabelText('MaxCLL (nits)'), '4000');
    await user.click(screen.getByRole('button', { name: /save settings/i }));
    expect(fake.ops).toEqual([
      {
        op: 'project.update',
        args: {
          color: {
            workingSpace: 'acescg',
            output: 'hdr10',
            float: true,
            hdr: { maxCll: 4000, maxFall: 400, masteringDisplay: 'G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)' },
          },
        },
      },
    ]);
  });

  it('refuses an out-of-range MaxCLL before saving', async () => {
    const project = makeProject();
    const fake = fakeClient(project);
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project });
    render(<ProjectSettingsDialog project={project} store={store} onClose={() => {}} />);
    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Output space'), 'hlg');
    await user.clear(screen.getByLabelText('MaxCLL (nits)'));
    await user.type(screen.getByLabelText('MaxCLL (nits)'), '20000');
    await user.click(screen.getByRole('button', { name: /save settings/i }));
    expect(screen.getByRole('alert').textContent).toContain('HDR values must be whole numbers from 0 to 10000');
    expect(fake.ops).toEqual([]);
  });
});
