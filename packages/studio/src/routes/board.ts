import type { ProjectStore } from '@mintdit/core';
import { MintditError, parseBoard } from '@mintdit/schema';

/** Read the one board that belongs to this project. */
export function readBoard(store: ProjectStore) {
  return store.readBoard();
}

/** Save the board with an optional base revision; the store enforces the lock and conflict rule. */
export async function writeBoard(store: ProjectStore, input: unknown) {
  const body = (input ?? {}) as { board?: unknown; baseRevision?: unknown };
  if (body.board === undefined) throw new MintditError('INVALID_ARGS', 'A board document is required.');
  const board = parseBoard(body.board);
  const base = body.baseRevision === undefined ? board.revision : Number(body.baseRevision);
  if (!Number.isInteger(base) || base < 0) throw new MintditError('INVALID_ARGS', 'The base revision must be a whole number.');
  return store.saveBoard(board, base);
}