// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Asset, Project } from '@xuemint/schema';
import { createEditorStore } from '../src/store/editor.js';
import { MediaPool } from '../src/media/MediaPool.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

const audio: Asset = { id: 'ast_a', kind: 'audio', path: 'assets/tone.mp3', duration: 8, width: null, height: null, hasAudio: true };

function project(): Project {
  return makeProject({ assets: [...makeProject().assets, audio] });
}

function client(overrides: Partial<StudioApi> = {}): StudioApi {
  let current = project();
  return {
    get: async (path: string) => (path === 'api/projects/trip' ? { project: current, history: [] } : {}),
    post: async () => ({ project: current, history: [] }),
    put: async () => ({}),
    del: async () => undefined,
    sse: () => () => {},
    ...overrides,
  } as StudioApi;
}

function setup(api = client()) {
  const store = createEditorStore(api);
  store.setState({ status: 'ready', project: project(), playhead: 0 });
  return store;
}

describe('media import queue', () => {
  it('imports several files one after another', async () => {
    const api = client();
    const store = setup(api);
    const upload = vi.fn(async (file: File, onProgress: (value: number) => void) => {
      onProgress(100);
      return { ...audio, id: `ast_${file.name}`, path: `assets/${file.name}` };
    });
    render(<MediaPool store={store} dir="trip" client={api} upload={upload} />);
    const files = [new File(['one'], 'one.mp3', { type: 'audio/mpeg' }), new File(['two'], 'two.mp3', { type: 'audio/mpeg' })];
    await userEvent.setup().upload(screen.getByLabelText(/upload media/i), files);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Imported 2 files/)).toBeInTheDocument();
  });

  it('stops a hundred-file queue when cancelled', async () => {
    const api = client();
    const store = setup(api);
    const upload = vi.fn((_file: File, onProgress: (value: number) => void, signal?: AbortSignal) =>
      new Promise<Asset>((_resolve, reject) => {
        onProgress(10);
        signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
      }),
    );
    render(<MediaPool store={store} dir="trip" client={api} upload={upload} />);
    const files = Array.from({ length: 100 }, (_, index) => new File(['x'], `clip-${index}.mp3`, { type: 'audio/mpeg' }));
    await userEvent.setup().upload(screen.getByLabelText(/upload media/i), files);
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    await userEvent.setup().click(await screen.findByRole('button', { name: /^cancel$/i }));
    expect(await screen.findByText(/Import cancelled/)).toBeInTheDocument();
    expect(upload).toHaveBeenCalledTimes(1);
  });
});

