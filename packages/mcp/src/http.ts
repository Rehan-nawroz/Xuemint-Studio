import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer as createNodeServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { ProjectStore } from '@mintdit/core';
import { PluginHost } from '@mintdit/plugins';
import { probeMedia, renderProject } from '@mintdit/render';
import { MintditError, type MintditErrorCode } from '@mintdit/schema';
import { StreamableHTTPServerTransport, type StreamableHTTPServerTransportOptions } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer as createMcpServer, type ServerDeps } from './server.js';
import { buildTools } from './tools.js';

const require = createRequire(import.meta.url);

/** One mebibyte is far more than any tool call; a larger body is a mistake or an attack. */
const MAX_BODY = 1024 * 1024;
const BEARER = 'Bearer ';

export type HttpDeps = ServerDeps & {
  token: string;
  host?: string;
  port?: number;
  /** The Studio mounts this handler and refuses any project outside its root. */
  allowDir?: (dir: string) => boolean;
};

/** Returns true when the request belonged to the MCP surface, so a host can fall through. */
export type McpHttpHandler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;

export type HttpServerHandle = { url: string; port: number; close(): Promise<void> };

class BodyTooLarge extends Error {}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

function isLoopbackHostname(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

/** `Host` must name loopback and, when the port is known, the one we listen on. */
function isLoopbackHost(header: string | undefined, port: number | undefined): boolean {
  if (header === undefined || header === '') return false;
  let url: URL;
  try {
    url = new URL(`http://${header}`);
  } catch {
    return false;
  }
  if (!isLoopbackHostname(url.hostname)) return false;
  return port === undefined || url.port === String(port);
}

/** A browser sends `Origin` on cross-origin requests; only our own pages may do that. */
function isLoopbackOrigin(origin: string | undefined): boolean {
  if (origin === undefined || origin === '') return true;
  try {
    return isLoopbackHostname(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function authorized(req: IncomingMessage, expected: Buffer): boolean {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith(BEARER)) return false;
  const given = digest(header.slice(BEARER.length).trim());
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(payload)),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(payload);
}

function fail(res: ServerResponse, status: number, code: MintditErrorCode, message: string, headers: Record<string, string> = {}): void {
  sendJson(res, status, { error: { code, message } }, headers);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_BODY) {
    throw new BodyTooLarge(`The request body is larger than ${MAX_BODY} bytes.`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    total += chunk.length;
    if (total > MAX_BODY) throw new BodyTooLarge(`The request body is larger than ${MAX_BODY} bytes.`);
    chunks.push(chunk);
  }
  if (total === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new MintditError('INVALID_ARGS', 'The request body is not JSON.', {});
  }
}

function transportOptions(port: number | undefined): StreamableHTTPServerTransportOptions {
  const base = {
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    enableDnsRebindingProtection: true,
  } satisfies StreamableHTTPServerTransportOptions;
  if (port === undefined || port === 0) return base;
  return {
    ...base,
    allowedHosts: [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`],
    allowedOrigins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`],
  };
}

/** A rejected directory is a policy failure, not a missing project. */
function guardStore(deps: HttpDeps): ServerDeps {
  if (deps.allowDir === undefined) return deps;
  const allow = deps.allowDir;
  return {
    ...deps,
    storeFor: async (dir) => {
      if (!allow(dir)) {
        throw new MintditError('FORBIDDEN_HOST', 'That project is outside this server\'s root.', { path: dir });
      }
      return deps.storeFor(dir);
    },
  };
}

export async function createMcpHandler(deps: HttpDeps): Promise<McpHttpHandler> {
  const expected = digest(deps.token);
  const serverDeps = guardStore(deps);
  const toolCount = (await buildTools(serverDeps)).length;
  const port = deps.port;

  const checkHost = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (isLoopbackHost(req.headers.host, port)) return true;
    fail(res, 403, 'FORBIDDEN_HOST', 'The request did not come from loopback.');
    return false;
  };

  const checkOrigin = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (isLoopbackOrigin(req.headers.origin)) return true;
    fail(res, 403, 'FORBIDDEN_HOST', 'The request came from a foreign origin.');
    return false;
  };

  return async (req, res, url) => {
    if (url.pathname === '/healthz') {
      if (!checkHost(req, res)) return true;
      sendJson(res, 200, { ok: true, tools: toolCount });
      return true;
    }
    if (url.pathname !== '/mcp') return false;
    if (!checkHost(req, res) || !checkOrigin(req, res)) return true;
    if (!authorized(req, expected)) {
      fail(res, 401, 'UNAUTHORIZED', 'A bearer token is required.', { 'www-authenticate': 'Bearer' });
      return true;
    }
    if (req.method !== 'POST') {
      fail(res, 405, 'INVALID_ARGS', 'This endpoint accepts POST only; it keeps no session to stream from.', { allow: 'POST' });
      return true;
    }

    let body: unknown;
    try {
      body = await readJson(req);
    } catch (error) {
      req.resume();
      if (error instanceof BodyTooLarge) fail(res, 413, 'INVALID_ARGS', error.message);
      else fail(res, 400, 'INVALID_ARGS', error instanceof Error ? error.message : 'The body could not be read.');
      return true;
    }
    if (body === undefined) {
      fail(res, 400, 'INVALID_ARGS', 'A JSON-RPC message is required.');
      return true;
    }

    /* A fresh server and transport per request: nothing about a call survives it. */
    const mcp = await createMcpServer(serverDeps);
    const transport = new StreamableHTTPServerTransport(transportOptions(port));
    await mcp.connect(transport);
    try {
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) fail(res, 500, 'IO_FAILED', 'The MCP transport failed.');
      else res.destroy();
    } finally {
      await transport.close().catch(() => undefined);
      await mcp.close().catch(() => undefined);
    }
    return true;
  };
}

