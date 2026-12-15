import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectStore } from '@xuemint/core';
import { researchTools } from '../src/chat/research-tools.js';

type ResearchTool = ReturnType<typeof researchTools>[number];

const publicResolver = async (): Promise<string[]> => ['93.184.216.34'];

function fakeStore(revision: number): ProjectStore {
  return { dir: join(tmpdir(), 'xuemint-unused'), read: () => ({ revision }) } as unknown as ProjectStore;
}

type ToolOptions = {
  fetchImpl?: typeof fetch;
  resolver?: (hostname: string) => Promise<string[]>;
  root?: string;
  revision?: number;
};

function makeTools(options: ToolOptions = {}): ResearchTool[] {
  return researchTools({
    storeFor: async () => fakeStore(options.revision ?? 3),
    root: options.root ?? process.cwd(),
    fetchImpl: options.fetchImpl,
    resolver: options.resolver ?? publicResolver,
  });
}

function requestUrl(input: unknown): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (typeof input === 'object' && input !== null && 'url' in input) return String((input as { url: unknown }).url);
  return String(input);
}

function htmlResponse(body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
}

async function runRaw(tools: ResearchTool[], name: string, args: Record<string, unknown>) {
  const tool = tools.find((item) => item.name === name);
  if (tool === undefined) throw new Error(`Tool ${name} is missing`);
  return tool.run(args);
}

async function okData(
  tools: ResearchTool[],
  name: string,
  args: Record<string, unknown>,
): Promise<{ revision: number; data: any }> {
  const result = await runRaw(tools, name, args);
  expect(result.ok, result.ok ? '' : result.message).toBe(true);
  if (!result.ok) throw new Error(result.message);
  return result;
}

async function failureOf(
  tools: ResearchTool[],
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: false; code: string; message: string }> {
  const result = await runRaw(tools, name, args);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  expect(result.code).toBe('INVALID_ARGS');
  return result;
}

const tempDirs: string[] = [];

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'xuemint-research-'));
  tempDirs.push(dir);
  return dir;
}

async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const PAGE = `<!doctype html>
<html>
<head>
  <title> Acme Mail &amp; Calendar </title>
  <meta name="description" content="Email that writes itself for busy teams.">
  <meta property="og:site_name" content="Acme">
  <meta property="og:image" content="/social/card.png">
  <meta name="theme-color" content="#7c3aed">
  <link rel="icon" href="favicon.ico">
  <link rel="shortcut icon" href="/favicon.ico">
  <link rel="apple-touch-icon" href="https://cdn.example.com/touch.png">
  <link rel="stylesheet" href="/styles.css">
  <link rel="stylesheet" href="https://other.example.com/remote.css">
  <style>
    .hero { color: #7C3AED; background: #fff; }
    .cta { color: #7c3aed; }
    .muted { color: #000000; }
  </style>
</head>
<body>
  <img src="/assets/acme-logo.svg" alt="Acme logo">
  <script>const brand = '#123456';</script>
  <p style="border-color: #ff5500">Acme Mail helps you write &quot;perfect&quot; replies &amp; more &#8212; fast&nbsp;today.</p>
  <h1>Your inbox, <em>on autopilot</em></h1>
  <h2>Your inbox, on autopilot</h2>
  <h3>Send smarter</h3>
  <svg><text>svg junk</text></svg>
  <noscript>enable js</noscript>
</body>
</html>`;

const STYLES = `.sheet { color: #7c3aed; background: #22c55e; }
.alt { color: #22C55E; border-color: #ff5500; }`;

