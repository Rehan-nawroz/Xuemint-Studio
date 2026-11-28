// @vitest-environment jsdom
import './setup.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SCHEMA_VERSION, parseProject } from '@mintdit/schema';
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
    get: async () => projectPayload(),
    post: async () => projectPayload(),
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
}

beforeEach(() => {
  window.location.hash = '#/';
});

describe('App routes', () => {
  it('parses the hash route', () => {
    expect(parseHash('#/')).toEqual({ name: 'home' });
    expect(parseHash('#/p/trip%202')).toEqual({ name: 'project', dir: 'trip 2' });
    expect(parseHash('#/elsewhere')).toEqual({ name: 'home' });
  });

  it('shows the project home at the root route', () => {
    render(<App client={client()} />);
    expect(screen.getByRole('heading', { name: /projects/i })).toBeInTheDocument();
  });

  it('opens the editor shell for a project route', async () => {
    window.location.hash = '#/p/trip';
    render(<App client={client()} />);
    expect(await screen.findByText('Trip')).toBeInTheDocument();
    expect(screen.getByTestId('media-placeholder')).toBeInTheDocument();
    expect(screen.getByTestId('stage-placeholder')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-placeholder')).toBeInTheDocument();
  });
});