describe('media sources', () => {
  it('browses and imports a free library still', async () => {
    const items = [
      { id: 'morning-dune', name: 'Morning dune', kind: 'image', width: 1600, height: 900, duration: null, orientation: 'landscape', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'Warm lines.' },
    ];
    const post = vi.fn(async () => ({ asset: { ...audio, id: 'ast_dune', path: 'assets/morning-dune.png' } }));
    const api = client({
      get: async (path: string) => (path === 'api/library' ? { items } : { project: project(), history: [] }),
      post,
    });
    const store = setup(api);
    render(<MediaPool store={store} dir="trip" client={api} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /free library/i }));
    await user.click(await screen.findByRole('button', { name: /preview morning dune/i }));
    expect(await screen.findByText(/CC0-1.0/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /import to project/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('api/projects/trip/library/morning-dune'));
    expect(await screen.findByText(/Imported morning-dune.png/)).toBeInTheDocument();
  });

  it('connects a stock key and imports a result', async () => {
    const photo = { id: '42', name: 'Quiet street', width: 1600, height: 900, license: 'Stock provider license', credit: 'Photo by Ada' };
    const put = vi.fn(async () => ({}));
    const post = vi.fn(async () => ({ asset: { ...audio, id: 'ast_stock', path: 'assets/street.jpg' } }));
    const api = client({
      get: async (path: string) => {
        if (path === 'api/stock') return { configured: false };
        if (path === 'api/stock/search?q=street') return { items: [photo] };
        return { project: project(), history: [] };
      },
      put,
      post,
    });
    const store = setup(api);
    render(<MediaPool store={store} dir="trip" client={api} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /connected/i }));
    await user.type(await screen.findByLabelText(/stock api key/i), 'a-long-secret-key');
    await user.click(screen.getByRole('button', { name: /^connect$/i }));
    expect(await screen.findByText(/key is connected/i)).toBeInTheDocument();
    expect(put).toHaveBeenCalledWith('api/stock/key', { key: 'a-long-secret-key' });
    await user.type(screen.getByLabelText(/search stock stills/i), 'street');
    await user.click(screen.getByRole('button', { name: /^search$/i }));
    await screen.findByText('Quiet street');
    await user.click(screen.getByRole('button', { name: /^import quiet street$/i }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('api/projects/trip/stock/42'));
    expect(await screen.findByText(/Imported street.jpg/)).toBeInTheDocument();
  });

  it('filters the free library by category, tag and BPM and auditions a sound', async () => {
    const items = [
      { id: 'whoosh-fast', name: 'Fast Whoosh', kind: 'audio', width: null, height: null, duration: 0.6, orientation: 'none', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'A quick whoosh.', tags: ['whoosh', 'fast'], bpm: null, category: 'whoosh', loop: false },
      { id: 'drums-120', name: 'Drums 120', kind: 'audio', width: null, height: null, duration: 4, orientation: 'none', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'A drum loop.', tags: ['drums', 'loop', 'bpm'], bpm: 120, category: 'drums', loop: true },
      { id: 'drums-90', name: 'Drums 90', kind: 'audio', width: null, height: null, duration: 4, orientation: 'none', license: 'CC0-1.0', credit: 'Xuemint Studio seed pack', description: 'A slow drum loop.', tags: ['drums', 'loop', 'bpm'], bpm: 90, category: 'drums', loop: true },
    ];
    const play = vi.fn(async () => undefined);
    const pause = vi.fn();
    const originalPlay = window.HTMLMediaElement.prototype.play;
    const originalPause = window.HTMLMediaElement.prototype.pause;
    window.HTMLMediaElement.prototype.play = play;
    window.HTMLMediaElement.prototype.pause = pause;
    try {
      const api = client({ get: async (path: string) => (path === 'api/library' ? { items } : { project: project(), history: [] }) });
      const store = setup(api);
      render(<MediaPool store={store} dir="trip" client={api} />);
      const user = userEvent.setup();
      await user.click(screen.getByRole('tab', { name: /free library/i }));
      expect(await screen.findByRole('button', { name: /preview fast whoosh/i })).toBeInTheDocument();
      expect(screen.getByText('120 BPM')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Audition Fast Whoosh' }));
      expect(play).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Stop Fast Whoosh' })).toHaveAttribute('aria-pressed', 'true');
      await user.click(screen.getByRole('button', { name: 'Stop Fast Whoosh' }));
      expect(pause).toHaveBeenCalled();

      await user.selectOptions(screen.getByLabelText('Category'), 'drums');
      expect(screen.queryByRole('button', { name: /preview fast whoosh/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /preview drums 120/i })).toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText('Tag'), 'whoosh');
      expect(screen.queryByRole('button', { name: /preview drums 120/i })).not.toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText('Category'), 'all');
      expect(screen.getByRole('button', { name: /preview fast whoosh/i })).toBeInTheDocument();
      await user.selectOptions(screen.getByLabelText('Tag'), 'all');
      fireEvent.change(screen.getByLabelText('BPM min'), { target: { value: '100' } });
      expect(screen.getByRole('button', { name: /preview drums 120/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /preview drums 90/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /preview fast whoosh/i })).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('BPM max'), { target: { value: '100' } });
      expect(screen.queryByRole('button', { name: /preview drums 120/i })).not.toBeInTheDocument();
    } finally {
      window.HTMLMediaElement.prototype.play = originalPlay;
      window.HTMLMediaElement.prototype.pause = originalPause;
    }
  });

  it('hands a project asset to the canvas', async () => {
    const onCanvas = vi.fn();
    const api = client();
    const store = setup(api);
    render(<MediaPool store={store} dir="trip" client={api} onCanvas={onCanvas} />);
    await userEvent.setup().click(screen.getByRole('button', { name: /send ast_v\.mp4 to canvas/i }));
    expect(onCanvas).toHaveBeenCalledWith(expect.objectContaining({ id: 'ast_v' }));
  });
});