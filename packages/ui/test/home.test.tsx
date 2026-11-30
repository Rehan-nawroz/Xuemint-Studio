// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectSummary } from '@mintdit/schema';
import type { StudioApi } from '../src/api/client.js';
import { Home } from '../src/pages/Home.js';

function summary(dir = 'trip', name = 'Trip'): ProjectSummary {
  return {
    id: `prj_${dir}`,
    dir,
    name,
    revision: 0,
    duration: 12,
    tracks: 2,
    clips: 1,
    updatedAt: new Date(0).toISOString(),
    hasCover: false,
  };
}

type Options = {
  projects?: ProjectSummary[];
  created?: ProjectSummary;
  post?: (path: string, body?: unknown) => Promise<unknown>;
  del?: (path: string) => Promise<void>;
};

function fakeClient(options: Options = {}): StudioApi {
  return {
    get: async () => ({ projects: options.projects ?? [] }),
    post: options.post ?? (async () => ({ project: options.created ?? summary() })),
    del: options.del ?? (async () => undefined),
    sse: () => () => {},
  } as StudioApi;
}

beforeEach(() => {
  window.location.hash = '#/';
});

describe('project home', () => {
  it('creates a film at the chosen shape and opens it', async () => {
    const user = userEvent.setup();
    const post = vi.fn(async () => ({ project: summary('trip', 'Trip') }));
    render(<Home client={fakeClient({ post })} />);
    const start = screen.getByRole('region', { name: /start a film/i });

    await user.selectOptions(within(start).getByLabelText(/aspect ratio/i), '4:5');
    await user.click(within(start).getByRole('button', { name: /^new film$/i }));

    expect(post).toHaveBeenCalledWith('api/projects', {
      name: 'Untitled',
      width: 1024,
      height: 1280,
      fps: 25,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.location.hash).toBe('#/p/trip');
  });

  it('lists the projects and shows the empty state', async () => {
    const { unmount } = render(<Home client={fakeClient()} />);
    expect(await screen.findByText(/no films yet/i)).toBeInTheDocument();
    unmount();

    render(<Home client={fakeClient({ projects: [summary('trip', 'Trip'), summary('demo', 'Demo')] })} />);
    expect(await screen.findByText('Trip')).toBeInTheDocument();
    expect(screen.getByText('Demo')).toBeInTheDocument();
  });

  it('asks for the project name before deleting it', async () => {
    const user = userEvent.setup();
    const remove = vi.fn(async () => undefined);
    render(<Home client={fakeClient({ projects: [summary()], del: remove })} />);
    await screen.findByText('Trip');
    await user.click(screen.getByRole('button', { name: /delete trip/i }));
    const dialog = screen.getByRole('dialog', { name: /delete project/i });
    await user.type(within(dialog).getByLabelText(/to confirm/i), 'Trip');
    await user.click(within(dialog).getByRole('button', { name: /^delete$/i }));
    expect(remove).toHaveBeenCalledWith('api/projects/trip');
  });
});
