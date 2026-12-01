import { expect, it } from 'vitest';
import { createBoard, type BoardNode } from '@mintdit/schema';
import { addEdge, addNode, editNode, moveNode, removeNode } from '../src/canvas/board-ops.js';

const note: BoardNode = { id: 'nod_a', kind: 'note', x: 10, y: 20, w: 240, h: 160, text: 'One', color: 'amber' };
const shot: BoardNode = { id: 'nod_b', kind: 'shot', x: 400, y: 20, w: 240, h: 160, title: 'Two', description: '', status: 'idea', assetId: null };

it('adds, edits and moves nodes without mutating the input', () => {
  const board = addNode(createBoard(), note);
  expect(board.nodes).toHaveLength(1);
  expect(moveNode(board, note.id, 55.4, 70.6).nodes[0]).toMatchObject({ x: 55, y: 71 });
  expect(editNode(board, note.id, { text: 'Changed' }).nodes[0]).toMatchObject({ text: 'Changed' });
  expect(board.nodes[0]).toMatchObject({ text: 'One' });
});

it('removes a node and every edge that touched it', () => {
  let board = addNode(addNode(createBoard(), note), shot);
  board = addEdge(board, { id: 'edg_a', from: note.id, to: shot.id, label: 'then' });
  const next = removeNode(board, shot.id);
  expect(next.nodes.map((node) => node.id)).toEqual([note.id]);
  expect(next.edges).toEqual([]);
});

it('refuses self loops, dangling edges and duplicate wires', () => {
  const board = addNode(addNode(createBoard(), note), shot);
  expect(addEdge(board, { id: 'edg_a', from: note.id, to: note.id, label: '' }).edges).toHaveLength(0);
  expect(addEdge(board, { id: 'edg_b', from: note.id, to: 'missing', label: '' }).edges).toHaveLength(0);
  const wired = addEdge(board, { id: 'edg_c', from: note.id, to: shot.id, label: '' });
  expect(addEdge(wired, { id: 'edg_d', from: note.id, to: shot.id, label: '' }).edges).toHaveLength(1);
});