function listen(node: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      node.off('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      node.off('error', onError);
      resolve();
    };
    node.once('error', onError);
    node.once('listening', onListening);
    node.listen(port, host);
  });
}

function normalizeHost(raw: string | undefined): string {
  if (raw === undefined || raw === '' || raw === 'localhost') return '127.0.0.1';
  if (raw === '127.0.0.1' || raw === '::1') return raw;
  throw new MintditError('FORBIDDEN_HOST', 'The HTTP server only binds loopback: 127.0.0.1 or ::1.', {});
}

function formatHost(host: string): string {
  return host.includes(':') ? `[${host}]` : host;
}

export async function createHttpServer(deps: HttpDeps): Promise<HttpServerHandle> {
  const host = normalizeHost(deps.host);
  let handler: McpHttpHandler | undefined;

  const node = createNodeServer((req, res) => {
    const url = ((): URL | undefined => {
      try {
        return new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      } catch {
        return undefined;
      }
    })();
    if (url === undefined) {
      fail(res, 400, 'INVALID_ARGS', 'The request URL is not valid.');
      return;
    }
    if (handler === undefined) {
      fail(res, 503, 'IO_FAILED', 'The server is still starting.');
      return;
    }
    void handler(req, res, url)
      .then((owned) => {
        if (!owned && !res.headersSent) fail(res, 404, 'INVALID_ARGS', 'No such route.');
      })
      .catch(() => {
        if (!res.headersSent) fail(res, 500, 'IO_FAILED', 'The request failed.');
      });
  });

  await listen(node, deps.port ?? 0, host);
  const address = node.address();
  const port = typeof address === 'object' && address !== null ? address.port : (deps.port ?? 0);
  handler = await createMcpHandler({ ...deps, host, port });

  return {
    url: `http://${formatHost(host)}:${port}/mcp`,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        node.close(() => resolve());
        node.closeAllConnections();
      }),
  };
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 45_871;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new MintditError('INVALID_ARGS', 'MINTDIT_MCP_PORT must be a port between 1 and 65535.', { value: raw });
  }
  return port;
}

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const token = env.MINTDIT_MCP_TOKEN ?? '';
  if (token.length < 16) {
    throw new MintditError('INVALID_ARGS', 'Set MINTDIT_MCP_TOKEN to a secret of at least 16 characters.', { variable: 'MINTDIT_MCP_TOKEN' });
  }
  const { version } = require('../package.json') as { version: string };
  const server = await createHttpServer({
    token,
    host: normalizeHost(env.MINTDIT_MCP_HOST),
    port: parsePort(env.MINTDIT_MCP_PORT),
    version,
    author: { kind: 'agent', name: 'mcp' },
    storeFor: (dir) => ProjectStore.open(dir, { probe: probeMedia }),
    render: renderProject,
    pluginHost: new PluginHost({ root: process.cwd() }),
  });

  /* The token never reaches a log line: the URL is what a supervisor reads. */
  process.stderr.write(`mintdit-mcp-http listening on ${server.url}\n`);
  await new Promise<void>((resolve) => {
    const stop = (): void => {
      void server.close().then(resolve);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error: unknown) => {
    process.stderr.write(`mintdit-mcp-http: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  });
}
