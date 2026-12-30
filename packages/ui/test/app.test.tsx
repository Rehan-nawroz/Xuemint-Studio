// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SCHEMA_VERSION, parseProject } from '@xuemint/schema';
import { App, parseHash } from '../src/app/App.js';
import type { StudioApi } from '../src/api/client.js';

function projectPayload() {
  return {
    project: parseProject({
      schemaVersion: SCHEMA_VERSION,
      id: 'prj_trip',
      name: 'Trip',
      width: 320,
      height: 180,
      fps: 10,
      background: '#0F1F1B',
      tracks: [],
      assets: [],
      revision: 0,
      updatedAt: new Date(0).toISOString(),
    }),
    history: [],
  };
}

function client(): StudioApi {
  return {
    get: async (path: string) =>
      path === 'api/plugin-catalog'
        ? { catalog: { repository: 'Rehan-nawroz/xuemint-plugins', commit: '0'.repeat(40), fetchedAt: new Date(0).toISOString(), stale: false, offline: false, plugins: [] }, installed: [] }
        : path.endsWith('/film')
          ? { width: 320, height: 180, fps: 10, duration: 0, frames: 0, timecode: '00:00:00:00', tracks: 0, clips: 0, captions: 0, transitions: 0, missingFiles: [], issues: [] }
          : projectPayload(),
    post: async () => projectPayload(),
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
}

function appClient(): StudioApi {
  const base = client();
  return {
    ...base,
    get: (async (path: string) => {
      if (path === 'api/providers') return { providers: [], defaultProvider: undefined, approveDestructive: false, acp: [] };
      if (path === 'api/projects') return { projects: [] };
      return base.get(path);
    }) as StudioApi['get'],
  };
}

beforeEach(() => {
  window.location.hash = '#/';
  window.localStorage.removeItem('xuemint.studio.workspace');
  window.sessionStorage.clear();
});

describe('App routes', () => {
  it('parses the hash route', () => {
    expect(parseHash('#/')).toEqual({ name: 'home' });
    expect(parseHash('#/p/trip%202')).toEqual({ name: 'project', dir: 'trip 2' });
    expect(parseHash('#/settings')).toEqual({ name: 'settings' });
    expect(parseHash('#/settings/privacy')).toEqual({ name: 'settings', section: 'privacy' });
    expect(parseHash('#/settings/terms')).toEqual({ name: 'settings', section: 'terms' });
    expect(parseHash('#/plugins')).toEqual({ name: 'plugins' });
    expect(parseHash('#/elsewhere')).toEqual({ name: 'home' });
  });

  it('shows the project home at the root route', () => {
    render(<App client={client()} />);
    expect(screen.getByRole('heading', { name: /your next cut/i })).toBeInTheDocument();
  });

  it('opens the Privacy Policy from a deep link', async () => {
    window.location.hash = '#/settings/privacy';
    render(<App client={appClient()} />);
    expect(await screen.findByRole('heading', { name: 'Privacy Policy', level: 2 })).toBeInTheDocument();
    expect(screen.getByText(/what stays on your device/i)).toBeInTheDocument();
  });

  it('opens the editor shell for a project route', async () => {
    window.location.hash = '#/p/trip';
    render(<App client={client()} />);
    expect((await screen.findAllByText('Trip')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('media-placeholder')).toBeInTheDocument();
    expect(screen.getByTestId('stage-placeholder')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-placeholder')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Chat with the editor' }));
    expect(screen.getByLabelText(/message/i)).toBeVisible();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close the chat' }));
    expect(screen.getByRole('button', { name: 'Chat with the editor' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByLabelText(/message/i)).not.toBeInTheDocument();
  });

  it('opens the plugin workspace in the editor and returns to the film', async () => {
    window.location.hash = '#/p/trip';
    render(<App client={client()} />);
    await screen.findAllByText('Trip');
    expect(screen.getByLabelText('Media pool')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Plugins' }));

    expect(await screen.findByRole('heading', { name: 'Plugins' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search plugins')).toBeInTheDocument();
    expect(screen.queryByLabelText('Media pool')).not.toBeInTheDocument();
    expect(await screen.findByText(/no plugins in this view/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plugins', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /back to film/i })).toBeInTheDocument();
    expect(screen.queryByTestId('stage-placeholder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('timeline-placeholder')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Media' }));
    expect(await screen.findByLabelText('Media pool')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Plugins' })).not.toBeInTheDocument();
  });

  it('reopens the last workspace after a reload', async () => {
    window.localStorage.setItem('xuemint.studio.workspace', 'plugins');
    window.location.hash = '#/p/trip';
    render(<App client={client()} />);
    await screen.findAllByText('Trip');
    expect(screen.getByRole('heading', { name: 'Plugins' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plugins', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the plugin library at the plugin route', async () => {
    window.location.hash = '#/plugins';
    render(<App client={client()} />);
    expect(await screen.findByRole('heading', { name: 'Plugins' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search plugins')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Library' })).toHaveAttribute('href', '#/');
  });

  it('shows provider settings at the settings route', async () => {
    window.location.hash = '#/settings';
    const api = client();
    api.get = async () => ({ providers: [], defaultProvider: undefined, approveDestructive: false, acp: [] }) as never;
    const user = userEvent.setup();
    render(<App client={api} />);
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    await user.click(await screen.findByRole('tab', { name: /^Providers/ }));
    expect(await screen.findByText(/no provider is configured/i)).toBeInTheDocument();
  });

  it('closes settings back to the film it was opened from', async () => {
    window.location.hash = '#/p/trip';
    const user = userEvent.setup();
    render(<App client={appClient()} />);
    await screen.findAllByText('Trip');
    await user.click(screen.getByRole('button', { name: 'Preferences' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Close settings' }));
    expect(await screen.findByLabelText('Media pool')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/p/trip');
  });

  it('closes settings back to the plugin library it was opened from', async () => {
    window.location.hash = '#/plugins';
    const user = userEvent.setup();
    render(<App client={appClient()} />);
    await screen.findByRole('heading', { name: 'Plugins' });
    const toolbar = screen.getByRole('toolbar', { name: 'Plugin actions' });
    await user.click(within(toolbar).getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Close settings' }));
    expect(await screen.findByLabelText('Search plugins')).toBeInTheDocument();
    expect(window.location.hash).toBe('#/plugins');
  });

  it('falls back to the project library when settings is opened directly', async () => {
    window.location.hash = '#/settings';
    render(<App client={appClient()} />);
    await screen.findByRole('heading', { name: 'Settings' });
    await userEvent.setup().click(screen.getByRole('link', { name: 'Close settings' }));
    expect(await screen.findByRole('heading', { name: /your next cut/i })).toBeInTheDocument();
    expect(window.location.hash).toBe('#/');
  });
});
