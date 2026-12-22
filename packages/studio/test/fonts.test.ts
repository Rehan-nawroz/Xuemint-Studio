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
  root = await mkdtemp(join(tmpdir(), 'xuemint fonts '));
});

afterEach(async () => {
  if (studio !== undefined) await stop(studio);
});

/* Minimal sfnt with one Windows UTF-16BE `name` table record (nameID 1, English). */
function ttf(family: string): Buffer {
  const bytes = Buffer.alloc(family.length * 2);
  for (let i = 0; i < family.length; i++) bytes.writeUInt16BE(family.charCodeAt(i), i * 2);
  const nameHeader = Buffer.alloc(6);
  nameHeader.writeUInt16BE(0, 0);
  nameHeader.writeUInt16BE(1, 2);
  nameHeader.writeUInt16BE(18, 4);
  const record = Buffer.alloc(12);
  record.writeUInt16BE(3, 0);
  record.writeUInt16BE(1, 2);
  record.writeUInt16BE(0x0409, 4);
  record.writeUInt16BE(1, 6);
  record.writeUInt16BE(bytes.length, 8);
  record.writeUInt16BE(0, 10);
  const nameTable = Buffer.concat([nameHeader, record, bytes]);
  const directory = Buffer.alloc(12 + 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(1, 4);
  directory.write('name', 12, 'ascii');
  directory.writeUInt32BE(0, 16);
  directory.writeUInt32BE(28, 20);
  directory.writeUInt32BE(nameTable.length, 24);
  return Buffer.concat([directory, nameTable]);
}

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

describe('project fonts', () => {
  it('uploads, records and serves a bundled font', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const source = join(root, 'Zmpct.ttf');
    await writeFile(source, ttf('Zmpct'));
    const response = await upload(studio, 'api/projects/trip/fonts?name=Zmpct.ttf', source);
    expect(response.status).toBe(201);
    expect(response.body.font).toMatchObject({ family: 'Zmpct', path: expect.stringMatching(/^fonts\/fnt_[^/]+\.ttf$/) });
    const font = response.body.font;
    const listed = await call(studio, 'GET', 'api/projects/trip');
    expect(listed.body.project.fonts).toHaveLength(1);
    const file = await fetch(`${studio.studio.url}api/projects/trip/fonts/${font.id}`, { headers: { cookie: studio.cookie } });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('font/ttf');
    const served = Buffer.from(await file.arrayBuffer());
    expect(served.equals(ttf('Zmpct'))).toBe(true);
  });

  it('refuses a non-font upload and an unknown font id', async () => {
    studio = await boot();
    await createProject(studio, 'Trip');
    const source = join(root, 'notes.txt');
    await writeFile(source, 'hello');
    const bad = await upload(studio, 'api/projects/trip/fonts?name=notes.txt', source);
    expect(bad.status).toBe(400);
    const missing = await call(studio, 'GET', 'api/projects/trip/fonts/fnt_missing');
    expect(missing.status).toBe(400);
  });
});
