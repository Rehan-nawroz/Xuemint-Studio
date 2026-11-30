import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markTrashPending, sweepTrash } from '../src/routes/projects.js';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let studio: Boot;

beforeEach(async () => {
  studio = await boot();
});

afterEach(async () => {
  await stop(studio);
});

describe('project home API', () => {
  it('refuses a cover for a film with no picture', async () => {
    await createProject(studio, 'Empty');
    const cover = await call(studio, 'GET', 'api/projects/empty/cover');
    expect(cover.status).toBe(404);
    expect(cover.body).toMatchObject({ error: { code: 'COVER_UNAVAILABLE' } });
  });

  it('moves a deleted project to the trash', async () => {
    await createProject(studio, 'Trip');
    expect((await call(studio, 'DELETE', 'api/projects/trip')).status).toBe(204);
    expect((await call(studio, 'GET', 'api/projects/trip')).status).toBe(404);
    expect(readdirSync(join(studio.root, '.trash'))).toHaveLength(1);
  });

  it('keeps a folder that cannot move yet out of the library', async () => {
    await createProject(studio, 'Busy');
    const dir = join(studio.root, 'busy');
    await markTrashPending(dir);

    const list = await call(studio, 'GET', 'api/projects');
    expect(list.body.projects).toEqual([]);
    expect((await call(studio, 'GET', 'api/projects/busy/cover')).status).toBe(404);

    expect(await sweepTrash(studio.root)).toBe(0);
    expect(readdirSync(join(studio.root, '.trash'))).toHaveLength(1);
    expect(readdirSync(studio.root)).not.toContain('busy');
  });

  it('reports a cover as unavailable after the project is gone', async () => {
    await createProject(studio, 'Gone');
    await call(studio, 'DELETE', 'api/projects/gone');
    const cover = await call(studio, 'GET', 'api/projects/gone/cover');
    expect(cover.status).toBe(404);
    expect(cover.body).toMatchObject({ error: { code: 'PROJECT_NOT_FOUND' } });
  });
});