describe('web_read', () => {
  it('extracts brand metadata, readable text, headings and ranked colours', async () => {
    const fetchImpl = vi.fn(async (input: unknown) => {
      const url = requestUrl(input);
      if (url === 'https://example.com/') return htmlResponse(PAGE);
      if (url === 'https://example.com/styles.css') {
        return new Response(STYLES, { status: 200, headers: { 'content-type': 'text/css' } });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const tools = makeTools({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const result = await okData(tools, 'web_read', { project: 'promo', url: 'https://example.com/' });
    expect(result.revision).toBe(3);
    expect(result.data).toMatchObject({
      url: 'https://example.com/',
      finalUrl: 'https://example.com/',
      title: 'Acme Mail & Calendar',
      description: 'Email that writes itself for busy teams.',
      siteName: 'Acme',
      themeColor: '#7c3aed',
      logoCandidates: [
        'https://example.com/favicon.ico',
        'https://cdn.example.com/touch.png',
        'https://example.com/social/card.png',
        'https://example.com/assets/acme-logo.svg',
      ],
      colors: ['#7c3aed', '#22c55e', '#ff5500', '#000000', '#ffffff'],
      headings: ['Your inbox, on autopilot', 'Send smarter'],
      truncated: false,
    });
    expect(result.data.text).toContain('Acme Mail helps you write "perfect" replies & more — fast today.');
    expect(result.data.text).toContain('Send smarter');
    expect(result.data.text).not.toContain('svg junk');
    expect(result.data.text).not.toContain('enable js');
    expect(result.data.text).not.toContain('const brand');
    expect(result.data.text).not.toContain('Acme Mail & Calendar');

    const called = fetchImpl.mock.calls.map(([input]) => requestUrl(input));
    expect(called).toEqual(['https://example.com/', 'https://example.com/styles.css']);
    expect(called).not.toContain('https://other.example.com/remote.css');
    const firstOptions = fetchImpl.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(firstOptions?.redirect).toBe('manual');
    expect((firstOptions?.headers as Record<string, string>)['user-agent']).toBe('Xuemint-Studio research');
  });

  it('follows relative redirects, re-checks each hop, and refuses private redirect targets', async () => {
    const resolver = vi.fn(async () => ['93.184.216.34']);
    const fetchImpl = vi.fn(async (input: unknown) => {
      const url = requestUrl(input);
      if (url === 'https://example.com/old') return new Response(null, { status: 302, headers: { location: '/new' } });
      if (url === 'https://example.com/new') {
        return htmlResponse('<html><head><title>New home</title></head><body><p>Hello</p></body></html>');
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const tools = makeTools({ fetchImpl: fetchImpl as unknown as typeof fetch, resolver });
    const result = await okData(tools, 'web_read', { project: 'promo', url: 'https://example.com/old' });
    expect(result.data.finalUrl).toBe('https://example.com/new');
    expect(result.data.title).toBe('New home');
    expect(result.data.text).toBe('Hello');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(resolver.mock.calls.map(([host]) => host)).toEqual(['example.com', 'example.com']);

    const privateHop = vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } }),
    );
    const privateTools = makeTools({ fetchImpl: privateHop as unknown as typeof fetch });
    const failed = await failureOf(privateTools, 'web_read', { project: 'promo', url: 'https://example.com/old' });
    expect(failed.message).toMatch(/private/i);
    expect(privateHop).toHaveBeenCalledTimes(1);

    const looping = vi.fn(async () =>
      new Response(null, { status: 302, headers: { location: '/loop' } }),
    );
    const loopTools = makeTools({ fetchImpl: looping as unknown as typeof fetch });
    const loopFailed = await failureOf(loopTools, 'web_read', { project: 'promo', url: 'https://example.com/loop' });
    expect(loopFailed.message).toMatch(/too many times/i);
    expect(looping).toHaveBeenCalledTimes(4);
  });

  it('refuses private hostnames and private DNS answers without calling fetch', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('should not fetch');
    });
    const tools = makeTools({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const local = await failureOf(tools, 'web_read', { project: 'promo', url: 'http://localhost:3000/' });
    expect(local.message).toMatch(/private/i);

    const privateDns = vi.fn(async () => ['10.0.0.8']);
    const dnsTools = makeTools({ fetchImpl: fetchImpl as unknown as typeof fetch, resolver: privateDns });
    const resolved = await failureOf(dnsTools, 'web_read', { project: 'promo', url: 'https://intranet.example/' });
    expect(resolved.message).toMatch(/private/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('refuses non-HTML responses and error statuses', async () => {
    const jsonFetch = vi.fn(async () =>
      new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    const jsonTools = makeTools({ fetchImpl: jsonFetch as unknown as typeof fetch });
    const refused = await failureOf(jsonTools, 'web_read', { project: 'promo', url: 'https://example.com/api' });
    expect(refused.message).toMatch(/not a readable web page/i);

    const notFoundFetch = vi.fn(async () => new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } }));
    const notFoundTools = makeTools({ fetchImpl: notFoundFetch as unknown as typeof fetch });
    const missing = await failureOf(notFoundTools, 'web_read', { project: 'promo', url: 'https://example.com/nope' });
    expect(missing.message).toMatch(/404/);
  });

  it('enforces the size limit, marks long text truncated, and reports network failures', async () => {
    const declaredFetch = vi.fn(async () =>
      htmlResponse('<html></html>', { 'content-length': String(700 * 1024) }),
    );
    const declaredTools = makeTools({ fetchImpl: declaredFetch as unknown as typeof fetch });
    const declared = await failureOf(declaredTools, 'web_read', { project: 'promo', url: 'https://example.com/big' });
    expect(declared.message).toMatch(/larger/i);

    const streamedFetch = vi.fn(async () => {
      const response = htmlResponse('a'.repeat(600 * 1024 + 32));
      response.headers.delete('content-length');
      return response;
    });
    const streamedTools = makeTools({ fetchImpl: streamedFetch as unknown as typeof fetch });
    const streamed = await failureOf(streamedTools, 'web_read', { project: 'promo', url: 'https://example.com/huge' });
    expect(streamed.message).toMatch(/larger/i);

    const longFetch = vi.fn(async () => htmlResponse(`<p>${'word '.repeat(2000)}</p>`));
    const longTools = makeTools({ fetchImpl: longFetch as unknown as typeof fetch });
    const long = await okData(longTools, 'web_read', { project: 'promo', url: 'https://example.com/long' });
    expect(long.data.truncated).toBe(true);
    expect(long.data.text).toHaveLength(8000);

    const offlineFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    const offlineTools = makeTools({ fetchImpl: offlineFetch as unknown as typeof fetch });
    const offline = await failureOf(offlineTools, 'web_read', { project: 'promo', url: 'https://example.com/' });
    expect(offline.message).toMatch(/could not be read/i);
  });

  it('reads plain text pages', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response('Hello\n\nworld', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
    );
    const tools = makeTools({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const result = await okData(tools, 'web_read', { project: 'promo', url: 'https://example.com/notes.txt' });
    expect(result.data).toMatchObject({
      finalUrl: 'https://example.com/notes.txt',
      title: '',
      description: '',
      siteName: '',
      themeColor: '',
      logoCandidates: [],
      colors: [],
      headings: [],
      text: 'Hello world',
      truncated: false,
    });
  });
});

describe('directory_inspect', () => {
  const README_TEXT = '# Acme Kit\n\nShips email helpers.';

  async function fixtureTree(): Promise<{ root: string; software: string }> {
    const root = await tempRoot();
    const software = join(root, 'software');
    await writeText(join(software, 'README.md'), README_TEXT);
    await writeText(
      join(software, 'package.json'),
      JSON.stringify({
        name: 'acme-kit',
        version: '1.2.3',
        description: 'Email helpers for teams',
        homepage: 'https://acme.example',
        keywords: ['email', 'ai'],
        repository: { type: 'git', url: 'https://github.com/acme/kit' },
        private: true,
        scripts: { test: 'vitest' },
      }),
    );
    await writeText(join(software, 'docs', 'guide.md'), '# Guide');
    await writeText(join(software, 'docs', 'api.md'), '# API');
    await writeText(join(software, 'docs', 'notes.txt'), 'not markdown');
    await writeText(join(software, 'src', 'index.ts'), 'export const hi = 1;\n');
    await writeText(join(software, 'src', 'lib', 'util.ts'), 'export const util = 2;\n');
    await writeText(join(software, 'node_modules', 'left-pad', 'index.js'), 'module.exports = 1;');
    await writeText(join(software, '.git', 'config'), '[core]');
    await writeText(join(software, 'dist', 'bundle.js'), 'bundled');
    await writeText(join(software, 'build', 'out.js'), 'built');
    await writeText(join(software, 'coverage', 'lcov.info'), 'coverage');
    await writeText(join(software, '.env'), 'SECRET=1');
    return { root, software };
  }

  it('lists a bounded tree, README, docs and manifest while skipping ignored directories', async () => {
    const { root, software } = await fixtureTree();
    const tools = makeTools({ root });
    const result = await okData(tools, 'directory_inspect', { project: 'promo', path: 'software' });
    expect(result.revision).toBe(3);
    expect(result.data.dir).toBe(resolve(software));
    expect(result.data.entries.map((entry: { path: string }) => entry.path)).toEqual([
      'docs',
      'docs/api.md',
      'docs/guide.md',
      'docs/notes.txt',
      'package.json',
      'README.md',
      'src',
      'src/index.ts',
      'src/lib',
      'src/lib/util.ts',
    ]);
    const readmeEntry = result.data.entries.find((entry: { path: string }) => entry.path === 'README.md');
    expect(readmeEntry).toEqual({ path: 'README.md', kind: 'file', size: Buffer.byteLength(README_TEXT, 'utf8') });
    const docsEntry = result.data.entries.find((entry: { path: string }) => entry.path === 'docs');
    expect(docsEntry).toEqual({ path: 'docs', kind: 'dir' });
    expect(result.data.truncatedTree).toBe(false);
    expect(result.data.readme).toEqual({ file: 'README.md', text: README_TEXT });
    expect(result.data.docs).toEqual(['docs/api.md', 'docs/guide.md']);
    expect(result.data.manifest).toEqual({
      name: 'acme-kit',
      version: '1.2.3',
      description: 'Email helpers for teams',
      homepage: 'https://acme.example',
      keywords: ['email', 'ai'],
      repository: 'https://github.com/acme/kit',
    });
    expect(result.data.manifest).not.toHaveProperty('scripts');
    expect(result.data.manifest).not.toHaveProperty('private');
    expect('file' in result.data).toBe(false);
  });

  it('marks the tree truncated when the depth limit hides entries', async () => {
    const root = await tempRoot();
    const app = join(root, 'app');
    await writeText(join(app, 'one', 'two', 'three', 'file.txt'), 'deep');
    await writeText(join(app, 'top.txt'), 'top');
    const tools = makeTools({ root });
    const result = await okData(tools, 'directory_inspect', { project: 'promo', path: 'app' });
    expect(result.data.entries.map((entry: { path: string }) => entry.path)).toEqual([
      'one',
      'one/two',
      'one/two/three',
      'top.txt',
    ]);
    expect(result.data.truncatedTree).toBe(true);
  });

  it('reads one allowed text file and truncates long content', async () => {
    const root = await tempRoot();
    const software = join(root, 'software');
    await writeText(join(software, 'src', 'index.ts'), 'export const hi = 1;\n');
    await writeText(join(software, 'docs', 'guide.md'), 'a'.repeat(25_000));
    await writeText(join(software, 'LICENSE'), 'MIT License\n');
    await writeText(join(software, 'big.txt'), 'b'.repeat(260 * 1024));
    await mkdir(join(software, 'assets'), { recursive: true });
    await writeFile(
      join(software, 'assets', 'logo.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]),
    );
    const tools = makeTools({ root });

    const source = await okData(tools, 'directory_inspect', { project: 'promo', path: 'software', file: 'src/index.ts' });
    expect(source.data.file).toEqual({ path: 'src/index.ts', text: 'export const hi = 1;\n', truncated: false });

    const guide = await okData(tools, 'directory_inspect', { project: 'promo', path: 'software', file: 'docs/guide.md' });
    expect(guide.data.file.truncated).toBe(true);
    expect(guide.data.file.text).toHaveLength(20_000);

    const license = await okData(tools, 'directory_inspect', { project: 'promo', path: 'software', file: 'LICENSE' });
    expect(license.data.file).toEqual({ path: 'LICENSE', text: 'MIT License\n', truncated: false });

    const binary = await failureOf(tools, 'directory_inspect', { project: 'promo', path: 'software', file: 'assets/logo.png' });
    expect(binary.message).toMatch(/binary/i);

    const tooBig = await failureOf(tools, 'directory_inspect', { project: 'promo', path: 'software', file: 'big.txt' });
    expect(tooBig.message).toMatch(/250 KB/i);
  });

  it('refuses traversal, absolute paths and secret files', async () => {
    const root = await tempRoot();
    const software = join(root, 'software');
    await writeText(join(software, 'src', 'index.ts'), 'export const hi = 1;\n');
    await writeText(join(software, '.env'), 'SECRET=1');
    await writeText(join(software, 'docs', 'guide.md'), '# Guide');
    await writeText(join(root, 'outside.txt'), 'outside');
    const tools = makeTools({ root });
    const inspect = (file: string) => failureOf(tools, 'directory_inspect', { project: 'promo', path: 'software', file });

    expect((await inspect('../outside.txt')).message).toMatch(/inside the inspected directory/i);
    expect((await inspect(join(software, 'src', 'index.ts'))).message).toMatch(/relative/i);
    expect((await inspect('.env')).message).toMatch(/secret|credential/i);
    expect((await inspect('nested/secrets.yaml')).message).toMatch(/secret|credential/i);
    expect((await inspect('nested/.npmrc')).message).toMatch(/secret|credential/i);
    expect((await inspect('config/aws_credentials.json')).message).toMatch(/secret|credential/i);
    expect((await inspect('keys/id_rsa')).message).toMatch(/secret|credential/i);
    expect((await inspect('keys/server.pem')).message).toMatch(/secret|credential/i);
    expect((await inspect('.git/config')).message).toMatch(/private or generated/i);
    expect((await inspect('node_modules/pkg/index.js')).message).toMatch(/private or generated/i);
    expect((await inspect('missing.md')).message).toMatch(/could not be found/i);
    expect((await inspect('src')).message).toMatch(/not a file/i);
  });

  it('reports missing directories, non-directories, and accepts absolute directory paths', async () => {
    const root = await tempRoot();
    const software = join(root, 'software');
    await writeText(join(software, 'README.txt'), 'plain readme');
    const tools = makeTools({ root });

    const missing = await failureOf(tools, 'directory_inspect', { project: 'promo', path: 'does-not-exist' });
    expect(missing.message).toMatch(/could not be found/i);

    const file = await failureOf(tools, 'directory_inspect', { project: 'promo', path: 'software/README.txt' });
    expect(file.message).toMatch(/not a directory/i);

    const absolute = await okData(tools, 'directory_inspect', { project: 'promo', path: software });
    expect(absolute.data.dir).toBe(resolve(software));
    expect(absolute.data.readme).toEqual({ file: 'README.txt', text: 'plain readme' });
    expect(absolute.data.manifest).toBeNull();
  });
});

describe('research tool surface', () => {
  it('exposes read-only annotations and returns current project revision for both tools', async () => {
    const root = await tempRoot();
    await writeText(join(root, 'app', 'README.md'), 'hello');
    const fetchImpl = vi.fn(async () => htmlResponse('<title>Acme</title><p>Hi</p>'));
    const tools = makeTools({ root, revision: 3, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(tools.map((tool) => tool.name)).toEqual(['web_read', 'directory_inspect']);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
    }
    expect(tools[0]?.annotations.openWorldHint).toBe(true);
    expect(tools[1]?.annotations.openWorldHint).toBe(false);

    const web = await okData(tools, 'web_read', { project: 'promo', url: 'https://example.com/' });
    const directory = await okData(tools, 'directory_inspect', { project: 'promo', path: 'app' });
    expect(web.revision).toBe(3);
    expect(directory.revision).toBe(3);
  });
});
