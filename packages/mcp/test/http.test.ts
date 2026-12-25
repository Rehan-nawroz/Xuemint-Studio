import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ProjectStore } from '@xuemint/core';
import { renderProject } from '@xuemint/render';
import { parseProject, serializeProject } from '@xuemint/schema';
import { createHttpServer, type HttpServerHandle } from '../src/http.js';

const TOKEN = 'test-token-0123456789';
const stubProbe = async () => ({ kind: 'video' as const, duration: 10, width: 320, height: 180 });

let root: string;
let dir: string;
let server: HttpServerHandle;
let client: Client;

const document = (revision = 0) =>
  parseProject({
    schemaVersion: 1,
    id: 'prj_http',
    name: 'HTTP film',
    width: 320,
    height: 180,
    fps: 10,
    background: '#0F1F1B',
    tracks: [{ id: 'trk_v1', kind: 'video', clips: [] }],
    assets: [{ id: 'ast_a', kind: 'video', path: 'assets/ast_a.mp4', duration: 10, width: 320, height: 180 }],
    revision,
    updatedAt: new Date(0).toISOString(),
  });

const initialize = { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 'test', version: '0.0.0' } };
const rpc = (method: string, params?: unknown, id = 1) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });

function text(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content ?? [];
  return content.find((part) => part.type === 'text')?.text ?? '';
}

/** A POST that speaks HTTP directly, so a test can choose exactly which headers exist. */
async function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(server.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** `fetch` refuses to set `Host`, so the rebinding tests use the raw client. */
function rawRequest(headers: Record<string, string>, body?: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { host: '127.0.0.1', port: server.port, path: '/mcp', method: body === undefined ? 'GET' : 'POST', headers },
      (response) => {
        let payload = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          payload += chunk;
        });
        response.on('end', () => resolve({ statusCode: response.statusCode ?? 0, body: payload }));
      },
    );
    request.on('error', reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'xuemint http '));
  dir = join(root, 'film');
  await mkdir(join(dir, 'assets'), { recursive: true });
  await writeFile(join(dir, 'assets', 'ast_a.mp4'), 'not real media');
  await writeFile(join(dir, 'project.json'), serializeProject(document()));

  server = await createHttpServer({
    token: TOKEN,
    host: '127.0.0.1',
    port: 0,
    version: '0.0.0',
    author: { kind: 'agent', name: 'test' },
    storeFor: (path) => ProjectStore.open(path, { probe: stubProbe }),
    render: renderProject,
    allowDir: (path) => path === dir || path.startsWith(root + sep),
  });

  client = new Client({ name: 'http-test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: { authorization: `Bearer ${TOKEN}` } } }),
  );
});

afterAll(async () => {
  await client.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
});

describe('the streamable HTTP surface', () => {
  it('lists every tool and reads a project', async () => {
    expect((await client.listTools()).tools).toHaveLength(43);
    const response = await client.callTool({ name: 'project_read', arguments: { project: dir } });
    expect(JSON.parse(text(response))).toMatchObject({
      ok: true,
      revision: 0,
      data: { project: { id: 'prj_http' }, timeline: expect.stringContaining('HTTP film') },
    });
  });

  it('issues no session id', async () => {
    const response = await post(rpc('initialize', initialize), { authorization: `Bearer ${TOKEN}` });
    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-session-id')).toBeNull();
  });

  it('refuses a request without the token', async () => {
    const response = await post(rpc('initialize', initialize));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('refuses the wrong token', async () => {
    const response = await post(rpc('initialize', initialize), { authorization: 'Bearer test-token-9999999999' });
    expect(response.status).toBe(401);
  });

  it('refuses a foreign Host', async () => {
    const response = await rawRequest(
      { host: 'evil.example', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      JSON.stringify(rpc('initialize', initialize)),
    );
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toMatchObject({ error: { code: 'FORBIDDEN_HOST' } });
  });

  it('refuses a foreign Origin', async () => {
    const response = await post(rpc('initialize', initialize), {
      authorization: `Bearer ${TOKEN}`,
      origin: 'https://evil.example',
    });
    expect(response.status).toBe(403);
  });

  it('answers 405 to a GET or a DELETE', async () => {
    const get = await fetch(server.url, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
    const del = await fetch(server.url, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(del.status).toBe(405);
  });

  it('serves a health check without the token', async () => {
    const response = await fetch(new URL('/healthz', server.url));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, tools: 43 });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects a body over one mebibyte', async () => {
    const response = await post('x'.repeat(1_100_000), { authorization: `Bearer ${TOKEN}` });
    expect(response.status).toBe(413);
  });

  it('rejects a body that is not JSON', async () => {
    const response = await post('{', { authorization: `Bearer ${TOKEN}` });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_ARGS' } });
  });

  it('refuses a project outside the allow list', async () => {
    const outside = join(tmpdir(), 'xuemint-outside-project');
    const response = await client.callTool({ name: 'project_read', arguments: { project: outside } });
    expect(response.isError).toBe(true);
    expect(JSON.parse(text(response))).toMatchObject({ ok: false, code: 'FORBIDDEN_HOST' });
  });

  it('answers 404 for a route it does not own', async () => {
    const response = await fetch(new URL('/nope', server.url), { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(response.status).toBe(404);
  });
});