// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PluginManager } from '../src/plugins/PluginManager.js';
import type { StudioApi } from '../src/api/client.js';

type Call = { method: string; path: string; body?: unknown };

function fakeClient(plugins: unknown[]) {
  const calls: Call[] = [];
  const client = {
    async get() {
      return { plugins };
    },
    async post(path: string, body?: unknown) {
      calls.push({ method: 'POST', path, body });
      if (path.includes('/actions/')) return { result: { ok: true }, revision: 1 };
      return { plugin: {} };
    },
    async put(path: string, body?: unknown) {
      calls.push({ method: 'PUT', path, body });
      return { plugin: {} };
    },
    async del(path: string) {
      calls.push({ method: 'DELETE', path });
      return undefined;
    },
    sse() {
      return () => {};
    },
  } as StudioApi;
  return { client, calls };
}

const base = {
  version: '1.0.0',
  description: 'Adds a title card.',
  status: 'ready',
  enabled: true,
  permissions: ['project.write'],
  granted: ['project.write'],
  missingPermissions: [],
  installedAt: new Date(0).toISOString(),
};

describe('PluginManager', () => {
  it('runs a project action with a typed input after confirmation', async () => {
    const fake = fakeClient([
      {
        ...base,
        id: 'titles.demo',
        name: 'Titles',
        actions: [
          {
            id: 'add-title',
            title: 'Add a title',
            description: 'Place a title at the playhead.',
            effects: ['write'],
            permissions: ['project.write'],
            scope: 'project',
            readOnly: false,
            requiresConfirmation: true,
            available: true,
            missingPermissions: [],
            input: {
              type: 'object',
              required: ['name'],
              properties: { name: { type: 'string', title: 'Name' }, size: { type: 'number', title: 'Size', minimum: 12 } },
            },
          },
        ],
      },
    ]);
    render(<PluginManager client={fake.client} dir="/film" />);
    await screen.findByText('Titles');
    await userEvent.setup().type(screen.getByLabelText(/name */i), 'Ana');
    await userEvent.setup().type(screen.getByLabelText(/size/i), '48');
    await userEvent.setup().click(screen.getByLabelText(/i understand/i));
    await userEvent.setup().click(screen.getByRole('button', { name: /run add a title/i }));
    const call = fake.calls.find((entry) => entry.path === 'api/plugins/titles.demo/actions/add-title');
    expect(call?.body).toEqual({ dir: '/film', input: { name: 'Ana', size: 48 }, confirm: true });
    expect(await screen.findByLabelText(/add a title result/i)).toBeTruthy();
  });

  it('will not enable a plugin until every permission is approved', async () => {
    const fake = fakeClient([
      {
        ...base,
        id: 'clip.demo',
        name: 'Clip tools',
        status: 'disabled',
        enabled: false,
        permissions: ['project.read'],
        granted: [],
        missingPermissions: ['project.read'],
        actions: [],
      },
    ]);
    render(<PluginManager client={fake.client} />);
    const enable = await screen.findByRole('button', { name: 'Enable' });
    expect(enable).toBeDisabled();
    await userEvent.setup().click(screen.getByLabelText('project.read'));
    expect(enable).toBeEnabled();
    await userEvent.setup().click(enable);
    const call = fake.calls.find((entry) => entry.path === 'api/plugins/clip.demo');
    expect(call?.body).toEqual({ enabled: true, granted: ['project.read'] });
  });

  it('finds and filters plugins in the workspace view', async () => {
    const fake = fakeClient([
      {
        ...base,
        id: 'titles.demo',
        name: 'Titles',
        category: 'text',
        actions: [],
      },
      {
        ...base,
        id: 'sound.demo',
        name: 'Sound bed',
        description: 'Adds a bed of room tone.',
        category: 'audio',
        status: 'permission',
        enabled: false,
        permissions: ['project.read'],
        granted: [],
        missingPermissions: ['project.read'],
        actions: [],
      },
    ]);
    const user = userEvent.setup();
    render(<PluginManager client={fake.client} variant="panel" />);
    await screen.findByText('Titles');
    expect(screen.getByRole('button', { name: /install from folder/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /install from folder/i }));
    expect(screen.getByLabelText(/plugin folder/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search plugins'), 'room tone');
    expect(screen.queryByText('Titles')).not.toBeInTheDocument();
    expect(screen.getByText('Sound bed')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Search plugins'));
    await user.click(screen.getByRole('button', { name: /needs access/i }));
    expect(screen.queryByText('Titles')).not.toBeInTheDocument();
    expect(screen.getByText('Sound bed')).toBeInTheDocument();
    expect(screen.getByText(/showing 1/i)).toBeInTheDocument();
  });

  it('installs a folder and asks for access afterwards', async () => {
    const fake = fakeClient([]);
    render(<PluginManager client={fake.client} />);
    await screen.findByText(/no plugins yet/i);
    await userEvent.setup().type(screen.getByLabelText(/plugin folder/i), 'C:/tools/demo');
    await userEvent.setup().click(screen.getByRole('button', { name: /^install$/i }));
    const call = fake.calls.find((entry) => entry.path === 'api/plugins' && entry.method === 'POST');
    expect(call?.body).toEqual({ path: 'C:/tools/demo' });
    expect(await screen.findByRole('status')).toHaveTextContent(/installed/i);
  });
});
