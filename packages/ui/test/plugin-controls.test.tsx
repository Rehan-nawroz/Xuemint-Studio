// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StudioApi } from '../src/api/client.js';
import { PluginAccess } from '../src/plugins/PluginAccess.js';
import { PluginActions } from '../src/plugins/PluginActions.js';
import type { InstalledPlugin } from '../src/plugins/types.js';

const base: InstalledPlugin = {
  id: 'clip.demo',
  name: 'Clip tools',
  version: '1.0.0',
  description: 'Adjusts clips.',
  category: 'utility',
  status: 'disabled',
  enabled: false,
  permissions: ['project.read'],
  granted: [],
  missingPermissions: ['project.read'],
  actions: [],
  installedAt: new Date(0).toISOString(),
};

describe('PluginAccess', () => {
  it('will not enable a plugin until every permission is approved', async () => {
    const put = vi.fn(async () => undefined);
    const onChanged = vi.fn(async () => undefined);
    const client = { put } as unknown as StudioApi;
    render(<PluginAccess client={client} plugin={base} onChanged={onChanged} />);
    const enable = screen.getByRole('button', { name: 'Enable' });
    expect(enable).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('checkbox', { name: /read this film/i }));
    expect(enable).toBeEnabled();
    await userEvent.setup().click(enable);
    expect(put).toHaveBeenCalledWith('api/plugins/clip.demo', { enabled: true, granted: ['project.read'] });
    expect(onChanged).toHaveBeenCalledOnce();
    expect(await screen.findByRole('status')).toHaveTextContent(/enabled/i);
  });
});

describe('PluginActions', () => {
  it('requires a review before a spending action can run', async () => {
    const post = vi.fn(async () => ({ result: { ok: true } }));
    const client = { post } as unknown as StudioApi;
    const plugin: InstalledPlugin = {
      ...base,
      status: 'ready',
      enabled: true,
      permissions: ['project.write'],
      granted: ['project.write'],
      missingPermissions: [],
      actions: [
        {
          id: 'add-title',
          title: 'Add a title',
          description: 'Place a title at the playhead.',
          effects: ['write', 'spend'],
          permissions: ['project.write'],
          scope: 'project',
          input: { type: 'object', required: ['name'], properties: { name: { type: 'string', title: 'Name' }, size: { type: 'number', title: 'Size', minimum: 12 } } },
          requiresConfirmation: true,
          available: true,
          missingPermissions: [],
        },
      ],
    };
    render(<PluginActions client={client} plugin={plugin} dir="/film" onChanged={async () => undefined} />);
    const run = screen.getByRole('button', { name: 'Run action' });
    expect(run).toBeDisabled();
    await userEvent.setup().type(screen.getByLabelText(/^Name/), 'Ana');
    await userEvent.setup().type(screen.getByLabelText(/^Size/), '48');
    await userEvent.setup().click(screen.getByRole('checkbox', { name: /spending action/i }));
    expect(run).toBeEnabled();
    await userEvent.setup().click(run);
    await waitFor(() => expect(post).toHaveBeenCalledWith(
      'api/plugins/clip.demo/actions/add-title',
      { dir: '/film', input: { name: 'Ana', size: 48 }, confirm: true },
    ));
    expect(await screen.findByLabelText('Add a title result')).toHaveTextContent('ok');
  });
});
