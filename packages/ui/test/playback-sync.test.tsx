// @vitest-environment jsdom
import './setup.js';
import { afterEach, describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';
import { createEditorStore } from '../src/store/editor.js';
import { Stage } from '../src/preview/Stage.js';
import type { StudioApi } from '../src/api/client.js';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

/**
 * A media element whose seek takes time: the new time only lands when `land` says so, exactly
 * like a browser decoding its way to a frame.
 */
type Fake = { ct: number; seeking: boolean; pending: number; sets: number[]; play: number; pause: number };

const saved = {
  currentTime: Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime'),
  seeking: Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'seeking'),
  play: Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play'),
  pause: Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'pause'),
};

function installMedia(): Fake {
  const fake: Fake = { ct: 0, seeking: false, pending: 0, sets: [], play: 0, pause: 0 };
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get: () => fake.ct,
    set: (value: number) => {
      fake.sets.push(Number(value));
      fake.pending = Number(value);
      fake.seeking = true;
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'seeking', { configurable: true, get: () => fake.seeking });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: () => {
      fake.play += 1;
      return Promise.resolve();
    },
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', {
    configurable: true,
    value: () => {
      fake.pause += 1;
    },
  });
  return fake;
}

/** The decoder reaches the frame it was asked for. */
function land(fake: Fake): void {
  fake.ct = fake.pending;
  fake.seeking = false;
}

afterEach(() => {
  for (const [key, descriptor] of Object.entries(saved)) {
    if (descriptor === undefined) delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>)[key];
    else Object.defineProperty(HTMLMediaElement.prototype, key, descriptor);
  }
});

function storeFor(playing: boolean) {
  const project = makeProject({
    assets: [{ id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 6, width: 1080, height: 1920 }],
    tracks: [makeTrack({ clips: [makeClip({ id: 'clp_a', assetId: 'ast_v', start: 0, duration: 6, in: 0 })] })],
  });
  const client = {
    get: async () => ({}),
    post: async () => ({ project, history: [] }),
    del: async () => undefined,
    sse: () => () => {},
  } as unknown as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project, playhead: 0, playing });
  return store;
}

describe('playback sync', () => {
  it('lets an in-flight seek land instead of restarting it every frame', () => {
    const fake = installMedia();
    const store = storeFor(true);
    render(<Stage store={store} />);
    fake.sets.length = 0;

    act(() => store.getState().seek(1));
    expect(fake.sets).toEqual([1]);

    /* While that seek is still travelling, the moving playhead must not re-target it. */
    act(() => store.getState().seek(1.05));
    act(() => store.getState().seek(1.1));
    expect(fake.sets).toEqual([1]);
    expect(fake.seeking).toBe(true);

    land(fake);
    act(() => store.getState().seek(1.04));
    expect(fake.sets).toEqual([1]);

    /* Once the drift is real again, one correction re-locks the element. */
    act(() => store.getState().seek(1.2));
    expect(fake.sets).toEqual([1, 1.2]);
  });

  it('keeps scrubbing exact while paused', () => {
    const fake = installMedia();
    const store = storeFor(false);
    render(<Stage store={store} />);
    fake.sets.length = 0;

    act(() => store.getState().seek(1));
    expect(fake.sets).toEqual([1]);

    /* Paused, the playhead is the answer: every position is applied, even mid-seek. */
    act(() => store.getState().seek(2.5));
    expect(fake.sets).toEqual([1, 2.5]);

    act(() => store.getState().seek(3));
    expect(fake.sets).toEqual([1, 2.5, 3]);
    expect(fake.play).toBe(0);
  });

  it('warms the clip waiting at a cut to its entrance frame', () => {
    const fake = installMedia();
    /* The picture before the cut is a still, so only the waiting clip touches the media fake. */
    const project = makeProject({
      assets: [
        { id: 'ast_i', kind: 'image', path: 'assets/ast_i.png', duration: 0, width: 320, height: 180, hasAudio: false },
        { id: 'ast_v', kind: 'video', path: 'assets/ast_v.mp4', duration: 6, width: 1080, height: 1920, hasAudio: true },
      ],
      tracks: [
        makeTrack({
          clips: [
            makeClip({ id: 'clp_i', assetId: 'ast_i', start: 0, duration: 2 }),
            makeClip({ id: 'clp_v', assetId: 'ast_v', start: 2, duration: 2, in: 2 }),
          ],
        }),
      ],
    });
    const client = {
      get: async () => ({}),
      post: async () => ({ project, history: [] }),
      del: async () => undefined,
      sse: () => () => {},
    } as unknown as StudioApi;
    const store = createEditorStore(client);
    store.setState({ status: 'ready', project, playhead: 0, playing: true });
    render(<Stage store={store} />);

    /* Held at its entrance, the waiting clip crosses the cut already on its first frame. */
    expect(fake.sets).toEqual([2]);

    land(fake);
    act(() => store.getState().seek(3));
    expect(fake.sets).toEqual([2, 3]);
    expect(fake.play).toBe(1);
  });
});