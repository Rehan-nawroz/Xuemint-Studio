import { expect, it } from 'vitest';
import { XuemintError, createBoard, parseBoard, serializeBoard } from '../src/index.js';

const note = {
  id: 'nod_a',
  kind: 'note' as const,
  x: 10,
  y: 20,
  w: 300,
  h: 180,
  text: 'Opening idea',
};

it('creates an empty board with stable defaults', () => {
  const board = createBoard('2026-01-01T00:00:00.000Z');
  expect(board).toMatchObject({ version: 1, revision: 0, nodes: [], edges: [] });
  expect(board.updatedAt).toBe('2026-01-01T00:00:00.000Z');
});

it('parses nodes and edges and round-trips them', () => {
  const board = parseBoard({
    version: 1,
    revision: 2,
    nodes: [note, { id: 'nod_b', kind: 'shot', x: 400, y: 20, title: 'Close up' }],
    edges: [{ id: 'edg_a', from: 'nod_a', to: 'nod_b', label: 'leads to' }],
  });
  expect(board.nodes[1]).toMatchObject({ kind: 'shot', status: 'idea', assetId: null, w: 280, h: 180 });
  expect(parseBoard(JSON.parse(serializeBoard(board)))).toEqual(board);
});

it('keeps generated image and voice drafts with stable defaults', () => {
  const board = parseBoard({
    version: 1,
    nodes: [
      { id: 'nod_img', kind: 'image', x: 0, y: 0, prompt: 'A misty valley' },
      { id: 'nod_voice', kind: 'voice', x: 300, y: 0, text: 'Welcome', voice: 'alloy', assetId: 'ast_voice' },
    ],
  });
  expect(board.nodes[0]).toMatchObject({ kind: 'image', size: '1024x1024', assetId: null, caption: '' });
  expect(board.nodes[1]).toMatchObject({ kind: 'voice', voice: 'alloy', assetId: 'ast_voice' });
});

it('refuses edges that do not connect two nodes', () => {
  expect(() => parseBoard({ version: 1, nodes: [note], edges: [{ id: 'edg_a', from: 'nod_a', to: 'nod_missing' }] })).toThrow(XuemintError);
});

it('refuses duplicate node ids', () => {
  expect(() => parseBoard({ version: 1, nodes: [note, note] })).toThrow(/duplicate node id/);
});

it('refuses a board version it does not know', () => {
  expect(() => parseBoard({ version: 2 })).toThrow(/version 2/);
  try {
    parseBoard({ version: 2 });
  } catch (error) {
    expect((error as XuemintError).code).toBe('UNSUPPORTED_SCHEMA');
  }
});