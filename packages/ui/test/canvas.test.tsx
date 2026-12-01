// @vitest-environment jsdom
import './setup.js';
import { expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createBoard } from '@mintdit/schema';
import { createEditorStore } from '../src/store/editor.js';
import { CanvasWorkspace } from '../src/canvas/CanvasWorkspace.js';
import type { StudioApi } from '../src/api/client.js';
import { makeProject } from './project-fixtures.js';

it('marks an asset node whose media left the project', async () => {
  const board = createBoard();
  board.nodes.push({ id: 'nod_lost', kind: 'asset', x: 10, y: 10, w: 240, h: 160, assetId: 'ast_gone', caption: 'Lost take' });
  const client = { get: async () => board, put: async () => board, del: async () => undefined, sse: () => () => {} } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  expect(await screen.findByText('Missing media')).toBeInTheDocument();
  expect(screen.getByText('The media file is no longer in this project.')).toBeInTheDocument();
});

it('loads an empty board, adds a note and autosaves it', async () => {
  let saved: unknown = null;
  const client = {
    get: async () => createBoard(),
    put: async (_path: string, body: unknown) => {
      saved = body;
      const document = (body as { board: ReturnType<typeof createBoard> }).board;
      return { ...document, revision: document.revision + 1, updatedAt: new Date().toISOString() };
    },
    del: async () => undefined,
    sse: () => () => {},
  } as StudioApi;
  const store = createEditorStore(client);
  store.setState({ status: 'ready', project: makeProject() });
  render(<CanvasWorkspace store={store} dir="trip" onInsertAsset={() => {}} />);
  expect(await screen.findByText('Start with a thought')).toBeInTheDocument();
  await userEvent.setup().click(screen.getAllByRole('button', { name: 'Add note' })[0]!);
  expect(await screen.findByText('New note')).toBeInTheDocument();
  await waitFor(() => expect(saved).not.toBeNull(), { timeout: 2500 });
  const body = saved as { board: { nodes: Array<{ kind: string }> }; baseRevision: number };
  expect(body.baseRevision).toBe(0);
  expect(body.board.nodes[0]?.kind).toBe('note');
});