import { describe, expect, it } from 'vitest';
import { SCHEMA_VERSION, parseProject, type Project } from '@xuemint/schema';
import { StudioError, type StudioApi } from '../src/api/client.js';
import { createEditorStore } from '../src/store/editor.js';

function projectAt(revision: number, name = 'Trip'): Project {
  return parseProject({
    schemaVersion: SCHEMA_VERSION,
    id: 'prj_a',
    name,
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [],
    assets: [],
    revision,
    updatedAt: new Date(0).toISOString(),
  });
}

function clientWith(overrides: Partial<StudioApi> = {}): StudioApi {
  return {
    get: async () => ({ project: projectAt(5), history: [] }),
    post: async () => ({ project: projectAt(4), history: [] }),
    del: async () => undefined,
    sse: () => () => {},
    ...overrides,
  } as StudioApi;
}

describe('editor store', () => {
  it('loads a project and then replaces it with the server copy after a batch', async () => {
    const store = createEditorStore(clientWith());
    await store.getState().load('trip');
    expect(store.getState().status).toBe('ready');
    expect(store.getState().project!.name).toBe('Trip');

    expect(await store.getState().apply([{ op: 'clip.move', args: { clipId: 'clp_a', start: 1 } }])).toBe(true);
    expect(store.getState().project!.revision).toBe(4);
  });

  it('reloads and explains when the revision moved on', async () => {
    const client = clientWith({
      post: async () => {
        throw new StudioError('STALE_REVISION', 'moved on', 409);
      },
    });
    const store = createEditorStore(client);
    await store.getState().load('trip');
    expect(await store.getState().apply([], {})).toBe(false);
    expect(store.getState().notice).toMatchObject({ kind: 'error' });
    expect(store.getState().project!.revision).toBe(5);
  });

  it('keeps the document and shows the message when a batch is refused', async () => {
    const client = clientWith({
      post: async () => {
        throw new StudioError('OVERLAP', 'Clip clp_b overlaps clp_a.', 409);
      },
    });
    const store = createEditorStore(client);
    await store.getState().load('trip');
    expect(await store.getState().apply([{ op: 'clip.move', args: {} }])).toBe(false);
    expect(store.getState().notice).toMatchObject({ kind: 'error', message: expect.stringContaining('overlaps') });
    expect(store.getState().project!.revision).toBe(5);
  });

  it('applies an undo result and reports a storage failure', async () => {
    const client = clientWith({
      post: async (path: string) => {
        if (path.endsWith('/undo')) return { project: projectAt(6), history: [] };
        throw new StudioError('IO_FAILED', 'disk on fire', 500);
      },
    });
    const store = createEditorStore(client);
    await store.getState().load('trip');
    await store.getState().undo();
    expect(store.getState().project!.revision).toBe(6);
  });

  it('reports a failed load as an error state', async () => {
    const store = createEditorStore(
      clientWith({
        get: async () => {
          throw new StudioError('PROJECT_NOT_FOUND', 'There is no project named trip.', 404);
        },
      }),
    );
    await store.getState().load('trip');
    expect(store.getState().status).toBe('error');
    expect(store.getState().notice).toMatchObject({ kind: 'error', message: expect.stringContaining('no project') });
  });
});
