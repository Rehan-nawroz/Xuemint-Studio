import { afterEach, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let target: Boot | undefined;

afterEach(async () => {
  if (target !== undefined) await stop(target);
  target = undefined;
});

it('starts empty and saves a board with a new revision', async () => {
  target = await boot();
  await createProject(target);
  const empty = await call(target, 'GET', 'api/projects/trip/board');
  expect(empty.status).toBe(200);
  expect(empty.body).toMatchObject({ version: 1, revision: 0, nodes: [], edges: [] });

  const saved = await call(target, 'PUT', 'api/projects/trip/board', {
    board: { ...empty.body, nodes: [{ id: 'nod_a', kind: 'note', x: 10, y: 20, w: 240, h: 160, text: 'Idea', color: 'amber' }] },
    baseRevision: 0,
  });
  expect(saved.status).toBe(200);
  expect(saved.body.revision).toBe(1);
  expect(saved.body.nodes).toHaveLength(1);
});

it('refuses a stale board revision', async () => {
  target = await boot();
  await createProject(target);
  const empty = await call(target, 'GET', 'api/projects/trip/board');
  const body = { ...empty.body, name: 'Board' };
  await call(target, 'PUT', 'api/projects/trip/board', { board: body, baseRevision: 0 });
  const stale = await call(target, 'PUT', 'api/projects/trip/board', { board: body, baseRevision: 0 });
  expect(stale.status).toBe(409);
  expect(stale.body.error.code).toBe('STALE_REVISION');
});