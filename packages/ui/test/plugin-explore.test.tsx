// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { StudioApi } from '../src/api/client.js';
import { GithubInstallDialog } from '../src/plugins/GithubInstallDialog.js';
import { PluginsWorkspace } from '../src/plugins/PluginsWorkspace.js';
import type { CatalogPlugin, CatalogView, InstalledPlugin } from '../src/plugins/types.js';

const commit = '0123456789abcdef0123456789abcdef01234567';
const catalogPlugin: CatalogPlugin = {
  id: 'title-pack',
  name: 'Title Pack',
  version: '1.2.0',
  description: 'Purpose-built title cards.',
  publisher: { name: 'Mintdit Labs' },
  license: 'MIT',
  licensePath: 'plugins/title-pack/LICENSE',
  category: 'text',
  path: 'plugins/title-pack',
  readme: 'README.md',
  screenshots: [],
  permissions: ['project.read', 'project.write'],
};
const catalog: CatalogView = {
  repository: 'Rehan-nawroz/mintdit-plugins',
  commit,
  fetchedAt: new Date(0).toISOString(),
  stale: false,
  offline: false,
  plugins: [catalogPlugin],
};

function installedFrom(catalogEntry: CatalogPlugin, enabled: boolean): InstalledPlugin {
  return {
    id: catalogEntry.id,
    name: catalogEntry.name,
    version: catalogEntry.version,
    description: catalogEntry.description,
    category: catalogEntry.category,
    status: enabled ? 'ready' : 'disabled',
    enabled,
    permissions: catalogEntry.permissions,
    granted: enabled ? catalogEntry.permissions : [],
    missingPermissions: enabled ? [] : catalogEntry.permissions,
    actions: [],
    installedAt: new Date(0).toISOString(),
    remote: {
      provider: 'github',
      repository: catalog.repository,
      ref: 'main',
      commit,
      path: catalogEntry.path,
      catalogVersion: catalogEntry.version,
      verified: true,
      license: catalogEntry.license,
    },
  };
}

describe('PluginsWorkspace', () => {
  it('opens a catalog plugin and installs it from its detail page', async () => {
    let installed: InstalledPlugin[] = [];
    const post = vi.fn(async (path: string) => {
      if (path === 'api/plugin-catalog/title-pack/install') {
        installed = [installedFrom(catalogPlugin, false)];
        return { manifest: { id: 'title-pack' }, entry: { id: 'title-pack' } };
      }
      return {};
    });
    const client = {
      async get(path: string) {
        if (path === 'api/plugin-catalog') return { catalog, installed };
        return { plugin: { ...catalogPlugin, repository: catalog.repository, commit, verified: true, readme: '# Title Pack', licenseText: 'MIT' }, installed: installed[0] ?? null };
      },
      post,
    } as unknown as StudioApi;
    render(<PluginsWorkspace client={client} onBack={() => undefined} backLabel="Back to library" />);
    expect(await screen.findByRole('heading', { name: 'Title Pack' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Install plugin' }));
    expect(post).toHaveBeenCalledWith('api/plugin-catalog/title-pack/install');
    expect(await screen.findByRole('status')).toHaveTextContent(/installed/i);
  });

  it('keeps installed plugins reachable when the catalog is offline', async () => {
    const offline = installedFrom(catalogPlugin, false);
    const client = {
      async get(path: string) {
        if (path === 'api/plugin-catalog') throw new Error('fetch failed');
        if (path === 'api/plugins') return { plugins: [offline] };
        throw new Error('unexpected request');
      },
    } as unknown as StudioApi;
    render(<PluginsWorkspace client={client} onBack={() => undefined} backLabel="Back to library" />);
    await waitFor(() => expect(screen.getByRole('tab', { name: /Installed/ })).toHaveAttribute('aria-selected', 'true'));
    expect(await screen.findByRole('button', { name: /Title Pack/ })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('fetch failed');
  });
});

describe('GithubInstallDialog', () => {
  it('previews an external source and installs the pinned commit', async () => {
    const post = vi.fn(async (path: string) => {
      if (path === 'api/plugin-catalog/github/preview') {
        return { preview: {
          owner: 'ana',
          repository: 'ana/titles',
          ref: 'main',
          commit,
          commitDate: new Date(0).toISOString(),
          path: '.',
          verified: false,
          license: 'MIT',
          manifest: { id: 'ana.titles', name: 'Ana titles', version: '0.1.0', description: 'Titles.', category: 'text', permissions: ['project.read'], actions: [] },
          readme: '# Ana titles',
        } };
      }
      return { manifest: { id: 'ana.titles' }, entry: { id: 'ana.titles' } };
    });
    const onInstalled = vi.fn(async () => undefined);
    const onClose = vi.fn();
    render(<GithubInstallDialog client={{ post } as unknown as StudioApi} onInstalled={onInstalled} onClose={onClose} />);
    await userEvent.setup().type(screen.getByPlaceholderText('https://github.com/owner/repository'), 'https://github.com/ana/titles');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText(/Unverified source/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Install anyway' }));
    expect(post).toHaveBeenCalledWith('api/plugin-catalog/github/install', { url: 'https://github.com/ana/titles', commit });
    expect(onInstalled).toHaveBeenCalledWith('ana.titles');
    expect(onClose).toHaveBeenCalled();
  });
});
