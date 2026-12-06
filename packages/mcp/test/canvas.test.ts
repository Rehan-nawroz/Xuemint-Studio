import { describe, expect, it } from 'vitest';
import { createBoard } from '@xuemint/schema';
import { applyCanvasSteps } from '../src/canvas.js';

describe('applyCanvasSteps', () => {
  it('adds cards, then wires and updates them by id', () => {
    const board = createBoard('2026-01-01T00:00:00.000Z');
    const first = applyCanvasSteps(board, [
      { op: 'add', kind: 'note', text: 'Opening idea' },
      { op: 'add', kind: 'shot', title: 'Harbour', description: 'Wide at dawn' },
    ]);

    expect(first.nodes).toHaveLength(2);
    expect(first.nodes[0]).toMatchObject({ kind: 'note', text: 'Opening idea' });
    expect(first.nodes[1]).toMatchObject({ kind: 'shot', title: 'Harbour', status: 'idea' });
    /* A second card lands below the first so a batch reads as a column. */
    expect(first.nodes[1]!.y).toBeGreaterThan(first.nodes[0]!.y);

    const [note, shot] = first.nodes;
    const second = applyCanvasSteps(first, [
      { op: 'update', id: shot!.id, status: 'ready' },
      { op: 'wire', from: note!.id, to: shot!.id, label: 'sets up' },
    ]);

    expect(second.nodes.find((node) => node.id === shot!.id)).toMatchObject({ status: 'ready' });
    expect(second.edges).toEqual([
      expect.objectContaining({ from: note!.id, to: shot!.id, label: 'sets up' }),
    ]);
  });

  it('removes a card and every wire that touched it', () => {
    const board = applyCanvasSteps(createBoard(), [
      { op: 'add', kind: 'note', text: 'One' },
      { op: 'add', kind: 'link', url: 'https://example.com' },
    ]);
    const [note, link] = board.nodes;
    const wired = applyCanvasSteps(board, [{ op: 'wire', from: note!.id, to: link!.id }]);
    expect(wired.edges).toHaveLength(1);

    const removed = applyCanvasSteps(wired, [{ op: 'remove', id: link!.id }]);
    expect(removed.nodes.map((node) => node.id)).toEqual([note!.id]);
    expect(removed.edges).toHaveLength(0);
  });

  it('refuses a step that names a card the board does not have', () => {
    expect(() => applyCanvasSteps(createBoard(), [{ op: 'update', id: 'nod_missing', text: 'x' }]))
      .toThrowError(/No node is on the board/);
    expect(() => applyCanvasSteps(createBoard(), [{ op: 'wire', from: 'nod_a', to: 'nod_b' }]))
      .toThrowError(/No node is on the board/);
  });

  it('refuses a card that would not fit the board schema', () => {
    expect(() => applyCanvasSteps(createBoard(), [{ op: 'add', kind: 'link' } as never]))
      .toThrowError(/not valid/);
  });

  it('keeps the board revision untouched so the store owns it', () => {
    const board = createBoard('2026-01-01T00:00:00.000Z');
    const next = applyCanvasSteps({ ...board, revision: 4 }, [{ op: 'add', kind: 'note', text: 'x' }]);
    expect(next.revision).toBe(4);
  });
});