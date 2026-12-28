// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it } from 'vitest';
import { fireEvent, renderHook, waitFor } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { useShortcuts, type EditorShortcutCommands } from '../src/app/useShortcuts.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

function setup(playhead = 2, locked = false) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  const paths: string[] = [];
  const project = makeProject({ tracks: [makeTrack({ locked, clips: [makeClip({ start: 0, duration: 4 })] })] });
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
  const calls: string[] = [];
  const command = (name: string) => () => { calls.push(name); };
  const commands: EditorShortcutCommands = {
    newProject: command('new'),
    openProject: command('open'),
    importMedia: command('import'),
    exportProject: command('export'),
    saveProject: command('save'),
    projectSettings: command('settings'),
    preferences: command('preferences'),
    keyboardShortcuts: command('shortcuts'),
    copy: command('copy'),
    cut: command('cut'),
    paste: command('paste'),
    duplicate: command('duplicate'),
    rippleDelete: command('ripple'),
    closeGap: command('close-gap'),
    toggleFullscreen: command('fullscreen'),
    timeRemap: command('time-remap'),
    stop: command('stop'),
  };
  renderHook(() => useShortcuts(store, commands));
  return { store, ops, paths, calls };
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

  it('routes file and edit commands to the editor', () => {
    const { calls, store } = setup();
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'o', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'i', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'e', ctrlKey: true });
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    fireEvent.keyDown(window, { key: '<', code: 'Comma', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { key: 't', ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'x', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'v', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Delete', shiftKey: true });
    fireEvent.keyDown(window, { key: 'Delete', altKey: true });
    fireEvent.keyDown(window, { key: 'Enter', altKey: true });
    fireEvent.keyDown(window, { key: '/', ctrlKey: true });
    expect(calls).toEqual([
      'new',
      'open',
      'import',
      'export',
      'save',
      'preferences',
      'shortcuts',
      'time-remap',
      'copy',
      'cut',
      'paste',
      'duplicate',
      'ripple',
      'close-gap',
      'fullscreen',
      'stop',
    ]);
    expect(store.getState().playhead).toBe(2);
  });

  it('does not split or delete a clip on a locked track', async () => {
    const { ops } = setup(2, true);
    fireEvent.keyDown(window, { key: 's' });
    fireEvent.keyDown(window, { key: 'Delete' });
    await Promise.resolve();
    expect(ops).toEqual([]);
  });

  it('leaves keys to open menus and dialogs', () => {
    const { store } = setup(1);
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);
    fireEvent.keyDown(window, { key: ' ' });
    expect(store.getState().playing).toBe(false);
    menu.remove();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    fireEvent.keyDown(window, { key: ' ' });
    expect(store.getState().playing).toBe(false);
    dialog.remove();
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
