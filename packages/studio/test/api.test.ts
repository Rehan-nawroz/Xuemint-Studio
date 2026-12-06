import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let target: Boot;

beforeEach(async () => {
  target = await boot();
});

afterEach(async () => {
  await stop(target);
});

describe('projects', () => {
  it('creates, lists and reads a project', async () => {
    const created = await call(target, 'POST', 'api/projects', { name: 'Trip', width: 1080, height: 1920, fps: 30 });
    expect(created.status).toBe(201);
    expect(created.body.project).toMatchObject({ dir: 'trip', name: 'Trip', revision: 0, duration: 0, tracks: 2, clips: 0, hasCover: false });

    const listed = await call(target, 'GET', 'api/projects');
    expect(listed.status).toBe(200);
    expect(listed.body.projects.map((project: { dir: string }) => project.dir)).toContain('trip');

    const read = await call(target, 'GET', 'api/projects/trip');
    expect(read.status).toBe(200);
    expect(read.body.project).toMatchObject({ name: 'Trip', width: 1080, height: 1920, fps: 30 });
    expect(read.body.project.tracks.map((track: { kind: string }) => track.kind)).toEqual(['video', 'audio']);
    expect(read.body.history).toEqual([]);
  });

  it('names a second project with the same name apart', async () => {
    await createProject(target, 'Trip');
    const again = await createProject(target, 'Trip');
    expect(again.status).toBe(201);
    expect(again.body.project.dir).toBe('trip-2');
  });

  it('applies two concurrent batches without losing either', async () => {
    await createProject(target);
    const [first, second] = await Promise.all([
      call(target, 'POST', 'api/projects/trip/ops', { ops: [{ op: 'track.add', args: { kind: 'video' } }] }),
      call(target, 'POST', 'api/projects/trip/ops', { ops: [{ op: 'track.add', args: { kind: 'video' } }] }),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const read = await call(target, 'GET', 'api/projects/trip');
    expect(read.body.project.revision).toBe(2);
    expect(read.body.project.tracks).toHaveLength(4);
  });

  it('refuses a stale base revision', async () => {
    await createProject(target);
    const applied = await call(target, 'POST', 'api/projects/trip/ops', {
      ops: [{ op: 'project.update', args: { name: 'First' } }],
      baseRevision: 0,
    });
    expect(applied.status).toBe(200);
    const stale = await call(target, 'POST', 'api/projects/trip/ops', { ops: [], baseRevision: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE_REVISION');
  });

  it('returns history newest first without the before snapshot', async () => {
    await createProject(target);
    await call(target, 'POST', 'api/projects/trip/ops', { ops: [{ op: 'project.update', args: { name: 'One' } }], baseRevision: 0 });
    await call(target, 'POST', 'api/projects/trip/ops', { ops: [{ op: 'project.update', args: { name: 'Two' } }], baseRevision: 1 });

    const limited = await call(target, 'GET', 'api/projects/trip/history?limit=1');
    expect(limited.status).toBe(200);
    expect(limited.body.history).toHaveLength(1);
    expect(limited.body.history[0]).toMatchObject({ revisionAfter: 2, revisionBefore: 1, ops: [{ op: 'project.update' }] });
    expect(limited.body.history[0]).not.toHaveProperty('before');

    const all = await call(target, 'GET', 'api/projects/trip/history');
    expect(all.body.history.map((entry: { seq: number }) => entry.seq)).toEqual([2, 1]);
  });

  it('undoes the last change and advances the revision', async () => {
    await createProject(target);
    await call(target, 'POST', 'api/projects/trip/ops', { ops: [{ op: 'track.add', args: { kind: 'caption' } }], baseRevision: 0 });
    const undone = await call(target, 'POST', 'api/projects/trip/undo');
    expect(undone.status).toBe(200);
    expect(undone.body.project.revision).toBe(2);
    expect(undone.body.project.tracks).toHaveLength(2);

    const redone = await call(target, 'POST', 'api/projects/trip/redo');
    expect(redone.status).toBe(200);
    expect(redone.body.project.tracks).toHaveLength(3);
  });

  it('answers 404 for a project that does not exist', async () => {
    expect((await call(target, 'GET', 'api/projects/nope')).status).toBe(404);
    expect((await call(target, 'POST', 'api/projects/nope/ops', { ops: [{ op: 'project.update', args: { name: 'x' } }] })).status).toBe(404);
  });

  it('reports health and the version', async () => {
    const health = await call(target, 'GET', 'api/health');
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ ok: true, version: '0.0.0' });
  });
});

describe('static files', () => {
  it('explains how to build the UI when uiDir is missing', async () => {
    const page = await call(target, 'GET', '');
    expect(page.status).toBe(503);
    expect(page.text).toContain('pnpm --filter @xuemint/ui build');
  });

  it('serves the built UI with the policy header', async () => {
    const uiDir = await mkdtemp(join(tmpdir(), 'xuemint ui '));
    await mkdir(join(uiDir, 'assets'), { recursive: true });
    await mkdir(join(uiDir, 'brand', 'identity'), { recursive: true });
    await writeFile(join(uiDir, 'index.html'), '<!doctype html><title>Xuemint</title>');
    await writeFile(join(uiDir, 'assets', 'app.js'), 'console.log(1);');
    await writeFile(join(uiDir, 'brand', 'identity', 'mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const built = await boot({ uiDir });
    try {
      const page = await call(built, 'GET', '');
      expect(page.status).toBe(200);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(page.text).toContain('<title>Xuemint</title>');
      const asset = await call(built, 'GET', 'assets/app.js');
      expect(asset.status).toBe(200);
      expect(asset.headers.get('content-type')).toContain('javascript');
      const brand = await call(built, 'GET', 'brand/identity/mark.svg');
      expect(brand.status).toBe(200);
      expect(brand.headers.get('content-type')).toContain('image/svg+xml');
    } finally {
      await stop(built);
      await rm(uiDir, { recursive: true, force: true });
    }
  });
});
