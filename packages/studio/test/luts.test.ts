import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { boot, call, createProject, stop, type Boot } from './helpers.js';

let studio: Boot;
let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint luts '));
});

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

const CUBE = ['TITLE "Half"', 'LUT_3D_SIZE 2', ...Array.from({ length: 8 }, () => '0.5 0.5 0.5')].join('\n');

function upload(target: Boot, path: string, file: string): Promise<{ status: number; body: any }> {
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
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: body === '' ? null : JSON.parse(body) }));
      },
    );
    req.on('error', reject);
    createReadStream(file).pipe(req);
  });
}

describe('project luts', () => {
  it('uploads, records and serves a .cube LUT', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const source = join(root, 'Half.cube');
    await writeFile(source, CUBE);
    const response = await upload(studio, 'api/projects/trip/luts?name=Half.cube', source);
    expect(response.status).toBe(201);
    expect(response.body.lut).toMatchObject({ name: 'Half', size: 2, path: expect.stringMatching(/^luts\/lut_[^/]+\.cube$/) });
    const lut = response.body.lut;
    const listed = await call(studio, 'GET', 'api/projects/trip');
    expect(listed.body.project.luts).toHaveLength(1);
    const file = await fetch(`${studio.studio.url}api/projects/trip/luts/${lut.id}`, { headers: { cookie: studio.cookie } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await file.text()).toBe(CUBE);
  });

  it('refuses a non-cube upload and an unknown lut id', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const source = join(root, 'notes.txt');
    await writeFile(source, 'hello');
    const bad = await upload(studio, 'api/projects/trip/luts?name=notes.txt', source);
    expect(bad.status).toBe(400);
    const missing = await call(studio, 'GET', 'api/projects/trip/luts/lut_missing');
    expect(missing.status).toBe(400);
  });
});
