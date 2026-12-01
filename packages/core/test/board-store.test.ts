import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBoard } from '@mintdit/schema';
import { afterEach, expect, it } from 'vitest';
import { ProjectStore, type AssetProbe } from '../src/index.js';

const probe = async (): Promise<AssetProbe> => ({ kind: 'image', duration: null, width: 10, height: 10, hasAudio: false });
const parents: string[] = [];

afterEach(async () => {
  for (const parent of parents.splice(0)) await rm(parent, { recursive: true, force: true });
});

async function store(): Promise<{ store: ProjectStore; dir: string }> {
  const parent = await mkdtemp(join(tmpdir(), 'mintdit-board-'));
  parents.push(parent);
  const dir = join(parent, 'film');
  return { store: await ProjectStore.open(dir, { probe }), dir };
}

it('returns an empty board until one is saved', async () => {
  const { store: s } = await store();
  const board = await s.readBoard();
  expect(board).toMatchObject({ version: 1, revision: 0, nodes: [], edges: [] });
  await s.close();
});

it('saves a board atomically and increments its revision', async () => {
  const { store: s } = await store();
  const first = await s.saveBoard({
    ...createBoard(),
    nodes: [{ id: 'nod_a', kind: 'note', x: 10, y: 20, w: 280, h: 180, text: 'Idea', color: 'amber' }],
  });
  expect(first.revision).toBe(1);
  const second = await s.saveBoard({ ...first, name: 'Second' }, first.revision);
  expect(second).toMatchObject({ revision: 2, name: 'Second' });
  expect((await s.readBoard()).name).toBe('Second');
  await s.close();
});

it('refuses a stale board revision', async () => {
  const { store: s } = await store();
  const first = await s.saveBoard(createBoard());
  await s.saveBoard(first, first.revision);
  await expect(s.saveBoard(first, first.revision)).rejects.toMatchObject({ code: 'STALE_REVISION' });
  await s.close();
});