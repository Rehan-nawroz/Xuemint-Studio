import { afterEach, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let target: Boot | undefined;

afterEach(async () => {
  if (target !== undefined) await stop(target);
  target = undefined;
});

it('reports the film summary for a new project', async () => {
  target = await boot();
  await createProject(target);
  const response = await call(target, 'GET', 'api/projects/trip/film');
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({
    width: 1080,
    height: 1920,
    fps: 30,
    duration: 0,
    frames: 0,
    tracks: 2,
    clips: 0,
    missingFiles: [],
  });
  expect(response.body.issues).toContainEqual(expect.objectContaining({ kind: 'empty-project' }));
});

it('refuses a still past the end of the film', async () => {
  target = await boot();
  await createProject(target);
  const response = await call(target, 'POST', 'api/projects/trip/film/still', { at: 12 });
  expect(response.status).toBe(400);
  expect(response.body.error.code).toBe('INVALID_ARGS');
});

it('refuses a contact sheet with too few frames', async () => {
  target = await boot();
  await createProject(target);
  const response = await call(target, 'POST', 'api/projects/trip/film/contact-sheet', { count: 1 });
  expect(response.status).toBe(400);
});