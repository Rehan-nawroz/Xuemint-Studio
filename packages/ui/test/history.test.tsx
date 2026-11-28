// @vitest-environment jsdom
import './setup.js';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HistoryPanel } from '../src/history/HistoryPanel.js';
import { createEditorStore } from '../src/store/editor.js';
import { StudioError, type StudioApi } from '../src/api/client.js';
import type { HistorySummary, Project } from '@mintdit/schema';
import { makeClip, makeProject, makeTrack } from './project-fixtures.js';

const HISTORY: HistorySummary[] = [
  { seq: 4, at: '2026-11-29T10:00:00.000Z', author: { kind: 'user', name: 'studio' }, revisionBefore: 3, revisionAfter: 4, ops: [{ op: 'clip.move' }] },
  { seq: 3, at: '2026-11-29T09:00:00.000Z', author: { kind: 'agent', name: 'Mira' }, revisionBefore: 2, revisionAfter: 3, ops: [{ op: 'clip.add' }] },
];

function fakeClient(project: Project = makeProject({ revision: 4 }), options: { stale?: boolean } = {}) {
  const calls: Array<{ method: string; path: string }> = [];
  let current = project;
  const client = {
    get: async (path: string) => {
      calls.push({ method: 'GET', path });
      return { project: current, history: HISTORY };
    },
    post: async (path: string, body?: unknown) => {
      calls.push({ method: 'POST', path });
      if (options.stale === true) throw new StudioError('STALE_REVISION', 'stale', 409);
      if (path.endsWith('/undo')) {
        current = { ...current, revision: current.revision + 1 };
        return { project: current, history: [{ ...HISTORY[0]!, seq: 5, revisionAfter: 5 }, ...HISTORY] };
      }
      void body;
      return { project: current, history: HISTORY };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  return { client, calls, setProject(next: Project) { current = next; } };
}

function renderHistory(project = makeProject({ revision: 4 })) {
  const fake = fakeClient(project);
  const store = createEditorStore(fake.client);
  store.setState({ status: 'ready', project, history: HISTORY });
  render(<HistoryPanel store={store} />);
  return fake;
}

describe('HistoryPanel', () => {
  it('undoes the last entry and shows the newer revision', async () => {
    const fake = renderHistory();
    await userEvent.setup().click(screen.getByRole('button', { name: /undo/i }));
    expect(fake.calls.some((entry) => entry.method === 'POST' && entry.path.endsWith('/undo'))).toBe(true);
    expect(await screen.findByText(/revision 5/i)).toBeInTheDocument();
  });

  it('labels an agent entry with its name', () => {
    renderHistory();
    expect(screen.getByText('agent:Mira')).toBeInTheDocument();
  });
});

describe('stale batches', () => {
  it('never retries a stale batch and offers a reload', async () => {
    const project = makeProject({ revision: 6 });
    const fake = fakeClient({ ...project, revision: 7 }, { stale: true });
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project, history: HISTORY, selection: { trackId: 'trk_v', clipId: 'clp_a' } });
    await store.getState().apply([{ op: 'clip.move', args: { clipId: 'clp_a', start: 1 } }]);
    expect(store.getState().notice!.message).toMatch(/changed on disk/i);
    expect(store.getState().project!.revision).toBe(7);
    expect(store.getState().selection).toEqual({ trackId: 'trk_v', clipId: 'clp_a' });
    expect(fake.calls.filter((entry) => entry.method === 'POST')).toHaveLength(1);
  });

  it('polls only while idle and only changes on a new revision', async () => {
    const fake = fakeClient();
    const store = createEditorStore(fake.client);
    store.setState({ status: 'ready', project: makeProject({ revision: 4 }), playing: true });
    await store.getState().poll();
    expect(fake.calls).toHaveLength(0);
    store.setState({ playing: false });
    await store.getState().poll();
    expect(fake.calls).toHaveLength(1);
    const before = store.getState().project;
    await store.getState().poll();
    expect(store.getState().project).toBe(before);
  });
});
