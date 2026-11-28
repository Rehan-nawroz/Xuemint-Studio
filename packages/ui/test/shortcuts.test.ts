// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, renderHook, waitFor } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { useShortcuts } from '../src/app/useShortcuts.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function setup(playhead = 2) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const paths: string[] = [];
  const project = makeProject({ tracks: [makeTrack({ clips: [makeClip({ start: 0, duration: 4 })] })] });
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (path: string, body?: unknown) => {
      paths.push(path);
      const batch = (body as { ops?: typeof ops }).ops;
      if (batch !== undefined) ops.push(...batch);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
  renderHook(() => useShortcuts(store));
  return { store, ops, paths };
}

describe('useShortcuts', () => {
  it('splits the selected clip with S and removes it with Delete', async () => {
    const { ops } = setup();
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() => expect(ops[0]).toEqual({ op: 'clip.split', args: { clipId: 'clp_a', at: 2 } }));
    fireEvent.keyDown(window, { key: 'Delete' });
    await waitFor(() => expect(ops[1]).toEqual({ op: 'clip.remove', args: { clipId: 'clp_a' } }));
  });

  it('plays with Space and steps one frame with the arrows', () => {
    const { store } = setup(1);
    fireEvent.keyDown(window, { key: ' ' });
    expect(store.getState().playing).toBe(true);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(store.getState().playhead).toBeCloseTo(1 + 1 / 30);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(store.getState().playhead).toBeCloseTo(1);
    fireEvent.keyDown(window, { key: '+' });
    expect(store.getState().zoom).toBeGreaterThan(1);
    fireEvent.keyDown(window, { key: '-' });
    expect(store.getState().zoom).toBeCloseTo(1);
  });

  it('undoes and redoes with the command modifier', async () => {
    const { paths } = setup();
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(paths.some((path) => path.endsWith('/undo'))).toBe(true));
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(paths.some((path) => path.endsWith('/redo'))).toBe(true));
  });

  it('ignores keys typed into a field', () => {
    const { store } = setup(1);
    const input = document.createElement('input');
    document.body.append(input);
    fireEvent.keyDown(input, { key: ' ' });
    expect(store.getState().playing).toBe(false);
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(store.getState().playhead).toBe(1);
    input.remove();
  });
});
