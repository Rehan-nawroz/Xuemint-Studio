import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio, type StudioHandle, type StartOptions } from '../src/start.js';

export type Boot = { root: string; studio: StudioHandle; cookie: string };

type BootOptions = Pick<StartOptions, 'uiDir' | 'providerFactory' | 'speech' | 'pluginCatalog' | 'cloudProviders'>;

/** Start one Studio on an ephemeral port and log in the way the launch URL does. */
export async function boot(options: BootOptions = {}): Promise<Boot> {
  const root = await mkdtemp(join(tmpdir(), 'xuemint studio '));
  const studio = await startStudio({ root, port: 0, version: '0.0.0', ...options });
  const login = await fetch(`${studio.url}?token=${encodeURIComponent(studio.token)}`, { redirect: 'manual' });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { root, studio, cookie };
}

export async function stop(target: Boot): Promise<void> {
  await target.studio.close();
  await rm(target.root, { recursive: true, force: true });
}

export type CallResult = { status: number; headers: Headers; body: any; text: string };

export async function call(
  target: Boot,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<CallResult> {
  const response = await fetch(`${target.studio.url}${path}`, {
    method,
    headers: {
      cookie: target.cookie,
      'x-xuemint-studio': '1',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await response.text();
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, headers: response.headers, body: type.includes('application/json') && text !== '' ? JSON.parse(text) : null, text };
}

export async function createProject(target: Boot, name = 'Trip'): Promise<CallResult> {
  return call(target, 'POST', 'api/projects', { name, width: 1080, height: 1920, fps: 30 });
}

/* A raw client, so a test can send a Host header the fetch spec forbids. */
export function rawGet(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}
