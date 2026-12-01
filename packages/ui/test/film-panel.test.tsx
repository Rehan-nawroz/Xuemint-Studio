// @vitest-environment jsdom
import './setup.js';
import { expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { FilmPanel } from '../src/film/FilmPanel.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

const summary = {
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 12,
  frames: 360,
  timecode: '00:00:12:00',
  tracks: 2,
  clips: 3,
  captions: 0,
  transitions: 1,
  missingFiles: [],
  issues: [{ kind: 'empty-project', message: 'Add a clip before rendering.' }],
};

function fakeClient() {
  const posted: Array<{ path: string; body: unknown }> = [];
  const client = {
    get: async (path: string) => path.endsWith('/film') ? summary : { project: makeProject(), history: [] },
    post: async (path: string, body?: unknown) => {
      posted.push({ path, body });
      return { path: '/tmp/still.png' };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, posted };
}

it('shows format, timecode and readiness', async () => {
  const fake = fakeClient();
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project: makeProject(), playhead: 2 });
  render(<FilmPanel store={store} dir="trip" />);
  expect(await screen.findByText('00:00:12:00')).toBeInTheDocument();
  expect(screen.getByText('1920 × 1080')).toBeInTheDocument();
  expect(screen.getByText('Add a clip before rendering.')).toBeInTheDocument();
  expect(screen.getByText('60 / 360')).toBeInTheDocument();
});

it('grabs a still at the playhead', async () => {
  const fake = fakeClient();
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project: makeProject(), playhead: 2 });
  render(<FilmPanel store={store} dir="trip" />);
  await screen.findByText('00:00:12:00');
  await userEvent.setup().click(screen.getByRole('button', { name: 'Grab frame' }));
  await waitFor(() => expect(fake.posted).toHaveLength(1));
  expect(fake.posted[0]).toEqual({ path: 'api/projects/trip/film/still', body: { at: 2, width: 960 } });
  expect(await screen.findByText('Still saved.')).toBeInTheDocument();
});