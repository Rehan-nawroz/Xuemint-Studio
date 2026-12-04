// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { Transport } from '../src/preview/Transport.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function makeStore() {
  const client = { get: async () => ({}), post: async () => ({}), del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject(), playhead: 0 });
  return store;
}

describe('Transport', () => {
  it('steps exactly one frame and seeks to the end', async () => {
    const user = userEvent.setup();
    const store = makeStore();
    render(<Transport store={store} />);
    expect(screen.getByLabelText('Current time')).toHaveTextContent('00:00:00:00');
    await user.click(screen.getByRole('button', { name: 'Next frame' }));
    expect(store.getState().playhead).toBeCloseTo(1 / 30);
    expect(screen.getByLabelText('Current time')).toHaveTextContent('00:00:00:01');
    await user.click(screen.getByRole('button', { name: 'Go to end' }));
    expect(screen.getByLabelText('Current time')).toHaveTextContent('00:00:02:00');
  });

  it('offers full screen when the shell can provide it', async () => {
    const user = userEvent.setup();
    const onFullscreen = vi.fn();
    render(<Transport store={makeStore()} onFullscreen={onFullscreen} />);
    await user.click(screen.getByRole('button', { name: 'Full screen player' }));
    expect(onFullscreen).toHaveBeenCalledOnce();
  });

  it('returns the button to Play when the film runs out', async () => {
    const user = userEvent.setup();
    const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ duration: 0.1 })] })] });
    const client = { get: async () => ({}), post: async () => ({}), del: async () => undefined, sse: () => () => {} } as StudioApi;
    const store = createEditorStore(client);
    store.setState({ status: 'ready', project, playhead: 0 });
    render(<Transport store={store} />);

    await user.click(screen.getByRole('button', { name: 'Play' }));
    /* The clock stops itself at the end; the button must come back to Play, not stay on pause. */
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument());
    expect(store.getState().playing).toBe(false);
    expect(store.getState().playhead).toBeGreaterThan(0);
  });
});
