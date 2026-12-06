import { appendFile, copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';
import { makeClip } from './media-fixtures.js';

let studio: Boot;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint assets '));
});

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

function upload(target: Boot, path: string, file: string, options: { headers?: Record<string, string> } = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${target.studio.url}${path}`,
      {
        method: 'PUT',
        headers: {
          cookie: target.cookie,
          'x-xuemint-studio': '1',
          'content-type': 'application/octet-stream',
          'transfer-encoding': 'chunked',
          ...options.headers,
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: body === '' ? null : JSON.parse(body) }));
      },
    );
    req.on('error', reject);
    createReadStream(file).pipe(req);
  });
}

describe('asset uploads', () => {
  it('streams an upload into an asset', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const tone = join(root, 'tone.mp3');
    await makeClip(tone, 'audio');
    const response = await upload(studio, 'api/projects/trip/assets?name=tone.mp3', tone);
    expect(response.status).toBe(201);
    expect(response.body.asset).toMatchObject({ kind: 'audio', hasAudio: true });
    expect(response.body.asset.path).toMatch(/^assets\/ast_[^/]+\.mp3$/);
    const assets = await call(studio, 'GET', 'api/projects/trip');
    expect(assets.body.project.assets).toHaveLength(1);
  });

  it('keeps a traversal name inside assets', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const tone = join(root, 'tone.mp3');
    await makeClip(tone, 'audio');
    const response = await upload(studio, `api/projects/trip/assets?name=${encodeURIComponent('../../evil.mp3')}`, tone);
    expect(response.status).toBe(201);
    const path = join(studio.root, 'trip', response.body.asset.path);
    expect(path.startsWith(join(studio.root, 'trip', 'assets'))).toBe(true);
    expect((await stat(path)).isFile()).toBe(true);
  });

  it('streams a 64 MB file without holding it in memory', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const video = join(root, 'big.mp4');
    await makeClip(video, 'video');
    await appendFile(video, Buffer.alloc(64 * 1024 * 1024));
    const before = process.memoryUsage().heapUsed;
    const response = await upload(studio, 'api/projects/trip/assets?name=big.mp4', video);
    const growth = process.memoryUsage().heapUsed - before;
    expect(response.status).toBe(201);
    expect(growth).toBeLessThan(40 * 1024 * 1024);
  }, 120_000);
});
