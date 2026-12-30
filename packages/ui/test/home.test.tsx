// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProjectSummary } from '@xuemint/schema';
import type { StudioApi } from '../src/api/client.js';
import { Home } from '../src/pages/Home.js';
import { FILM_FORMATS } from '../src/app/film-formats.js';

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

    await user.click(within(start).getByRole('button', { name: /aspect ratio/i }));
    await user.click(screen.getByRole('option', { name: /^4:5/ }));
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

  it('lists every aspect ratio in a themed list and closes on Escape', async () => {
    const user = userEvent.setup();
    render(<Home client={fakeClient()} />);
    const start = screen.getByRole('region', { name: /start a film/i });
    const trigger = within(start).getByRole('button', { name: /aspect ratio/i });

    await user.click(trigger);

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(FILM_FORMATS.length);
    expect(screen.getByRole('option', { name: /^16:9/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: /^21:9/ })).toHaveTextContent('2560×1080');

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger).toHaveTextContent('16:9 · Widescreen');
  });

  it('lists the projects and shows the empty state', async () => {
    const { unmount } = render(<Home client={fakeClient()} />);
    expect(await screen.findByText(/no films yet/i)).toBeInTheDocument();
    unmount();

    render(<Home client={fakeClient({ projects: [summary('trip', 'Trip'), summary('demo', 'Demo')] })} />);
    expect(await screen.findByText('Trip')).toBeInTheDocument();
    expect(screen.getByText('Demo')).toBeInTheDocument();
  });

  it('features the most recently edited film with a continue editing card', async () => {
    const older = { ...summary('older', 'Older cut'), updatedAt: new Date('2026-01-01T00:00:00Z').toISOString() };
    const newer = { ...summary('newer', 'Newer cut'), updatedAt: new Date('2026-02-01T00:00:00Z').toISOString() };
    render(<Home client={fakeClient({ projects: [older, newer] })} />);

    const cards = await screen.findAllByRole('article');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('Newer cut');
    expect(cards[0]).toHaveTextContent(/continue editing/i);
    expect(cards[1]).toHaveTextContent('Older cut');
  });

  it('confirms with a yes/no dialog before deleting a project', async () => {
    const user = userEvent.setup();
    const remove = vi.fn(async () => undefined);
    render(<Home client={fakeClient({ projects: [summary()], del: remove })} />);
    await screen.findByText('Trip');
    await user.click(screen.getByRole('button', { name: /delete trip/i }));

    const dialog = screen.getByRole('dialog', { name: /delete project/i });
    expect(dialog).toHaveTextContent(/are you sure you want to delete/i);
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^cancel$/i })).toBeEnabled();
    expect(within(dialog).getByRole('button', { name: /^delete$/i })).toBeEnabled();

    await user.click(within(dialog).getByRole('button', { name: /^delete$/i }));
    expect(remove).toHaveBeenCalledWith('api/projects/trip');
  });

  it('closes the delete dialog without deleting on cancel', async () => {
    const user = userEvent.setup();
    const remove = vi.fn(async () => undefined);
    render(<Home client={fakeClient({ projects: [summary()], del: remove })} />);
    await screen.findByText('Trip');
    await user.click(screen.getByRole('button', { name: /delete trip/i }));

    await user.click(within(screen.getByRole('dialog', { name: /delete project/i })).getByRole('button', { name: /^cancel$/i }));

    expect(screen.queryByRole('dialog', { name: /delete project/i })).not.toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
  });

  it('links to the Privacy Policy and Terms of Use from the footer', async () => {
    render(<Home client={fakeClient()} />);
    await screen.findByText(/no films yet/i);
    expect(screen.getAllByRole('link', { name: 'Privacy Policy' }).some((link) => link.getAttribute('href') === '#/settings/privacy')).toBe(true);
    expect(screen.getAllByRole('link', { name: 'Terms of Use' }).some((link) => link.getAttribute('href') === '#/settings/terms')).toBe(true);
  });

  it('closes the delete dialog on Escape', async () => {
    const user = userEvent.setup();
    const remove = vi.fn(async () => undefined);
    render(<Home client={fakeClient({ projects: [summary()], del: remove })} />);
    await screen.findByText('Trip');
    await user.click(screen.getByRole('button', { name: /delete trip/i }));

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: /delete project/i })).not.toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
  });
});
