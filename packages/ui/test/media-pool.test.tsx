// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createEditorStore } from '../src/store/editor.js';
import { MediaPool } from '../src/media/MediaPool.js';
import type { StudioApi } from '../src/api/client.js';
import type { Asset, Project } from '@xuemint/schema';
import { makeProject } from './project-fixtures.js';

const audio: Asset = { id: 'ast_a', kind: 'audio', path: 'assets/tone.mp3', duration: 8, width: null, height: null, hasAudio: true };

function projectWithAudio(): Project {
  return makeProject({ assets: [...makeProject().assets, audio] });
}

function fakeClient(initial = projectWithAudio()) {
  const ops: Array<{ op: string; args: Record<string, unknown> }> = [];
  let project = initial;
  const client = {
    get: async () => ({ project, history: [] }),
    post: async (_path: string, body?: unknown) => {
      ops.push(...(body as { ops: typeof ops }).ops);
      return { project, history: [] };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, ops, setProject(next: Project) { project = next; } };
}

describe('MediaPool', () => {
  it('adds a new audio track when none exists', async () => {
    const fake = fakeClient();
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project: projectWithAudio(), playhead: 0 });
    render(<MediaPool store={store} dir="trip" />);
    await userEvent.setup().click(screen.getByRole('button', { name: /add tone.mp3/i }));
    expect(fake.ops[0]).toMatchObject({ op: 'track.add', args: { kind: 'audio' } });
    expect(fake.ops[1]).toMatchObject({ op: 'clip.add', args: { assetId: 'ast_a', start: 0, duration: 8 } });
  });

  it('uploads a file and shows its progress', async () => {
    const fake = fakeClient();
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project: projectWithAudio(), playhead: 0 });
    const upload = vi.fn(async (_file: File, onProgress: (percent: number) => void) => {
      onProgress(50);
      fake.setProject(makeProject({ assets: [...projectWithAudio().assets, { ...audio, id: 'ast_new', path: 'assets/new.mp3' }] }));
      return { ...audio, id: 'ast_new', path: 'assets/new.mp3' };
    });
    render(<MediaPool store={store} dir="trip" upload={upload} />);
    await userEvent.setup().upload(screen.getByLabelText(/upload/i), new File(['tone'], 'new.mp3', { type: 'audio/mpeg' }));
    await waitFor(() => expect(upload).toHaveBeenCalled());
    expect(await screen.findByText(/new\.mp3/)).toBeInTheDocument();
  });

  it('adds several selected assets together', async () => {
    const fake = fakeClient();
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project: projectWithAudio(), playhead: 0 });
    const insertMany = vi.fn();
    render(<MediaPool store={store} dir="trip" onInsertMany={insertMany} />);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Select ast_v.mp4'));
    await user.click(screen.getByLabelText('Select tone.mp3'));
    await user.click(screen.getByRole('button', { name: /add selected \(2\)/i }));
    expect(insertMany).toHaveBeenCalledTimes(1);
    expect(insertMany.mock.calls[0]?.[0].map((asset: Asset) => asset.id)).toEqual(['ast_v', 'ast_a']);
  });
  it('removes an asset only after confirming', async () => {
    const fake = fakeClient();
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project: projectWithAudio(), playhead: 0 });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<MediaPool store={store} dir="trip" />);
    await userEvent.setup().click(screen.getByRole('button', { name: /delete tone\.mp3/i }));
    expect(confirm).toHaveBeenCalled();
    expect(fake.ops[0]).toEqual({ op: 'asset.remove', args: { assetId: 'ast_a', force: true } });
    confirm.mockRestore();
  });
});