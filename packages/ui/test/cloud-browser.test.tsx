// @vitest-environment jsdom
import './setup.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Asset } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { MediaPool } from '../src/media/MediaPool.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

const asset: Asset = {
  id: 'ast_cloud',
  kind: 'image',
  path: 'assets/still.png',
  duration: null,
  width: 1,
  height: 1,
  hasAudio: false,
};

function provider(account: { label: string; connectedAt: number } | null) {
  return {
    id: 'drive',
    label: 'Example drive',
    docsUrl: 'https://example.com/apps',
    secretHint: 'Paste the app secret.',
    configured: true,
    account,
  };
}

function baseClient(overrides: Partial<StudioApi> = {}): StudioApi {
  return {
    get: async () => ({ project: makeProject(), history: [] }),
    post: async () => ({}),
    put: async () => ({}),
    del: async () => undefined,
    sse: () => () => {},
    ...overrides,
  } as StudioApi;
}

function setup(api: StudioApi) {
  const store = createEditorStore(api);
  store.setState({ status: 'ready', project: makeProject(), playhead: 0 });
  return store;
}

afterEach(() => {
  delete (window as { xuemint?: unknown }).xuemint;
});

describe('cloud drives', () => {
  it('opens the provider sign-in, then lists and imports a file when the account appears', async () => {
    let connected = false;
    const openExternal = vi.fn(async () => undefined);
    window.xuemint = { reveal: vi.fn(), openExternal };
    const post = vi.fn(async (path: string) => {
      if (path === 'api/cloud/drive/start') {
        connected = true;
        return { url: 'https://example.com/authorize?state=one' };
      }
      if (path === 'api/projects/trip/cloud/drive/file-1') return { asset };
      return {};
    });
    const api = baseClient({
      get: async (path: string) => {
        if (path === 'api/cloud') {
          return { providers: [provider(connected ? { label: 'ada@example.com', connectedAt: 1 } : null)] };
        }
        if (path === 'api/cloud/drive/files') {
          return {
            items: [
              {
                id: 'file-1',
                name: 'Still.png',
                kind: 'image',
                size: 2048,
                modifiedAt: '2026-01-02T00:00:00.000Z',
              },
            ],
            next: null,
          };
        }
        return { project: makeProject(), history: [] };
      },
      post,
    });
    const store = setup(api);
    render(<MediaPool store={store} dir="trip" client={api} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /connected/i }));

    expect(await screen.findByText('Example drive')).toBeInTheDocument();
    await user.click(within(screen.getByLabelText('Cloud drives')).getByRole('button', { name: /^connect$/i }));
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://example.com/authorize?state=one'));
    expect(await screen.findByText(/finish signing in/i)).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText(/connected as ada@example.com/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /browse files/i }));
    expect(await screen.findByText('Still.png')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^import still.png$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('api/projects/trip/cloud/drive/file-1'));
  });

  it('shows connection state and disconnects an account', async () => {
    let connected = true;
    const del = vi.fn(async () => {
      connected = false;
    });
    const api = baseClient({
      get: async (path: string) => {
        if (path === 'api/cloud') {
          return { providers: [provider(connected ? { label: 'ada@example.com', connectedAt: 1 } : null)] };
        }
        return { project: makeProject(), history: [] };
      },
      del,
    });
    const store = setup(api);
    render(<MediaPool store={store} dir="trip" client={api} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /connected/i }));
    await user.click(await screen.findByRole('button', { name: /^disconnect$/i }));
    await waitFor(() => expect(del).toHaveBeenCalledWith('api/cloud/drive'));
    expect(await screen.findByText(/^Not connected$/)).toBeInTheDocument();
  });

  it('stores client credentials before connecting', async () => {
    const put = vi.fn(async () => ({ providers: [provider(null)] }));
    const api = baseClient({
      get: async (path: string) => {
        if (path === 'api/cloud') {
          return { providers: [{ ...provider(null), configured: false }] };
        }
        return { project: makeProject(), history: [] };
      },
      put,
    });
    const store = setup(api);
    render(<MediaPool store={store} dir="trip" client={api} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /connected/i }));
    await user.click(await screen.findByRole('button', { name: /set up application/i }));
    await user.type(screen.getByLabelText(/^client id$/i), 'client-123');
    await user.type(screen.getByLabelText(/client secret/i), 'secret-456');
    await user.click(screen.getByRole('button', { name: /save application/i }));
    await waitFor(() =>
      expect(put).toHaveBeenCalledWith('api/cloud/drive/config', { clientId: 'client-123', clientSecret: 'secret-456' }),
    );
    expect(await screen.findByText(/ready to connect/i)).toBeInTheDocument();
  });
});
